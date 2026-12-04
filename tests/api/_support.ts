// Fixtures for the M5 support console API tests (T5-11): staff per role, buyer / supplier requesters, tickets written
// straight to the database with BR-TKT-02 due times, orders for related records, and the support route handlers.
import { randomUUID } from "node:crypto";
import type { StaffRole } from "@tenzen/shared";
import { slaDueDates, type TicketPriorityValue } from "../../apps/web/src/server/services/ticket-sla";
import { createBuyer, createSupplier, db } from "./_helpers";
import { staffWith2fa } from "./_staff";

export const ALL_STAFF: StaffRole[] = ["super_admin", "verification", "moderator", "operations", "finance", "disputes", "support"];

export type Staff = Awaited<ReturnType<typeof staffWith2fa>>;

/** One 2FA-verified staff session per role. */
export async function staffByRole(tag: string): Promise<Record<StaffRole, Staff>> {
  const out = {} as Record<StaffRole, Staff>;
  for (const r of ALL_STAFF) out[r] = await staffWith2fa([r], `${tag}-${r}`);
  return out;
}

export async function requesters(tag: string) {
  const buyer = await createBuyer(`${tag}-buyer`);
  const otherBuyer = await createBuyer(`${tag}-buyer2`);
  const supplier = await createSupplier(`${tag}-supplier`);
  return { buyer, otherBuyer, supplier };
}

export interface TicketOpts {
  requesterId: string;
  companyKind?: "buyer" | "supplier" | null;
  buyerCompanyId?: string | null;
  supplierCompanyId?: string | null;
  category?: string;
  priority?: TicketPriorityValue;
  status?: "open" | "assigned" | "pending" | "resolved" | "closed";
  assigneeId?: string | null;
  subject?: string;
  createdAt?: Date;
  resolvedAt?: Date | null;
  closedAt?: Date | null;
  slaPausedAt?: Date | null;
  firstRespondedAt?: Date | null;
  relatedOrderId?: string;
}

/** A ticket row (with an opening requester message) as RTKT-02 / TKT-03 would leave it, then put in `status`. */
export async function makeTicket(o: TicketOpts) {
  const createdAt = o.createdAt ?? new Date();
  const priority = o.priority ?? "medium";
  const status = o.status ?? "open";
  const t = await db.ticket.create({
    data: {
      requesterId: o.requesterId,
      companyKind: o.companyKind ?? null,
      buyerCompanyId: o.buyerCompanyId ?? null,
      supplierCompanyId: o.supplierCompanyId ?? null,
      channel: "web",
      category: o.category ?? "order",
      priority,
      status,
      assigneeId: o.assigneeId ?? null,
      subject: o.subject ?? `Support ticket ${randomUUID().slice(0, 8)} (fictional)`,
      description: "The consolidated shipment needs a new booking date (fictional).",
      ...slaDueDates(priority, createdAt),
      createdAt,
      ...(o.relatedOrderId ? { relatedType: "order", relatedId: o.relatedOrderId } : {}),
      ...(status === "resolved" || status === "closed"
        ? { resolvedAt: o.resolvedAt ?? createdAt, resolutionType: "answered" as const, resolutionSummary: "Explained the booking rules (fictional)." }
        : {}),
      ...(status === "closed" ? { closedAt: o.closedAt ?? createdAt } : {}),
      ...(status === "pending" ? { slaPausedAt: o.slaPausedAt ?? createdAt } : {}),
      ...(o.firstRespondedAt ? { firstRespondedAt: o.firstRespondedAt } : {}),
    },
  });
  await db.ticketMessage.create({ data: { ticketId: t.id, senderId: o.requesterId, body: "Opening message (fictional).", createdAt } });
  return t;
}

/** A minimal order of a buyer company and a supplier company (related-record tests). */
export async function makeOrder(buyerCompanyId: string, supplierId: string, createdById: string) {
  return db.order.create({
    data: { id: randomUUID(), buyerCompanyId, supplierId, createdById, status: "processing", subtotalMinor: 1_000_000n, shippingCostMinor: 50_000n, totalMinor: 1_050_000n, currency: "USD" },
  });
}

/** A completed `ticket_attachment` upload of `ownerId`. */
export async function ticketUpload(ownerId: string) {
  const id = randomUUID();
  return db.fileObject.create({
    data: {
      id,
      storageKey: `private/ticket_attachment/${id}.pdf`,
      driver: "local",
      visibility: "private",
      mime: "application/pdf",
      sizeBytes: 1024,
      sha256: id.replace(/-/g, "").padEnd(64, "0"),
      originalName: "booking.pdf",
      purpose: "ticket_attachment",
      status: "ready",
      ownerId,
    },
  });
}

export const auditOf = async (entityId: string) =>
  (await db.auditLog.findMany({ where: { entityId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })).map((a) => a.action);
