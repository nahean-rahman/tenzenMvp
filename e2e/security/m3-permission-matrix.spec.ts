// T3-34 QA: the M3 permission matrix through the running app, checked against docs/reviews/M3/scope.md §6 and
// docs/ROLES_AND_PERMISSIONS.md "M3 endpoint keys" (the spec 12 keys win over API_INVENTORY scopes and wireframes):
//   1. every M3 API (INQ-02..10, SINQ-01..12, RFQ-01..10, SRFQ-01..06, BQT-01..09, SQT-01..14, ATRD-01..14,
//      CRON-02/03) for each actor: guest, buyer owner / manager / viewer, supplier owner / manager / sales /
//      logistics / finance / viewer and every staff role (2FA verified). Holders get the success status on a record
//      of their own (state-changing calls get a fresh fixture each), every other signed-in actor 403
//      `missing_permission` (`staff_only` on the console APIs), guests 401. D-31 approved the flags that once kept
//      operations 404 (FF_SAVED_REPLIES B-73, FF_RFQ_FEED_RULES, FF_RFQ_MESSAGES B-71, FF_QUOTATION_TEMPLATES B-08,
//      FF_TRADE_HOLD B-70, FF_QUOTATION_REASON_CODES B-74, FF_TRADE_ESCALATION B-75): those operations follow their
//      keys like the rest; the cron jobs 401 for every session (Bearer CRON_SECRET only);
//   2. UPL-05 reads of the three trade purposes per actor (ADR-009: 302 for the parties holding the purpose's view key
//      and staff with admin.trade.view, 404 for everyone else, internal-note files never to the buyer or staff);
//   3. ownership: buyer A on buyer B's inquiry / RFQ / quotation, another supplier on an inquiry or quotation, RFQs
//      failing RFQ_VISIBLE (draft, held, deleted, closed and never quoted, exporters-only for a Verified supplier,
//      invite-only for a supplier not invited) are 404 and change nothing; an Unverified supplier sees an
//      all_verified RFQ but quoting is 403 `supplier_not_verified` (BR-VER-13);
//   4. a buyer Viewer's accept is 403; a suspended supplier company reads but every write is 403 `supplier_suspended`
//      (BR-SUP-03/06, B-25); a "view as" session reads as the target and every M3 write is 403
//      `impersonation_read_only`; a password-only staff session is refused (`two_factor_required`); Finance staff have
//      no trade access.
// Authorization, not layout: runs once (1280 px) like the M1/M2 matrices. Every test builds its own fictional
// companies, users and trade records (16-letter random tokens) in the run's throwaway database; seed rows are never
// read for writes or changed. Each actor uses its own API context and client IP. Skips remotely (NEEDS_STAFF_FIXTURE).
import { randomInt, randomUUID } from "node:crypto";
import { expect, request, test, type APIRequestContext } from "@playwright/test";
import type { StaffRole } from "@tenzen/shared";
import { TEST_PASSWORD, createUser, db, isolateClient, totp } from "../auth/helpers";
import { NEEDS_STAFF_FIXTURE, REMOTE, authPost } from "../remote";

const ONCE = "chromium-1280";
const DAY = 86_400_000;
const token = () => Array.from({ length: 16 }, () => String.fromCharCode(97 + randomInt(26))).join("");
const ip = () => `10.${randomInt(1, 255)}.${randomInt(0, 256)}.${randomInt(1, 255)}`;

test.beforeEach(async ({ page }, info) => {
  test.skip(REMOTE, NEEDS_STAFF_FIXTURE);
  test.skip(info.project.name !== ONCE, "authorization matrix runs once");
  await isolateClient(page);
});

// ---- actors --------------------------------------------------------------------------------------------------------

const BUYER_ROLES = ["owner", "manager", "viewer"] as const;
const SUP_ROLES = ["owner", "manager", "sales", "logistics", "finance", "viewer"] as const;
const STAFF_ROLES: StaffRole[] = ["super_admin", "verification", "moderator", "operations", "finance", "disputes", "support"];
/** BQT-05 body under B-74 (FF_QUOTATION_REASON_CODES, approved D-31): a reason code plus an optional note. */
const REJECT_BODY = { reasonCode: "price_too_high", note: "Price too high for us" };
type BuyerRole = (typeof BUYER_ROLES)[number];
type SupRole = (typeof SUP_ROLES)[number];
type Actor = "guest" | `buyer:${BuyerRole}` | `supplier:${SupRole}` | `staff:${StaffRole}`;
const ACTORS: Actor[] = [
  "guest",
  ...BUYER_ROLES.map((r) => `buyer:${r}` as const),
  ...SUP_ROLES.map((r) => `supplier:${r}` as const),
  ...STAFF_ROLES.map((r) => `staff:${r}` as const),
];
const sup = (rs: SupRole[]): Actor[] => rs.map((r) => `supplier:${r}` as const);
const staff = (rs: StaffRole[]): Actor[] => rs.map((r) => `staff:${r}` as const);

// Key holders (scope §6 / ROLES_AND_PERMISSIONS "M3 endpoint keys").
const B_VIEW: Actor[] = ["buyer:owner", "buyer:manager", "buyer:viewer"]; // buyer.{inquiries,rfqs,quotations}.view
const B_WRITE: Actor[] = ["buyer:owner", "buyer:manager"]; // .write / quotations.respond / quotations.accept
const S_INQ_VIEW = sup(["owner", "manager", "sales", "logistics", "viewer"]); // supplier.inquiries.view (no Finance)
const S_RFQ_VIEW = sup(["owner", "manager", "sales", "logistics", "viewer"]); // supplier.rfqs.view (no Finance)
const S_QT_VIEW = sup(["owner", "manager", "sales", "finance", "viewer"]); // supplier.quotations.view (no Logistics)
const S_WRITE = sup(["owner", "manager", "sales"]); // supplier.{inquiries,rfqs,quotations}.write
const T_VIEW = staff(["super_admin", "verification", "moderator", "operations", "disputes", "support"]); // no Finance
const T_FLAG = staff(["super_admin", "moderator", "operations"]);
const T_MANAGE = staff(["super_admin", "operations"]);

// ---- HTTP ----------------------------------------------------------------------------------------------------------

interface Res {
  status: number;
  reason: string | null;
  body: Record<string, unknown> | null;
}
type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

const contexts: APIRequestContext[] = [];
test.afterEach(async () => {
  await Promise.all(contexts.splice(0).map((c) => c.dispose()));
});

/** A cookie jar of its own with its own client IP (the auth rate limit is per IP) and the Origin a browser sends. */
async function newCtx(): Promise<APIRequestContext> {
  const use = test.info().project.use;
  const ctx = await request.newContext({
    baseURL: use.baseURL,
    extraHTTPHeaders: { ...(use.extraHTTPHeaders ?? {}), "x-forwarded-for": ip(), origin: new URL(use.baseURL!).origin },
  });
  contexts.push(ctx);
  return ctx;
}

async function userCtx(email: string) {
  const ctx = await newCtx();
  const r = await authPost(ctx, "/api/auth/sign-in/email", { data: { email, password: TEST_PASSWORD } });
  expect(r.status(), `sign-in for ${email}`).toBe(200);
  return ctx;
}

/** A staff member signed in through the real Better Auth endpoints; `enrol` completes first-time TOTP (AUTH-09/10). */
async function staffCtx(roles: StaffRole[], tag: string, enrol = true) {
  const u = await createUser({ tag, name: "Staff member (fictional)", staffRoles: roles });
  const ctx = await newCtx();
  const s = await authPost(ctx, "/api/auth/sign-in/email", {
    data: { email: u.email, password: TEST_PASSWORD, rememberMe: false, portal: "staff" },
  });
  expect(s.status(), "staff sign-in").toBe(200);
  if (enrol) {
    const enable = await authPost(ctx, "/api/auth/two-factor/enable", { data: { password: TEST_PASSWORD } });
    expect(enable.status(), "two-factor enable").toBe(200);
    const secret = new URL(((await enable.json()) as { totpURI: string }).totpURI).searchParams.get("secret")!;
    const verify = await authPost(ctx, "/api/auth/two-factor/verify-totp", () => ({ data: { code: totp(secret) } }));
    expect(verify.status(), "two-factor verify").toBe(200);
  }
  return { ctx, user: u };
}

async function call(
  ctx: APIRequestContext,
  method: Method,
  url: string,
  data?: unknown,
  headers: Record<string, string> = {},
): Promise<Res> {
  const res = await ctx.fetch(url, {
    method,
    headers,
    maxRedirects: 0,
    ...(data !== undefined ? { data } : method === "POST" || method === "PUT" || method === "PATCH" ? { data: {} } : {}),
  });
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  const reason =
    ((body?.error as { details?: { reason?: string } } | undefined)?.details?.reason as string | undefined) ?? null;
  return { status: res.status(), reason, body };
}
const idem = () => ({ "idempotency-key": randomUUID() });

// ---- fixtures (DB, fictional, per test) ----------------------------------------------------------------------------

interface Person {
  id: string;
  email: string;
}

async function buyerCompany(t: string) {
  const company = await db.buyerCompany.create({
    data: {
      id: randomUUID(),
      name: `Matrix Buyer ${t} GmbH (fictional)`,
      businessType: "importer",
      country: "DE",
      city: "Hamburg",
      contactName: "Lena Fictional",
      contactPhone: "+4940123456",
      contactEmail: `contact.${t}@example.test`,
      targetMarkets: ["EU"],
    },
  });
  const members = {} as Record<BuyerRole, Person>;
  for (const role of BUYER_ROLES) {
    const u = await createUser({ tag: `m3mx-b${role}-${t.slice(0, 6)}`, name: `Buyer ${role} ${t} (fictional)` });
    await db.membership.create({
      data: { id: randomUUID(), userId: u.id, companyKind: "buyer", buyerCompanyId: company.id, role },
    });
    members[role] = u;
  }
  return { id: company.id, ...members };
}

