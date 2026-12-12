// Fixtures for the T1-10..12 API tests (verification, console, admin suppliers, CRON-01). Real database, real
// Better Auth sessions, fictional @example.test data only.
import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import type { FlagKey, StaffRole } from "@tenzen/shared";
import { resetFlagCache } from "../../apps/web/src/server/flags";
import { Jar, authCall, createUser, db, freshIp, json, signIn, totpFromUri, uniqueEmail } from "./_helpers";
import { sha256 } from "./_supplier";

/** A staff member with TOTP enrolled and verified in this session (STAFF_GLOBAL satisfied). */
export async function staff(role: StaffRole, name = `Staff ${role}`) {
  const u = await createUser({ email: uniqueEmail(`st-${role}`), name, staffRoles: [role] });
  const { jar } = await signIn(u.email, undefined, new Jar(freshIp()));
  const { totpURI } = await json(await authCall("/two-factor/enable", { jar, body: { password: u.password } }));
  expect((await authCall("/two-factor/verify-totp", { jar, body: { code: totpFromUri(totpURI) } })).status).toBe(200);
  return { ...u, jar };
}

/** A staff member signed in with the password only (no 2FA in this session): every staff endpoint is 403. */
export async function staffWithout2fa(role: StaffRole) {
  const u = await createUser({ email: uniqueEmail(`st-no2fa-${role}`), staffRoles: [role] });
  const { jar } = await signIn(u.email, undefined, new Jar(freshIp()));
  return { ...u, jar };
}

/** Turns a flag on/off for `fn`, then restores it (feature_flags row + cache). */
export async function withFlag(key: FlagKey, enabled: boolean, fn: () => Promise<void>) {
  const before = await db.featureFlag.findUnique({ where: { key } });
  await db.featureFlag.upsert({ where: { key }, create: { id: randomUUID(), key, enabled }, update: { enabled } });
  resetFlagCache();
  try {
    await fn();
  } finally {
    if (before) await db.featureFlag.update({ where: { key }, data: { enabled: before.enabled } });
    else await db.featureFlag.delete({ where: { key } });
    resetFlagCache();
  }
}

/** A completed `verification_document` upload (PDF) owned by `ownerId` in company `companyId`. */
export async function pdfUpload(ownerId: string, companyId: string) {
  const id = randomUUID();
  return db.fileObject.create({
    data: {
      id,
      storageKey: `private/verification_document/${id}.pdf`,
      driver: "local",
      visibility: "private",
      mime: "application/pdf",
      sizeBytes: 2048,
      sha256: sha256(id),
      originalName: `doc-${id.slice(0, 6)}.pdf`,
      purpose: "verification_document",
      status: "ready",
      ownerId,
      companyKind: "supplier",
      companyId,
    },
  });
}

/** A document row as the console leaves it (default: approved), with its upload attached. */
export async function makeDoc(
  supplierId: string,
  kind: string,
  over: { status?: string; expiresAt?: Date | null; caseId?: string | null; ownerUserId?: string } = {},
) {
  const owner = over.ownerUserId ?? (await createUser({ email: uniqueEmail("doc-owner") })).id;
  const f = await pdfUpload(owner, supplierId);
  const id = randomUUID();
  const d = await db.document.create({
    data: {
      id,
      ownerType: "supplier_company",
      ownerId: supplierId,
      verificationCaseId: over.caseId ?? null,
      kind: kind as never,
      fileObjectId: f.id,
      fileName: f.originalName,
      sizeBytes: f.sizeBytes,
      status: (over.status ?? "approved") as never,
      expiresAt: over.expiresAt === undefined ? null : over.expiresAt,
    },
  });
  await db.fileObject.update({ where: { id: f.id }, data: { attachedType: "Document", attachedId: id, status: "attached" } });
  return d;
}

/**
 * `count` factory photos (factory_evidence documents with an image file, pending review): the SONB-04 minimum of
 * 4 while FF_PRODUCT_LIFECYCLE_EXT is on (B-39, BR-PRD-14, approved D-31).
 */
export async function factoryPhotos(supplierId: string, ownerUserId: string, count = 4) {
  for (let i = 0; i < count; i++) {
    const d = await makeDoc(supplierId, "factory_evidence", { status: "pending_review", ownerUserId });
    await db.fileObject.update({ where: { id: d.fileObjectId! }, data: { mime: "image/jpeg" } });
  }
}

/** Approved documents for every kind the `verified` level needs (BR-VER-03). */
export async function approveVerifiedSet(supplierId: string, caseId?: string) {
  for (const kind of ["trade_license", "tin_bin", "ownership", "factory_evidence"]) await makeDoc(supplierId, kind, { caseId });
}

export const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
