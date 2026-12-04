// Finance fixtures for the T5-09 API tests (PAY / STL / INV / SFIN / FX): fictional companies, orders and payment
// tracking rows created directly, the way earlier milestones leave them (delivery confirmation sets
// `clearance_eligible_at`), plus signed-in staff and party members. @example.test addresses only.
import { randomInt, randomUUID } from "node:crypto";
import type { OrderStatus, PaymentStatus, StaffRole } from "@tenzen/shared";
import { Jar, call, createUser, db, freshIp, signIn, uniqueEmail } from "./_helpers";
import { buyerMemberOf, makeBuyerCompany } from "./_buyer";
import { sha256 } from "./_supplier";
import { staffWith2fa } from "./_staff";

export const DAY = 86_400_000;
export const token = () => Array.from({ length: 10 }, () => String.fromCharCode(97 + randomInt(26))).join("");
export type Member = { id: string; email: string; jar: Jar };

export async function supplierCo(tag = token()) {
  return db.supplierCompany.create({
    data: {
      id: randomUUID(),
      legalName: `Fin ${tag} Ltd (fictional)`,
      slug: `fin-${tag}`,
      companyType: "manufacturer",
      status: "active",
      verificationLevel: "verified",
    },
  });
}

export async function supplierMember(companyId: string, role: "owner" | "manager" | "finance" | "sales" | "logistics" | "viewer"): Promise<Member> {
  const user = await createUser({ email: uniqueEmail(`fin-s-${role}`), name: `Supplier ${role}` });
  await db.membership.create({ data: { id: randomUUID(), userId: user.id, companyKind: "supplier", supplierCompanyId: companyId, role } });
  const { jar } = await signIn(user.email, undefined, new Jar(freshIp()));
  return { id: user.id, email: user.email, jar };
}

export async function bankAccount(supplierId: string, last4 = "4417") {
  return db.supplierBankAccount.create({
    data: {
      supplierId,
      bankName: "Fictional Bank",
      accountNameEnc: Buffer.from("x"),
      accountNumberEnc: Buffer.from("y"),
      last4,
      isPrimary: true,
    },
  });
}

export interface World {
  buyerA: { id: string; publicId: string };
  buyerB: { id: string; publicId: string };
  aOwner: Member;
  aViewer: Member;
  bOwner: Member;
  s1: { id: string; publicId: string };
  s2: { id: string; publicId: string };
  sup: Record<"owner" | "manager" | "finance" | "sales" | "logistics" | "viewer", Member>;
  s2Owner: Member;
  s2Finance: Member;
  staff: Record<StaffRole, Member>;
  finance2: Member;
}

export async function makeWorld(): Promise<World> {
  const buyerA = await makeBuyerCompany(token());
  const buyerB = await makeBuyerCompany(token());
  const aOwner = await buyerMemberOf(buyerA.id, "owner", `fin-a-own-${token().slice(0, 4)}`);
  const aViewer = await buyerMemberOf(buyerA.id, "viewer", `fin-a-view-${token().slice(0, 4)}`);
  const bOwner = await buyerMemberOf(buyerB.id, "owner", `fin-b-own-${token().slice(0, 4)}`);
  const s1 = await supplierCo();
  const s2 = await supplierCo();
  const sup = {} as World["sup"];
  for (const role of ["owner", "manager", "finance", "sales", "logistics", "viewer"] as const) sup[role] = await supplierMember(s1.id, role);
  const s2Owner = await supplierMember(s2.id, "owner");
  const s2Finance = await supplierMember(s2.id, "finance");
  const staff = {} as World["staff"];
  for (const role of ["super_admin", "verification", "moderator", "operations", "finance", "disputes", "support"] as const)
    staff[role] = await staffWith2fa([role], `fin-${role}-${token().slice(0, 4)}`);
  const finance2 = await staffWith2fa(["finance"], `fin-fin2-${token().slice(0, 4)}`);
  return {
    buyerA: { id: buyerA.id, publicId: buyerA.publicId },
    buyerB: { id: buyerB.id, publicId: buyerB.publicId },
    aOwner,
    aViewer,
    bOwner,
    s1: { id: s1.id, publicId: s1.publicId },
    s2: { id: s2.id, publicId: s2.publicId },
    sup,
    s2Owner,
    s2Finance,
    staff,
    finance2,
  };
}

const AFTER_DELIVERY: OrderStatus[] = ["delivered", "payment_cleared", "completed"];

export async function makeOrder(
  w: World,
  status: OrderStatus,
  o: { supplier?: string; buyer?: string; hasOpenDispute?: boolean; currency?: string; total?: bigint; fxRateToUsd?: string } = {},
) {
  const total = o.total ?? 1_050_000n;
  return db.order.create({
    data: {
      id: randomUUID(),
      buyerCompanyId: o.buyer ?? w.buyerA.id,
      supplierId: o.supplier ?? w.s1.id,
      createdById: w.aOwner.id,
      status,
      subtotalMinor: total,
      shippingCostMinor: 0n,
      totalMinor: total,
      currency: o.currency ?? "USD",
      fxRateToUsd: o.fxRateToUsd ?? "1",
      submittedAt: new Date(),
      acceptedAt: status === "draft" ? null : new Date(Date.now() - 10 * DAY),
      deliveredAt: AFTER_DELIVERY.includes(status) ? new Date(Date.now() - 5 * DAY) : null,
      deliveryConfirmedAt: AFTER_DELIVERY.includes(status) ? new Date(Date.now() - 4 * DAY) : null,
      cancelledAt: status === "cancelled" ? new Date(Date.now() - DAY) : null,
      cancelReason: status === "cancelled" ? "Fictional cancellation" : null,
      hasOpenDispute: o.hasOpenDispute ?? false,
    },
  });
}