async function supplierCompany(
  t: string,
  o: {
    level?: "unverified" | "verified" | "verified_exporter";
    status?: "active" | "suspended";
    roles?: readonly SupRole[];
    categoryId?: string;
  } = {},
) {
  const company = await db.supplierCompany.create({
    data: {
      id: randomUUID(),
      legalName: `Matrix Supplier ${t} Ltd (fictional)`,
      brandName: `Matrix ${t}`,
      slug: `m3-matrix-${t}`,
      companyType: "manufacturer",
      status: o.status ?? "active",
      verificationLevel: o.level ?? "verified",
      division: "Dhaka",
      district: "Gazipur",
      exportMarkets: ["EU"],
      mainCategories: o.categoryId ? [o.categoryId] : [],
      contactName: "Rahim Fictional",
      contactPhone: "+8801700000000",
      contactEmail: `supplier.${t}@example.test`,
      onboardingStep: 3,
      onboardingCompletedAt: new Date(),
    },
  });
  const members = {} as Record<SupRole, Person>;
  for (const role of o.roles ?? []) {
    const u = await createUser({ tag: `m3mx-s${role}-${t.slice(0, 6)}`, name: `Supplier ${role} ${t} (fictional)` });
    await db.membership.create({
      data: { id: randomUUID(), userId: u.id, companyKind: "supplier", supplierCompanyId: company.id, role },
    });
    members[role] = u;
  }
  return { id: company.id, publicId: company.publicId, members };
}

/** Buyer company B (owner, manager, viewer), supplier S (every supplier role, Verified, active), supplier S2. */
async function world() {
  const t = token();
  // A Public leaf under a Hidden root: no public tree / mega-menu change for parallel specs (a Hidden ancestor hides the
  // leaf from every public surface, BR-DISC-05), while RFQs may still pick the leaf itself. A Hidden category is refused
  // for new RFQs since D-31 approved FF_CATEGORY_HIDDEN_RULES (B-52, BR-CAT-06).
  const root = await db.category.create({
    data: {
      id: randomUUID(),
      name: `Matrix root ${t}`,
      slug: `m3-matrix-root-${t}`,
      status: "active",
      visibility: "hidden",
      parentId: null,
      position: 9000,
    },
  });
  const cat = await db.category.create({
    data: {
      id: randomUUID(),
      name: `Matrix category ${t}`,
      slug: `m3-matrix-cat-${t}`,
      status: "active",
      visibility: "public",
      parentId: root.id,
      position: 0,
    },
  });
  const buyer = await buyerCompany(t);
  const s = await supplierCompany(t, { roles: SUP_ROLES, categoryId: cat.id });
  const s2 = await supplierCompany(token(), { categoryId: cat.id });
  return { t, cat, buyer, s, s2 };
}
type World = Awaited<ReturnType<typeof world>>;

async function inquiry(
  w: World,
  o: { status?: string; supplierId?: string; buyerCompanyId?: string; createdById?: string } = {},
) {
  const id = randomUUID();
  const at = new Date(Date.now() - 60_000);
  const by = o.createdById ?? w.buyer.owner.id;
  const row = await db.inquiry.create({
    data: {
      id,
      buyerCompanyId: o.buyerCompanyId ?? w.buyer.id,
      supplierId: o.supplierId ?? w.s.id,
      createdById: by,
      quantity: 2000,
      unit: "pcs",
      status: (o.status ?? "replied") as never,
      lastMessageAt: at,
      createdAt: at,
    },
  });
  await db.message.create({
    data: {
      id: randomUUID(),
      threadType: "inquiry",
      threadId: id,
      senderId: by,
      body: `Matrix inquiry ${w.t}: price for 2,000 jute totes? (fictional)`,
      attachmentFileIds: [],
      createdAt: at,
    },
  });
  return row;
}

async function rfq(
  w: World,
  o: {
    status?: string;
    visibility?: "all_verified" | "exporters_only" | "invited";
    deadline?: Date;
    buyerCompanyId?: string;
    createdById?: string;
    heldAt?: Date;
    deletedAt?: Date;
    files?: string[];
  } = {},
) {
  const status = o.status ?? "published";
  return db.rfq.create({
    data: {
      id: randomUUID(),
      buyerCompanyId: o.buyerCompanyId ?? w.buyer.id,
      createdById: o.createdById ?? w.buyer.owner.id,
      title: `Matrix jute totes ${token()} (fictional)`,
      description: "<p>Natural jute, 40 x 35 cm, two-colour logo print (fictional).</p>",
      categoryId: w.cat.id,
      quantity: 2000,
      unit: "pcs",
      incoterm: "FOB",
      currency: "USD",
      destinationCountry: "DE",
      destinationPort: "Hamburg",
      visibility: o.visibility ?? "all_verified",
      deadline: status === "draft" ? null : (o.deadline ?? new Date(Date.now() + 10 * DAY)),
      status: status as never,
      publishedAt: status === "draft" ? null : new Date(),
      heldAt: o.heldAt ?? null,
      deletedAt: o.deletedAt ?? null,
      attachmentFileIds: o.files ?? [],
    },
  });
}

async function quotation(
  w: World,
  o: {
    rfqId?: string | null;
    inquiryId?: string | null;
    supplierId?: string;
    buyerCompanyId?: string;
    status?: "draft" | "submitted" | "revision_requested" | "revised";
    files?: string[];
  },
) {
  const status = o.status ?? "submitted";
  return db.quotation.create({
    data: {
      id: randomUUID(),
      supplierId: o.supplierId ?? w.s.id,
      buyerCompanyId: o.buyerCompanyId ?? w.buyer.id,
      rfqId: o.rfqId ?? null,
      inquiryId: o.inquiryId ?? null,
      quantity: 2000,
      unit: "pcs",
      unitPriceMinor: 150n,
      totalMinor: 300_000n,
      currency: "USD",
      moq: 500,
      leadTimeDays: 30,
      incoterm: "FOB",
      port: "Chattogram",
      paymentTerms: "30% deposit, 70% before shipment",
      validUntil: new Date("2099-12-31"),
      status,
      submittedAt: status === "draft" ? null : new Date(),
      ...(status === "revision_requested"
        ? { revisionRequestNote: "Please lower the unit price", decidedAt: new Date() }
        : {}),
      attachmentFileIds: o.files ?? [],
    },
  });
}

/** An RFQ of B in Shortlisted with one shortlisted, submitted quotation of S (the BQT-07 target). */
async function shortlistedQuote(w: World) {
  const r = await rfq(w, { status: "shortlisted" });
  const q = await quotation(w, { rfqId: r.id });
  return db.quotation.update({ where: { id: q.id }, data: { shortlisted: true, shortlistedAt: new Date() } });
}

/** An RFQ of B in Quotes Received with one submitted quotation of S (the BQT-03..06 target). */
async function openQuote(w: World) {
  const r = await rfq(w, { status: "quotes_received" });
  return quotation(w, { rfqId: r.id });
}

// ---- the matrix runner ---------------------------------------------------------------------------------------------

interface Op {
  id: string;
  /** Key holders. */
  holders: Actor[];
  /** Success status for a holder. */
  ok?: number;
  /** A console API (auth "staff"): non-staff are refused with `staff_only`. */
  admin?: boolean;
  /** One call; `holder` = the actor holds the key, so the call targets a fresh record of its own. */
  run: (ctx: APIRequestContext, holder: boolean) => Promise<Res>;
}

function expected(op: Op, actor: Actor): { status: number; reason?: string } {
  if (op.holders.includes(actor)) return { status: op.ok ?? 200 };
  if (actor === "guest") return { status: 401 };
  return { status: 403, reason: op.admin && !actor.startsWith("staff:") ? "staff_only" : "missing_permission" };
}

async function sessions(w: World): Promise<Map<Actor, APIRequestContext>> {
  const m = new Map<Actor, APIRequestContext>();
  m.set("guest", await newCtx());
  await Promise.all([
    ...BUYER_ROLES.map(async (r) => m.set(`buyer:${r}`, await userCtx(w.buyer[r].email))),
    ...SUP_ROLES.map(async (r) => m.set(`supplier:${r}`, await userCtx(w.s.members[r].email))),
    ...STAFF_ROLES.map(async (r) =>
      m.set(`staff:${r}`, (await staffCtx([r], `m3mx-${r.replace(/_/g, "-")}-${w.t.slice(0, 6)}`)).ctx),
    ),
  ]);
  return m;
}

/** Runs every op as every actor (actors in parallel, each actor's ops in order) and returns the mismatches. */
async function runMatrix(ops: Op[], ctxs: Map<Actor, APIRequestContext>) {
  const failures: string[] = [];
  let checked = 0;
  await Promise.all(
    ACTORS.map(async (actor) => {
      for (const op of ops) {
        const want = expected(op, actor);
        const holder = op.holders.includes(actor);
        const r = await op.run(ctxs.get(actor)!, holder);
        checked++;
        if (r.status !== want.status)
          failures.push(`${op.id} as ${actor}: ${r.status}${r.reason ? ` (${r.reason})` : ""}, expected ${want.status}`);
        else if (want.reason && r.reason !== want.reason)
          failures.push(`${op.id} as ${actor}: 403 reason ${r.reason}, expected ${want.reason}`);
      }
    }),
  );
  return { failures: failures.sort(), checked };
}

function report(label: string, out: { failures: string[]; checked: number }, ops: Op[]) {
  expect(out.checked, `${label}: every actor × every op ran`).toBe(ops.length * ACTORS.length);
  expect(out.failures, `${label}\n${out.failures.join("\n")}`).toEqual([]);
}

// ---- 1. API matrix -------------------------------------------------------------------------------------------------

