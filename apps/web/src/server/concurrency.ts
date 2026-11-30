// ADR-005 optimistic concurrency (BR-GEN-12). Edited aggregates (SupplierCompany, Product, Category, ...) carry an
// integer `version`. A write is a conditional update `WHERE id = ? AND version = ?` that increments the version;
// zero rows updated means someone else saved first → 409 CONFLICT, reason `stale_version`, details.currentVersion.
//
// Usage inside a transaction (the throw rolls back every other write of the transaction):
//   await versionedUpdate({
//     what: "company profile",
//     expected: body.version,
//     update: () => tx.supplierCompany.updateMany({ where: { id, version: body.version }, data: { ...data, ...bumpVersion } }),
//     current: async () => (await tx.supplierCompany.findUnique({ where: { id }, select: { version: true } }))?.version ?? null,
//   });
import { type ApiError, conflict, notFound } from "./http/errors";

/** Prisma `data` fragment that increments the version column. */
export const bumpVersion = { version: { increment: 1 } } as const;

/** The 409 body for a stale version (shared by every ADR-005 endpoint). */
export function staleVersion(currentVersion: number, what = "record"): ApiError {
  return conflict(
    "stale_version",
    `This ${what} was updated by someone else. Reload to see the changes.`,
    { currentVersion },
  );
}

/** Compares a version the client sent with the stored one before any write (cheap early check). */
export function assertVersion(expected: number, currentVersion: number, what?: string): void {
  if (expected !== currentVersion) throw staleVersion(currentVersion, what);
}

export interface VersionedUpdate {
  /** Human name used in the error message, e.g. "company profile". */
  what?: string;
  /** Version the client read. */
  expected: number;
  /** Conditional update; must filter on `version: expected` and increment it (bumpVersion). */
  update: () => Promise<{ count: number }>;
  /** Reads the stored version after a miss; null when the row is gone. */
  current: () => Promise<number | null>;
}

/**
 * Runs the conditional update. Returns the new version (expected + 1). Zero rows → 409 `stale_version` with the
 * stored version, or 404 when the row no longer exists.
 */
export async function versionedUpdate(u: VersionedUpdate): Promise<number> {
  const r = await u.update();
  if (r.count === 1) return u.expected + 1;
  const current = await u.current();
  if (current === null) throw notFound(u.what ? capitalise(u.what) : "Resource");
  throw staleVersion(current, u.what);
}

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
