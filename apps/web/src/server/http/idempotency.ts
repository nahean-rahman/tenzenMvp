// Idempotency-Key handling (API_REFERENCE "Idempotency"): (user, operation, key) is stored for 24 hours.
// Same body → the original status and body are replayed with `Idempotent-Replayed: true`; a different body →
// 409 idempotency_key_reused; the original still running → 409 idempotency_in_progress. A key left in progress
// longer than IN_PROGRESS_STALE_MS (its request crashed before completing or releasing it) is released so the
// client can retry (review M0 N3). The body hash uses canonical JSON (sorted keys), so key order never matters.
import { createHash } from "node:crypto";
import { Prisma } from "@tenzen/db";
import { idempotencyKeySchema } from "@tenzen/shared";
import { now } from "../clock";
import { db } from "../db";
import { conflict, validationFailed } from "./errors";

const TTL_MS = 24 * 60 * 60 * 1000;
/** An in-progress key older than this is treated as abandoned (requests are far shorter; Vercel caps them). */
export const IN_PROGRESS_STALE_MS = 60 * 1000;

export type IdempotencyBegin =
  | { kind: "none" }
  | { kind: "replay"; status: number; body: unknown }
  | { kind: "started"; id: string };

/** JSON with object keys sorted at every depth (arrays keep their order; undefined members dropped). */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value ?? null, (_k, v: unknown) => {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      return Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, (v as Record<string, unknown>)[k]]));
    }
    return v;
  });
}

export function hashBody(body: unknown): string {
  return createHash("sha256").update(canonicalJson(body)).digest("hex");
}

export async function beginIdempotent(
  userId: string,
  operationId: string,
  key: string | null,
  body: unknown,
  required: boolean,
): Promise<IdempotencyBegin> {
  if (!key) {
    if (required)
      throw validationFailed([
        { path: "Idempotency-Key", code: "required", message: "Idempotency-Key header is required." },
      ]);
    return { kind: "none" };
  }
  if (!idempotencyKeySchema.safeParse(key).success) {
    throw validationFailed([
      { path: "Idempotency-Key", code: "invalid_format", message: "Use 8-64 characters: A-Z a-z 0-9 _ -" },
    ]);
  }
  const requestHash = hashBody(body);
  const t = now();
  // Expired keys can be reused; so can keys whose request died while in progress (stale).
  await db().idempotencyKey.deleteMany({
    where: {
      userId,
      operationId,
      key,
      OR: [
        { createdAt: { lt: new Date(t.getTime() - TTL_MS) } },
        { status: { not: "completed" }, createdAt: { lt: new Date(t.getTime() - IN_PROGRESS_STALE_MS) } },
      ],
    },
  });
  try {
    const row = await db().idempotencyKey.create({
      data: { userId, operationId, key, requestHash, createdAt: t },
      select: { id: true },
    });
    return { kind: "started", id: row.id };
  } catch (e) {
    if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== "P2002") throw e;
  }
  const existing = await db().idempotencyKey.findUnique({
    where: { userId_operationId_key: { userId, operationId, key } },
  });
  if (!existing) return beginIdempotent(userId, operationId, key, body, required);
  if (existing.requestHash !== requestHash) {
    throw conflict("idempotency_key_reused", "This Idempotency-Key was already used with a different request.");
  }
  if (existing.status !== "completed") {
    throw conflict("idempotency_in_progress", "The original request with this Idempotency-Key is still running.");
  }
  return { kind: "replay", status: existing.responseStatus ?? 200, body: existing.responseBody };
}

export async function completeIdempotent(id: string, status: number, body: unknown): Promise<void> {
  await db().idempotencyKey.update({
    where: { id },
    data: {
      status: "completed",
      responseStatus: status,
      responseBody: (body ?? null) as Prisma.InputJsonValue,
      completedAt: now(),
    },
  });
}

/** A failed attempt releases the key so the client can retry. */
export async function abandonIdempotent(id: string): Promise<void> {
  await db().idempotencyKey.deleteMany({ where: { id } });
}