test.describe("@WF-019 @WF-044 @WF-045 M3 inquiry APIs × every role", () => {
  test("@WF-019 @WF-044 @WF-045 INQ-02..10 and SINQ-01..12 answer each actor per buyer/supplier.inquiries keys (SINQ-09..12 saved replies: FF_SAVED_REPLIES, B-73)", async () => {
    test.setTimeout(300_000);
    const w = await world();
    const ctxs = await sessions(w);
    const shared = await inquiry(w, { status: "replied" });
    const target = async (holder: boolean, status = "replied") => (holder ? await inquiry(w, { status }) : shared).publicId;
    const B = "/api/v1/buyer/inquiries";
    const S = "/api/v1/supplier/inquiries";
    const SR = "/api/v1/supplier/saved-replies";
    // B-73 (FF_SAVED_REPLIES, approved D-31): supplier.inquiries.write; a holder edits / deletes a reply of its own company.
    const savedReply = () => db.savedReply.create({ data: { supplierId: w.s.id, body: `Matrix saved reply ${token()} (fictional)` } });
    const sharedReply = await savedReply();
    const ops: Op[] = [
      { id: "INQ-02 GET list", holders: B_VIEW, run: (c) => call(c, "GET", B) },
      { id: "INQ-03 GET detail", holders: B_VIEW, run: (c) => call(c, "GET", `${B}/${shared.publicId}`) },
      { id: "INQ-04 GET messages", holders: B_VIEW, run: (c) => call(c, "GET", `${B}/${shared.publicId}/messages`) },
      {
        id: "INQ-05 POST message",
        holders: B_WRITE,
        ok: 201,
        run: async (c, h) => call(c, "POST", `${B}/${await target(h)}/messages`, { body: `Matrix follow-up ${w.t}` }),
      },
      { id: "INQ-06 POST read", holders: B_VIEW, run: (c) => call(c, "POST", `${B}/${shared.publicId}/read`) },
      {
        id: "INQ-07 POST request-quotation",
        holders: B_WRITE,
        run: async (c, h) => call(c, "POST", `${B}/${await target(h)}/request-quotation`),
      },
      {
        id: "INQ-08 POST convert-to-rfq",
        holders: B_WRITE,
        ok: 201,
        run: async (c, h) => call(c, "POST", `${B}/${await target(h)}/convert-to-rfq`),
      },
      { id: "INQ-09 POST close", holders: B_WRITE, run: async (c, h) => call(c, "POST", `${B}/${await target(h)}/close`) },
      {
        id: "INQ-10 POST report",
        holders: B_WRITE,
        ok: 201,
        run: async (c, h) => call(c, "POST", `${B}/${await target(h)}/report`, { reason: "spam" }),
      },
      { id: "SINQ-01 GET list", holders: S_INQ_VIEW, run: (c) => call(c, "GET", S) },
      { id: "SINQ-02 GET detail", holders: S_INQ_VIEW, run: (c) => call(c, "GET", `${S}/${shared.publicId}`) },
      { id: "SINQ-03 GET messages", holders: S_INQ_VIEW, run: (c) => call(c, "GET", `${S}/${shared.publicId}/messages`) },
      {
        id: "SINQ-04 POST reply",
        holders: S_WRITE,
        ok: 201,
        run: async (c, h) => call(c, "POST", `${S}/${await target(h, "sent")}/messages`, { body: `Matrix reply ${w.t}` }),
      },
      { id: "SINQ-05 POST read", holders: S_INQ_VIEW, run: (c) => call(c, "POST", `${S}/${shared.publicId}/read`) },
      {
        id: "SINQ-06 POST assign",
        holders: S_WRITE,
        run: (c) => call(c, "POST", `${S}/${shared.publicId}/assign`, { assigneeUserId: null }),
      },
      { id: "SINQ-07 POST close", holders: S_WRITE, run: async (c, h) => call(c, "POST", `${S}/${await target(h, "sent")}/close`) },
      { id: "SINQ-09 GET saved replies", holders: S_WRITE, run: (c) => call(c, "GET", SR) },
      { id: "SINQ-10 POST saved reply", holders: S_WRITE, ok: 201, run: (c) => call(c, "POST", SR, { body: `Thanks ${token()}` }) },
      {
        id: "SINQ-11 PATCH saved reply",
        holders: S_WRITE,
        run: async (c, h) => call(c, "PATCH", `${SR}/${(h ? await savedReply() : sharedReply).id}`, { body: "Edited", version: 1 }),
      },
      {
        id: "SINQ-12 DELETE saved reply",
        holders: S_WRITE,
        ok: 204,
        run: async (c, h) => call(c, "DELETE", `${SR}/${(h ? await savedReply() : sharedReply).id}`),
      },
    ];
    report("inquiries", await runMatrix(ops, ctxs), ops);
    // The refused writes left the shared inquiry as it was: still Replied, no message from a refused actor.
    expect((await db.inquiry.findUniqueOrThrow({ where: { id: shared.id } })).status).toBe("replied");
    expect(await db.message.count({ where: { threadId: shared.id } })).toBe(1);
    expect(await db.flagHit.count({ where: { targetType: "inquiry", targetId: shared.id } })).toBe(0);
    // The refused saved-reply writes left S's shared reply as it was.
    expect(await db.savedReply.findUniqueOrThrow({ where: { id: sharedReply.id } })).toMatchObject({ version: 1, body: sharedReply.body });
  });
});

test.describe("@WF-014 @WF-015 @WF-016 @WF-017 @WF-018 @WF-046 M3 RFQ APIs × every role", () => {
  test("@WF-014 @WF-015 @WF-016 @WF-017 @WF-018 @WF-046 RFQ-01..10 and SRFQ-01..06 answer each actor per buyer/supplier.rfqs keys (SRFQ-06: FF_RFQ_FEED_RULES)", async () => {
    test.setTimeout(300_000);
    const w = await world();
    const ctxs = await sessions(w);
    const draft = await rfq(w, { status: "draft" });
    const quoting = await rfq(w, { status: "quotes_received" });
    const qa = await quotation(w, { rfqId: quoting.id });
    const qb = await quotation(w, { rfqId: quoting.id, supplierId: w.s2.id });
    const open = await rfq(w, { status: "published" });
    const fresh = async (holder: boolean, status: string, fallback = draft) =>
      (holder ? await rfq(w, { status }) : fallback).publicId;
    const B = "/api/v1/buyer/rfqs";
    const S = "/api/v1/supplier/rfqs";
    const ops: Op[] = [
      {
        id: "RFQ-01 POST create",
        holders: B_WRITE,
        ok: 201,
        run: (c) =>
          call(
            c,
            "POST",
            B,
            {
              title: `Matrix jute totes ${token()} (fictional)`,
              categoryId: w.cat.id,
              description: "<p>Natural jute, 40 x 35 cm (fictional).</p>",
              quantity: 1000,
              unit: "pcs",
            },
            idem(),
          ),
      },
      {
        id: "RFQ-02 PATCH draft",
        holders: B_WRITE,
        run: async (c, h) => call(c, "PATCH", `${B}/${await fresh(h, "draft")}`, { version: 1, quantity: 2500 }),
      },
      { id: "RFQ-03 POST publish", holders: B_WRITE, run: async (c, h) => call(c, "POST", `${B}/${await fresh(h, "draft")}/publish`) },
      { id: "RFQ-04 GET list", holders: B_VIEW, run: (c) => call(c, "GET", B) },
      { id: "RFQ-05 GET detail", holders: B_VIEW, run: (c) => call(c, "GET", `${B}/${quoting.publicId}`) },
      { id: "RFQ-06 GET quotations", holders: B_VIEW, run: (c) => call(c, "GET", `${B}/${quoting.publicId}/quotations`) },
      {
        id: "RFQ-07 GET compare",
        holders: B_VIEW,
        run: (c) => call(c, "GET", `${B}/${quoting.publicId}/compare?quotationIds=${qa.publicId}&quotationIds=${qb.publicId}`),
      },
      { id: "RFQ-08 POST close", holders: B_WRITE, run: async (c, h) => call(c, "POST", `${B}/${await fresh(h, "awarded", open)}/close`) },
      {
        id: "RFQ-09 POST cancel",
        holders: B_WRITE,
        run: async (c, h) =>
          call(c, "POST", `${B}/${await fresh(h, "published", open)}/cancel`, { reason: "Budget moved to next season" }),
      },
      { id: "RFQ-10 DELETE draft", holders: B_WRITE, ok: 204, run: async (c, h) => call(c, "DELETE", `${B}/${await fresh(h, "draft")}?version=1`) },
      { id: "SRFQ-01 GET feed", holders: S_RFQ_VIEW, run: (c) => call(c, "GET", `${S}?view=all`) },
      { id: "SRFQ-02 GET detail", holders: S_RFQ_VIEW, run: (c) => call(c, "GET", `${S}/${open.publicId}`) },
      { id: "SRFQ-03 PUT saved", holders: S_WRITE, run: (c) => call(c, "PUT", `${S}/${open.publicId}/saved`) },
      { id: "SRFQ-04 DELETE saved", holders: S_WRITE, run: (c) => call(c, "DELETE", `${S}/${open.publicId}/saved`) },
      { id: "SRFQ-05 POST not-interested", holders: S_WRITE, run: (c) => call(c, "POST", `${S}/${open.publicId}/not-interested`) },
      // FF_RFQ_FEED_RULES (approved D-31): a holder undoes its company's Not interested; supplier.rfqs.write.
      { id: "SRFQ-06 DELETE not-interested", holders: S_WRITE, run: (c) => call(c, "DELETE", `${S}/${open.publicId}/not-interested`) },
    ];
    report("rfqs", await runMatrix(ops, ctxs), ops);
    // The refused writes changed nothing on B's shared RFQs.
    expect(await db.rfq.findUniqueOrThrow({ where: { id: draft.id } })).toMatchObject({ status: "draft", version: 1, deletedAt: null });
    expect(await db.rfq.findUniqueOrThrow({ where: { id: open.id } })).toMatchObject({ status: "published", cancelReason: null });
    expect((await db.rfq.findUniqueOrThrow({ where: { id: quoting.id } })).status).toBe("quotes_received");
  });
});

