// Fixtures for the M4 order and shipment operations journeys (WF-068, WF-069, WF-070, WF-091, WF-098; T4-33..T4-35).
// Every order belongs to a new fictional buyer company and supplier whose names carry a 16-letter token, so a search
// for the token returns only the test's own rows and the five viewport projects never share or race on records.
// Rows are written straight into the run's throwaway database (like tests/api/admin-orders.api.test.ts); remote runs
// skip the specs that use them (NEEDS_STAFF_FIXTURE from ../remote.ts).
import { randomInt, randomUUID } from "node:crypto";
import type { OrderStatus, PaymentStatus, ShipmentStatus } from "@tenzen/shared";
import { createUser } from "../auth/helpers";
import { db, makeSupplier } from "./fixtures";

const DAY = 86_400_000;

/** 16 random lower-case letters: a word no seed row contains. */
export const token = () =>
  Array.from({ length: 16 }, () => String.fromCharCode(97 + randomInt(26))).join("");

export interface Parties {
  tok: string;
  buyerCompanyId: string;
  buyerName: string;
  buyerUserId: string;
  supplierId: string;
  supplierName: string;
}

/** A fictional buyer company (with an owner) and a Verified, active supplier, both named after `tok`. */
export async function parties(tok = token()): Promise<Parties> {
  const u = await createUser({ tag: `ops-${tok.slice(0, 8)}`, name: "Lena Fischer (fictional)" });
  const buyerName = `Hamburg ${tok} Home GmbH (fictional)`;
  const company = await db.buyerCompany.create({
    data: {
      id: randomUUID(),
      name: buyerName,
      businessType: "importer",
      country: "DE",
      city: "Hamburg",
    },
  });
  await db.membership.create({
    data: {
      id: randomUUID(),
      userId: u.id,
      companyKind: "buyer",
      buyerCompanyId: company.id,
      role: "owner",
    },
  });
  const supplierName = `Rupsha ${tok} Jute Mills Ltd (fictional)`;
  const s = await makeSupplier({ name: supplierName });
  return {
    tok,
    buyerCompanyId: company.id,
    buyerName,
    buyerUserId: u.id,
    supplierId: s.id,
    supplierName,
  };
}

export interface OrderOver {
  onHoldFromStatus?: OrderStatus;
  hasOpenDispute?: boolean;
  acceptanceDeadline?: Date;
  totalMinor?: bigint;
  createdAt?: Date;
}

/** An order in `status` with one line (2,000 jute bags at $1.20 + $100 shipping = $2,500.00). */
export async function makeOrder(p: Parties, status: OrderStatus, over: OrderOver = {}) {
  const at = new Date();
  const delivered =
    status === "delivered" || (status === "on_hold" && over.onHoldFromStatus === "delivered");
  const past = (s: OrderStatus[]) => !s.includes(status);
  const total = over.totalMinor ?? 250_000n;
  return db.order.create({
    data: {
      id: randomUUID(),
      buyerCompanyId: p.buyerCompanyId,
      supplierId: p.supplierId,
      createdById: p.buyerUserId,
      placedByUserId: status === "draft" ? null : p.buyerUserId,
      status,
      subtotalMinor: total - 10_000n,
      shippingCostMinor: 10_000n,
      totalMinor: total,
      currency: "USD",
      fxRateToUsd: "1",
      incoterm: "FOB",
      paymentTerms: "T/T 30/70",
      hasOpenDispute: over.hasOpenDispute ?? false,
      createdAt: over.createdAt ?? at,
      submittedAt: status === "draft" ? null : (over.createdAt ?? at),
      acceptanceDeadline:
        over.acceptanceDeadline ?? (status === "draft" ? null : new Date(at.getTime() + 5 * DAY)),
      acceptedAt: past(["draft", "pending_supplier_acceptance", "cancelled", "rejected"])
        ? at
        : null,
      onHoldFromStatus: status === "on_hold" ? (over.onHoldFromStatus ?? "processing") : null,
      onHoldAt: status === "on_hold" ? at : null,
      onHoldReason:
        status === "on_hold" ? "Waiting for the supplier's inspection report (fictional)" : null,
      deliveredAt: delivered ? at : null,
      autoConfirmDueAt: delivered ? new Date(at.getTime() + 7 * DAY) : null,
      items: {
        create: {
          position: 0,
          name: `Jute shopping bags ${p.tok} (fictional)`,
          quantity: 2000,
          unit: "pcs",
          unitPriceMinor: 120n,
          lineTotalMinor: total - 10_000n,
        },
      },
    },
  });
}

export interface ShipmentOver {
  tracking?: string | null;
  delayed?: boolean;
  delayReason?: string;
  eta?: string;
  newEta?: string;
}

/** A sea shipment CTG → HAM for the order. */
export async function makeShipment(orderId: string, status: ShipmentStatus, o: ShipmentOver = {}) {
  return db.shipment.create({
    data: {
      id: randomUUID(),
      orderId,
      method: "sea_fcl",
      status,
      carrier: "Maersk (fictional)",
      trackingNumber:
        o.tracking === undefined ? `MSKU${randomInt(1_000_000, 9_999_999)}` : o.tracking,
      origin: "Chattogram",
      destination: "Hamburg",
      eta: o.eta ? new Date(`${o.eta}T00:00:00Z`) : null,
      delayed: o.delayed ?? false,
      delayedAt: o.delayed ? new Date() : null,
      delayReason: o.delayed ? (o.delayReason ?? "port_congestion") : null,
      newEta: o.newEta ? new Date(`${o.newEta}T00:00:00Z`) : null,
    },
  });
}

/** The D1 payment tracking record (no money moves; D-24). */
export const makePayment = (orderId: string, status: PaymentStatus = "awaiting") =>
  db.payment.create({
    data: { id: randomUUID(), orderId, amountMinor: 250_000n, currency: "USD", status },
  });

/** `YYYY-MM-DD` `days` from today (UTC). */
export const isoDay = (days: number) =>
  new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
