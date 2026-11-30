// Buyer fixtures for the M2 account, team and ticket API tests (fictional data, @example.test addresses only).
import { randomUUID } from "node:crypto";
import type { BuyerRole } from "@tenzen/shared";
import { Jar, createUser, db, freshIp, signIn, uniqueEmail } from "./_helpers";
import { sha256 } from "./_supplier";

/** A buyer company with the onboarding fields filled in (ONB-01 shape). */
export async function makeBuyerCompany(tag = randomUUID().slice(0, 8)) {
  return db.buyerCompany.create({
    data: {
      id: randomUUID(),
      name: `Buyer ${tag} GmbH (fictional)`,
      businessType: "importer",
      country: "DE",
      city: "Hamburg",
      contactName: "Lena Fictional",
      contactPhone: "+4940123456",
      contactEmail: `contact.${tag}@example.test`,
      targetMarkets: ["EU"],
    },
  });
}

/** A signed-in member of buyer company `companyId` with `role`. */
export async function buyerMemberOf(companyId: string, role: BuyerRole, tag: string = role) {
  const user = await createUser({ email: uniqueEmail(`buy-${tag}`), name: `Buyer ${tag}` });
  const membership = await db.membership.create({
    data: { id: randomUUID(), userId: user.id, companyKind: "buyer", buyerCompanyId: companyId, role },
  });
  const { jar } = await signIn(user.email, undefined, new Jar(freshIp()));
  return { ...user, membership, jar };
}

/** A buyer company with an Owner, a Manager and a Viewer, all signed in. */
export async function buyerTeam() {
  const company = await makeBuyerCompany();
  const [owner, manager, viewer] = await Promise.all([
    buyerMemberOf(company.id, "owner"),
    buyerMemberOf(company.id, "manager"),
    buyerMemberOf(company.id, "viewer"),
  ]);
  return { company, owner, manager, viewer };
}

/** A pending buyer invitation with a known raw token. */
export async function makeBuyerInvite(over: {
  buyerCompanyId: string;
  invitedById: string;
  email?: string;
  role?: "manager" | "viewer";
  expiresAt?: Date;
  status?: "pending" | "revoked" | "accepted";
}) {
  const token = `tok_${randomUUID()}_${randomUUID()}`;
  const row = await db.teamInvite.create({
    data: {
      id: randomUUID(),
      companyKind: "buyer",
      buyerCompanyId: over.buyerCompanyId,
      role: over.role ?? "viewer",
      email: (over.email ?? uniqueEmail("buyer-invitee")).toLowerCase(),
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

/** A completed (UPL-02 `ready`) ticket attachment owned by `ownerId`. */
export async function makeTicketUpload(ownerId: string, over: { purpose?: string; status?: string } = {}) {
  const id = randomUUID();
  return db.fileObject.create({
    data: {
      id,
      storageKey: `private/ticket_attachment/${id}.pdf`,
      driver: "local",
      visibility: "private",
      mime: "application/pdf",
      sizeBytes: 2048,
      sha256: sha256(id),
      originalName: "packing-list.pdf",
      purpose: over.purpose ?? "ticket_attachment",
      status: over.status ?? "ready",
      ownerId,
    },
  });
}
