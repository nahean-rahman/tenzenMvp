import { describe, expect, it } from "vitest";
import { assertVersion, staleVersion, versionedUpdate } from "./concurrency";
import { ApiError, errorBody } from "./http/errors";

describe("ADR-005 optimistic concurrency", () => {
  it("returns the next version when the conditional update hits one row", async () => {
    const v = await versionedUpdate({ expected: 3, update: async () => ({ count: 1 }), current: async () => 4 });
    expect(v).toBe(4);
  });

  it("answers 409 stale_version with the stored version when no row matched", async () => {
    const err = await versionedUpdate({
      what: "company profile",
      expected: 3,
      update: async () => ({ count: 0 }),
      current: async () => 5,
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    const e = err as ApiError;
    expect(e.status).toBe(409);
    expect(errorBody(e, "req_test").error).toMatchObject({
      code: "CONFLICT",
      details: { reason: "stale_version", currentVersion: 5 },
    });
  });

  it("answers 404 when the row is gone", async () => {
    const err = await versionedUpdate({ expected: 1, update: async () => ({ count: 0 }), current: async () => null }).catch(
      (e: unknown) => e,
    );
    expect((err as ApiError).status).toBe(404);
  });

  it("assertVersion and staleVersion share the same error shape", () => {
    expect(() => assertVersion(2, 2)).not.toThrow();
    expect(() => assertVersion(1, 2)).toThrow(ApiError);
    expect(staleVersion(7).details).toEqual({ reason: "stale_version", currentVersion: 7 });
  });
});
