// Fixtures for the supplier order specs (WF-049, WF-050, WF-045 convert): a fictional verified supplier company with
// teammates, a fictional buyer company with its owner, and orders written straight into the run's throwaway database
// in a chosen status (the buyer side ORD-01…03 and the earlier supplier steps have their own specs and API tests).
// Every name carries a 16-letter token no seed row contains; seed rows are only read.
import { randomInt, randomUUID } from "node:crypto";
import { request, expect, test, type APIRequestContext, type Page } from "@playwright/test";
import type { OrderStatus } from "@tenzen/shared";
import { TEST_PASSWORD, createUser, db } from "../auth/helpers";
import {
  createSupplier,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  signInFresh,
  type SupplierRole,
} from "./helpers";
import { authPost } from "../remote";

export { db };

const DAY = 86_400_000;

/** 16 random lower-case letters: a word no seed row contains. */
export const token = () =>
  Array.from({ length: 16 }, () => String.fromCharCode(97 + randomInt(26))).join("");
const ip = () => `10.${randomInt(1, 255)}.${randomInt(0, 256)}.${randomInt(1, 255)}`;

export async function checkPage(page: Page) {
  await expectNoHorizontalOverflow(page);
  await expectNoAxeViolations(page);
}

/** Signs another fictional account in on this page (the previous session's cookies are dropped first). */
export async function switchTo(page: Page, email: string) {
  await page.context().clearCookies();
  await signInFresh(page, email);
}

/** A signed-in API session for a fictional account (own client IP: the auth rate limit is per IP). */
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

/** A supplier company (verified, active) with the given teammates and a buyer company with its owner. */
export async function orderWorld(tok: string, members: Exclude<SupplierRole, "owner">[] = []) {
  const s = await createSupplier({ tag: `ord-${tok.slice(0, 6)}`, level: "verified", members });
  const tag = `ord-buyer-${tok.slice(0, 6)}`;
  const buyerName = `Lena Fischer ${tok.slice(0, 4)} (fictional)`;
  const b = await createUser({ tag, name: buyerName, buyerCompany: true });
  const m = await db.membership.findFirstOrThrow({
    where: { userId: b.id, companyKind: "buyer" },
    select: { buyerCompanyId: true, buyerCompany: { select: { publicId: true, name: true } } },
  });
  return {
    tok,
    supplier: s,
    buyer: {
      ...b,
      name: buyerName,
      companyId: m.buyerCompanyId!,
      companyPublicId: m.buyerCompany!.publicId,
      companyName: m.buyerCompany!.name,
    },
  };
}
export type OrderWorld = Awaited<ReturnType<typeof orderWorld>>;

/** An order of the world's supplier in `status`, placed by the buyer owner (D5 contact), USD 2,400.00 + 100.00. */
export async function makeOrder(
  w: OrderWorld,
  status: OrderStatus,
  over: {
    deadline?: Date | null;
    deliveredAt?: Date;
    createdAt?: Date;
    item?: string;
    supplierCompanyId?: string;
    inquiryId?: string;
  } = {},
) {
  const at = over.createdAt ?? new Date();
  const o = await db.order.create({
    data: {
      id: randomUUID(),
      buyerCompanyId: w.buyer.companyId,
      supplierId: over.supplierCompanyId ?? w.supplier.companyId,
      createdById: w.buyer.id,
      placedByUserId: status === "draft" ? null : w.buyer.id,
      inquiryId: over.inquiryId ?? null,
      status,
      subtotalMinor: 240_000n,
      shippingCostMinor: 10_000n,
      totalMinor: 250_000n,
      currency: "USD",
      incoterm: "FOB",
      paymentTerms: "tt_30_70",
      acceptanceDeadline:
        over.deadline !== undefined
          ? over.deadline
          : status === "draft"
            ? null
            : new Date(at.getTime() + 5 * DAY),
      submittedAt: status === "draft" ? null : at,
      createdAt: at,
      deliveredAt: over.deliveredAt ?? (status === "delivered" ? at : null),
      autoConfirmDueAt:
        status === "delivered" ? new Date((over.deliveredAt ?? at).getTime() + 7 * DAY) : null,
      items: {
        create: {
          position: 0,
          name: over.item ?? `Jute shopping bags ${w.tok} (fictional)`,
          quantity: 2000,
          unit: "pcs",
          unitPriceMinor: 120n,
          lineTotalMinor: 240_000n,
        },
      },
    },
    select: { id: true, publicId: true },
  });
  return o;
}

export const orderRow = (publicId: string) =>
  db.order.findFirstOrThrow({
    where: { publicId },
    select: {
      status: true,
      rejectReason: true,
      payments: { select: { status: true } },
      shipments: { select: { publicId: true, status: true, method: true } },
    },
  });
