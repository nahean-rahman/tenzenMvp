// Supplier fixtures for the M1 API tests (fictional data, @example.test addresses only).
import { createHash, randomUUID } from "node:crypto";
import type { MembershipRole } from "@tenzen/shared";
import { Jar, createUser, db, freshIp, signIn, uniqueEmail } from "./_helpers";

export async function makeCategory(over: { status?: "active" | "archived"; visibility?: "public" | "hidden"; parentId?: string } = {}) {
  const slug = `cat-${randomUUID().slice(0, 8)}`;
  return db.category.create({
    data: {
      id: randomUUID(),
      name: `Category ${slug}`,
      slug,
      status: over.status ?? "active",
      visibility: over.visibility ?? "public",
      parentId: over.parentId ?? null,
      archivedAt: over.status === "archived" ? new Date() : null,
    },
  });
}

/** A supplier company that finished registration, with a verification case. */
export async function makeSupplierCompany(over: {
  caseStatus?: "not_started" | "submitted" | "in_review" | "approved" | "rejected";
  onboardingCompletedAt?: Date | null;
  onboardingStep?: number;
  verificationLevel?: "unverified" | "verified";
} = {}) {
  const tag = randomUUID().slice(0, 8);
  const company = await db.supplierCompany.create({
    data: {
      id: randomUUID(),
      legalName: `Test Supplier ${tag} Ltd (fictional)`,
      slug: `test-supplier-${tag}`,
      companyType: "manufacturer",
      status: over.verificationLevel === "verified" ? "active" : "pending",
      verificationLevel: over.verificationLevel ?? "unverified",
      division: "Dhaka",
      district: "Gazipur",
      onboardingStep: over.onboardingStep ?? 3,
      onboardingCompletedAt: over.onboardingCompletedAt === undefined ? new Date() : over.onboardingCompletedAt,
    },
  });
  const vcase = await db.verificationCase.create({
    data: { id: randomUUID(), supplierId: company.id, levelRequested: "verified", status: over.caseStatus ?? "not_started" },
  });
  return { company, vcase };
}

/** A signed-in member of `companyId` with `role`. */
export async function memberOf(companyId: string, role: MembershipRole, tag: string = role) {
  const user = await createUser({ email: uniqueEmail(`sup-${tag}`), name: `Member ${tag}` });
  const membership = await db.membership.create({
    data: { id: randomUUID(), userId: user.id, companyKind: "supplier", supplierCompanyId: companyId, role },
  });
  const { jar } = await signIn(user.email, undefined, new Jar(freshIp()));
  return { ...user, membership, jar };
}

export const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

/** A pending invitation row with a known raw token. */
export async function makeInvite(over: {
  supplierCompanyId?: string;
  staffRole?: "verification" | "support";
  /** Staff invites: every invited role (defaults to [staffRole]); the first must equal staffRole. */
  staffRoles?: ("verification" | "support" | "moderator" | "finance")[];
  email?: string;
  role?: MembershipRole;
  invitedById: string;
  expiresAt?: Date;
  status?: "pending" | "revoked" | "accepted";
}) {
  const token = `tok_${randomUUID()}_${randomUUID()}`;
  const row = await db.teamInvite.create({
    data: {
      id: randomUUID(),
      ...(over.staffRole
        ? { companyKind: null, staffRole: over.staffRole, staffRoles: over.staffRoles ?? [over.staffRole] }
        : { companyKind: "supplier", supplierCompanyId: over.supplierCompanyId!, role: over.role ?? "sales" }),
      email: (over.email ?? uniqueEmail("invitee")).toLowerCase(),
      tokenHash: sha256(token),
      status: over.status ?? "pending",
      revokedAt: over.status === "revoked" ? new Date() : null,
      acceptedAt: over.status === "accepted" ? new Date() : null,
      invitedById: over.invitedById,
      expiresAt: over.expiresAt ?? new Date(Date.now() + 7 * 86_400_000),
    },
  });
  return { token, row };
}

/** A completed upload owned by `ownerId` (as UPL-02 leaves it). */
export async function makeUpload(ownerId: string, purpose: string, companyId?: string) {
  const id = randomUUID();
  return db.fileObject.create({
    data: {
      id,
      storageKey: `public/${purpose}/${id}.png`,
      driver: "local",
      visibility: purpose === "certification" ? "private" : "public",
      mime: purpose === "company_catalog" ? "application/pdf" : "image/png",
      sizeBytes: 1000,
      sha256: sha256(id),
      originalName: "file.png",
      purpose,
      status: "ready",
      ownerId,
      companyKind: companyId ? "supplier" : null,
      companyId: companyId ?? null,
    },
  });
}
