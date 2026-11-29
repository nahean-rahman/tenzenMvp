// Idempotency-Key handling (API_REFERENCE "Idempotency"): (user, operation, key) is stored for 24 hours.
// Same body → the original status and body are replayed with `Idempotent-Replayed: true`; a different body →
// 409 idempotency_key_reused; the original still running → 409 idempotency_in_progress.
import { createHash } from "node:crypto";
import { Prisma } from "@tenzen/db";
import { idempotencyKeySchema } from "@tenzen/shared";
import { now } from "../clock";
import { db } from "../db";
import { conflict, validationFailed } from "./errors";

const TTL_MS = 24 * 60 * 60 * 1000;

export type IdempotencyBegin =
  | { kind: "none" }
  | { kind: "replay"; status: number; body: unknown }
  | { kind: "started"; id: string };

export function hashBody(body: unknown): string {
  return createHash("sha256").update(JSON.stringify(body ?? null)).digest("hex");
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
  // Expired keys can be reused.
  await db().idempotencyKey.deleteMany({
    where: { userId, operationId, key, createdAt: { lt: new Date(t.getTime() - TTL_MS) } },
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