export async function makePayment(
  orderId: string,
  status: PaymentStatus,
  o: {
    eligibleAt?: Date | null;
    receivedAt?: Date | null;
    received?: bigint;
    amount?: bigint;
    currency?: string;
    clearedAt?: Date | null;
    hold?: { source: "finance" | "dispute"; from: "received" | "pending_clearance"; reason?: string };
  } = {},
) {
  const amount = o.amount ?? 1_050_000n;
  return db.payment.create({
    data: {
      id: randomUUID(),
      orderId,
      amountMinor: amount,
      receivedAmountMinor: o.received ?? (o.receivedAt ? amount : 0n),
      currency: o.currency ?? "USD",
      status,
      clearanceEligibleAt: o.eligibleAt === undefined ? new Date(Date.now() - DAY) : o.eligibleAt,
      receivedAt: o.receivedAt ?? null,
      clearedAt: o.clearedAt ?? (status === "cleared" || status === "settled" ? new Date(Date.now() - DAY) : null),
      ...(o.hold
        ? {
            onHoldFromStatus: o.hold.from,
            holdSource: o.hold.source,
            holdReason: o.hold.source === "finance" ? (o.hold.reason ?? "Bank reference mismatch (fictional)") : null,
            heldAt: new Date(),
          }
        : {}),
    },
  });
}

/** An order + payment ready for clearance (Delivered, Pending Clearance, eligible since yesterday). */
export async function eligiblePayment(w: World, o: { supplier?: string; amount?: bigint; currency?: string; eligibleAt?: Date } = {}) {
  const order = await makeOrder(w, "delivered", { supplier: o.supplier, currency: o.currency, total: o.amount });
  const payment = await makePayment(order.id, "pending_clearance", { amount: o.amount, currency: o.currency, eligibleAt: o.eligibleAt });
  return { order, payment };
}

/** An order + Cleared payment ready for a settlement. */
export async function clearedPayment(w: World, o: { supplier?: string; amount?: bigint; currency?: string; fxRateToUsd?: string } = {}) {
  const order = await makeOrder(w, "completed", { supplier: o.supplier, currency: o.currency, total: o.amount, fxRateToUsd: o.fxRateToUsd });
  const payment = await makePayment(order.id, "cleared", { amount: o.amount, currency: o.currency, receivedAt: new Date(Date.now() - 6 * DAY) });
  return { order, payment };
}

export async function resolvedDispute(w: World, orderId: string, o: { decision?: "full_refund" | "partial_refund" | "claim_rejected"; refund?: bigint; status?: "resolved" | "closed" } = {}) {
  const decision = o.decision ?? "partial_refund";
  return db.dispute.create({
    data: {
      orderId,
      openedById: w.aOwner.id,
      openedByKind: "buyer",
      category: "damaged",
      description: "Cartons crushed on arrival (fictional).",
      status: o.status ?? "resolved",
      decision,
      refundAmountMinor: decision === "claim_rejected" ? null : (o.refund ?? 200_000n),
      resolutionNotes: "Partial refund agreed (fictional).",
      resolvedAt: new Date(Date.now() - DAY),
      closedAt: o.status === "closed" ? new Date() : null,
    },
  });
}

/** A ready `invoice_document` PDF upload owned by `ownerId` (as UPL-02 leaves it). */
export async function invoiceUpload(ownerId: string, o: { mime?: string; purpose?: string } = {}) {
  const id = randomUUID();
  return db.fileObject.create({
    data: {
      id,
      storageKey: `private/${o.purpose ?? "invoice_document"}/${id}.pdf`,
      driver: "local",
      visibility: "private",
      mime: o.mime ?? "application/pdf",
      sizeBytes: 4096,
      sha256: sha256(id),
      originalName: "PI-2026-001.pdf",
      purpose: o.purpose ?? "invoice_document",
      status: "ready",
      ownerId,
    },
  });
}

/** A custom role with the given staff keys assigned to a fresh Operations user (signed in afterwards). */
export async function customRoleUser(w: World, keys: string[]): Promise<Member> {
  const role = await db.customRole.create({
    data: { name: `Fin custom ${token()}`, createdById: w.staff.super_admin.id, permissions: { create: keys.map((permissionKey) => ({ permissionKey })) } },
  });
  const u = await createUser({ email: uniqueEmail("fin-custom"), name: "Custom finance viewer", staffRoles: ["operations"] });
  await db.customRoleAssignment.create({ data: { userId: u.id, customRoleId: role.id, grantedById: w.staff.super_admin.id } });
  const { jar } = await signIn(u.email, undefined, new Jar(freshIp()));
  await db.user.update({ where: { id: u.id }, data: { twoFactorEnabled: true } });
  await db.session.updateMany({ where: { userId: u.id }, data: { twoFactorVerified: true } });
  return { id: u.id, email: u.email, jar };
}

export async function setFlag(key: string, enabled: boolean): Promise<void> {
  await db.featureFlag.upsert({ where: { key }, create: { id: randomUUID(), key, enabled }, update: { enabled } });
}

type Handler = Parameters<typeof call>[0];
/** POST/PUT helper with a fresh Idempotency-Key unless `key` is null. */
export function send(handler: Handler, jar: Jar, path: string, params: Record<string, string>, body: unknown, o: { method?: string; key?: string | null } = {}) {
  const headers: Record<string, string> = o.key === null ? {} : { "idempotency-key": o.key ?? `k-${randomUUID()}` };
  return call(handler, path, { method: o.method ?? "POST", jar, params, body, headers });
}
export const get = (handler: Handler, jar: Jar, path: string, params: Record<string, string> = {}) => call(handler, path, { jar, params });

export const auditOf = async (entityId: string) =>
  (await db.auditLog.findMany({ where: { entityId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })).map((a) => a.action);