test.describe("@WF-017 @WF-018 @WF-019 @WF-047 @WF-048 M3 quotation APIs × every role", () => {
  test("@WF-017 @WF-018 @WF-019 @WF-047 @WF-048 BQT-01..09 and SQT-01..14 answer each actor per buyer/supplier.quotations keys (BQT-08/09, SQT-13/14: FF_RFQ_MESSAGES B-71; SQT-09..12: FF_QUOTATION_TEMPLATES B-08)", async () => {
    test.setTimeout(300_000);
    const w = await world();
    const ctxs = await sessions(w);
    const sharedQ = await openQuote(w);
    const sharedDraft = await quotation(w, { rfqId: (await rfq(w)).id, status: "draft" });
    const open = await rfq(w, { status: "published" });
    const bq = async (h: boolean) => (h ? await openQuote(w) : sharedQ).publicId;
    const sq = async (h: boolean, status: "draft" | "submitted" | "revision_requested", fallback = sharedDraft) =>
      (h ? await quotation(w, { rfqId: (await rfq(w, { status: status === "draft" ? "published" : "quotes_received" })).id, status }) : fallback)
        .publicId;
    const B = "/api/v1/buyer/quotations";
    const S = "/api/v1/supplier/quotations";
    const T = "/api/v1/supplier/quotation-templates";
    const price = { amountMinor: 140, currency: "USD" };
    // B-08 (FF_QUOTATION_TEMPLATES, approved D-31): supplier.quotations.write; a holder edits / deletes a template of its own.
    const template = () => db.quotationTemplate.create({ data: { supplierId: w.s.id, name: `Matrix template ${token()}`, terms: {} } });
    const sharedTemplate = await template();
    const ops: Op[] = [
      { id: "BQT-01 GET list", holders: B_VIEW, run: (c) => call(c, "GET", B) },
      { id: "BQT-02 GET detail", holders: B_VIEW, run: (c) => call(c, "GET", `${B}/${sharedQ.publicId}`) },
      { id: "BQT-03 POST shortlist", holders: B_WRITE, run: async (c, h) => call(c, "POST", `${B}/${await bq(h)}/shortlist`) },
      {
        id: "BQT-04 POST request-revision",
        holders: B_WRITE,
        run: async (c, h) => call(c, "POST", `${B}/${await bq(h)}/request-revision`, { note: "Please lower the unit price" }),
      },
      {
        id: "BQT-05 POST reject",
        holders: B_WRITE,
        run: async (c, h) => call(c, "POST", `${B}/${await bq(h)}/reject`, REJECT_BODY),
      },
      { id: "BQT-06 POST accept", holders: B_WRITE, run: async (c, h) => call(c, "POST", `${B}/${await bq(h)}/accept`, undefined, idem()) },
      {
        // B-74 (FF_QUOTATION_REASON_CODES, approved D-31): a buyer may un-shortlist while the RFQ is open.
        id: "BQT-07 DELETE shortlist",
        holders: B_WRITE,
        run: async (c, h) => call(c, "DELETE", `${B}/${h ? (await shortlistedQuote(w)).publicId : sharedQ.publicId}/shortlist`),
      },
      // B-71 (FF_RFQ_MESSAGES, approved D-31): the quotation thread; read with buyer.quotations.view, post with .respond.
      { id: "BQT-08 GET messages", holders: B_VIEW, run: (c) => call(c, "GET", `${B}/${sharedQ.publicId}/messages`) },
      {
        id: "BQT-09 POST message",
        holders: B_WRITE,
        ok: 201,
        run: (c) => call(c, "POST", `${B}/${sharedQ.publicId}/messages`, { body: "Matrix message" }),
      },
      { id: "SQT-01 GET list", holders: S_QT_VIEW, run: (c) => call(c, "GET", S) },
      {
        id: "SQT-02 POST create",
        holders: S_WRITE,
        ok: 201,
        run: async (c, h) => call(c, "POST", S, { rfqId: (h ? await rfq(w) : open).publicId, unitPrice: price }, idem()),
      },
      { id: "SQT-03 GET detail", holders: S_QT_VIEW, run: (c) => call(c, "GET", `${S}/${sharedQ.publicId}`) },
      {
        id: "SQT-04 PATCH draft",
        holders: S_WRITE,
        run: async (c, h) => call(c, "PATCH", `${S}/${await sq(h, "draft")}`, { editVersion: 1, quantity: 3000 }),
      },
      { id: "SQT-05 POST submit", holders: S_WRITE, run: async (c, h) => call(c, "POST", `${S}/${await sq(h, "draft")}/submit`) },
      {
        id: "SQT-06 POST withdraw",
        holders: S_WRITE,
        run: async (c, h) =>
          call(c, "POST", `${S}/${await sq(h, "submitted", sharedQ)}/withdraw`, { reason: "Raw material prices changed" }),
      },
      {
        id: "SQT-07 POST revise",
        holders: S_WRITE,
        run: async (c, h) =>
          call(c, "POST", `${S}/${await sq(h, "revision_requested", sharedQ)}/revise`, { unitPrice: price }, idem()),
      },
      { id: "SQT-08 DELETE draft", holders: S_WRITE, ok: 204, run: async (c, h) => call(c, "DELETE", `${S}/${await sq(h, "draft")}`) },
      { id: "SQT-09 GET templates", holders: S_WRITE, run: (c) => call(c, "GET", T) },
      { id: "SQT-10 POST template", holders: S_WRITE, ok: 201, run: (c) => call(c, "POST", T, { name: `Matrix ${token()}`, terms: {} }) },
      {
        id: "SQT-11 PATCH template",
        holders: S_WRITE,
        run: async (c, h) => call(c, "PATCH", `${T}/${(h ? await template() : sharedTemplate).id}`, { version: 1, name: `Matrix ${token()}` }),
      },
      {
        id: "SQT-12 DELETE template",
        holders: S_WRITE,
        ok: 204,
        run: async (c, h) => call(c, "DELETE", `${T}/${(h ? await template() : sharedTemplate).id}`),
      },
      // B-71: the supplier side reads with supplier.quotations.view and posts with supplier.quotations.write.
      { id: "SQT-13 GET messages", holders: S_QT_VIEW, run: (c) => call(c, "GET", `${S}/${sharedQ.publicId}/messages`) },
      {
        id: "SQT-14 POST message",
        holders: S_WRITE,
        ok: 201,
        run: (c) => call(c, "POST", `${S}/${sharedQ.publicId}/messages`, { body: "Matrix message" }),
      },
    ];
    report("quotations", await runMatrix(ops, ctxs), ops);
    // The refused writes changed nothing: the shared quotation is still Submitted and not shortlisted, no order exists
    // for it, the shared draft is untouched and no quotation was created on the shared open RFQ.
    expect(await db.quotation.findUniqueOrThrow({ where: { id: sharedQ.id } })).toMatchObject({ status: "submitted", shortlisted: false });
    expect(await db.order.count({ where: { quotationId: sharedQ.id } })).toBe(0);
    expect(await db.quotation.findUniqueOrThrow({ where: { id: sharedDraft.id } })).toMatchObject({ status: "draft", editVersion: 1, quantity: 2000 });
    expect(await db.quotation.count({ where: { rfqId: open.id } })).toBe(0);
    expect(await db.quotationTemplate.findUniqueOrThrow({ where: { id: sharedTemplate.id } })).toMatchObject({ version: 1, name: sharedTemplate.name });
  });
});

