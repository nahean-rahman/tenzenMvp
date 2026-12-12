// Trade harness for the M3–M5 journeys (T6-16, ADR-012). One code path for local and remote runs; only the SOURCE of
// the fixtures and the way time moves differ:
// - "TSUP mode" (TEST_SUPPORT_SECRET in the runner environment: remote preview / staging, or a local run that exports
//   it): the buyer company and the suppliers come from the test-support API (TSUP-03 trade fixtures) in a namespace of
//   the test's own, which TSUP-04 removes afterwards (releaseTrade, afterEach); time moves by ageing the test's OWN
//   namespaced rows (TSUP-07) and calling the real cron routes at real time with CRON_SECRET (ADR-012 item 6, CTO D2);
//   stored facts no product API shows come from TSUP-08.
// - "DB mode" (local `pnpm e2e`, throwaway database, no secret): the same fixtures are written to the run's database,
//   time moves by backdating the rows and running the cron routes at a `now` test clock (APP_ENV=test only).
// Orders, RFQs, quotations, disputes, tickets and settlements are always created through the real product API or UI,
// and every assertion reads the product API (notifications NTF-01, audit AUD-01, orders AORD-02, payments PAY-09, …)
// in both modes. Secrets are read from the environment only and are never logged.
import { randomUUID } from "node:crypto";
import {
  expect,
  request,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from "@playwright/test";
import type { StaffRole } from "@tenzen/shared";
import { DEV_ONLY_CRON_SECRET } from "../../apps/web/src/env";
import { TEST_PASSWORD, db } from "../auth/helpers";
import { enrolledStaffSession } from "../auth/staff-api";
import {
  buyerCompany,
  placeOrder,
  type BuyerFixture,
  type OrderStage,
  type SupplierFixture,
} from "../buyer/m4-order-fixtures";
import { REMOTE, TSUP_AVAILABLE, authPost } from "../remote";
import { baseOrigin, randomIp, token, verifiedJuteSupplier } from "./m3-helpers";

/** Fixtures and time through the test-support API (see the header). */
export const VIA_TSUP = TSUP_AVAILABLE;
/** Remote runs need the test-support API; locally the database fixtures stand in. */
export const TRADE_RUNNABLE = !REMOTE || VIA_TSUP;
export const NEEDS_TRADE_HARNESS =
  "remote trade journeys need TEST_SUPPORT_SECRET in the runner environment (TSUP-03/04/07/08, ADR-012); they run in full locally";

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
/** The seeded category every journey trades in (RFQ matching: the suppliers' main category). */
export const JUTE_BAGS = "jute-bags";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Remote 429 policy: every call of a remote run comes from one runner IP, so the per-IP limits (auth 10 / min, write
 * 60 / min, read) can refuse the suite itself. Remotely a 429 waits for its Retry-After (the test timeout grows by the
 * wait) and retries, at most three times; locally it is returned as is (a real finding there).
 */
export async function paced(call: () => Promise<APIResponse>): Promise<APIResponse> {
  for (let attempt = 0; ; attempt++) {
    const res = await call();
    if (!REMOTE || res.status() !== 429 || attempt >= 3) return res;
    const waitSec = Math.min(Math.max(Number(res.headers()["retry-after"]) || 60, 1), 61);
    test.info().setTimeout(test.info().timeout + waitSec * 1000 + 5_000);
    await sleep(waitSec * 1000);
  }
}

/** A request context at the project's base URL with its own client IP and the same-origin header writes need. */
async function newContext(extra: Record<string, string> = {}): Promise<APIRequestContext> {
  const use = test.info().project.use;
  return request.newContext({
    baseURL: use.baseURL,
    extraHTTPHeaders: {
      ...(use.extraHTTPHeaders ?? {}),
      "x-forwarded-for": randomIp(),
      origin: baseOrigin(),
      ...extra,
    },
  });
}

async function body(res: APIResponse, want: number, what: string) {
  const text = await res.text();
  expect(res.status(), `${what}: ${text.slice(0, 500)}`).toBe(want);
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

// ---- test-support API -----------------------------------------------------------------------------------------------

async function tsup(method: "GET" | "POST", path: string, data?: unknown, want = 200) {
  const ctx = await newContext({ "x-test-support-secret": process.env.TEST_SUPPORT_SECRET ?? "" });
  try {
    const res = await paced(() => (method === "GET" ? ctx.get(path) : ctx.post(path, { data })));
    return await body(res, want, `${method} ${path.split("?")[0]}`);
  } finally {
    await ctx.dispose();
  }
}

/** Namespaces this worker's current test created (TSUP-04 removes them in releaseTrade). */
const namespaces: string[] = [];

/** `ns-<prefix>-<8 hex>` (TEST_FIXTURE_NAMESPACE_RE), tracked for releaseTrade. */
export function tradeNamespace(prefix: string): string {
  const p = prefix.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 20) || "trade";
  const ns = `ns-${p}-${randomUUID().slice(0, 8)}`;
  namespaces.push(ns);
  return ns;
}

// ---- signed-in API sessions (cached per test) ------------------------------------------------------------------------

const sessions = new Map<string, APIRequestContext>();

/** Signs `email` in through the real sign-in endpoint on a context of its own; cached for the rest of the test. */
export async function apiAs(email: string): Promise<APIRequestContext> {
  const cached = sessions.get(email);
  if (cached) return cached;
  const ctx = await newContext();
  const res = await paced(() =>
    authPost(ctx, "/api/auth/sign-in/email", { data: { email, password: TEST_PASSWORD } }),
  );
  expect(res.status(), `sign-in for ${email}`).toBe(200);
  sessions.set(email, ctx);
  return ctx;
}

/** A 2FA-verified staff API session (TSUP-03 + TSUP-05 in TSUP mode, the run's database otherwise). */
export async function staffApi(role: StaffRole, tag: string) {
  const ctx = await newContext();
  // enrolledStaffSession only uses the page's request context.
  const u = await enrolledStaffSession({ request: ctx } as unknown as Page, [role], tag);
  sessions.set(`staff:${u.email}`, ctx);
  return { api: ctx, user: { id: u.id, email: u.email } };
}

/**
 * afterEach of every trade journey: TSUP-04 resets the test's namespaces newest first (a later fixture can point at
 * an earlier one), one more pass for anything still referenced, and asserts they are gone (the next remote run starts
 * clean, D1). Staff namespaces follow in afterAll (releaseStaffFixtures): trade rows reference staff users (a cleared
 * payment, an assigned dispute), never the other way round. Sessions are disposed either way.
 */
export async function releaseTrade(): Promise<void> {
  for (const ctx of sessions.values()) await ctx.dispose().catch(() => undefined);
  sessions.clear();
  if (!VIA_TSUP || namespaces.length === 0) return;
  let pending = namespaces.splice(0).reverse();
  const failures: string[] = [];
  for (let pass = 0; pass < 2 && pending.length > 0; pass++) {
    const failed: string[] = [];
    failures.length = 0;
    for (const namespace of pending) {
      const ctx = await newContext({ "x-test-support-secret": process.env.TEST_SUPPORT_SECRET ?? "" });
      try {
        const res = await paced(() => ctx.post("/api/test-support/fixtures/reset", { data: { namespace } }));
        if (res.status() !== 200) {
          failed.push(namespace);
          failures.push(`${namespace}: ${res.status()} ${(await res.text()).slice(0, 300)}`);
        }
      } finally {
        await ctx.dispose();
      }
    }
    pending = failed;
  }
  expect(failures, "TSUP-04 reset of the journey's namespaces").toEqual([]);
}

// ---- fixtures ---------------------------------------------------------------------------------------------------------

export interface Party {
  id: string;
  email: string;
}
export interface TradeBuyer {
  /** BUY-… */
  companyId: string;
  name: string;
  owner: Party;
  manager: Party;
  viewer: Party;
  addressId: string;
}
export interface TradeSupplier {
  /** SUP-… */
  companyId: string;
  name: string;
  owner: Party;
  /** PRD-… public id, name and path of the approved product (USD 1.50–2.10, MOQ 500 pc). */
  product: { publicId: string; name: string; path: string } | null;
  bankLast4: string | null;
}
export interface World {
  /** The TSUP namespace (null in DB mode). */
  ns: string | null;
  /** A word only this world's company names contain (search). */
  tok: string;
  b: TradeBuyer;
  s: TradeSupplier;
  suppliers: TradeSupplier[];
  buyerName: string;
  supplierName: string;
}

interface FixtureUser {
  id: string;
  email: string;
}
interface FixtureResponse {
  users: FixtureUser[];
  searchTerm: string | null;
  trade: {
    buyer: { companyId: string; name: string; shipToAddressId: string } | null;
    supplier: {
      companyId: string;
      name: string;
      productId: string | null;
      productPath: string | null;
      bankLast4: string | null;
    } | null;
  };
  products: { id: string; name: string; path: string }[];
}

const userBy = (fx: FixtureResponse, prefix: string): Party => {
  const u = fx.users.find((x) => x.email.startsWith(`${prefix}.`));
  expect(u, `fixture user ${prefix}`).toBeTruthy();
  return { id: u!.id, email: u!.email };
};

function tsupBuyer(fx: FixtureResponse): TradeBuyer {
  const t = fx.trade.buyer!;
  return {
    companyId: t.companyId,
    name: t.name,
    owner: userBy(fx, "trade-buyer-owner"),
    manager: userBy(fx, "trade-buyer-manager"),
    viewer: userBy(fx, "trade-buyer-viewer"),
    addressId: t.shipToAddressId,
  };
}

function tsupSupplier(fx: FixtureResponse, label?: string): TradeSupplier {
  const t = fx.trade.supplier!;
  const p = fx.products[0];
  return {
    companyId: t.companyId,
    name: t.name,
    owner: userBy(fx, label ? `trade-supplier-owner-${label}` : "trade-supplier-owner"),
    product: t.productId && p ? { publicId: t.productId, name: p.name, path: t.productPath ?? p.path } : null,
    bankLast4: t.bankLast4,
  };
}

/**
 * A buyer company (owner, manager, viewer, a Hamburg ship-to address) and `suppliers` Verified suppliers whose main
 * category is Jute Bags (RFQ matching), each with one approved product (`withProduct`) and a payout bank account ending
 * 4417 (`bankAccount`). Company names carry `tok`: `Hamburg <tok> Home GmbH`, `Rupsha <tok>… Jute Mills Ltd`.
 */
export async function tradeWorld(
  tag: string,
  opts: { suppliers?: number; withProduct?: boolean; bankAccount?: boolean } = {},
): Promise<World> {
  const count = opts.suppliers ?? 1;
  const withProduct = opts.withProduct ?? true;
  const bankAccount = opts.bankAccount ?? true;
  if (VIA_TSUP) {
    const ns = tradeNamespace(tag);
    const common = { namespace: ns, password: TEST_PASSWORD, categorySlug: JUTE_BAGS, withProduct, bankAccount };
    let b: TradeBuyer;
    const suppliers: TradeSupplier[] = [];
    let tok: string;
    if (count === 1) {
      const fx = (await tsup("POST", "/api/test-support/fixtures", { fixture: "trade_world", ...common }, 201)) as unknown as FixtureResponse;
      b = tsupBuyer(fx);
      suppliers.push(tsupSupplier(fx));
      tok = fx.searchTerm!;
    } else {
      const fb = (await tsup(
        "POST",
        "/api/test-support/fixtures",
        { fixture: "trade_buyer", namespace: ns, password: TEST_PASSWORD },
        201,
      )) as unknown as FixtureResponse;
      b = tsupBuyer(fb);
      tok = fb.searchTerm!;
      for (let i = 0; i < count; i++) {
        const label = String.fromCharCode(97 + i);
        const fs = (await tsup(
          "POST",
          "/api/test-support/fixtures",
          { fixture: "trade_supplier", label, ...common },
          201,
        )) as unknown as FixtureResponse;
        suppliers.push(tsupSupplier(fs, label));
      }
    }
    return { ns, tok, b, s: suppliers[0]!, suppliers, buyerName: b.name, supplierName: suppliers[0]!.name };
  }

  // DB mode: the run's throwaway database (the shapes the TSUP fixtures have, contract TSUP-03).
  const tok = token();
  const bf = await buyerCompany(`${tag}-${tok.slice(0, 6)}`);
  const buyerName = `Hamburg ${tok} Home GmbH (fictional)`;
  const bc = await db.buyerCompany.update({
    where: { id: bf.companyId },
    data: { name: buyerName },
    select: { publicId: true },
  });
  const b: TradeBuyer = {
    companyId: bc.publicId,
    name: buyerName,
    owner: { id: bf.owner.id, email: bf.owner.email },
    manager: { id: bf.manager.id, email: bf.manager.email },
    viewer: { id: bf.viewer.id, email: bf.viewer.email },
    addressId: bf.addressId,
  };
  const suppliers: TradeSupplier[] = [];
  for (let i = 0; i < count; i++) {
    const label = count === 1 ? "" : String.fromCharCode(97 + i);
    const s = await verifiedJuteSupplier(`${tag}-${tok.slice(6, 12)}${label}`, withProduct);
    const name = `Rupsha ${tok}${label} Jute Mills Ltd (fictional)`;
    await db.supplierCompany.update({ where: { id: s.companyId }, data: { legalName: name, brandName: name } });
    if (bankAccount) {
      await db.supplierBankAccount.create({
        data: {
          supplierId: s.companyId,
          bankName: "Fictional Bank",
          accountNameEnc: Buffer.from("x"),
          accountNumberEnc: Buffer.from("y"),
          last4: "4417",
          isPrimary: true,
        },
      });
    }
    suppliers.push({
      companyId: s.publicId,
      name,
      owner: { id: s.owner.id, email: s.owner.email },
      product: s.product ? { publicId: s.product.publicId, name: s.product.name, path: s.product.path } : null,
      bankLast4: bankAccount ? "4417" : null,
    });
  }
  return { ns: null, tok, b, s: suppliers[0]!, suppliers, buyerName, supplierName: suppliers[0]!.name };
}

/**
 * Places an order for `quantity` of the supplier's product and drives it to `stage` through the real M4 API
 * (../buyer/m4-order-fixtures.ts placeOrder: ORD-01/02/03, SORD-03/06/09, SSHP-02/05). It reads only the fields below.
 */
export function orderFor(
  w: World,
  stage: OrderStage,
  opts: { quantity?: number; tracking?: boolean; supplier?: TradeSupplier } = {},
) {
  const s = opts.supplier ?? w.s;
  expect(s.product, "the supplier has a product").toBeTruthy();
  const b = { owner: { email: w.b.owner.email }, addressId: w.b.addressId } as unknown as BuyerFixture;
  const sf = {
    publicId: s.companyId,
    owner: { email: s.owner.email },
    product: { publicId: s.product!.publicId },
  } as unknown as SupplierFixture;
  return placeOrder(b, sf, stage, { quantity: opts.quantity, tracking: opts.tracking });
}

// ---- reads through the product API -------------------------------------------------------------------------------------

export async function getJson<T = Record<string, unknown>>(api: APIRequestContext, path: string): Promise<T> {
  const res = await paced(() => api.get(path));
  return (await body(res, 200, `GET ${path}`)) as T;
}

interface NoticeDto {
  type: string;
  title: string;
  body: string | null;
  link: string;
  entity: { type: string; id: string } | null;
  readAt: string | null;
}

/** NTF-01 as the signed-in user: every in-app notice of `type` whose title, body, link or entity mention `needle`. */
export async function notices(api: APIRequestContext, type: string, needle: string): Promise<NoticeDto[]> {
  const out: NoticeDto[] = [];
  let cursor: string | null = null;
  do {
    const page: { items: NoticeDto[]; nextCursor: string | null } = await getJson(
      api,
      `/api/v1/notifications?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
    );
    out.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return out.filter(
    (n) =>
      n.type === type &&
      [n.title, n.body ?? "", n.link, n.entity?.id ?? ""].some((s) => s.includes(needle)),
  );
}

export interface AuditRow {
  action: string;
  entityType: string;
  entityId: string | null;
  entityPublicId: string | null;
  actorId: string | null;
  impersonatorId: string | null;
}

/**
 * AUD-01 (a staff reader with admin.audit.view): every row matching `query` (entityType, entityId — a UUID or a public
 * id —, action, actorId), oldest first (AUD-01 lists newest first by created_at, id).
 */
export async function auditRows(reader: APIRequestContext, query: Record<string, string>): Promise<AuditRow[]> {
  const rows: AuditRow[] = [];
  let cursor: string | null = null;
  const qs = new URLSearchParams({ ...query, limit: "100" });
  do {
    if (cursor) qs.set("cursor", cursor);
    const page: {
      items: {
        action: string;
        entityType: string;
        entityId: string | null;
        entityPublicId?: string | null;
        actor: { id: string | null };
        impersonator?: { id: string | null } | null;
      }[];
      nextCursor: string | null;
    } = await getJson(reader, `/api/v1/admin/audit-logs?${qs.toString()}`);
    for (const i of page.items)
      rows.push({
        action: i.action,
        entityType: i.entityType,
        entityId: i.entityId,
        entityPublicId: i.entityPublicId ?? null,
        actorId: i.actor.id,
        impersonatorId: i.impersonator?.id ?? null,
      });
    cursor = page.nextCursor;
  } while (cursor);
  return rows.reverse();
}

/** Audit actions of one entity (entityType + public id or UUID), oldest first. */
export const auditActions = async (reader: APIRequestContext, entityType: string, entityId: string) =>
  (await auditRows(reader, { entityType, entityId })).map((r) => r.action);

/** AORD-02 (staff): the order with its payment, delivery, shipments and staff timeline. */
export type AdminOrder = {
  id: string;
  status: string;
  hasOpenDispute: boolean;
  currency: string;
  subtotal: { amountMinor: number; currency: string };
  shippingCost: { amountMinor: number; currency: string } | null;
  total: { amountMinor: number; currency: string };
  incoterm: string | null;
  shipTo: unknown;
  acceptanceDeadline: string | null;
  submittedAt: string | null;
  deliveredAt: string | null;
  cancelReason: string | null;
  rejectReason: string | null;
  onHold: { fromStatus?: string } | null;
  buyer: { id: string };
  supplier: { id: string };
  lines: { quantity: number; unitPrice: { amountMinor: number }; lineTotal: { amountMinor: number }; specs: Record<string, unknown> | null; product: { id: string } | null }[];
  payment: {
    id: string;
    status: string;
    amount: { amountMinor: number } | null;
    clearanceEligibleAt: string | null;
  } | null;
  delivery: {
    deliveredAt: string | null;
    autoConfirmAt: string | null;
    confirmedAt: string | null;
    autoConfirmed: boolean;
    condition: string | null;
  };
  shipments: Record<string, unknown>[];
  timeline: { kind: string; toStatus: string | null }[];
};

export async function adminOrder(reader: APIRequestContext, orderId: string): Promise<AdminOrder & { events: string[] }> {
  const o = await getJson<AdminOrder>(reader, `/api/v1/admin/orders/${orderId}`);
  return { ...o, events: o.timeline.map((e) => `${e.kind}${e.toStatus ? `:${e.toStatus}` : ""}`) };
}

/** PAY-09 (Finance / Super Admin): the payment with its hold, clearance and clearer. */
export type AdminPayment = {
  id: string;
  status: string;
  amount: { amountMinor: number } | null;
  hold: { source: string } | null;
  clearedBy?: { id: string | null } | null;
  clearance: { eligible: boolean; eligibleAt: string | null; blockedBy: string | null };
  settlement: { id: string } | null;
};
export const adminPayment = (reader: APIRequestContext, paymentId: string) =>
  getJson<AdminPayment>(reader, `/api/v1/admin/finance/payments/${paymentId}`);

/**
 * PAY-03 by a Finance user: records the full receipt of the order's payment, as Finance does when the buyer's money
 * arrives. B-13 (approved D-31, FF_PAYMENT_INSTALMENTS on): Pending Clearance needs the full amount received AND the
 * delivery confirmed, so a journey records the receipt before (or after) the confirmation; recorded after it, the
 * payment moves to Pending Clearance at once, eligible 3 days after the confirmation. Returns the payment after PAY-03.
 */
export async function recordFullReceipt(orderId: string, reference = `RCPT-${randomUUID().slice(0, 8)}`) {
  const { api } = await staffApi("finance", "receipt");
  const o = await adminOrder(api, orderId);
  expect(o.payment, `${orderId} has a payment record`).not.toBeNull();
  const res = await paced(() =>
    api.post(`/api/v1/admin/finance/payments/${o.payment!.id}/record-received`, {
      headers: { "idempotency-key": randomUUID() },
      data: { receivedAt: new Date(Date.now() - 60_000).toISOString(), reference },
    }),
  );
  return (await body(res, 200, `PAY-03 record-received ${orderId}`)) as AdminPayment;
}

/**
 * TSUP-08 (TSUP mode) or the run's database (DB mode): the stored facts of an order no product API shows — the
 * order's clearance_eligible_at and each shipment's delivery-evidence count.
 */
export async function orderFacts(
  w: World,
  orderId: string,
): Promise<{ clearanceEligibleAt: string | null; shipments: { id: string; deliveryEvidenceCount: number }[] }> {
  if (VIA_TSUP) {
    const r = (await tsup(
      "GET",
      `/api/test-support/facts?namespace=${encodeURIComponent(w.ns!)}&order=${encodeURIComponent(orderId)}`,
    )) as { order: { clearanceEligibleAt: string | null; shipments: { id: string; deliveryEvidenceCount: number }[] } };
    return r.order;
  }
  const o = await db.order.findUniqueOrThrow({
    where: { publicId: orderId },
    select: {
      clearanceEligibleAt: true,
      shipments: {
        select: { publicId: true, deliveryEvidenceFileIds: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      },
    },
  });
  return {
    clearanceEligibleAt: o.clearanceEligibleAt?.toISOString() ?? null,
    shipments: o.shipments.map((s) => ({ id: s.publicId, deliveryEvidenceCount: s.deliveryEvidenceFileIds.length })),
  };
}

// ---- time -----------------------------------------------------------------------------------------------------------------

export type AgeEntity = "orders" | "payments" | "rfqs" | "quotations" | "disputes" | "tickets";

/** TSUP-07 (TSUP mode only): moves the allow-listed timestamps of one namespaced record `hours` into the past. */
export async function age(w: World, entity: AgeEntity, ref: string, hours: number) {
  expect(VIA_TSUP && w.ns, "TSUP-07 needs a TSUP namespace").toBeTruthy();
  const r = (await tsup("POST", "/api/test-support/age", {
    namespace: w.ns,
    target: { entity, ref },
    hours,
  })) as { rows: Record<string, number> };
  expect(r.rows[entity], `TSUP-07 aged ${entity} ${ref}`).toBe(1);
  return r;
}

const cronAuth = () => ({ authorization: `Bearer ${process.env.CRON_SECRET || DEV_ONLY_CRON_SECRET}` });

/**
 * GET /api/cron/<job> with the cron secret. `at` (DB mode only) is the `now` test clock APP_ENV=test honours; in TSUP
 * mode the job runs at real time (staging ignores `now`).
 */
export async function cron(api: APIRequestContext, job: string, at?: Date) {
  const qs = at ? `?now=${encodeURIComponent(at.toISOString())}` : "";
  const res = await paced(() => api.get(`/api/cron/${job}${qs}`, { headers: cronAuth() }));
  return (await body(res, 200, `cron ${job}`)) as { job: string; ranAt: string; affectedIds?: string[] };
}

/** The cron route without the secret: 401, nothing runs. */
export async function cronDenied(api: APIRequestContext, job: string) {
  const res = await api.get(`/api/cron/${job}`);
  expect(res.status(), `cron ${job} without the secret`).toBe(401);
}
