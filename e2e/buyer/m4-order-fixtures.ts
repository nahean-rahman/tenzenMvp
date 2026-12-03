// Order fixtures for the buyer M4 screens (WF-025, WF-026, WF-095, WF-027; T4-25..T4-27). Every fixture is new and
// fictional in the run's throwaway database: a buyer company (owner, manager, viewer, one ship-to address), a Verified
// supplier with one approved product, and orders driven through the REAL API (ORD-01/02/03 as the buyer, SORD-03/06/09,
// SSHP-02/05/06 and SORD-08 as the supplier). Only "Completed" is written straight to the row: Payment Cleared →
// Completed is a Finance step (M5) with no M4 endpoint. Seed rows are only read.
import { randomUUID } from "node:crypto";
import { expect, type APIRequestContext } from "@playwright/test";
import { createUser, db } from "../auth/helpers";
import { apiSession, token, verifiedJuteSupplier } from "../journeys/m3-helpers";
import { PDF_BYTES } from "../supplier/helpers";

export { token };

const key = () => ({ "idempotency-key": randomUUID() });
const today = () => new Date().toISOString().slice(0, 10);
const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);

async function ok(res: Awaited<ReturnType<APIRequestContext["post"]>>, status = 200) {
  const text = await res.text();
  expect(res.status(), text).toBe(status);
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

/** A fresh buyer company with an owner, a manager and a viewer and one ship-to address. */
export async function buyerCompany(tag: string) {
  const owner = await createUser({ tag: `${tag}-own`, name: "Lena Fischer (fictional)", buyerCompany: true });
  const m = await db.membership.findFirstOrThrow({ where: { userId: owner.id, companyKind: "buyer" } });
  const companyId = m.buyerCompanyId!;
  const extra = async (role: "manager" | "viewer") => {
    const u = await createUser({ tag: `${tag}-${role.slice(0, 3)}`, name: `Buyer ${role} (fictional)` });
    await db.membership.create({
      data: { id: randomUUID(), userId: u.id, companyKind: "buyer", buyerCompanyId: companyId, role },
    });
    return u;
  };
  const manager = await extra("manager");
  const viewer = await extra("viewer");
  const address = await db.address.create({
    data: {
      buyerCompanyId: companyId,
      type: "ship_to",
      label: "Hamburg warehouse",
      line1: "Hafenstrasse 1 (fictional)",
      city: "Hamburg",
      postcode: "20457",
      country: "DE",
      contactName: "Lena Fischer (fictional)",
    },
  });
  return { owner, manager, viewer, companyId, addressId: address.id };
}
export type BuyerFixture = Awaited<ReturnType<typeof buyerCompany>>;

/** A Verified supplier with one approved, priced product (range 1.50–2.10 USD). */
export async function supplierWithProduct(tag: string) {
  const s = await verifiedJuteSupplier(tag, true);
  return { ...s, product: s.product! };
}
export type SupplierFixture = Awaited<ReturnType<typeof supplierWithProduct>>;

export type OrderStage = "draft" | "pending" | "accepted" | "ready" | "shipped" | "in_transit";

/**
 * Places an order for `quantity` of the supplier's product and drives it to `stage` through the real API. `tracking`
 * false leaves the shipment without a tracking number (BR-SHP-05 Missing tracking).
 */
export async function placeOrder(
  b: BuyerFixture,
  s: SupplierFixture,
  stage: OrderStage,
  opts: { quantity?: number; tracking?: boolean } = {},
) {
  const buyer = await apiSession(b.owner.email);
  let orderId: string;
  try {
    const created = await ok(
      await buyer.post("/api/v1/buyer/orders", {
        headers: key(),
        data: { supplierId: s.publicId, lines: [{ productId: s.product.publicId, quantity: opts.quantity ?? 600 }] },
      }),
      201,
    );
    const order = created.order as { id: string; version: number };
    orderId = order.id;
    const patched = await ok(
      await buyer.patch(`/api/v1/buyer/orders/${orderId}`, {
        headers: key(),
        data: { version: order.version, shipToAddressId: b.addressId, incoterm: "FOB", paymentTerms: "tt" },
      }),
    );
    if (stage === "draft") return { orderId, shipmentId: null as string | null };
    await ok(
      await buyer.post(`/api/v1/buyer/orders/${orderId}/submit`, {
        headers: key(),
        data: { version: patched.version },
      }),
    );
  } finally {
    await buyer.dispose();
  }
  if (stage === "pending") return { orderId, shipmentId: null as string | null };

  const sup = await apiSession(s.owner.email);
  try {
    await ok(await sup.post(`/api/v1/supplier/orders/${orderId}/accept`, { headers: key(), data: {} }));
    if (stage === "accepted") return { orderId, shipmentId: null as string | null };
    await ok(await sup.post(`/api/v1/supplier/orders/${orderId}/start-processing`, { headers: key(), data: {} }));
    await ok(await sup.post(`/api/v1/supplier/orders/${orderId}/mark-ready`, { headers: key(), data: {} }));
    const shp = await ok(
      await sup.post(`/api/v1/supplier/orders/${orderId}/shipments`, {
        headers: key(),
        data: {
          method: "sea_fcl",
          carrier: "Maersk",
          pickupDate: today(),
          origin: "Chattogram, BD",
          destination: "Hamburg, DE",
          ...(opts.tracking === false ? {} : { trackingNumber: `MAEU${Date.now().toString().slice(-8)}` }),
          eta: inDays(20),
        },
      }),
      201,
    );
    const shipmentId = shp.id as string;
    if (stage === "ready") return { orderId, shipmentId };
    // Events are recorded in order, each at the time it is posted (an event can't predate the latest one).
    const event = async (status: string, location: string) =>
      ok(
        await sup.post(`/api/v1/supplier/shipments/${shipmentId}/events`, {
          headers: key(),
          data: { status, location, occurredAt: new Date().toISOString() },
        }),
        201,
      );
    await event("picked_up", "Factory, Narsingdi (fictional)");
    await event("departed", "Chattogram port");
    if (stage === "shipped") return { orderId, shipmentId };
    await event("in_transit", "Transshipment, Colombo");
    return { orderId, shipmentId };
  } finally {
    await sup.dispose();
  }
}

/** SSHP-06 report delay (BR-SHP-03): reason, note and a new ETA. */
export async function reportDelay(s: SupplierFixture, shipmentId: string) {
  const sup = await apiSession(s.owner.email);
  try {
    await ok(
      await sup.post(`/api/v1/supplier/shipments/${shipmentId}/delay`, {
        headers: key(),
        data: { reason: "port_congestion", note: "Berth queue at Colombo (fictional).", newEta: inDays(30) },
      }),
    );
  } finally {
    await sup.dispose();
  }
}

/** SORD-08: the supplier uploads a PDF of `kind` (UPL-01 → local PUT → UPL-02, purpose `order_document`). */
export async function supplierDocument(s: SupplierFixture, orderId: string, kind: "pi" | "ci" | "packing_list", name: string) {
  const sup = await apiSession(s.owner.email);
  try {
    const intent = await ok(
      await sup.post("/api/v1/uploads", {
        data: { purpose: "order_document", fileName: name, contentType: "application/pdf", sizeBytes: PDF_BYTES.byteLength },
      }),
      201,
    );
    const put = await sup.put(intent.uploadUrl as string, {
      headers: { authorization: `Bearer ${intent.clientToken as string}`, "content-type": "application/pdf" },
      data: PDF_BYTES,
    });
    expect(put.status()).toBe(200);
    await ok(await sup.post(`/api/v1/uploads/${intent.uploadId as string}/complete`, { data: {} }));
    await ok(
      await sup.post(`/api/v1/supplier/orders/${orderId}/documents`, {
        headers: key(),
        data: { uploadId: intent.uploadId, kind },
      }),
      201,
    );
  } finally {
    await sup.dispose();
  }
}

/** The supplier posts on the order thread (SORD-12). */
export async function supplierMessage(s: SupplierFixture, orderId: string, body: string) {
  const sup = await apiSession(s.owner.email);
  try {
    await ok(await sup.post(`/api/v1/supplier/orders/${orderId}/messages`, { headers: key(), data: { body } }), 201);
  } finally {
    await sup.dispose();
  }
}

/**
 * Moves a Delivered-and-confirmed order to Completed directly on the row: Payment Cleared and Completed are Finance
 * steps (M5, B-12) with no M4 endpoint, and ORD-13 Reorder needs a Completed order.
 */
export async function markCompleted(orderId: string) {
  const now = new Date();
  await db.order.update({
    where: { publicId: orderId },
    data: { status: "completed", completedAt: now, statusChangedAt: now },
  });
}