test.describe("@WF-067 M3 trade monitoring APIs × every role", () => {
  test("@WF-067 ATRD-01..14 answer each actor per admin.trade.view / .flag / .manage (Finance none; ATRD-13/14: FF_TRADE_HOLD B-70); CRON-02/03 refuse every session", async () => {
    test.setTimeout(300_000);
    const w = await world();
    const ctxs = await sessions(w);
    const inq = await inquiry(w);
    const live = await rfq(w);
    const q = await openQuote(w);
    const flag = async () =>
      db.flagHit.create({
        data: {
          targetType: "inquiry",
          targetId: inq.id,
          ruleId: null,
          action: "flag",
          reason: `Matrix flag ${w.t}`,
          reasonCode: "spam",
          status: "open",
        },
      });
    const sharedFlag = await flag();
    // B-70 (FF_TRADE_HOLD, approved D-31): an inquiry held by an open `hold` hit; each holder releases / closes its own.
    const held = async () => {
      const i = await inquiry(w);
      const hit = await db.flagHit.create({
        data: { targetType: "inquiry", targetId: i.id, ruleId: null, action: "hold", severity: "high", reason: `Matrix hold ${w.t}`, status: "open" },
      });
      await db.inquiry.update({ where: { id: i.id }, data: { heldAt: new Date(), holdFlagHitId: hit.id } });
      return i.publicId;
    };
    const heldShared = await held();
    const TR = `/api/v1/admin/trade/inquiries/${inq.publicId}`;
    const ops: Op[] = [
      { id: "ATRD-01 GET inquiries", holders: T_VIEW, admin: true, run: (c) => call(c, "GET", "/api/v1/admin/inquiries") },
      { id: "ATRD-02 GET inquiry", holders: T_VIEW, admin: true, run: (c) => call(c, "GET", `/api/v1/admin/inquiries/${inq.publicId}`) },
      { id: "ATRD-03 GET rfqs", holders: T_VIEW, admin: true, run: (c) => call(c, "GET", "/api/v1/admin/rfqs") },
      { id: "ATRD-04 GET rfq", holders: T_VIEW, admin: true, run: (c) => call(c, "GET", `/api/v1/admin/rfqs/${live.publicId}`) },
      { id: "ATRD-05 GET quotations", holders: T_VIEW, admin: true, run: (c) => call(c, "GET", "/api/v1/admin/quotations") },
      { id: "ATRD-06 GET quotation", holders: T_VIEW, admin: true, run: (c) => call(c, "GET", `/api/v1/admin/quotations/${q.publicId}`) },
      {
        id: "ATRD-07 POST flag",
        holders: T_FLAG,
        admin: true,
        ok: 201,
        run: async (c, h) =>
          call(c, "POST", `/api/v1/admin/trade/inquiries/${(h ? await inquiry(w) : inq).publicId}/flags`, { reason: "spam" }),
      },
      {
        // B-75 (FF_TRADE_ESCALATION, approved D-31): Escalate needs admin.trade.manage; each holder escalates its own case.
        id: "ATRD-08 POST escalate",
        holders: T_MANAGE,
        admin: true,
        run: async (c, h) =>
          call(
            c,
            "POST",
            `${h ? `/api/v1/admin/trade/inquiries/${(await inquiry(w)).publicId}` : TR}/escalate`,
            { reason: "Needs a senior look" },
          ),
      },
      { id: "ATRD-09 POST assign", holders: T_MANAGE, admin: true, run: (c) => call(c, "POST", `${TR}/assign`, { assigneeUserId: null }) },
      {
        id: "ATRD-10 POST note",
        holders: T_MANAGE,
        admin: true,
        ok: 201,
        run: (c) => call(c, "POST", `${TR}/notes`, { body: `Matrix note ${w.t}` }),
      },
      {
        id: "ATRD-11 POST remove rfq",
        holders: T_MANAGE,
        admin: true,
        run: async (c, h) =>
          call(c, "POST", `/api/v1/admin/rfqs/${(h ? await rfq(w) : live).publicId}/remove`, { reason: "Policy violation" }),
      },
      {
        id: "ATRD-12 POST clear flag",
        holders: T_FLAG,
        admin: true,
        run: async (c, h) => call(c, "POST", `${TR}/flags/${(h ? await flag() : sharedFlag).id}/clear`),
      },
      {
        id: "ATRD-13 POST release",
        holders: T_MANAGE,
        admin: true,
        run: async (c, h) => call(c, "POST", `/api/v1/admin/trade/inquiries/${h ? await held() : heldShared}/release`),
      },
      {
        id: "ATRD-14 POST close-held",
        holders: T_MANAGE,
        admin: true,
        run: async (c, h) =>
          call(c, "POST", `/api/v1/admin/trade/inquiries/${h ? await held() : heldShared}/close-held`, { reason: "Spam" }),
      },
    ];
    report("trade monitoring", await runMatrix(ops, ctxs), ops);
    // Refused writes changed nothing: the live RFQ is still Published, the shared flag still open.
    expect((await db.rfq.findUniqueOrThrow({ where: { id: live.id } })).status).toBe("published");
    expect((await db.flagHit.findUniqueOrThrow({ where: { id: sharedFlag.id } })).status).toBe("open");
    // ... and the shared held inquiry is still held, open and its holding hit unresolved.
    const stillHeld = await db.inquiry.findUniqueOrThrow({ where: { publicId: heldShared } });
    expect(stillHeld.heldAt).not.toBeNull();
    expect(stillHeld.status).toBe("replied");
    expect((await db.flagHit.findUniqueOrThrow({ where: { id: stillHeld.holdFlagHitId! } })).status).toBe("open");

    // CRON-02/03: Authorization: Bearer CRON_SECRET only; a user or staff session (and a wrong secret) is 401.
    const failures: string[] = [];
    for (const path of ["/api/cron/quotations-expire", "/api/cron/rfqs-expire"]) {
      const url = `${path}?now=2001-02-01T00:00:00Z`;
      for (const actor of ACTORS) {
        const r = await call(ctxs.get(actor)!, "GET", url);
        if (r.status !== 401) failures.push(`${path} as ${actor}: ${r.status}, expected 401`);
      }
      const wrong = await call(ctxs.get("staff:super_admin")!, "GET", url, undefined, { authorization: "Bearer not-the-secret" });
      if (wrong.status !== 401) failures.push(`${path} with a wrong secret: ${wrong.status}, expected 401`);
    }
    expect(failures, failures.join("\n")).toEqual([]);
  });
});

// ---- 2. UPL-05 trade files -----------------------------------------------------------------------------------------

async function privateFile(
  purpose: "rfq_attachment" | "quotation_attachment" | "inquiry_attachment",
  ownerId: string,
  company: { kind: "buyer" | "supplier"; id: string },
  t: string,
) {
  const id = randomUUID();
  return db.fileObject.create({
    data: {
      id,
      storageKey: `private/${purpose}/${id}.pdf`,
      driver: "local",
      visibility: "private",
      mime: "application/pdf",
      sizeBytes: 2048,
      sha256: id.replace(/-/g, "").padEnd(64, "0"),
      originalName: `matrix-${t}.pdf`,
      purpose,
      status: "ready",
      ownerId,
      companyKind: company.kind,
      companyId: company.id,
    },
  });
}
const attach = (fileId: string, type: string, entityId: string) =>
  db.fileObject.update({ where: { id: fileId }, data: { status: "attached", attachedType: type, attachedId: entityId } });

test.describe("@WF-017 @WF-019 @WF-045 @WF-047 UPL-05 trade files × every role", () => {
  test("@WF-017 @WF-019 @WF-045 @WF-047 RFQ, quotation and inquiry files: 302 for the parties holding the purpose's view key and staff with admin.trade.view, 404 for everyone else; internal-note files never reach the buyer or staff", async () => {
    test.setTimeout(300_000);
    const w = await world();
    const ctxs = await sessions(w);
    // RFQ file: uploaded by B's owner, listed on B's published all_verified RFQ.
    const rf = await privateFile("rfq_attachment", w.buyer.owner.id, { kind: "buyer", id: w.buyer.id }, w.t);
    const r = await rfq(w, { files: [rf.id] });
    await attach(rf.id, "Rfq", r.id);
    // Quotation file: uploaded by S's sales member, listed on S's submitted quotation to B.
    const qf = await privateFile("quotation_attachment", w.s.members.sales.id, { kind: "supplier", id: w.s.id }, w.t);
    const quoting = await rfq(w, { status: "quotes_received" });
    const q = await quotation(w, { rfqId: quoting.id, files: [qf.id] });
    await attach(qf.id, "Quotation", q.id);
    // Inquiry files: a supplier reply with a file and an internal note with a file.
    const inq = await inquiry(w);
    const message = async (internal: boolean) => {
      const f = await privateFile("inquiry_attachment", w.s.members.sales.id, { kind: "supplier", id: w.s.id }, w.t);
      const m = await db.message.create({
        data: {
          id: randomUUID(),
          threadType: "inquiry",
          threadId: inq.id,
          senderId: w.s.members.sales.id,
          body: `Matrix ${internal ? "internal note" : "reply"} ${w.t}`,
          isInternal: internal,
          attachmentFileIds: [f.id],
        },
      });
      await attach(f.id, "Message", m.id);
      return f;
    };
    const reply = await message(false);
    const note = await message(true);

    const staffTrade = T_VIEW;
    const cases: { label: string; id: string; readers: Actor[] }[] = [
      { label: "rfq_attachment", id: rf.id, readers: [...B_VIEW, ...S_RFQ_VIEW, ...staffTrade] },
      { label: "quotation_attachment", id: qf.id, readers: [...B_VIEW, ...S_QT_VIEW, ...staffTrade] },
      { label: "inquiry_attachment (reply)", id: reply.id, readers: [...B_VIEW, ...S_INQ_VIEW, ...staffTrade] },
      { label: "inquiry_attachment (internal note)", id: note.id, readers: [...S_INQ_VIEW] },
    ];
    const failures: string[] = [];
    let checked = 0;
    await Promise.all(
      ACTORS.map(async (actor) => {
        for (const c of cases) {
          const want = actor === "guest" ? 401 : c.readers.includes(actor) ? 302 : 404;
          const res = await call(ctxs.get(actor)!, "GET", `/api/v1/uploads/${c.id}/content`);
          checked++;
          if (res.status !== want) failures.push(`UPL-05 ${c.label} as ${actor}: ${res.status}, expected ${want}`);
        }
      }),
    );
    expect(checked).toBe(cases.length * ACTORS.length);
    expect(failures.sort(), failures.join("\n")).toEqual([]);
    // Each 302 wrote one upload.accessed row; the refusals wrote none.
    for (const c of cases) {
      expect(await db.auditLog.count({ where: { entityId: c.id, action: "upload.accessed" } }), c.label).toBe(c.readers.length);
    }
  });
});

// ---- 3. ownership (404) and verification level ---------------------------------------------------------------------

