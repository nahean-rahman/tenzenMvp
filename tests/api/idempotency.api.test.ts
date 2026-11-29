// Review M0 N3: an Idempotency-Key whose first request crashed (left `in_progress`) is released after the stale
// timeout instead of blocking retries for 24 hours; a completed key still replays; another body still conflicts.
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { advanceClock, resetClock } from "../../apps/web/src/server/clock";
import {
  IN_PROGRESS_STALE_MS,
  beginIdempotent,
  completeIdempotent,
} from "../../apps/web/src/server/http/idempotency";
import { createUser, db } from "./_helpers";

afterEach(() => resetClock());
afterAll(async () => db.$disconnect());

const reason = (e: unknown) => (e as { details?: { reason?: string } }).details?.reason;

describe("Idempotency-Key lifecycle", () => {
  it("a crashed in-progress key blocks retries only until the stale timeout (60 s)", async () => {
    expect(IN_PROGRESS_STALE_MS).toBe(60_000);
    const u = await createUser({});
    const first = await beginIdempotent(u.id, "createUploadIntent", "key-crash-0001", { a: 1 }, false);
    expect(first.kind).toBe("started");
    // The process dies here: neither completeIdempotent nor abandonIdempotent runs.
    await expect(beginIdempotent(u.id, "createUploadIntent", "key-crash-0001", { a: 1 }, false)).rejects.toSatisfy(
      (e) => reason(e) === "idempotency_in_progress",
    );
    advanceClock(59_000);
    await expect(beginIdempotent(u.id, "createUploadIntent", "key-crash-0001", { a: 1 }, false)).rejects.toSatisfy(
      (e) => reason(e) === "idempotency_in_progress",
    );
    advanceClock(2_000);
    const retry = await beginIdempotent(u.id, "createUploadIntent", "key-crash-0001", { a: 1 }, false);
    expect(retry.kind).toBe("started");
    expect(await db.idempotencyKey.count({ where: { userId: u.id, key: "key-crash-0001" } })).toBe(1);
  });

  it("a completed key replays (key order does not matter) and never goes stale within 24 h", async () => {
    const u = await createUser({});
    const b = await beginIdempotent(u.id, "op", "key-done-0001", { a: 1, b: { c: 2, d: 3 } }, false);
    if (b.kind !== "started") throw new Error("expected started");
    await completeIdempotent(b.id, 201, { ok: true });
    advanceClock(10 * 60_000);
    const replay = await beginIdempotent(u.id, "op", "key-done-0001", { b: { d: 3, c: 2 }, a: 1 }, false);
    expect(replay).toEqual({ kind: "replay", status: 201, body: { ok: true } });
    await expect(beginIdempotent(u.id, "op", "key-done-0001", { a: 2 }, false)).rejects.toSatisfy(
      (e) => reason(e) === "idempotency_key_reused",
    );
  });
});
