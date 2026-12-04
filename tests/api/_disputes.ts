// Fixtures for the T5-10 dispute API tests (DSP-01…10, ADSP-01…13, CRON-08): two buyer companies, two suppliers with
// every role the dispute keys distinguish, staff of every console role, orders with payment tracking rows and
// `dispute_evidence` uploads. Fictional data only (@example.test addresses).
import { randomInt, randomUUID } from "node:crypto";
import type { BuyerRole, OrderStatus, PaymentStatus, StaffRole } from "@tenzen/shared";
import { Jar, createUser, db, freshIp, signIn, uniqueEmail } from "./_helpers";
import { buyerMemberOf, makeBuyerCompany } from "./_buyer";
import { staffWith2fa } from "./_staff";

export const DAY = 86_400_000;
export const token = () => Array.from({ length: 10 }, () => String.fromCharCode(97 + randomInt(26))).join("");
export type Member = { id: string; email: string; jar: Jar };

type SupplierRole = "owner" | "manager" | "sales" | "logistics" | "finance" | "viewer";

async function supplierCompany(tag: string) {
  return db.supplierCompany.create({
    data: {
      id: randomUUID(),
      legalName: `Dispute ${tag} Ltd (fictional)`,
      slug: `dsp-${tag}-${randomUUID().slice(0, 6)}`,
      companyType: "manufacturer",
      status: "active",
      verificationLevel: "verified",
    },
  });
}

export async function supplierMemberOf(companyId: string, role: SupplierRole, tag: string): Promise<Member> {
  const user = await createUser({ email: uniqueEmail(`dsp-s-${role}-${tag}`), name: `Supplier ${role} ${tag}` });
  await db.membership.create({ data: { id: randomUUID(), userId: user.id, companyKind: "supplier", supplierCompanyId: companyId, role } });
  const { jar } = await signIn(user.email, undefined, new Jar(freshIp()));
  return { id: user.id, email: user.email, jar };
}

export async function makeWorld() {
  const tag = token();
  const buyerA = await makeBuyerCompany(`dA${tag}`);
  const buyerB = await makeBuyerCompany(`dB${tag}`);
  const buyer = {} as Record<BuyerRole, Member>;
  for (const role of ["owner", "manager", "viewer"] as const) buyer[role] = await buyerMemberOf(buyerA.id, role, `dsp-${role}-${tag.slice(0, 4)}`);
  const otherBuyer = await buyerMemberOf(buyerB.id, "owner", `dsp-other-${tag.slice(0, 4)}`);
  const supplierA = await supplierCompany(`a${tag}`);
  const supplierB = await supplierCompany(`b${tag}`);
  const sup = {} as Record<SupplierRole, Member>;
  for (const role of ["owner", "manager", "sales", "logistics", "finance", "viewer"] as const) sup[role] = await supplierMemberOf(supplierA.id, role, tag.slice(0, 4));
  const otherSupplier = await supplierMemberOf(supplierB.id, "owner", `o${tag.slice(0, 4)}`);
  const staff = {} as Record<StaffRole, Member>;
  for (const role of ["super_admin", "operations", "finance", "disputes", "support", "moderator", "verification"] as const) {
    staff[role] = await staffWith2fa([role], `dsp-${role}-${tag.slice(0, 4)}`);
  }
  const disputes2 = await staffWith2fa(["disputes"], `dsp-disputes2-${tag.slice(0, 4)}`);
  return { tag, buyerA, buyerB, buyer, otherBuyer, supplierA, supplierB, sup, otherSupplier, staff, disputes2 };
}
export type World = Awaited<ReturnType<typeof makeWorld>>;

/** An order of buyer A with supplier A (or `o.supplier`) in `status`, total 1,050,000 minor units. */
export async function makeOrder(w: World, status: OrderStatus, o: { supplier?: string; buyer?: string; currency?: string } = {}) {
  const delivered = ["delivered", "payment_cleared", "completed"].includes(status);
  return db.order.create({
    data: {
      id: randomUUID(),
      buyerCompanyId: o.buyer ?? w.buyerA.id,
      supplierId: o.supplier ?? w.supplierA.id,
      createdById: w.buyer.owner.id,
      placedByUserId: w.buyer.owner.id,
      status,
      subtotalMinor: 1_000_000n,
      shippingCostMinor: 50_000n,
      totalMinor: 1_050_000n,
      currency: o.currency ?? "USD",
      submittedAt: new Date(),
      deliveredAt: delivered ? new Date(Date.now() - 2 * DAY) : null,
      deliveryConfirmedAt: delivered ? new Date(Date.now() - DAY) : null,
      ...(status === "rejected" ? { rejectedAt: new Date(), rejectReason: "Capacity full (fictional)" } : {}),
    },
  });
}

export async function makePayment(orderId: string, status: PaymentStatus, o: { amount?: bigint; holdSource?: "finance" | "dispute"; heldById?: string } = {}) {
  const held = status === "on_hold";
  return db.payment.create({
    data: {
      id: randomUUID(),
      orderId,
      amountMinor: o.amount ?? 1_050_000n,
      currency: "USD",
      status,
      clearanceEligibleAt: new Date(Date.now() + 2 * DAY),
      receivedAt: new Date(Date.now() - DAY),
      ...(held
        ? { onHoldFromStatus: "pending_clearance", holdSource: o.holdSource ?? "finance", holdReason: "Bank reference check (fictional)", heldById: o.heldById ?? null, heldAt: new Date() }
        : {}),
    },
  });
}

/** A `dispute_evidence` upload of `ownerId` (UPL-01/02 already ran: `ready`, not attached). */
export async function evidenceUpload(ownerId: string, o: { status?: string; purpose?: string; company?: { kind: "buyer" | "supplier"; id: string } } = {}) {
  const id = randomUUID();
  return db.fileObject.create({
    data: {
      id,
      storageKey: `private/dispute_evidence/${id}.pdf`,
      driver: "local",
      visibility: "private",
      mime: "application/pdf",
      sizeBytes: 4096,
      sha256: id.replace(/-/g, "").padEnd(64, "0"),
      originalName: "carton-photos.pdf",
      purpose: o.purpose ?? "dispute_evidence",
      status: o.status ?? "ready",
      ownerId,
      companyKind: o.company?.kind ?? null,
      companyId: o.company?.id ?? null,
    },
  });
}

export const disputeRow = (publicId: string) => db.dispute.findUniqueOrThrow({ where: { publicId } });
export const auditOf = async (entityId: string) =>
  (await db.auditLog.findMany({ where: { entityId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })).map((a) => a.action);
export const noticesOf = (disputePublicId: string, userId?: string) =>
  db.notification.findMany({ where: { ...(userId ? { userId } : {}), data: { path: ["disputeId"], equals: disputePublicId } } });