test.describe("@WF-016 @WF-017 @WF-018 @WF-019 M3 cross-tenant (buyer)", () => {
  test("@WF-016 @WF-017 @WF-018 @WF-019 buyer A's Owner gets 404 on every read and write of buyer B's inquiry, RFQ and quotation, never sees them listed and changes nothing", async () => {
    test.setTimeout(180_000);
    const w = await world();
    const a = await buyerCompany(token());
    const ctx = await userCtx(a.owner.email);
    const inq = await inquiry(w);
    const draft = await rfq(w, { status: "draft" });
    const live = await rfq(w);
    const awarded = await rfq(w, { status: "awarded" });
    const quoting = await rfq(w, { status: "quotes_received" });
    const qa = await quotation(w, { rfqId: quoting.id });
    const qb = await quotation(w, { rfqId: quoting.id, supplierId: w.s2.id });
    const B = "/api/v1/buyer";
    const calls: [string, Method, string, unknown?, Record<string, string>?][] = [
      ["INQ-03", "GET", `${B}/inquiries/${inq.publicId}`],
      ["INQ-04", "GET", `${B}/inquiries/${inq.publicId}/messages`],
      ["INQ-05", "POST", `${B}/inquiries/${inq.publicId}/messages`, { body: "Hijack" }],
      ["INQ-06", "POST", `${B}/inquiries/${inq.publicId}/read`],
      ["INQ-07", "POST", `${B}/inquiries/${inq.publicId}/request-quotation`],
      ["INQ-08", "POST", `${B}/inquiries/${inq.publicId}/convert-to-rfq`],
      ["INQ-09", "POST", `${B}/inquiries/${inq.publicId}/close`],
      ["INQ-10", "POST", `${B}/inquiries/${inq.publicId}/report`, { reason: "spam" }],
      ["RFQ-02", "PATCH", `${B}/rfqs/${draft.publicId}`, { version: 1, quantity: 3 }],
      ["RFQ-03", "POST", `${B}/rfqs/${draft.publicId}/publish`],
      ["RFQ-05", "GET", `${B}/rfqs/${quoting.publicId}`],
      ["RFQ-06", "GET", `${B}/rfqs/${quoting.publicId}/quotations`],
      ["RFQ-07", "GET", `${B}/rfqs/${quoting.publicId}/compare?quotationIds=${qa.publicId}&quotationIds=${qb.publicId}`],
      ["RFQ-08", "POST", `${B}/rfqs/${awarded.publicId}/close`],
      ["RFQ-09", "POST", `${B}/rfqs/${live.publicId}/cancel`, { reason: "Budget moved to next season" }],
      ["RFQ-10", "DELETE", `${B}/rfqs/${draft.publicId}?version=1`],
      ["BQT-02", "GET", `${B}/quotations/${qa.publicId}`],
      ["BQT-03", "POST", `${B}/quotations/${qa.publicId}/shortlist`],
      ["BQT-04", "POST", `${B}/quotations/${qa.publicId}/request-revision`, { note: "Please lower the unit price" }],
      ["BQT-05", "POST", `${B}/quotations/${qa.publicId}/reject`, REJECT_BODY],
      ["BQT-06", "POST", `${B}/quotations/${qa.publicId}/accept`, undefined, idem()],
    ];
    const failures: string[] = [];
    for (const [id, method, url, data, headers] of calls) {
      const r = await call(ctx, method, url, data, headers);
      if (r.status !== 404) failures.push(`${id} ${method} ${url}: ${r.status}${r.reason ? ` (${r.reason})` : ""}, expected 404`);
      if (JSON.stringify(r.body ?? {}).includes(w.buyer.owner.email)) failures.push(`${id}: leaks buyer B data`);
    }
    for (const [list, ids] of [
      [`${B}/inquiries`, [inq.publicId]],
      [`${B}/rfqs`, [draft.publicId, live.publicId, awarded.publicId, quoting.publicId]],
      [`${B}/quotations`, [qa.publicId, qb.publicId]],
    ] as const) {
      const body = JSON.stringify((await call(ctx, "GET", list)).body);
      for (const id of ids) if (body.includes(id)) failures.push(`${list} lists buyer B's ${id}`);
    }
    expect(failures, failures.join("\n")).toEqual([]);
    expect((await db.inquiry.findUniqueOrThrow({ where: { id: inq.id } })).status).toBe("replied");
    expect(await db.message.count({ where: { threadId: inq.id } })).toBe(1);
    expect(await db.rfq.findUniqueOrThrow({ where: { id: draft.id } })).toMatchObject({ status: "draft", version: 1, deletedAt: null });
    expect((await db.rfq.findUniqueOrThrow({ where: { id: live.id } })).status).toBe("published");
    expect((await db.rfq.findUniqueOrThrow({ where: { id: awarded.id } })).status).toBe("awarded");
    expect(await db.quotation.findUniqueOrThrow({ where: { id: qa.id } })).toMatchObject({ status: "submitted", shortlisted: false });
    expect(await db.order.count({ where: { quotationId: qa.id } })).toBe(0);
  });
});

test.describe("@WF-044 @WF-045 @WF-046 @WF-047 @WF-048 M3 cross-tenant (supplier) and RFQ_VISIBLE", () => {
  test("@WF-044 @WF-045 @WF-047 @WF-048 another supplier gets 404 on S's inquiry and quotation (every read and write) and changes nothing", async () => {
    test.setTimeout(180_000);
    const w = await world();
    const other = await supplierCompany(token(), { roles: ["owner"] });
    const ctx = await userCtx(other.members.owner.email);
    const inq = await inquiry(w, { status: "sent" });
    const draft = await quotation(w, { rfqId: (await rfq(w)).id, status: "draft" });
    const sent = await quotation(w, { rfqId: (await rfq(w, { status: "quotes_received" })).id });
    const asked = await quotation(w, { rfqId: (await rfq(w, { status: "quotes_received" })).id, status: "revision_requested" });
    const S = "/api/v1/supplier";
    const calls: [string, Method, string, unknown?, Record<string, string>?][] = [
      ["SINQ-02", "GET", `${S}/inquiries/${inq.publicId}`],
      ["SINQ-03", "GET", `${S}/inquiries/${inq.publicId}/messages`],
      ["SINQ-04", "POST", `${S}/inquiries/${inq.publicId}/messages`, { body: "Hijack" }],
      ["SINQ-05", "POST", `${S}/inquiries/${inq.publicId}/read`],
      ["SINQ-06", "POST", `${S}/inquiries/${inq.publicId}/assign`, { assigneeUserId: null }],
      ["SINQ-07", "POST", `${S}/inquiries/${inq.publicId}/close`],
      ["SQT-02 (inquiry)", "POST", `${S}/quotations`, { inquiryId: inq.publicId }, idem()],
      ["SQT-03", "GET", `${S}/quotations/${sent.publicId}`],
      ["SQT-04", "PATCH", `${S}/quotations/${draft.publicId}`, { editVersion: 1, quantity: 1 }],
      ["SQT-05", "POST", `${S}/quotations/${draft.publicId}/submit`],
      ["SQT-06", "POST", `${S}/quotations/${sent.publicId}/withdraw`, { reason: "Raw material prices changed" }],
      ["SQT-07", "POST", `${S}/quotations/${asked.publicId}/revise`, { unitPrice: { amountMinor: 1, currency: "USD" } }, idem()],
      ["SQT-08", "DELETE", `${S}/quotations/${draft.publicId}`],
    ];
    const failures: string[] = [];
    for (const [id, method, url, data, headers] of calls) {
      const r = await call(ctx, method, url, data, headers);
      if (r.status !== 404) failures.push(`${id} ${method} ${url}: ${r.status}${r.reason ? ` (${r.reason})` : ""}, expected 404`);
    }
    for (const [list, id] of [
      [`${S}/inquiries`, inq.publicId],
      [`${S}/quotations`, sent.publicId],
    ] as const) {
      if (JSON.stringify((await call(ctx, "GET", list)).body).includes(id)) failures.push(`${list} lists S's ${id}`);
    }
    expect(failures, failures.join("\n")).toEqual([]);
    expect(await db.inquiry.findUniqueOrThrow({ where: { id: inq.id } })).toMatchObject({ status: "sent", assignedToId: null });
    expect(await db.message.count({ where: { threadId: inq.id } })).toBe(1);
    expect(await db.quotation.findUniqueOrThrow({ where: { id: draft.id } })).toMatchObject({ status: "draft", quantity: 2000 });
    expect((await db.quotation.findUniqueOrThrow({ where: { id: sent.id } })).status).toBe("submitted");
    expect((await db.quotation.findUniqueOrThrow({ where: { id: asked.id } })).status).toBe("revision_requested");
    expect(await db.quotation.count({ where: { supplierId: other.id } })).toBe(0);
  });

  test("@WF-046 @WF-047 RFQs failing RFQ_VISIBLE are 404 on SRFQ-02..05 and SQT-02: draft, held, deleted, closed and never quoted, exporters-only for a Verified supplier, invite-only for a supplier not invited", async () => {
    test.setTimeout(180_000);
    const w = await world();
    const ctx = await userCtx(w.s.members.sales.email);
    const hidden: [string, Awaited<ReturnType<typeof rfq>>][] = [
      ["draft", await rfq(w, { status: "draft" })],
      ["held", await rfq(w, { heldAt: new Date() })],
      ["deleted", await rfq(w, { deletedAt: new Date() })],
      ["closed, never quoted", await rfq(w, { status: "closed" })],
      ["exporters_only (S is Verified)", await rfq(w, { visibility: "exporters_only" })],
      ["invited (S not invited)", await rfq(w, { visibility: "invited" })],
    ];
    const S = "/api/v1/supplier";
    const failures: string[] = [];
    for (const [label, r] of hidden) {
      for (const [id, method, url, data, headers] of [
        ["SRFQ-02", "GET", `${S}/rfqs/${r.publicId}`],
        ["SRFQ-03", "PUT", `${S}/rfqs/${r.publicId}/saved`],
        ["SRFQ-04", "DELETE", `${S}/rfqs/${r.publicId}/saved`],
        ["SRFQ-05", "POST", `${S}/rfqs/${r.publicId}/not-interested`],
        ["SQT-02", "POST", `${S}/quotations`, { rfqId: r.publicId, unitPrice: { amountMinor: 140, currency: "USD" } }, idem()],
      ] as [string, Method, string, unknown?, Record<string, string>?][]) {
        const res = await call(ctx, method, url, data, headers);
        if (res.status !== 404) failures.push(`${label}: ${id} ${res.status}${res.reason ? ` (${res.reason})` : ""}, expected 404`);
      }
      const feed = JSON.stringify((await call(ctx, "GET", `${S}/rfqs?view=all`)).body);
      if (feed.includes(r.publicId)) failures.push(`${label}: listed in SRFQ-01`);
    }
    expect(failures, failures.join("\n")).toEqual([]);
    expect(await db.quotation.count({ where: { supplierId: w.s.id } })).toBe(0);
    expect(await db.savedItem.count({ where: { itemType: "rfq", itemId: { in: hidden.map(([, r]) => r.id) } } })).toBe(0);

    // Positive controls: a Verified Exporter sees and quotes the exporters-only RFQ; the invited supplier the
    // invite-only one (RFQ_QUOTABLE).
    const exporter = await supplierCompany(token(), { level: "verified_exporter", roles: ["sales"] });
    const ex = await userCtx(exporter.members.sales.email);
    const exRfq = hidden[4]![1];
    expect((await call(ex, "GET", `${S}/rfqs/${exRfq.publicId}`)).status).toBe(200);
    expect((await call(ex, "POST", `${S}/quotations`, { rfqId: exRfq.publicId, unitPrice: { amountMinor: 140, currency: "USD" } }, idem())).status).toBe(201);
    const invitee = await supplierCompany(token(), { roles: ["sales"] });
    const invRfq = hidden[5]![1];
    await db.rfqInvite.create({ data: { id: randomUUID(), rfqId: invRfq.id, supplierId: invitee.id } });
    const inv = await userCtx(invitee.members.sales.email);
    expect((await call(inv, "GET", `${S}/rfqs/${invRfq.publicId}`)).status).toBe(200);
    expect((await call(inv, "POST", `${S}/quotations`, { rfqId: invRfq.publicId, unitPrice: { amountMinor: 140, currency: "USD" } }, idem())).status).toBe(201);
  });

  test("@WF-046 @WF-047 BR-VER-13: an Unverified supplier sees an all_verified RFQ but is locked; quoting (create and submit) is 403 supplier_not_verified and nothing is written", async () => {
    test.setTimeout(120_000);
    const w = await world();
    const unv = await supplierCompany(token(), { level: "unverified", roles: ["owner"] });
    const ctx = await userCtx(unv.members.owner.email);
    const open = await rfq(w);
    const S = "/api/v1/supplier";
    const detail = await call(ctx, "GET", `${S}/rfqs/${open.publicId}`);
    expect(detail.status).toBe(200);
    expect(detail.body).toMatchObject({ quotable: false, quoteLock: { reason: "supplier_not_verified" } });
    const create = await call(ctx, "POST", `${S}/quotations`, { rfqId: open.publicId, unitPrice: { amountMinor: 140, currency: "USD" } }, idem());
    expect(create.status).toBe(403);
    expect(create.reason).toBe("supplier_not_verified");
    // A draft left from before a downgrade cannot be submitted either.
    const draft = await quotation(w, { rfqId: open.id, supplierId: unv.id, status: "draft" });
    const submit = await call(ctx, "POST", `${S}/quotations/${draft.publicId}/submit`);
    expect(submit.status).toBe(403);
    expect(submit.reason).toBe("supplier_not_verified");
    expect((await db.quotation.findUniqueOrThrow({ where: { id: draft.id } })).status).toBe("draft");
    expect(await db.quotation.count({ where: { supplierId: unv.id } })).toBe(1);
  });
});

