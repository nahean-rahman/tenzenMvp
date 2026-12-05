// Fixtures for the supplier shipping specs (WF-051, WF-052; T4-30, T4-31). Every company, account, order and shipment
// is new and fictional (16-letter tokens) in the run's throwaway database; seed rows (carriers) are only read. Orders
// and shipments are written as the M4 service would leave them (tests/api/shipments.api.test.ts fixtures), so each
// spec starts at the state it needs; every state change under test goes through the real API from the screen.
import { randomInt, randomUUID } from "node:crypto";
import { expect, request, test, type APIRequestContext, type Page } from "@playwright/test";
import type { OrderStatus, ShipmentStatus } from "@tenzen/shared";
import { TEST_PASSWORD, createUser, db } from "../auth/helpers";
import { createSupplier, type SupplierRole } from "./helpers";
import { authPost } from "../remote";

const DAY = 86_400_000;

/** 16 random lower-case letters: a word no seed row contains. */
export const token = () =>
  Array.from({ length: 16 }, () => String.fromCharCode(97 + randomInt(26))).join("");
const ip = () => `10.${randomInt(1, 255)}.${randomInt(0, 256)}.${randomInt(1, 255)}`;
export const isoDay = (days: number) =>
  new Date(Date.now() + days * DAY).toISOString().slice(0, 10);

/** A verified supplier with the given teammates and a buyer company (owner) to sell to. */
export async function shippingFixture(tok: string, members: Exclude<SupplierRole, "owner">[] = []) {
  const supplier = await createSupplier({
    tag: `shp-${tok.slice(0, 6)}`,
    level: "verified",
    members,
  });
  const buyerUser = await createUser({
    tag: `shp-buyer-${tok.slice(0, 6)}`,
    name: "Lena Fischer (fictional)",
    buyerCompany: true,
  });
  const m = await db.membership.findFirstOrThrow({
    where: { userId: buyerUser.id, companyKind: "buyer" },
    select: { buyerCompanyId: true, buyerCompany: { select: { name: true } } },
  });
  return {
    supplier,
    buyer: { ...buyerUser, companyId: m.buyerCompanyId!, companyName: m.buyerCompany!.name },
  };
}
export type ShippingFixture = Awaited<ReturnType<typeof shippingFixture>>;

/** An order of the fixture supplier to its buyer, in `status`. */
export async function makeOrder(f: ShippingFixture, status: OrderStatus, city = "Hamburg") {
  const at = new Date();
  return db.order.create({
    data: {
      id: randomUUID(),
      buyerCompanyId: f.buyer.companyId,
      supplierId: f.supplier.companyId,
      createdById: f.buyer.id,
      placedByUserId: f.buyer.id,
      status,
      subtotalMinor: 240_000n,
      shippingCostMinor: 0n,
      totalMinor: 240_000n,
      currency: "USD",
      submittedAt: at,
      acceptanceDeadline: new Date(at.getTime() + 5 * DAY),
      acceptedAt: at,
      processingStartedAt: ["accepted"].includes(status) ? null : at,
      shipTo: { city, country: "DE" },
      items: {
        create: {
          position: 0,
          name: "Jute shopping bags (fictional)",
          quantity: 2000,
          unit: "pcs",
          unitPriceMinor: 120n,
          lineTotalMinor: 240_000n,
        },
      },
    },
    select: { id: true, publicId: true },
  });
}

/** The seeded Maersk carrier (CARR-01, tracking link template). */
export const maersk = () =>
  db.carrier.findFirstOrThrow({ where: { code: "maersk" }, select: { id: true, name: true } });

/** A shipment on the order in `status`, with the event that status came from an hour ago (BR-SHP-07). */
export async function makeShipment(
  orderId: string,
  status: ShipmentStatus,
  o: { tracking?: string | null; delayed?: boolean; eta?: string } = {},
) {
  const tracking = o.tracking === undefined ? `MSKU${randomInt(1_000_000, 9_999_999)}` : o.tracking;
  const carrier = await maersk();
  const shipped = !["preparing", "ready", "booked"].includes(status);
  return db.shipment.create({
    data: {
      id: randomUUID(),
      orderId,
      method: "sea_fcl",
      status,
      carrierId: carrier.id,
      trackingNumber: tracking,
      trackingAddedAt: tracking ? new Date(Date.now() - DAY) : null,
      missingTracking: !tracking && shipped && status !== "delivered",
      pickupDate: new Date(`${isoDay(-2)}T00:00:00Z`),
      eta: o.eta ? new Date(`${o.eta}T00:00:00Z`) : null,
      destination: "Hamburg, DE",
      delayed: o.delayed ?? false,
      delayReason: o.delayed ? "weather" : null,
      newEta: o.delayed ? new Date(`${isoDay(20)}T00:00:00Z`) : null,
      delayedAt: o.delayed ? new Date() : null,
      deliveredAt: status === "delivered" ? new Date(Date.now() - 60 * 60_000) : null,
      events: {
        create: { status, occurredAt: new Date(Date.now() - 60 * 60_000), source: "supplier" },
      },
    },
    select: { id: true, publicId: true },
  });
}

/** A signed-in API session for a fixture account (own client IP: the auth rate limit is per IP). */
export async function apiSession(email: string): Promise<APIRequestContext> {
  const use = test.info().project.use;
  const ctx = await request.newContext({
    baseURL: use.baseURL,
    extraHTTPHeaders: {
      ...(use.extraHTTPHeaders ?? {}),
      "x-forwarded-for": ip(),
      origin: new URL(use.baseURL ?? "http://localhost:3100").origin,
    },
  });
  const res = await authPost(ctx, "/api/auth/sign-in/email", {
    data: { email, password: TEST_PASSWORD },
  });
  expect(res.status(), `sign-in for ${email}`).toBe(200);
  return ctx;
}

export const orderRow = (id: string) =>
  db.order.findUniqueOrThrow({ where: { id }, select: { status: true } });
export const shipmentRow = (publicId: string) =>
  db.shipment.findUniqueOrThrow({
    where: { publicId },
    select: {
      id: true,
      status: true,
      trackingNumber: true,
      missingTracking: true,
      delayed: true,
      delayReason: true,
      version: true,
      eta: true,
    },
  });

/** Picks an option of a design-system Select (Radix) by its trigger's label (the required star is ignored). */
export async function choose(
  page: Page,
  scope: ReturnType<Page["locator"]> | Page,
  label: RegExp,
  option: RegExp | string,
) {
  await scope.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option }).click();
}