// ---- 4. viewer accept, suspended supplier, impersonation, staff 2FA --------------------------------------------------

test.describe("@WF-017 @WF-018 @WF-019 buyer Viewer accept", () => {
  test("@WF-017 @WF-018 @WF-019 a buyer Viewer's accept (RFQ and inquiry quotation) is 403 missing_permission and creates no order; the Owner's accept succeeds", async () => {
    test.setTimeout(120_000);
    const w = await world();
    const viewer = await userCtx(w.buyer.viewer.email);
    const owner = await userCtx(w.buyer.owner.email);
    const onRfq = await openQuote(w);
    const onInquiry = await quotation(w, { inquiryId: (await inquiry(w, { status: "quoted" })).id });
    for (const q of [onRfq, onInquiry]) {
      const r = await call(viewer, "POST", `/api/v1/buyer/quotations/${q.publicId}/accept`, undefined, idem());
      expect(r.status, q.publicId).toBe(403);
      expect(r.reason).toBe("missing_permission");
      expect((await db.quotation.findUniqueOrThrow({ where: { id: q.id } })).status).toBe("submitted");
      expect(await db.order.count({ where: { quotationId: q.id } })).toBe(0);
    }
    const ok = await call(owner, "POST", `/api/v1/buyer/quotations/${onRfq.publicId}/accept`, undefined, idem());
    expect(ok.status).toBe(200);
    expect(await db.order.count({ where: { quotationId: onRfq.id } })).toBe(1);
  });
});

test.describe("@WF-044 @WF-045 @WF-046 @WF-047 @WF-048 suspended supplier company", () => {
  test("@WF-044 @WF-045 @WF-046 @WF-047 @WF-048 a suspended company's Owner reads inquiries, invited RFQs and quotations; every write is 403 supplier_suspended and nothing changes", async () => {
    test.setTimeout(120_000);
    const w = await world();
    const ss = await supplierCompany(token(), { status: "suspended", roles: ["owner"], categoryId: w.cat.id });
    const ctx = await userCtx(ss.members.owner.email);
    const inq = await inquiry(w, { status: "sent", supplierId: ss.id });
    const invited = await rfq(w, { visibility: "invited" });
    await db.rfqInvite.create({ data: { id: randomUUID(), rfqId: invited.id, supplierId: ss.id } });
    const draft = await quotation(w, { rfqId: invited.id, supplierId: ss.id, status: "draft" });
    const quoting = await rfq(w, { status: "quotes_received", visibility: "invited" });
    await db.rfqInvite.create({ data: { id: randomUUID(), rfqId: quoting.id, supplierId: ss.id } });
    const sent = await quotation(w, { rfqId: quoting.id, supplierId: ss.id });
    const asking = await rfq(w, { status: "quotes_received", visibility: "invited" });
    await db.rfqInvite.create({ data: { id: randomUUID(), rfqId: asking.id, supplierId: ss.id } });
    const asked = await quotation(w, { rfqId: asking.id, supplierId: ss.id, status: "revision_requested" });
    const S = "/api/v1/supplier";
    const failures: string[] = [];
    for (const [id, url] of [
      ["SINQ-01", `${S}/inquiries`],
      ["SINQ-02", `${S}/inquiries/${inq.publicId}`],
      ["SINQ-03", `${S}/inquiries/${inq.publicId}/messages`],
      ["SRFQ-01", `${S}/rfqs?view=all`],
      ["SRFQ-02", `${S}/rfqs/${invited.publicId}`],
      ["SQT-01", `${S}/quotations`],
      ["SQT-03", `${S}/quotations/${sent.publicId}`],
    ]) {
      const r = await call(ctx, "GET", url!);
      if (r.status !== 200) failures.push(`${id} GET: ${r.status}, expected 200 (read-only, not locked out)`);
    }
    const lock = await call(ctx, "GET", `${S}/rfqs/${invited.publicId}`);
    expect(lock.body).toMatchObject({ quotable: false, quoteLock: { reason: "supplier_suspended" } });
    // SINQ-05 (read receipt) uses the view key, which a suspended company keeps.
    const read = await call(ctx, "POST", `${S}/inquiries/${inq.publicId}/read`);
    if (read.status !== 200) failures.push(`SINQ-05: ${read.status}, expected 200`);
    const price = { amountMinor: 140, currency: "USD" };
    const writes: [string, Method, string, unknown?, Record<string, string>?][] = [
      ["SINQ-04", "POST", `${S}/inquiries/${inq.publicId}/messages`, { body: "Reply while suspended" }],
      ["SINQ-06", "POST", `${S}/inquiries/${inq.publicId}/assign`, { assigneeUserId: null }],
      ["SINQ-07", "POST", `${S}/inquiries/${inq.publicId}/close`],
      ["SRFQ-03", "PUT", `${S}/rfqs/${invited.publicId}/saved`],
      ["SRFQ-04", "DELETE", `${S}/rfqs/${invited.publicId}/saved`],
      ["SRFQ-05", "POST", `${S}/rfqs/${invited.publicId}/not-interested`],
      ["SQT-02 (inquiry)", "POST", `${S}/quotations`, { inquiryId: inq.publicId }, idem()],
      ["SQT-04", "PATCH", `${S}/quotations/${draft.publicId}`, { editVersion: 1, quantity: 3000 }],
      ["SQT-05", "POST", `${S}/quotations/${draft.publicId}/submit`],
      ["SQT-06", "POST", `${S}/quotations/${sent.publicId}/withdraw`, { reason: "Raw material prices changed" }],
      ["SQT-07", "POST", `${S}/quotations/${asked.publicId}/revise`, { unitPrice: price }, idem()],
      ["SQT-08", "DELETE", `${S}/quotations/${draft.publicId}`],
    ];
    for (const [id, method, url, data, headers] of writes) {
      const r = await call(ctx, method, url, data, headers);
      if (r.status !== 403 || r.reason !== "supplier_suspended")
        failures.push(`${id} ${method}: ${r.status} ${r.reason}, expected 403 supplier_suspended`);
    }
    expect(failures, failures.join("\n")).toEqual([]);
    // The allowed read receipt (SINQ-05) moved the thread Sent → Awaiting Supplier (B-05, FF_INQUIRY_STATUS_AUTOMATION,
    // approved D-31); the refused writes changed nothing (no assignee, no close, no reply).
    expect(await db.inquiry.findUniqueOrThrow({ where: { id: inq.id } })).toMatchObject({
      status: "awaiting_supplier",
      assignedToId: null,
    });
    expect(await db.message.count({ where: { threadId: inq.id } })).toBe(1);
    expect(await db.quotation.findUniqueOrThrow({ where: { id: draft.id } })).toMatchObject({ status: "draft", quantity: 2000 });
    expect((await db.quotation.findUniqueOrThrow({ where: { id: sent.id } })).status).toBe("submitted");
    expect((await db.quotation.findUniqueOrThrow({ where: { id: asked.id } })).status).toBe("revision_requested");
    expect(await db.quotation.count({ where: { supplierId: ss.id } })).toBe(3);
  });
});

test.describe("@WF-017 @WF-019 @WF-045 @WF-047 view-as is read-only on every M3 write", () => {
  test("@WF-017 @WF-019 @WF-045 @WF-047 support viewing as a buyer Owner and as a supplier Owner reads their trade records; every M3 write is 403 impersonation_read_only", async () => {
    test.setTimeout(180_000);
    const w = await world();
    const inq = await inquiry(w, { status: "replied" });
    const draft = await rfq(w, { status: "draft" });
    const live = await rfq(w);
    const awarded = await rfq(w, { status: "awarded" });
    const q = await openQuote(w);
    const sDraft = await quotation(w, { rfqId: live.id, status: "draft" });
    const asked = await quotation(w, { rfqId: (await rfq(w, { status: "quotes_received" })).id, status: "revision_requested" });
    const price = { amountMinor: 140, currency: "USD" };
    const failures: string[] = [];

    const viewAs = async (targetUserId: string, workspaceKind: "buyer" | "supplier") => {
      const { ctx } = await staffCtx(["support"], `m3mx-imp-${workspaceKind}-${w.t.slice(0, 6)}`);
      const start = await call(ctx, "POST", "/api/v1/admin/impersonation", {
        targetUserId,
        workspaceKind,
        reason: `Fictional QA: M3 read-only boundaries ${w.t}`,
      });
      expect(start.status, JSON.stringify(start.body)).toBe(201);
      return ctx;
    };
    const check = async (
      ctx: APIRequestContext,
      reads: [string, string][],
      writes: [string, Method, string, unknown?, Record<string, string>?][],
    ) => {
      for (const [id, url] of reads) {
        const r = await call(ctx, "GET", url);
        if (r.status !== 200) failures.push(`${id} GET ${url}: ${r.status}, expected 200 (reads as the target)`);
      }
      for (const [id, method, url, data, headers] of writes) {
        const r = await call(ctx, method, url, data, headers);
        if (r.status !== 403 || r.reason !== "impersonation_read_only")
          failures.push(`${id} ${method} ${url}: ${r.status} ${r.reason}, expected 403 impersonation_read_only`);
      }
      expect((await call(ctx, "DELETE", "/api/v1/admin/impersonation")).status).toBe(204);
    };

    const B = "/api/v1/buyer";
    await check(
      await viewAs(w.buyer.owner.id, "buyer"),
      [
        ["INQ-02", `${B}/inquiries`],
        ["INQ-03", `${B}/inquiries/${inq.publicId}`],
        ["INQ-04", `${B}/inquiries/${inq.publicId}/messages`],
        ["RFQ-04", `${B}/rfqs`],
        ["RFQ-05", `${B}/rfqs/${live.publicId}`],
        ["RFQ-06", `${B}/rfqs/${live.publicId}/quotations`],
        ["BQT-01", `${B}/quotations`],
        ["BQT-02", `${B}/quotations/${q.publicId}`],
      ],
      [
        ["INQ-05", "POST", `${B}/inquiries/${inq.publicId}/messages`, { body: "As buyer" }],
        ["INQ-06", "POST", `${B}/inquiries/${inq.publicId}/read`],
        ["INQ-07", "POST", `${B}/inquiries/${inq.publicId}/request-quotation`],
        ["INQ-08", "POST", `${B}/inquiries/${inq.publicId}/convert-to-rfq`],
        ["INQ-09", "POST", `${B}/inquiries/${inq.publicId}/close`],
        ["INQ-10", "POST", `${B}/inquiries/${inq.publicId}/report`, { reason: "spam" }],
        ["RFQ-01", "POST", `${B}/rfqs`, { title: "As buyer (fictional)", categoryId: w.cat.id, quantity: 1, unit: "pcs" }, idem()],
        ["RFQ-02", "PATCH", `${B}/rfqs/${draft.publicId}`, { version: 1, quantity: 3 }],
        ["RFQ-03", "POST", `${B}/rfqs/${draft.publicId}/publish`],
        ["RFQ-08", "POST", `${B}/rfqs/${awarded.publicId}/close`],
        ["RFQ-09", "POST", `${B}/rfqs/${live.publicId}/cancel`, { reason: "Budget moved to next season" }],
        ["RFQ-10", "DELETE", `${B}/rfqs/${draft.publicId}?version=1`],
        ["BQT-03", "POST", `${B}/quotations/${q.publicId}/shortlist`],
        ["BQT-04", "POST", `${B}/quotations/${q.publicId}/request-revision`, { note: "Please lower the unit price" }],
        ["BQT-05", "POST", `${B}/quotations/${q.publicId}/reject`, REJECT_BODY],
        ["BQT-06", "POST", `${B}/quotations/${q.publicId}/accept`, undefined, idem()],
      ],
    );

    const S = "/api/v1/supplier";
    await check(
      await viewAs(w.s.members.owner.id, "supplier"),
      [
        ["SINQ-01", `${S}/inquiries`],
        ["SINQ-02", `${S}/inquiries/${inq.publicId}`],
        ["SINQ-03", `${S}/inquiries/${inq.publicId}/messages`],
        ["SRFQ-01", `${S}/rfqs?view=all`],
        ["SRFQ-02", `${S}/rfqs/${live.publicId}`],
        ["SQT-01", `${S}/quotations`],
        ["SQT-03", `${S}/quotations/${q.publicId}`],
      ],
      [
        ["SINQ-04", "POST", `${S}/inquiries/${inq.publicId}/messages`, { body: "As supplier" }],
        ["SINQ-05", "POST", `${S}/inquiries/${inq.publicId}/read`],
        ["SINQ-06", "POST", `${S}/inquiries/${inq.publicId}/assign`, { assigneeUserId: null }],
        ["SINQ-07", "POST", `${S}/inquiries/${inq.publicId}/close`],
        ["SRFQ-03", "PUT", `${S}/rfqs/${live.publicId}/saved`],
        ["SRFQ-04", "DELETE", `${S}/rfqs/${live.publicId}/saved`],
        ["SRFQ-05", "POST", `${S}/rfqs/${live.publicId}/not-interested`],
        ["SQT-02", "POST", `${S}/quotations`, { rfqId: (await rfq(w)).publicId, unitPrice: price }, idem()],
        ["SQT-04", "PATCH", `${S}/quotations/${sDraft.publicId}`, { editVersion: 1, quantity: 3000 }],
        ["SQT-05", "POST", `${S}/quotations/${sDraft.publicId}/submit`],
        ["SQT-06", "POST", `${S}/quotations/${q.publicId}/withdraw`, { reason: "Raw material prices changed" }],
        ["SQT-07", "POST", `${S}/quotations/${asked.publicId}/revise`, { unitPrice: price }, idem()],
        ["SQT-08", "DELETE", `${S}/quotations/${sDraft.publicId}`],
      ],
    );
    expect(failures, failures.join("\n")).toEqual([]);

    // Nothing changed for either party.
    expect((await db.inquiry.findUniqueOrThrow({ where: { id: inq.id } })).status).toBe("replied");
    expect(await db.message.count({ where: { threadId: inq.id } })).toBe(1);
    expect(await db.rfq.findUniqueOrThrow({ where: { id: draft.id } })).toMatchObject({ status: "draft", version: 1, deletedAt: null });
    expect((await db.rfq.findUniqueOrThrow({ where: { id: live.id } })).status).toBe("published");
    expect((await db.rfq.findUniqueOrThrow({ where: { id: awarded.id } })).status).toBe("awarded");
    expect(await db.quotation.findUniqueOrThrow({ where: { id: q.id } })).toMatchObject({ status: "submitted", shortlisted: false });
    expect(await db.quotation.findUniqueOrThrow({ where: { id: sDraft.id } })).toMatchObject({ status: "draft", quantity: 2000 });
    expect((await db.quotation.findUniqueOrThrow({ where: { id: asked.id } })).status).toBe("revision_requested");
    expect(await db.order.count({ where: { quotationId: q.id } })).toBe(0);
    expect(await db.rfq.count({ where: { buyerCompanyId: w.buyer.id, title: "As buyer (fictional)" } })).toBe(0);
    expect(await db.quotation.count({ where: { supplierId: w.s.id } })).toBe(3);
  });
});

test.describe("@WF-067 @WF-017 @WF-045 staff without 2FA", () => {
  test("@WF-067 @WF-017 @WF-045 a password-only Super Admin session is refused every M3 console and trade API with two_factor_required (ATRD-13/14 included, FF_TRADE_HOLD B-70)", async () => {
    test.setTimeout(120_000);
    const w = await world();
    const { ctx } = await staffCtx(["super_admin"], `m3mx-no2fa-${w.t.slice(0, 6)}`, false);
    const inq = await inquiry(w);
    const live = await rfq(w);
    const q = await openQuote(w);
    const f = await privateFile("rfq_attachment", w.buyer.owner.id, { kind: "buyer", id: w.buyer.id }, w.t);
    const withFile = await rfq(w, { files: [f.id] });
    await attach(f.id, "Rfq", withFile.id);
    const TR = `/api/v1/admin/trade/inquiries/${inq.publicId}`;
    const refused: [string, Method, string, unknown?][] = [
      ["ATRD-01", "GET", "/api/v1/admin/inquiries"],
      ["ATRD-02", "GET", `/api/v1/admin/inquiries/${inq.publicId}`],
      ["ATRD-03", "GET", "/api/v1/admin/rfqs"],
      ["ATRD-04", "GET", `/api/v1/admin/rfqs/${live.publicId}`],
      ["ATRD-05", "GET", "/api/v1/admin/quotations"],
      ["ATRD-06", "GET", `/api/v1/admin/quotations/${q.publicId}`],
      ["ATRD-07", "POST", `${TR}/flags`, { reason: "spam" }],
      ["ATRD-09", "POST", `${TR}/assign`, { assigneeUserId: null }],
      ["ATRD-10", "POST", `${TR}/notes`, { body: "No 2FA note" }],
      ["ATRD-11", "POST", `/api/v1/admin/rfqs/${live.publicId}/remove`, { reason: "Policy violation" }],
      ["ATRD-12", "POST", `${TR}/flags/${randomUUID()}/clear`],
      // B-75 (FF_TRADE_ESCALATION, approved D-31): ATRD-08 is served, so it is refused like every other console write.
      ["ATRD-08", "POST", `${TR}/escalate`, { reason: "Needs a senior look" }],
      // B-70 (FF_TRADE_HOLD, approved D-31): release / close-held are served, so they are refused like every console write.
      ["ATRD-13", "POST", `${TR}/release`],
      ["ATRD-14", "POST", `${TR}/close-held`, { reason: "Spam" }],
      ["INQ-02", "GET", "/api/v1/buyer/inquiries"],
      ["SQT-01", "GET", "/api/v1/supplier/quotations"],
      ["UPL-05 rfq_attachment", "GET", `/api/v1/uploads/${f.id}/content`],
    ];
    const failures: string[] = [];
    for (const [id, method, url, data] of refused) {
      const r = await call(ctx, method, url, data);
      if (r.status !== 403 || r.reason !== "two_factor_required")
        failures.push(`${id} ${method} ${url}: ${r.status} ${r.reason}, expected 403 two_factor_required`);
    }
    expect(failures, failures.join("\n")).toEqual([]);
    expect((await db.rfq.findUniqueOrThrow({ where: { id: live.id } })).status).toBe("published");
    expect(await db.flagHit.count({ where: { targetType: "inquiry", targetId: inq.id } })).toBe(0);
    expect(await db.auditLog.count({ where: { entityId: f.id, action: "upload.accessed" } })).toBe(0);
  });
});
