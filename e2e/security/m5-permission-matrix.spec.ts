// T5-24 QA: the M5 permission matrix through the running app, checked against docs/reviews/M5/scope.md §7 (and §3
// "Inventory fixes", D13, D14), docs/ROLES_AND_PERMISSIONS.md "M5 endpoint keys" and the x-roles of every M5 operation
// in docs/api/openapi.yaml (spec 12 keys win over API_INVENTORY scopes and wireframes). Same pattern as the M1..M4
// matrices (API-level, through the real HTTP stack and Better Auth sessions):
//   1. every M5 operation (PAY-01..11, STL-01..16, INV-01..10, SFIN-01..06, FX-02/03, DSP-01..10, ADSP-01..13, TKT-01..16,
//      KB-01..11, SLA-01..07, SSET-01..04, ADASH-01, AUD-01..03, SET-01/02, ROLE-01..04, NTPL-01/02, ORD-15, NTF-01
//      `type`, CFG-01, CRON-06..08) for each actor: guest, buyer owner / manager / viewer, supplier owner / manager /
//      sales / logistics / finance / viewer and every staff role (2FA verified). Holders get the success status on a
//      record of their own (state-changing calls get a fresh fixture each); other signed-in actors 403
//      `missing_permission` (`staff_only` on console APIs for non-staff); guests 401; out-of-scope ticket / audit rows
//      for the category-scoped Verification and Moderator roles 404; proposed operations with their flag off 404 for
//      every caller (the D-10 flags FF_KB_EDITOR, FF_SLA_ESCALATION_RULES, FF_SUPPORT_SETTINGS default on outside
//      production, so those operations are served; D-31 approved FF_PAYMENT_INSTALMENTS B-13, FF_REFUND_OUTCOMES B-97,
//      FF_BANK_RECONCILIATION B-18, FF_PAYMENT_RECEIPTS B-19 and FF_EXTRA_EXPORTS, so PAY-10/11, STL-08, STL-11..16,
//      INV-09/10, SFIN-05/06 follow their keys; CRON-06 stays 404 with FF_AUTO_CLEAR approved off, B-14); SLA-03 404
//      always (B-101); cron jobs 401 for every session;
//   2. cross-tenant: buyer B on buyer A's invoice, dispute, evidence and ticket attachment; supplier S2 on S's
//      settlement, invoice, dispute and evidence: 404, never listed, nothing changes;
//   3. scope §7 named denials (supplier sales open dispute, buyer viewer dispute, disputes on /admin/finance, support on
//      /admin, moderator ticket outside Product listing, same Finance user approving twice above $50,000, non-finance
//      staff approving a settlement) and masking per staff role (ADSP-02, ADASH-01, AUD-02);
//   4. staff 2FA mandatory and the 30-minute idle timeout on M5 console APIs.
// Authorization, not layout: runs once (1280 px). Every test builds its own fictional records. Skips remotely.
import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";
import type { StaffRole } from "@tenzen/shared";
import { isolateClient } from "../auth/helpers";
import { NEEDS_STAFF_FIXTURE, REMOTE } from "../remote";
import {
  A,
  ACTORS,
  B,
  BUYER_ROLES,
  DAY,
  S,
  STAFF_ROLES,
  SU,
  SUP_ROLES,
  auditOf,
  buyers,
  call,
  cleared,
  db,
  dispute,
  disposeContexts,
  eligible,
  escalation,
  evidence,
  invoice,
  order,
  payment,
  settlement,
  staff,
  staffCtx,
  sups,
  ticket,
  token,
  upload,
  userCtx,
  world,
  newCtx,
  type Actor,
  type Method,
  type Res,
  type World,
} from "./m5-fixtures";

const ONCE = "chromium-1280";

test.beforeEach(async ({ page }, info) => {
  test.skip(REMOTE, NEEDS_STAFF_FIXTURE);
  test.skip(info.project.name !== ONCE, "authorization matrix runs once");
  await isolateClient(page);
});
test.afterEach(disposeContexts);

// ---- key holders (scope §7) ----------------------------------------------------------------------------------------

const B_ALL = buyers([...BUYER_ROLES]); // buyer.finance.view, buyer.orders.view
const B_FIN_MANAGE = buyers(["owner"]); // buyer.finance.manage
const B_DISPUTE = buyers(["owner", "manager"]); // buyer.disputes.manage
const S_FIN = sups(["owner", "manager", "finance"]); // supplier.finance.view
const S_FIN_MANAGE = sups(["owner", "finance"]); // supplier.finance.manage
const S_OPEN = sups(["owner", "manager"]); // supplier.disputes.open
const S_RESPOND = sups(["owner", "manager", "sales", "logistics"]); // supplier.disputes.respond
const S_DVIEW = sups(["owner", "manager", "sales", "logistics", "finance"]); // supplier.disputes.view
const T_ALL = staff(STAFF_ROLES);
const T_FIN = staff(["super_admin", "finance"]); // admin.finance.*
const T_DVIEW = staff(["super_admin", "operations", "finance", "disputes", "support"]); // admin.disputes.view
const T_DMANAGE = staff(["super_admin", "disputes"]); // admin.disputes.manage
const T_SUPPORT = staff(["super_admin", "support"]); // support.dashboard.view, support.lookup, *.manage
const T_SA = staff(["super_admin"]);
const T_DASH = staff([
  "super_admin",
  "verification",
  "moderator",
  "operations",
  "finance",
  "disputes",
]); // admin.dashboard.view
const T_AUDIT = T_DASH; // admin.audit.view (verification / moderator own area)
const SCOPED: Actor[] = ["staff:verification", "staff:moderator"];
const SIGNED_IN = ACTORS.filter((a) => a !== "guest");

// ---- runner --------------------------------------------------------------------------------------------------------

interface Want {
  status: number;
  reason?: string;
}
interface Op {
  id: string;
  /** Key holders, "flag" (proposed operation, flag off: 404 for everyone) or "cron" (401 for every session). */
  holders: Actor[] | "flag" | "cron";
  ok?: number;
  /** Console API (`auth: staff`): non-staff 403 `staff_only`. */
  admin?: boolean;
  /** Per-actor override (category / own-area scoping), checked before the holder rule. */
  want?: (a: Actor) => Want | undefined;
  run: (ctx: APIRequestContext, holder: boolean, actor: Actor) => Promise<Res>;
}

function expected(op: Op, actor: Actor): Want {
  if (op.holders === "flag") return { status: 404 };
  if (op.holders === "cron") return { status: 401 };
  const o = op.want?.(actor);
  if (o) return o;
  if (op.holders.includes(actor)) return { status: op.ok ?? 200 };
  if (actor === "guest") return { status: 401 };
  return {
    status: 403,
    reason: op.admin && !actor.startsWith("staff:") ? "staff_only" : "missing_permission",
  };
}
const isHolder = (op: Op, a: Actor) =>
  Array.isArray(op.holders) &&
  op.holders.includes(a) &&
  (!op.want?.(a) || op.want(a)!.status < 300);

interface Sessions {
  ctx: Map<Actor, APIRequestContext>;
  user: Map<Actor, string>;
}

async function sessions(w: World): Promise<Sessions> {
  const ctx = new Map<Actor, APIRequestContext>();
  const user = new Map<Actor, string>();
  ctx.set("guest", await newCtx());
  await Promise.all([
    ...BUYER_ROLES.map(async (r) => {
      ctx.set(`buyer:${r}`, await userCtx(w.buyer[r].email));
      user.set(`buyer:${r}`, w.buyer[r].id);
    }),
    ...SUP_ROLES.map(async (r) => {
      ctx.set(`supplier:${r}`, await userCtx(w.s.members[r].email));
      user.set(`supplier:${r}`, w.s.members[r].id);
    }),
    ...STAFF_ROLES.map(async (r) => {
      const s = await staffCtx([r], `m5mx-${r.replace(/_/g, "-")}-${w.t.slice(0, 6)}`);
      ctx.set(`staff:${r}`, s.ctx);
      user.set(`staff:${r}`, s.user.id);
    }),
  ]);
  return { ctx, user };
}

async function runMatrix(ops: Op[], s: Sessions) {
  const failures: string[] = [];
  let checked = 0;
  await Promise.all(
    ACTORS.map(async (actor) => {
      for (const op of ops) {
        const want = expected(op, actor);
        const r = await op.run(s.ctx.get(actor)!, isHolder(op, actor), actor);
        checked++;
        const err = r.body?.error as
          { code?: string; message?: string; details?: unknown } | undefined;
        const why = r.reason
          ? ` (${r.reason})`
          : err?.code
            ? ` (${err.code}: ${err.message ?? ""} ${JSON.stringify(err.details ?? {}).slice(0, 300)})`
            : "";
        if (r.status !== want.status)
          failures.push(`${op.id} as ${actor}: ${r.status}${why}, expected ${want.status}`);
        else if (want.reason && r.reason !== want.reason)
          failures.push(`${op.id} as ${actor}: 403 reason ${r.reason}, expected ${want.reason}`);
      }
    }),
  );
  return { failures: failures.sort(), checked };
}

function report(label: string, out: { failures: string[]; checked: number }, ops: Op[]) {
  expect(out.checked, `${label}: every actor × every op ran`).toBe(ops.length * ACTORS.length);
  test.info().annotations.push({
    type: "checks",
    description: `${label}: ${out.checked} (${ops.length} ops × ${ACTORS.length} actors)`,
  });
  expect(out.failures, `${label}\n${out.failures.join("\n")}`).toEqual([]);
}

const iso = (offsetMs = 0) => new Date(Date.now() + offsetMs).toISOString();
const isoDay = (offsetDays = 0) =>
  new Date(Date.now() + offsetDays * DAY).toISOString().slice(0, 10);
const co = (w: World) => ({
  buyer: { kind: "buyer" as const, id: w.buyer.id },
  supplier: { kind: "supplier" as const, id: w.s.id },
});

// ---- 1a. finance ---------------------------------------------------------------------------------------------------

test.describe("@WF-028 @WF-053 @WF-054 @WF-071 @WF-099 @WF-100 @WF-101 @WF-102 @WF-103 M5 finance APIs × every role", () => {
  test("@WF-028 @WF-053 @WF-054 @WF-071 @WF-099 @WF-100 @WF-101 @WF-102 @WF-103 PAY-01..11, STL-01..16, INV-01..10, SFIN-01..06, FX-02/03 and CRON-06 answer each actor per admin.finance.* / buyer.finance.* / supplier.finance.*; CRON-06 404 (FF_AUTO_CLEAR approved off)", async () => {
    test.setTimeout(420_000);
    const w = await world();
    const s = await sessions(w);
    const sa = s.ctx.get("staff:super_admin")!;
    // Shared records (reads, and refusal targets for non-holders: a refused call changes nothing).
    const shared = await eligible(w);
    const awaitingOrder = await order(w.buyer, w.s, "processing");
    const awaiting = await payment(awaitingOrder.id, "awaiting");
    const heldOrder = await order(w.buyer, w.s, "delivered");
    const held = await payment(heldOrder.id, "on_hold", { hold: "finance" });
    const refundOrder = await order(w.buyer, w.s, "delivered");
    const refundPay = await payment(refundOrder.id, "pending_clearance");
    const refundDsp = await dispute(refundOrder, w.buyer.owner, "resolved", {
      decision: "partial_refund",
      refund: 200_000n,
    });
    const stlShared = await settlement(w.buyer, w.s, "scheduled");
    const stlProcessing = await settlement(w.buyer, w.s, "processing");
    const stlFailed = await settlement(w.buyer, w.s, "failed");
    const clearedShared = (
      await db.payment.findMany({
        where: { order: { supplierId: w.s.id }, status: "cleared" },
        take: 1,
      })
    )[0]!;
    const inv = await invoice(shared.order.id, s.user.get("staff:finance")!);
    const invOrder = await order(w.buyer, w.s, "delivered");
    const fx = (await call(sa, "GET", `${A}/settings/fx-rates`)).body as {
      items: { pair: string; rate: string }[];
    };
    const usdBdt = fx.items.find((i) => i.pair === "USD-BDT")?.rate ?? fx.items[0]!.rate;
    const today = isoDay(0);
    const from = isoDay(-30);
    // D-31 shared refusal targets: a cancelled order's Awaiting row (PAY-11), a Paid settlement (STL-08), an unmatched
    // and a matched bank-statement line (STL-15 / STL-16).
    const closable = async () => payment((await order(w.buyer, w.s, "cancelled")).id, "awaiting");
    const closeShared = await closable();
    const stlPaid = await settlement(w.buyer, w.s, "paid");
    const bankLine = async (matchedPaymentId?: string) => {
      const imp = await db.bankStatementImport.create({ data: { fileName: `m5mx-${token()}.csv`, lineCount: 1 } });
      return db.bankStatementLine.create({
        data: {
          importId: imp.id,
          lineNo: 1,
          valueDate: new Date(),
          direction: "credit",
          amountMinor: 1_050_000n,
          currency: "USD",
          reference: `SWIFT ${token().slice(0, 8)}`,
          ...(matchedPaymentId ? { status: "matched" as const, matchedPaymentId, matchedAt: new Date() } : {}),
        },
      });
    };
    const freshAwaiting = async () => payment((await order(w.buyer, w.s, "processing")).id, "awaiting");
    const lineShared = await bankLine();
    const matchedShared = await bankLine((await freshAwaiting()).id);

    const ops: Op[] = [
      {
        id: "PAY-01",
        holders: T_FIN,
        admin: true,
        run: (c) => call(c, "GET", `${A}/finance/dashboard`),
      },
      {
        id: "PAY-02",
        holders: T_FIN,
        admin: true,
        run: (c) => call(c, "GET", `${A}/finance/payments?orderId=${shared.order.publicId}`),
      },
      {
        id: "PAY-04",
        holders: T_FIN,
        admin: true,
        run: (c) => call(c, "GET", `${A}/finance/clearance-queue`),
      },
      {
        id: "PAY-09",
        holders: T_FIN,
        admin: true,
        run: (c) => call(c, "GET", `${A}/finance/payments/${shared.payment.id}`),
      },
      {
        id: "PAY-03",
        holders: T_FIN,
        admin: true,
        run: async (c, h) => {
          const p = h
            ? await payment((await order(w.buyer, w.s, "processing")).id, "awaiting")
            : awaiting;
          return call(c, "POST", `${A}/finance/payments/${p.id}/record-received`, {
            receivedAt: iso(-3_600_000),
            reference: `TT-${token().slice(0, 6)}`,
          });
        },
      },
      {
        id: "PAY-05",
        holders: T_FIN,
        admin: true,
        run: async (c, h) =>
          call(
            c,
            "POST",
            `${A}/finance/payments/${(h ? (await eligible(w)).payment : shared.payment).id}/clear`,
            {},
          ),
      },
      {
        id: "PAY-06",
        holders: T_FIN,
        admin: true,
        run: async (c, h) =>
          call(
            c,
            "POST",
            `${A}/finance/payments/${(h ? (await eligible(w)).payment : shared.payment).id}/hold`,
            { reason: "Bank reference mismatch (fictional)" },
          ),
      },
      {
        id: "PAY-07",
        holders: T_FIN,
        admin: true,
        run: async (c, h) => {
          const p = h
            ? await payment((await order(w.buyer, w.s, "delivered")).id, "on_hold", {
                hold: "finance",
              })
            : held;
          return call(c, "POST", `${A}/finance/payments/${p.id}/release`, {});
        },
      },
      {
        id: "PAY-08",
        holders: T_FIN,
        admin: true,
        run: async (c, h) => {
          let p = refundPay;
          let d = refundDsp;
          if (h) {
            const o = await order(w.buyer, w.s, "delivered");
            p = await payment(o.id, "pending_clearance");
            d = await dispute(o, w.buyer.owner, "resolved", {
              decision: "partial_refund",
              refund: 200_000n,
            });
          }
          return call(c, "POST", `${A}/finance/payments/${p.id}/record-refund`, {
            disputeId: d.publicId,
            amountMinor: 150_000,
            reference: `RF-${token().slice(0, 6)}`,
          });
        },
      },
      {
        id: "STL-01",
        holders: T_FIN,
        admin: true,
        run: (c) => call(c, "GET", `${A}/finance/settlements`),
      },
      {
        id: "STL-03",
        holders: T_FIN,
        admin: true,
        run: (c) => call(c, "GET", `${A}/finance/settlements/${stlShared.publicId}`),
      },
      {
        id: "STL-09",
        holders: T_FIN,
        admin: true,
        run: (c) => call(c, "GET", `${A}/finance/exceptions`),
      },
      {
        id: "STL-10",
        holders: T_FIN,
        admin: true,
        run: (c) =>
          call(c, "GET", `${A}/finance/reports/export?report=settlements&from=${from}&to=${today}`),
      },
      {
        id: "STL-02",
        holders: T_FIN,
        admin: true,
        ok: 201,
        run: async (c, h) => {
          const p = h
            ? cleared(w.buyer, w.s).then((x) => x.payment)
            : Promise.resolve(clearedShared);
          return call(c, "POST", `${A}/finance/settlements`, {
            supplierId: w.s.publicId,
            paymentIds: [(await p).id],
            note: "Matrix batch (fictional)",
          });
        },
      },
      {
        id: "STL-04",
        holders: T_FIN,
        admin: true,
        run: async (c, h) =>
          call(
            c,
            "POST",
            `${A}/finance/settlements/${(h ? await settlement(w.buyer, w.s, "scheduled") : stlShared).publicId}/approve`,
            {},
          ),
      },
      {
        id: "STL-05",
        holders: T_FIN,
        admin: true,
        run: async (c, h) =>
          call(
            c,
            "POST",
            `${A}/finance/settlements/${(h ? await settlement(w.buyer, w.s, "processing") : stlProcessing).publicId}/mark-paid`,
            {
              reference: `BEFTN-${token().slice(0, 8)}`,
            },
          ),
      },
      {
        id: "STL-06",
        holders: T_FIN,
        admin: true,
        run: async (c, h) =>
          call(
            c,
            "POST",
            `${A}/finance/settlements/${(h ? await settlement(w.buyer, w.s, "processing") : stlProcessing).publicId}/mark-failed`,
            {
              reason: "Beneficiary bank rejected the transfer (fictional)",
            },
          ),
      },
      {
        id: "STL-07",
        holders: T_FIN,
        admin: true,
        run: async (c, h) =>
          call(
            c,
            "POST",
            `${A}/finance/settlements/${(h ? await settlement(w.buyer, w.s, "failed") : stlFailed).publicId}/retry`,
            {},
          ),
      },
      // B-13 (FF_PAYMENT_INSTALMENTS, approved D-31): split an Awaiting row (admin.finance.clear).
      {
        id: "PAY-10",
        holders: T_FIN,
        admin: true,
        ok: 201,
        run: async (c, h) =>
          call(c, "POST", `${A}/finance/payments/${(h ? await freshAwaiting() : awaiting).id}/instalments`, {
            amountMinor: 735_000,
            label: "Balance (70%)",
            sourceLabel: "Advance (30%)",
          }),
      },
      // B-97 (FF_REFUND_OUTCOMES, approved D-31): close the Awaiting row of a cancelled order (admin.finance.refund_record).
      {
        id: "PAY-11",
        holders: T_FIN,
        admin: true,
        run: async (c, h) =>
          call(c, "POST", `${A}/finance/payments/${(h ? await closable() : closeShared).id}/close`, {
            reason: "Order cancelled before payment (fictional)",
          }),
      },
      // B-18 (FF_BANK_RECONCILIATION, approved D-31): reconcile a Paid settlement, adjustments, statement import and
      // manual matching (admin.finance.settle; reads admin.finance.view).
      {
        id: "STL-08",
        holders: T_FIN,
        admin: true,
        run: async (c, h) =>
          call(c, "POST", `${A}/finance/settlements/${(h ? await settlement(w.buyer, w.s, "paid") : stlPaid).publicId}/reconcile`, {
            statementReference: `STMT-${token().slice(0, 8)}`,
            matchedAmountMinor: 1_050_000,
          }),
      },
      {
        id: "STL-11",
        holders: T_FIN,
        admin: true,
        run: (c) => call(c, "GET", `${A}/finance/adjustments?supplierId=${w.s.publicId}`),
      },
      {
        id: "STL-12",
        holders: T_FIN,
        admin: true,
        ok: 201,
        run: (c) =>
          call(c, "POST", `${A}/finance/adjustments`, {
            supplierId: w.s.publicId,
            direction: "credit",
            amountMinor: 4_500,
            currency: "USD",
            reason: "Freight reimbursement (fictional)",
          }),
      },
      {
        id: "STL-13",
        holders: T_FIN,
        admin: true,
        ok: 201,
        run: (c) =>
          call(c, "POST", `${A}/finance/bank-statements`, {
            fileName: `m5mx-${token().slice(0, 6)}.csv`,
            csv: `date,amount,currency,reference
${today},4680.00,USD,SWIFT ${token().slice(0, 8)}
`,
          }),
      },
      { id: "STL-14", holders: T_FIN, admin: true, run: (c) => call(c, "GET", `${A}/finance/bank-lines`) },
      {
        id: "STL-15",
        holders: T_FIN,
        admin: true,
        run: async (c, h) => {
          const [line, pay] = h ? [await bankLine(), await freshAwaiting()] : [lineShared, awaiting];
          return call(c, "POST", `${A}/finance/bank-lines/${line.id}/match`, { paymentId: pay.id });
        },
      },
      {
        id: "STL-16",
        holders: T_FIN,
        admin: true,
        run: async (c, h) =>
          call(c, "POST", `${A}/finance/bank-lines/${(h ? await bankLine((await freshAwaiting()).id) : matchedShared).id}/unmatch`, {}),
      },
      {
        id: "INV-01",
        holders: T_FIN,
        admin: true,
        run: (c) => call(c, "GET", `${A}/finance/invoices`),
      },
      {
        id: "INV-02",
        holders: T_FIN,
        admin: true,
        run: (c) => call(c, "GET", `${A}/finance/invoices/${inv.publicId}`),
      },
      {
        id: "INV-03",
        holders: T_FIN,
        admin: true,
        ok: 302,
        run: (c) => call(c, "GET", `${A}/finance/invoices/${inv.publicId}/pdf`),
      },
      {
        id: "INV-04",
        holders: T_FIN,
        admin: true,
        ok: 201,
        run: async (c, h, a) => {
          const up = h ? await upload("invoice_document", s.user.get(a)!) : { id: randomUUID() };
          return call(c, "POST", `${A}/finance/invoices`, {
            orderId: invOrder.publicId,
            type: "commercial",
            number: `CI-${token().slice(0, 10).toUpperCase()}`,
            amountMinor: 1_050_000,
            currency: "USD",
            issuedAt: iso(-DAY),
            uploadId: up.id,
          });
        },
      },
      { id: "INV-05", holders: B_ALL, run: (c) => call(c, "GET", `${B}/invoices`) },
      {
        id: "INV-06",
        holders: B_ALL,
        ok: 302,
        run: (c) => call(c, "GET", `${B}/invoices/${inv.publicId}/pdf`),
      },
      { id: "INV-07", holders: S_FIN, run: (c) => call(c, "GET", `${S}/invoices`) },
      {
        id: "INV-08",
        holders: S_FIN,
        ok: 302,
        run: (c) => call(c, "GET", `${S}/invoices/${inv.publicId}/pdf`),
      },
      // B-19 (FF_PAYMENT_RECEIPTS, approved D-31): receipts read with buyer.finance.view, uploaded with
      // buyer.finance.manage (Owner only) onto a payment of the holder's own order.
      { id: "INV-09", holders: B_ALL, run: (c) => call(c, "GET", `${B}/payment-receipts`) },
      {
        id: "INV-10",
        holders: B_FIN_MANAGE,
        ok: 201,
        run: async (c, h, a) => {
          const o = h ? await order(w.buyer, w.s, "processing") : awaitingOrder;
          const p = h ? await payment(o.id, "awaiting") : awaiting;
          const up = h ? await upload("payment_receipt", s.user.get(a)!, co(w).buyer) : { id: randomUUID() };
          return call(c, "POST", `${B}/payment-receipts`, {
            orderId: o.publicId,
            paymentId: p.id,
            number: `RCPT-${token().slice(0, 10).toUpperCase()}`,
            amountMinor: 315_000,
            issuedAt: iso(-3_600_000),
            uploadId: up.id,
          });
        },
      },
      { id: "SFIN-01", holders: S_FIN, run: (c) => call(c, "GET", `${S}/finance/summary`) },
      { id: "SFIN-02", holders: S_FIN, run: (c) => call(c, "GET", `${S}/finance/payments`) },
      { id: "SFIN-03", holders: S_FIN, run: (c) => call(c, "GET", `${S}/finance/settlements`) },
      {
        id: "SFIN-04",
        holders: S_FIN,
        run: (c) => call(c, "GET", `${S}/finance/settlements/${stlShared.publicId}`),
      },
      // FF_EXTRA_EXPORTS (approved D-31): the CSV export needs supplier.finance.manage; B-18: the ledger, .view.
      {
        id: "SFIN-05",
        holders: S_FIN_MANAGE,
        run: (c) => call(c, "GET", `${S}/finance/export?report=payments&from=${from}&to=${today}`),
      },
      { id: "SFIN-06", holders: S_FIN, run: (c) => call(c, "GET", `${S}/finance/ledger`) },
      {
        id: "FX-02",
        holders: T_FIN,
        admin: true,
        run: (c) => call(c, "GET", `${A}/settings/fx-rates`),
      },
      // The holder PUTs the rate in force (a new rate row with the same value), so parallel specs see no change.
      {
        id: "FX-03",
        holders: T_FIN,
        admin: true,
        run: (c) => call(c, "PUT", `${A}/settings/fx-rates/USD-BDT`, { rate: usdBdt }),
      },
      {
        id: "CRON-06",
        holders: "flag",
        run: (c) => call(c, "GET", "/api/cron/clearance-eligibility"),
      },
    ];
    report("M5 finance", await runMatrix(ops, s), ops);

    // Refusals changed nothing on the shared records.
    expect((await db.payment.findUniqueOrThrow({ where: { id: shared.payment.id } })).status).toBe(
      "pending_clearance",
    );
    expect((await db.payment.findUniqueOrThrow({ where: { id: awaiting.id } })).status).toBe(
      "awaiting",
    );
    expect((await db.payment.findUniqueOrThrow({ where: { id: held.id } })).status).toBe("on_hold");
    expect(
      (await db.payment.findUniqueOrThrow({ where: { id: refundPay.id } })).refundedAmountMinor,
    ).toBe(0n);
    expect((await db.settlement.findUniqueOrThrow({ where: { id: stlShared.id } })).status).toBe(
      "scheduled",
    );
    expect(
      (await db.settlement.findUniqueOrThrow({ where: { id: stlProcessing.id } })).status,
    ).toBe("processing");
    expect((await db.settlement.findUniqueOrThrow({ where: { id: stlFailed.id } })).status).toBe(
      "failed",
    );
    expect(await db.invoice.count({ where: { orderId: invOrder.id } })).toBe(2); // the two holders only
    // ... nor on the D-31 targets: no instalment, close, reconciliation, match, unmatch or receipt from a refused call.
    expect(await db.payment.count({ where: { orderId: awaitingOrder.id } })).toBe(1);
    expect(await db.paymentReceipt.count({ where: { paymentId: awaiting.id } })).toBe(0);
    expect((await db.payment.findUniqueOrThrow({ where: { id: closeShared.id } })).closedAt).toBeNull();
    expect((await db.settlement.findUniqueOrThrow({ where: { id: stlPaid.id } })).reconciledAt).toBeNull();
    expect((await db.bankStatementLine.findUniqueOrThrow({ where: { id: lineShared.id } })).status).toBe("unmatched");
    expect((await db.bankStatementLine.findUniqueOrThrow({ where: { id: matchedShared.id } })).status).toBe("matched");
    expect(await auditOf(shared.payment.id)).toEqual([]);
  });
});

// ---- 1b. disputes --------------------------------------------------------------------------------------------------

test.describe("@WF-105 @WF-072 @WF-073 @WF-106 @WF-107 @WF-108 @WF-109 M5 dispute APIs × every role", () => {
  test("@WF-105 @WF-072 @WF-073 @WF-106 @WF-107 @WF-108 @WF-109 DSP-01..10, ADSP-01..13 and CRON-08 answer each actor per buyer.disputes.manage / supplier.disputes.* / admin.disputes.*; proposals 404", async () => {
    test.setTimeout(420_000);
    const w = await world();
    const s = await sessions(w);
    const c = co(w);
    const sharedOrder = await order(w.buyer, w.s, "delivered");
    await payment(sharedOrder.id, "on_hold", { hold: "dispute" });
    const open = await dispute(sharedOrder, w.buyer.owner, "open");
    const investigating = await dispute(
      await order(w.buyer, w.s, "delivered"),
      w.buyer.owner,
      "investigating",
    );
    const waiting = await dispute(
      await order(w.buyer, w.s, "delivered"),
      w.buyer.owner,
      "waiting_info",
    );
    const resolved = await dispute(
      await order(w.buyer, w.s, "delivered"),
      w.buyer.owner,
      "resolved",
    );
    const freshDispute = async (st: "open" | "investigating" | "waiting_info" | "resolved") =>
      dispute(await order(w.buyer, w.s, "delivered"), w.buyer.owner, st);
    const body = {
      category: "damaged",
      description: "Six cartons arrived crushed and wet (fictional).",
    };

    const ops: Op[] = [
      {
        id: "DSP-01",
        holders: B_DISPUTE,
        ok: 201,
        run: async (ctx, h) =>
          call(
            ctx,
            "POST",
            `${B}/orders/${(h ? await order(w.buyer, w.s, "delivered") : sharedOrder).publicId}/disputes`,
            body,
          ),
      },
      {
        id: "DSP-02",
        holders: S_OPEN,
        ok: 201,
        run: async (ctx, h) =>
          call(
            ctx,
            "POST",
            `${S}/orders/${(h ? await order(w.buyer, w.s, "delivered") : sharedOrder).publicId}/disputes`,
            body,
          ),
      },
      {
        id: "DSP-03",
        holders: B_DISPUTE,
        run: (ctx) => call(ctx, "GET", `${B}/disputes/${open.publicId}`),
      },
      {
        id: "DSP-04",
        holders: S_DVIEW,
        run: (ctx) => call(ctx, "GET", `${S}/disputes/${open.publicId}`),
      },
      {
        id: "DSP-05",
        holders: B_DISPUTE,
        ok: 201,
        run: (ctx) =>
          call(ctx, "POST", `${B}/disputes/${open.publicId}/messages`, {
            body: "Photos attached (fictional).",
          }),
      },
      {
        id: "DSP-06",
        holders: S_RESPOND,
        ok: 201,
        run: (ctx) =>
          call(ctx, "POST", `${S}/disputes/${open.publicId}/messages`, {
            body: "We packed to spec (fictional).",
          }),
      },
      {
        id: "DSP-07",
        holders: B_DISPUTE,
        ok: 201,
        run: async (ctx, h, a) =>
          call(ctx, "POST", `${B}/disputes/${open.publicId}/evidence`, {
            uploadIds: [
              h ? (await upload("dispute_evidence", s.user.get(a)!, c.buyer)).id : randomUUID(),
            ],
          }),
      },
      {
        id: "DSP-08",
        holders: S_RESPOND,
        ok: 201,
        run: async (ctx, h, a) =>
          call(ctx, "POST", `${S}/disputes/${open.publicId}/evidence`, {
            uploadIds: [
              h ? (await upload("dispute_evidence", s.user.get(a)!, c.supplier)).id : randomUUID(),
            ],
          }),
      },
      // B-31 (FF_DISPUTE_APPEAL, approved D-31): a party appeals a Resolved case within 7 days (→ Investigating); each
      // holder appeals a fresh case of its own (an appeal moves the case, so a shared one would answer 409).
      {
        id: "DSP-09",
        holders: B_DISPUTE,
        run: async (ctx, h) =>
          call(ctx, "POST", `${B}/disputes/${(h ? await freshDispute("resolved") : resolved).publicId}/appeal`, {
            reason: "We disagree (fictional).",
          }),
      },
      {
        id: "DSP-10",
        holders: S_RESPOND,
        run: async (ctx, h) =>
          call(ctx, "POST", `${S}/disputes/${(h ? await freshDispute("resolved") : resolved).publicId}/appeal`, {
            reason: "We disagree (fictional).",
          }),
      },
      {
        id: "ADSP-01",
        holders: T_DVIEW,
        admin: true,
        run: (ctx) => call(ctx, "GET", `${A}/disputes`),
      },
      {
        id: "ADSP-02",
        holders: T_DVIEW,
        admin: true,
        run: (ctx) => call(ctx, "GET", `${A}/disputes/${open.publicId}`),
      },
      {
        id: "ADSP-10",
        holders: T_DVIEW,
        admin: true,
        run: (ctx) => call(ctx, "GET", `${A}/disputes/${open.publicId}/messages`),
      },
      {
        id: "ADSP-03",
        holders: T_DMANAGE,
        admin: true,
        run: async (ctx, h, a) =>
          call(
            ctx,
            "POST",
            `${A}/disputes/${(h ? await freshDispute("open") : open).publicId}/assign`,
            { ownerId: s.user.get(a) ?? randomUUID() },
          ),
      },
      {
        id: "ADSP-04",
        holders: T_DMANAGE,
        admin: true,
        run: async (ctx, h) =>
          call(
            ctx,
            "POST",
            `${A}/disputes/${(h ? await freshDispute("open") : open).publicId}/start-investigation`,
            {},
          ),
      },
      {
        id: "ADSP-05",
        holders: T_DMANAGE,
        admin: true,
        run: async (ctx, h) =>
          call(
            ctx,
            "POST",
            `${A}/disputes/${(h ? await freshDispute("investigating") : investigating).publicId}/request-info`,
            {
              from: "supplier",
              message: "Please upload the packing photos (fictional).",
            },
          ),
      },
      {
        id: "ADSP-06",
        holders: T_DMANAGE,
        admin: true,
        run: async (ctx, h) =>
          call(
            ctx,
            "POST",
            `${A}/disputes/${(h ? await freshDispute("waiting_info") : waiting).publicId}/resume`,
            {},
          ),
      },
      {
        id: "ADSP-07",
        holders: T_DMANAGE,
        admin: true,
        run: async (ctx, h) =>
          call(
            ctx,
            "POST",
            `${A}/disputes/${(h ? await freshDispute("investigating") : investigating).publicId}/escalate`,
            // B-96 (FF_ESCALATION_ROUTING, approved D-31): the escalator picks the Super Admin who becomes owner.
            { reason: "Claim above the desk limit (fictional).", escalateToId: s.user.get("staff:super_admin")! },
          ),
      },
      {
        id: "ADSP-08",
        holders: T_DMANAGE,
        admin: true,
        run: async (ctx, h) =>
          call(
            ctx,
            "POST",
            `${A}/disputes/${(h ? await freshDispute("investigating") : investigating).publicId}/resolve`,
            {
              decision: "claim_rejected",
              notes: "No evidence of transit damage (fictional).",
            },
          ),
      },
      {
        id: "ADSP-09",
        holders: T_DMANAGE,
        admin: true,
        run: async (ctx, h) =>
          call(
            ctx,
            "POST",
            `${A}/disputes/${(h ? await freshDispute("resolved") : resolved).publicId}/close`,
            {},
          ),
      },
      {
        id: "ADSP-11",
        holders: T_DMANAGE,
        admin: true,
        ok: 201,
        run: (ctx) =>
          call(ctx, "POST", `${A}/disputes/${open.publicId}/messages`, {
            body: "Internal: check the survey report (fictional).",
            internal: true,
          }),
      },
      {
        id: "ADSP-12",
        holders: T_DMANAGE,
        admin: true,
        ok: 201,
        run: async (ctx, h, a) =>
          call(ctx, "POST", `${A}/disputes/${open.publicId}/evidence`, {
            uploadIds: [h ? (await upload("dispute_evidence", s.user.get(a)!)).id : randomUUID()],
          }),
      },
      {
        id: "ADSP-13",
        holders: "flag",
        run: (ctx) =>
          call(ctx, "POST", `${A}/disputes/${open.publicId}/proposals`, {
            kind: "share",
            decision: "partial_refund",
            refundAmountMinor: 1,
            terms: "x",
          }),
      },
      {
        id: "CRON-08",
        holders: "cron",
        run: (ctx) => call(ctx, "GET", "/api/cron/disputes-auto-close"),
      },
    ];
    report("M5 disputes", await runMatrix(ops, s), ops);

    // Refusals changed nothing: no dispute on the shared order but the seeded one, statuses unchanged.
    expect(await db.dispute.count({ where: { orderId: sharedOrder.id } })).toBe(1);
    for (const [d, st] of [
      [open, "open"],
      [investigating, "investigating"],
      [waiting, "waiting_info"],
      [resolved, "resolved"],
    ] as const)
      expect((await db.dispute.findUniqueOrThrow({ where: { id: d.id } })).status, d.publicId).toBe(
        st,
      );
    expect((await db.dispute.findUniqueOrThrow({ where: { id: open.id } })).ownerId).toBeNull();
  });
});

// ---- 1c. support ---------------------------------------------------------------------------------------------------

test.describe("@WF-077 @WF-078 @WF-079 @WF-080 @WF-081 @WF-082 @WF-083 @WF-084 M5 support APIs × every role", () => {
  test("@WF-077 @WF-078 @WF-079 @WF-080 @WF-081 @WF-082 @WF-083 @WF-084 TKT-01..16, KB-01..11, SLA-01..07, SSET-01..04 and CRON-07 answer each actor per support.* (Verification / Moderator category-scoped: 404 outside); SLA-03 404", async () => {
    test.setTimeout(420_000);
    const w = await world();
    const s = await sessions(w);
    const supportUser = s.user.get("staff:support")!;
    const opsUser = s.user.get("staff:operations")!;
    const req = w.buyer.owner;
    const tk = await ticket(req, {
      buyerCompanyId: w.buyer.id,
      status: "assigned",
      assigneeId: supportUser,
    });
    const resolvedTk = await ticket(req, {
      buyerCompanyId: w.buyer.id,
      status: "resolved",
      assigneeId: supportUser,
    });
    const esc = await escalation(tk.id, "operations");
    const relOrder = await order(w.buyer, w.s, "processing");
    const published = await db.kbArticle.create({
      data: {
        slug: `m5mx-${token()}`,
        title: "Booking a container (fictional)",
        body: "<p>How bookings work.</p>",
        category: "Shipping & Delivery",
        tags: [],
        status: "published",
        publishedAt: new Date(),
      },
    });
    const draftArticle = () =>
      db.kbArticle.create({
        data: {
          slug: `m5mx-${token()}`,
          title: "Draft article (fictional)",
          body: "<p>Draft.</p>",
          category: "Orders",
          tags: [],
          status: "draft",
        },
      });
    const sharedDraft = await draftArticle();
    const canned = () =>
      db.cannedResponse.create({
        data: {
          title: `Canned ${token().slice(0, 6)}`,
          body: "Thanks for waiting (fictional).",
          status: "published",
        },
      });
    const sharedCanned = await canned();
    const rule = () =>
      db.escalationRule.create({
        data: {
          name: `Matrix rule ${token().slice(0, 6)}`,
          trigger: "sla_breached",
          action: "notify",
          notifyRoles: ["support"],
          enabled: false,
          position: 900,
        },
      });
    const sharedRule = await rule();
    const freshTicket = (st: "open" | "assigned" | "resolved" = "assigned") =>
      ticket(req, {
        buyerCompanyId: w.buyer.id,
        status: st,
        assigneeId: st === "open" ? null : supportUser,
      });
    // Out of scope for the category-scoped roles: the shared tickets are `order` tickets (spec 12 `Y*`).
    const scoped404 = (a: Actor): Want | undefined =>
      SCOPED.includes(a) ? { status: 404 } : undefined;
    const TEAM: Partial<Record<Actor, "operations" | "finance" | "verification" | "disputes">> = {
      "staff:super_admin": "operations",
      "staff:operations": "operations",
      "staff:finance": "finance",
      "staff:verification": "verification",
      "staff:disputes": "disputes",
    };

    const ops: Op[] = [
      {
        id: "TKT-01",
        holders: T_SUPPORT,
        admin: true,
        run: (c) => call(c, "GET", `${SU}/dashboard`),
      },
      { id: "TKT-02", holders: T_ALL, admin: true, run: (c) => call(c, "GET", `${SU}/tickets`) },
      {
        id: "TKT-04",
        holders: T_ALL,
        admin: true,
        want: scoped404,
        run: (c) => call(c, "GET", `${SU}/tickets/${tk.publicId}`),
      },
      {
        id: "TKT-08",
        holders: T_ALL,
        admin: true,
        want: scoped404,
        run: (c) => call(c, "GET", `${SU}/tickets/${tk.publicId}/messages`),
      },
      {
        id: "TKT-03",
        holders: T_SUPPORT,
        admin: true,
        ok: 201,
        run: (c) =>
          call(c, "POST", `${SU}/tickets`, {
            requesterUserId: req.id,
            workspace: "buyer",
            channel: "phone",
            category: "order",
            subject: "Called about the booking date (fictional)",
            description: "The buyer called: the booking date needs to move (fictional).",
          }),
      },
      {
        id: "TKT-05",
        holders: T_ALL,
        admin: true,
        want: scoped404,
        run: async (c, h) => {
          const t = h ? await freshTicket() : tk;
          return call(c, "PATCH", `${SU}/tickets/${t.publicId}`, {
            category: "shipment",
            version: t.version,
          });
        },
      },
      {
        id: "TKT-06",
        holders: T_SUPPORT,
        admin: true,
        run: async (c, h, a) =>
          call(c, "POST", `${SU}/tickets/${(h ? await freshTicket("open") : tk).publicId}/assign`, {
            assigneeId: h ? s.user.get(a)! : supportUser,
          }),
      },
      {
        id: "TKT-07",
        holders: T_ALL,
        admin: true,
        want: scoped404,
        run: async (c, h) =>
          call(c, "POST", `${SU}/tickets/${(h ? await freshTicket() : tk).publicId}/status`, {
            to: "pending",
            note: "Waiting for the packing list (fictional).",
          }),
      },
      {
        id: "TKT-09",
        holders: T_ALL,
        admin: true,
        want: scoped404,
        ok: 201,
        run: (c) =>
          call(c, "POST", `${SU}/tickets/${tk.publicId}/messages`, {
            body: "Internal: checking with the carrier (fictional).",
            internal: true,
          }),
      },
      {
        id: "TKT-10",
        holders: T_ALL,
        admin: true,
        want: scoped404,
        ok: 201,
        run: async (c, h) =>
          call(c, "POST", `${SU}/tickets/${(h ? await freshTicket() : tk).publicId}/escalate`, {
            targetTeam: "finance",
            reason: "Payout question needs Finance (fictional).",
          }),
      },
      {
        id: "TKT-11",
        holders: T_SUPPORT,
        admin: true,
        run: async (c, h) => {
          const src = h ? await freshTicket() : tk;
          const target = h ? await freshTicket() : resolvedTk;
          return call(c, "POST", `${SU}/tickets/${src.publicId}/merge`, {
            targetTicketId: target.publicId,
            note: "Same booking (fictional).",
          });
        },
      },
      {
        id: "TKT-12",
        holders: T_SUPPORT,
        admin: true,
        run: async (c, h) =>
          call(
            c,
            "POST",
            `${SU}/tickets/${(h ? await freshTicket("resolved") : resolvedTk).publicId}/reopen`,
            { reason: "The buyer wrote again (fictional)." },
          ),
      },
      {
        id: "TKT-13",
        holders: T_SUPPORT,
        admin: true,
        run: async (c, h) =>
          call(c, "POST", `${SU}/tickets/bulk`, {
            ticketIds: [(h ? await freshTicket() : tk).publicId],
            action: "set_priority",
            priority: "high",
          }),
      },
      {
        id: "TKT-14",
        holders: T_SUPPORT,
        admin: true,
        run: (c) => call(c, "GET", `${SU}/lookup?q=${relOrder.publicId}`),
      },
      {
        id: "TKT-15",
        holders: T_ALL,
        admin: true,
        run: (c) => call(c, "GET", `${SU}/escalations`),
      },
      {
        id: "TKT-16",
        holders: staff(["super_admin", "operations", "finance", "verification", "disputes"]),
        admin: true,
        // Support sees every escalation but may not close it; a moderator belongs to no target team (none in scope).
        want: (a) =>
          a === "staff:moderator"
            ? { status: 404 }
            : a === "staff:support"
              ? { status: 403, reason: "missing_permission" }
              : undefined,
        run: async (c, h, a) => {
          const e = h ? await escalation((await freshTicket()).id, TEAM[a]!) : esc;
          return call(c, "POST", `${SU}/escalations/${e.id}/close`, {
            note: "Handled by the team (fictional).",
          });
        },
      },
      { id: "KB-01", holders: T_ALL, admin: true, run: (c) => call(c, "GET", `${SU}/kb/articles`) },
      {
        id: "KB-02",
        holders: T_ALL,
        admin: true,
        run: (c) => call(c, "GET", `${SU}/kb/articles/${published.id}`),
      },
      {
        id: "KB-07",
        holders: T_ALL,
        admin: true,
        want: scoped404,
        run: (c) => call(c, "GET", `${SU}/kb/suggestions?ticketId=${tk.publicId}`),
      },
      {
        id: "KB-08",
        holders: T_ALL,
        admin: true,
        run: (c) => call(c, "GET", `${SU}/canned-responses`),
      },
      {
        id: "KB-03",
        holders: T_SUPPORT,
        admin: true,
        ok: 201,
        run: (c) =>
          call(c, "POST", `${SU}/kb/articles`, {
            title: `Matrix article ${token().slice(0, 8)}`,
            body: "<p>Draft text (fictional).</p>",
            category: "Orders",
          }),
      },
      {
        id: "KB-04",
        holders: T_SUPPORT,
        admin: true,
        run: async (c, h) =>
          call(c, "PATCH", `${SU}/kb/articles/${(h ? await draftArticle() : sharedDraft).id}`, {
            title: "Edited (fictional)",
          }),
      },
      {
        id: "KB-05",
        holders: T_SUPPORT,
        admin: true,
        run: async (c, h) =>
          call(
            c,
            "POST",
            `${SU}/kb/articles/${(h ? await draftArticle() : sharedDraft).id}/publish`,
            {},
          ),
      },
      {
        id: "KB-06",
        holders: T_SUPPORT,
        admin: true,
        run: async (c, h) => {
          const a = h
            ? await db.kbArticle.update({
                where: { id: (await draftArticle()).id },
                data: { status: "published", publishedAt: new Date() },
              })
            : published;
          return call(c, "POST", `${SU}/kb/articles/${a.id}/archive`, {});
        },
      },
      {
        id: "KB-09",
        holders: T_SUPPORT,
        admin: true,
        ok: 201,
        run: (c) =>
          call(c, "POST", `${SU}/canned-responses`, {
            title: `Canned ${token().slice(0, 6)}`,
            body: "Hello (fictional).",
          }),
      },
      {
        id: "KB-10",
        holders: T_SUPPORT,
        admin: true,
        run: async (c, h) =>
          call(c, "PATCH", `${SU}/canned-responses/${(h ? await canned() : sharedCanned).id}`, {
            title: "Edited (fictional)",
          }),
      },
      {
        id: "KB-11",
        holders: T_SUPPORT,
        admin: true,
        ok: 204,
        run: async (c, h) =>
          call(c, "DELETE", `${SU}/canned-responses/${(h ? await canned() : sharedCanned).id}`),
      },
      {
        id: "SLA-01",
        holders: T_SUPPORT,
        admin: true,
        run: (c) => call(c, "GET", `${SU}/sla/dashboard`),
      },
      {
        id: "SLA-02",
        holders: T_SUPPORT,
        admin: true,
        run: (c) => call(c, "GET", `${SU}/sla/policies`),
      },
      {
        id: "SLA-03",
        holders: "flag",
        run: (c) => call(c, "PUT", `${SU}/sla/policies/medium`, { firstResponseMinutes: 60 }),
      },
      {
        id: "SLA-04",
        holders: T_SA,
        admin: true,
        run: (c) => call(c, "GET", `${SU}/sla/escalation-rules`),
      },
      {
        id: "SLA-05",
        holders: T_SA,
        admin: true,
        ok: 201,
        run: (c) =>
          call(c, "POST", `${SU}/sla/escalation-rules`, {
            name: `Matrix ${token().slice(0, 6)}`,
            trigger: "sla_breached",
            action: "notify",
            notifyRoles: ["support"],
            enabled: false,
          }),
      },
      {
        id: "SLA-06",
        holders: T_SA,
        admin: true,
        run: async (c, h) =>
          call(c, "PATCH", `${SU}/sla/escalation-rules/${(h ? await rule() : sharedRule).id}`, {
            name: "Edited (fictional)",
          }),
      },
      {
        id: "SLA-07",
        holders: T_SA,
        admin: true,
        ok: 204,
        run: async (c, h) =>
          call(c, "DELETE", `${SU}/sla/escalation-rules/${(h ? await rule() : sharedRule).id}`),
      },
      {
        id: "SSET-01",
        holders: T_SUPPORT,
        admin: true,
        run: (c) => call(c, "GET", `${SU}/settings/team`),
      },
      {
        id: "SSET-02",
        holders: T_SA,
        admin: true,
        run: (c) => call(c, "PATCH", `${SU}/settings/team/${opsUser}`, { available: true }),
      },
      {
        id: "SSET-03",
        holders: T_SUPPORT,
        admin: true,
        run: (c) => call(c, "GET", `${SU}/settings`),
      },
      {
        id: "SSET-04",
        holders: T_SA,
        admin: true,
        run: (c) => call(c, "PUT", `${SU}/settings`, { autoReply: { enabled: false } }),
      },
      { id: "CRON-07", holders: "cron", run: (c) => call(c, "GET", "/api/cron/ticket-sla") },
    ];
    report("M5 support", await runMatrix(ops, s), ops);

    // Refusals changed nothing on the shared records.
    const after = await db.ticket.findUniqueOrThrow({ where: { id: tk.id } });
    expect(after).toMatchObject({
      status: "assigned",
      category: "order",
      priority: "medium",
      assigneeId: supportUser,
      mergedIntoId: null,
    });
    expect((await db.ticket.findUniqueOrThrow({ where: { id: resolvedTk.id } })).status).toBe(
      "resolved",
    );
    expect(await db.ticketEscalation.count({ where: { ticketId: tk.id } })).toBe(1);
    expect((await db.ticketEscalation.findUniqueOrThrow({ where: { id: esc.id } })).status).toBe(
      "open",
    );
    expect((await db.kbArticle.findUniqueOrThrow({ where: { id: sharedDraft.id } })).status).toBe(
      "draft",
    );
    expect((await db.kbArticle.findUniqueOrThrow({ where: { id: published.id } })).status).toBe(
      "published",
    );
    expect(
      (await db.cannedResponse.findUniqueOrThrow({ where: { id: sharedCanned.id } })).deletedAt,
    ).toBeNull();
    expect(await db.escalationRule.count({ where: { id: sharedRule.id } })).toBe(1);
  });
});

// ---- 1d. platform --------------------------------------------------------------------------------------------------

test.describe("@WF-025 @WF-055 @WF-058 @WF-074 @WF-075 M5 platform APIs × every role", () => {
  test("@WF-025 @WF-055 @WF-058 @WF-074 @WF-075 ADASH-01, AUD-01..03, SET-01/02 per section, ROLE-01..04, NTPL-01/02, ORD-15, NTF-01 type filter and CFG-01 answer each actor per admin.dashboard.view / admin.audit.* / admin.settings.* / buyer.orders.view", async () => {
    test.setTimeout(420_000);
    const w = await world();
    const s = await sessions(w);
    const sa = s.ctx.get("staff:super_admin")!;
    // An audit row outside the verification / moderator areas (a Payment): 404 for them (AUD-02 own-area rule).
    const p = await eligible(w);
    const hold = await call(sa, "POST", `${A}/finance/payments/${p.payment.id}/hold`, {
      reason: "Matrix audit row (fictional)",
    });
    expect(hold.status, JSON.stringify(hold.body)).toBe(200);
    const auditRow = await db.auditLog.findFirstOrThrow({
      where: { entityId: p.payment.id, action: "payment.on_hold" },
    });
    const cur = (await call(sa, "GET", `${A}/settings/system`)).body as {
      values: { key: string; value: unknown }[];
    };
    const maintenance = cur.values.find((v) => v.key === "system.maintenance")!.value;
    const templates = (
      await call(sa, "GET", `${A}/settings/notification-templates?eventKey=ticket.status`)
    ).body as { items: { id: string; channel: string }[] };
    const tpl = templates.items.find((t) => t.channel === "in_app")!;
    const role = (name = `Matrix role ${token().slice(0, 8)}`) =>
      db.customRole.create({
        data: {
          name,
          createdById: s.user.get("staff:super_admin")!,
          permissions: { create: [{ permissionKey: "admin.audit.view" }] },
        },
      });
    const sharedRole = await role();
    const ownArea = (a: Actor): Want | undefined =>
      SCOPED.includes(a) ? { status: 404 } : undefined;
    const from = encodeURIComponent(iso(-7 * DAY));
    const to = encodeURIComponent(iso());

    const ops: Op[] = [
      {
        id: "ADASH-01",
        holders: T_DASH,
        admin: true,
        run: (c) => call(c, "GET", `${A}/dashboard`),
      },
      {
        id: "AUD-01",
        holders: T_AUDIT,
        admin: true,
        run: (c) => call(c, "GET", `${A}/audit-logs`),
      },
      {
        id: "AUD-02",
        holders: T_AUDIT,
        admin: true,
        want: ownArea,
        run: (c) => call(c, "GET", `${A}/audit-logs/${auditRow.id}`),
      },
      {
        id: "AUD-03",
        holders: T_SA,
        admin: true,
        run: (c) =>
          call(c, "GET", `${A}/audit-logs/export?entityId=${p.payment.id}&from=${from}&to=${to}`),
      },
      {
        id: "SET-01 system",
        holders: T_SA,
        admin: true,
        run: (c) => call(c, "GET", `${A}/settings/system`),
      },
      {
        id: "SET-01 security",
        holders: T_SA,
        admin: true,
        run: (c) => call(c, "GET", `${A}/settings/security`),
      },
      {
        id: "SET-01 marketplace",
        holders: T_SA,
        admin: true,
        run: (c) => call(c, "GET", `${A}/settings/marketplace`),
      },
      {
        id: "SET-01 orders",
        holders: staff(["super_admin", "operations"]),
        admin: true,
        run: (c) => call(c, "GET", `${A}/settings/orders`),
      },
      {
        id: "SET-01 fees",
        holders: T_FIN,
        admin: true,
        run: (c) => call(c, "GET", `${A}/settings/fees`),
      },
      // The holder writes the maintenance value in force (BR-ADM-01 is the one approved editable value).
      {
        id: "SET-02 system",
        holders: T_SA,
        admin: true,
        run: (c) =>
          call(c, "PUT", `${A}/settings/system`, {
            values: [{ key: "system.maintenance", value: maintenance }],
          }),
      },
      // Fixed values (B-16 order windows with FF_EDITABLE_ORDER_RULES off) are 422 read_only even for the section holders.
      {
        id: "SET-02 orders (fixed)",
        holders: staff(["super_admin", "operations"]),
        admin: true,
        want: (a) =>
          ["staff:super_admin", "staff:operations"].includes(a)
            ? { status: 422, reason: "read_only" }
            : undefined,
        run: (c) =>
          call(c, "PUT", `${A}/settings/orders`, {
            values: [{ key: "orders.auto_cancel_days", value: 9 }],
          }),
      },
      {
        id: "ROLE-01",
        holders: T_SA,
        admin: true,
        run: (c) => call(c, "GET", `${A}/settings/roles`),
      },
      {
        id: "ROLE-02",
        holders: T_SA,
        admin: true,
        ok: 201,
        run: (c) =>
          call(c, "POST", `${A}/settings/roles`, {
            name: `Matrix role ${token().slice(0, 8)}`,
            permissions: ["admin.audit.view"],
          }),
      },
      {
        id: "ROLE-03",
        holders: T_SA,
        admin: true,
        run: async (c, h) =>
          call(c, "PATCH", `${A}/settings/roles/${(h ? await role() : sharedRole).id}`, {
            description: "Edited (fictional)",
            version: 1,
          }),
      },
      {
        id: "ROLE-04",
        holders: T_SA,
        admin: true,
        ok: 204,
        run: async (c, h) =>
          call(c, "DELETE", `${A}/settings/roles/${(h ? await role() : sharedRole).id}`),
      },
      {
        id: "NTPL-01",
        holders: T_SA,
        admin: true,
        run: (c) => call(c, "GET", `${A}/settings/notification-templates`),
      },
      {
        id: "NTPL-02",
        holders: T_SA,
        admin: true,
        run: (c) =>
          call(c, "PATCH", `${A}/settings/notification-templates/${tpl.id}`, {
            resetToDefault: true,
          }),
      },
      { id: "ORD-15", holders: B_ALL, run: (c) => call(c, "GET", `${B}/orders/facets`) },
      {
        id: "NTF-01 type",
        holders: SIGNED_IN,
        run: (c) => call(c, "GET", "/api/v1/notifications?type=payments"),
      },
      { id: "CFG-01", holders: ACTORS, run: (c) => call(c, "GET", "/api/v1/config") },
    ];
    report("M5 platform", await runMatrix(ops, s), ops);

    expect(await db.customRole.count({ where: { id: sharedRole.id } })).toBe(1);
    expect(
      (await db.customRole.findUniqueOrThrow({ where: { id: sharedRole.id } })).description,
    ).toBeNull();
  });
});

// ---- 2. cross-tenant -----------------------------------------------------------------------------------------------

test.describe("@WF-028 @WF-105 @WF-030 M5 cross-tenant (buyer)", () => {
  test("@WF-028 @WF-105 @WF-030 buyer B's Owner gets 404 on buyer A's invoice PDF, dispute, its messages / evidence, evidence file and ticket attachment; never listed; nothing changes", async () => {
    test.setTimeout(180_000);
    const w = await world();
    const ownerA = await userCtx(w.buyer.owner.email);
    const ownerB = await userCtx(w.buyerB.owner.email);
    const o = await order(w.buyer, w.s, "delivered");
    await payment(o.id, "pending_clearance");
    const fin = await staffCtx(["finance"], `m5mx-xt-${w.t.slice(0, 6)}`);
    const inv = await invoice(o.id, fin.user.id);
    // Buyer A opens a dispute with evidence through the real API (DSP-01).
    const ev = await upload("dispute_evidence", w.buyer.owner.id, {
      kind: "buyer",
      id: w.buyer.id,
    });
    const opened = await call(ownerA, "POST", `${B}/orders/${o.publicId}/disputes`, {
      category: "damaged",
      description: "Six cartons crushed (fictional).",
      evidenceUploadIds: [ev.id],
    });
    expect(opened.status, JSON.stringify(opened.body)).toBe(201);
    const dsp = opened.body!.id as string;
    // Buyer A raises a ticket with an attachment (RTKT-02).
    const att = await upload("ticket_attachment", w.buyer.owner.id);
    const tk = await call(ownerA, "POST", "/api/v1/me/tickets", {
      category: "order",
      subject: "Damaged delivery (fictional)",
      description: "Six cartons crushed on arrival (fictional).",
      attachmentUploadIds: [att.id],
    });
    expect(tk.status, JSON.stringify(tk.body)).toBe(201);
    const tkId = tk.body!.id as string;
    // Sanity: the owner reads all of it.
    for (const [label, url] of [
      ["INV-06", `${B}/invoices/${inv.publicId}/pdf`],
      ["UPL-05 evidence", `/api/v1/uploads/${ev.id}/content`],
      ["UPL-05 ticket attachment", `/api/v1/uploads/${att.id}/content`],
    ] as const)
      expect((await call(ownerA, "GET", url)).status, label).toBe(302);
    expect((await call(ownerA, "GET", `${B}/disputes/${dsp}`)).status).toBe(200);

    const failures: string[] = [];
    const expect404 = async (label: string, m: Method, url: string, data?: unknown) => {
      const r = await call(ownerB, m, url, data);
      if (r.status !== 404)
        failures.push(
          `${label} ${m} ${url}: ${r.status} ${r.reason ?? r.code ?? ""}, expected 404`,
        );
    };
    await expect404("INV-06", "GET", `${B}/invoices/${inv.publicId}/pdf`);
    await expect404("DSP-03", "GET", `${B}/disputes/${dsp}`);
    await expect404("DSP-05", "POST", `${B}/disputes/${dsp}/messages`, {
      body: "Not my dispute (fictional).",
    });
    const evB = await upload("dispute_evidence", w.buyerB.owner.id, {
      kind: "buyer",
      id: w.buyerB.id,
    });
    await expect404("DSP-07", "POST", `${B}/disputes/${dsp}/evidence`, { uploadIds: [evB.id] });
    await expect404("DSP-01", "POST", `${B}/orders/${o.publicId}/disputes`, {
      category: "damaged",
      description: "Not my order (fictional).",
    });
    await expect404("UPL-05 evidence", "GET", `/api/v1/uploads/${ev.id}/content`);
    await expect404("UPL-05 ticket attachment", "GET", `/api/v1/uploads/${att.id}/content`);
    await expect404("RTKT-03", "GET", `/api/v1/me/tickets/${tkId}`);
    expect(failures, failures.join("\n")).toEqual([]);

    const list = (await call(ownerB, "GET", `${B}/invoices`)).body as { items: { id: string }[] };
    expect(list.items.map((i) => i.id)).not.toContain(inv.publicId);
    const facets = (await call(ownerB, "GET", `${B}/orders/facets`)).body as {
      suppliers: { id: string }[];
    };
    expect(facets.suppliers.map((x) => x.id)).not.toContain(w.s.publicId);
    expect(await db.dispute.count({ where: { orderId: o.id } })).toBe(1);
    const dRow = await db.dispute.findUniqueOrThrow({ where: { publicId: dsp } });
    expect(
      await db.message.count({
        where: { threadType: "dispute", threadId: dRow.id, senderId: w.buyerB.owner.id },
      }),
    ).toBe(0);
    expect(await db.evidence.count({ where: { uploadedById: w.buyerB.owner.id } })).toBe(0);
  });
});

test.describe("@WF-053 @WF-054 @WF-105 M5 cross-tenant (supplier)", () => {
  test("@WF-053 @WF-054 @WF-105 supplier S2's Owner and Finance get 404 on S's settlement, invoice PDF, dispute, its messages / evidence and evidence file; S's payments never listed; nothing changes", async () => {
    test.setTimeout(180_000);
    const w = await world();
    const sOwner = await userCtx(w.s.members.owner.email);
    const s2Owner = await userCtx(w.s2.members.owner.email);
    const s2Fin = await userCtx(w.s2.members.finance.email);
    const stl = await settlement(w.buyer, w.s, "paid");
    const o = await order(w.buyer, w.s, "delivered");
    const fin = await staffCtx(["finance"], `m5mx-xs-${w.t.slice(0, 6)}`);
    const inv = await invoice(o.id, fin.user.id);
    const d = await dispute(o, w.buyer.owner, "open");
    const { file } = await evidence(d, w.s.members.logistics, { kind: "supplier", id: w.s.id });
    expect((await call(sOwner, "GET", `${S}/finance/settlements/${stl.publicId}`)).status).toBe(
      200,
    );
    expect((await call(sOwner, "GET", `/api/v1/uploads/${file.id}/content`)).status).toBe(302);

    const failures: string[] = [];
    for (const [who, ctx] of [
      ["S2 owner", s2Owner],
      ["S2 finance", s2Fin],
    ] as const) {
      const cases: [string, Method, string, unknown?][] = [
        ["SFIN-04", "GET", `${S}/finance/settlements/${stl.publicId}`],
        ["INV-08", "GET", `${S}/invoices/${inv.publicId}/pdf`],
        ["UPL-05 evidence", "GET", `/api/v1/uploads/${file.id}/content`],
      ];
      if (who === "S2 owner")
        cases.push(
          ["DSP-04", "GET", `${S}/disputes/${d.publicId}`],
          [
            "DSP-06",
            "POST",
            `${S}/disputes/${d.publicId}/messages`,
            { body: "Not ours (fictional)." },
          ],
          [
            "DSP-08",
            "POST",
            `${S}/disputes/${d.publicId}/evidence`,
            {
              uploadIds: [
                (
                  await upload("dispute_evidence", w.s2.members.owner.id, {
                    kind: "supplier",
                    id: w.s2.id,
                  })
                ).id,
              ],
            },
          ],
          [
            "DSP-02",
            "POST",
            `${S}/orders/${o.publicId}/disputes`,
            { category: "damaged", description: "Not our order (fictional)." },
          ],
        );
      for (const [id, m, url, data] of cases) {
        const r = await call(ctx, m, url, data);
        if (r.status !== 404)
          failures.push(
            `${who} ${id} ${m} ${url}: ${r.status} ${r.reason ?? r.code ?? ""}, expected 404`,
          );
      }
      const pays = (await call(ctx, "GET", `${S}/finance/payments`)).body as {
        items: { order: { id: string } }[];
      };
      expect(
        pays.items.map((i) => i.order.id),
        who,
      ).not.toContain(stl.order.publicId);
      const stls = (await call(ctx, "GET", `${S}/finance/settlements`)).body as {
        items: { id: string }[];
      };
      expect(
        stls.items.map((i) => i.id),
        who,
      ).not.toContain(stl.publicId);
    }
    expect(failures, failures.join("\n")).toEqual([]);
    expect(await db.dispute.count({ where: { orderId: o.id } })).toBe(1);
    expect(await db.evidence.count({ where: { disputeId: d.id } })).toBe(1);
  });
});

// ---- 3. named denials, two-person rule, masking --------------------------------------------------------------------

test.describe("@WF-105 @WF-071 @WF-102 @WF-058 @WF-079 scope §7 named permission cases", () => {
  test("@WF-105 @WF-071 @WF-058 @WF-079 supplier sales and buyer viewer cannot open a dispute (403), disputes on /admin/finance 403, support on /admin 403, moderator ticket outside Product listing 404 (inside 200); nothing is created", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const w = await world();
    const o = await order(w.buyer, w.s, "delivered");
    const sales = await userCtx(w.s.members.sales.email);
    const viewer = await userCtx(w.buyer.viewer.email);
    const body = { category: "damaged", description: "Six cartons crushed (fictional)." };
    const r1 = await call(sales, "POST", `${S}/orders/${o.publicId}/disputes`, body);
    expect([r1.status, r1.reason]).toEqual([403, "missing_permission"]);
    const r2 = await call(viewer, "POST", `${B}/orders/${o.publicId}/disputes`, body);
    expect([r2.status, r2.reason]).toEqual([403, "missing_permission"]);
    expect(await db.dispute.count({ where: { orderId: o.id } })).toBe(0);
    // The viewer sees the Disputed badge but not the case (DSP-03 owner / manager only).
    const d = await dispute(o, w.buyer.owner, "open");
    const r3 = await call(viewer, "GET", `${B}/disputes/${d.publicId}`);
    expect([r3.status, r3.reason]).toEqual([403, "missing_permission"]);
    const ord = await call(viewer, "GET", `${B}/orders/${o.publicId}`);
    expect(ord.status).toBe(200);
    expect(
      ord.body!.hasOpenDispute ??
        (ord.body!.order as Record<string, unknown> | undefined)?.hasOpenDispute,
    ).toBe(true);

    const disputes = await staffCtx(["disputes"], `m5mx-nd-dsp-${w.t.slice(0, 6)}`);
    for (const url of [
      `${A}/finance/dashboard`,
      `${A}/finance/payments`,
      `${A}/finance/settlements`,
      `${A}/finance/invoices`,
    ]) {
      const r = await call(disputes.ctx, "GET", url);
      expect([r.status, r.reason], url).toEqual([403, "missing_permission"]);
    }
    const support = await staffCtx(["support"], `m5mx-nd-sup-${w.t.slice(0, 6)}`);
    const dash = await call(support.ctx, "GET", `${A}/dashboard`);
    expect([dash.status, dash.reason]).toEqual([403, "missing_permission"]);
    const aud = await call(support.ctx, "GET", `${A}/audit-logs`);
    expect([aud.status, aud.reason]).toEqual([403, "missing_permission"]);

    const mod = await staffCtx(["moderator"], `m5mx-nd-mod-${w.t.slice(0, 6)}`);
    const orderTk = await ticket(w.buyer.owner, { buyerCompanyId: w.buyer.id, category: "order" });
    const listingTk = await ticket(w.buyer.owner, {
      buyerCompanyId: w.buyer.id,
      category: "product_listing",
    });
    expect((await call(mod.ctx, "GET", `${SU}/tickets/${orderTk.publicId}`)).status).toBe(404);
    expect(
      (await call(mod.ctx, "POST", `${SU}/tickets/${orderTk.publicId}/messages`, { body: "x" }))
        .status,
    ).toBe(404);
    expect((await call(mod.ctx, "GET", `${SU}/tickets/${listingTk.publicId}`)).status).toBe(200);
    const list = (await call(mod.ctx, "GET", `${SU}/tickets?q=${orderTk.publicId}`)).body as {
      items: { id: string }[];
    };
    expect(list.items.map((i) => i.id)).not.toContain(orderTk.publicId);
    expect(await db.ticketMessage.count({ where: { ticketId: orderTk.id } })).toBe(1);

    // The pages deny too (server guards, not only hidden links).
    await page.context().addCookies((await disputes.ctx.storageState()).cookies);
    await page.goto("/admin/finance");
    await expect(page.getByTestId("page-permission-denied")).toBeVisible();
    await page.context().clearCookies();
    await page.context().addCookies((await support.ctx.storageState()).cookies);
    await page.goto("/admin");
    await expect(
      page
        .getByTestId("page-permission-denied")
        .or(page.getByRole("heading", { name: "You don't have access" }))
        .first(),
    ).toBeVisible();
  });

  test("@WF-071 @WF-102 settlements above USD 50,000: the same Finance user approving twice → 409 second_approver_required; a second Finance user → Processing; Operations, Disputes and Support can't approve (403); both approvals audited", async () => {
    test.setTimeout(120_000);
    const w = await world();
    const f1 = await staffCtx(["finance"], `m5mx-2p-a-${w.t.slice(0, 6)}`);
    const f2 = await staffCtx(["finance"], `m5mx-2p-b-${w.t.slice(0, 6)}`);
    const stl = await settlement(w.buyer, w.s, "scheduled", { amount: 5_000_001n });
    for (const r of ["operations", "disputes", "support"] as const) {
      const c = await staffCtx([r], `m5mx-2p-${r}-${w.t.slice(0, 6)}`);
      const res = await call(c.ctx, "POST", `${A}/finance/settlements/${stl.publicId}/approve`, {});
      expect([res.status, res.reason], r).toEqual([403, "missing_permission"]);
    }
    const first = await call(
      f1.ctx,
      "POST",
      `${A}/finance/settlements/${stl.publicId}/approve`,
      {},
    );
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect((await db.settlement.findUniqueOrThrow({ where: { id: stl.id } })).status).toBe(
      "scheduled",
    );
    const again = await call(
      f1.ctx,
      "POST",
      `${A}/finance/settlements/${stl.publicId}/approve`,
      {},
    );
    expect(again.status).toBe(409);
    expect(JSON.stringify(again.body)).toContain("second_approver_required");
    const second = await call(
      f2.ctx,
      "POST",
      `${A}/finance/settlements/${stl.publicId}/approve`,
      {},
    );
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    expect(await db.settlement.findUniqueOrThrow({ where: { id: stl.id } })).toMatchObject({
      status: "processing",
      firstApprovedById: f1.user.id,
      secondApprovedById: f2.user.id,
    });
    const actions = await auditOf(stl.id);
    expect(actions.filter((a) => a.startsWith("settlement."))).toHaveLength(2);
  });

  test("@WF-058 @WF-073 @WF-074 @WF-099 finance amounts per staff role: ADSP-02, ADASH-01 and AUD-02 unmasked for Super Admin, Finance and Disputes, masked (null + masked: true) for the others; counts and statuses stay visible", async () => {
    test.setTimeout(240_000);
    const w = await world();
    const o = await order(w.buyer, w.s, "delivered");
    await payment(o.id, "pending_clearance");
    const d = await dispute(o, w.buyer.owner, "open", { claim: 300_000n });
    // An audit row whose `after` carries amounts: STL-02 `settlement.created` (gross, net, net USD in minor units).
    const c = await cleared(w.buyer, w.s);
    const fin = await staffCtx(["finance"], `m5mx-mask-f0-${w.t.slice(0, 6)}`);
    const created = await call(fin.ctx, "POST", `${A}/finance/settlements`, {
      supplierId: w.s.publicId,
      paymentIds: [c.payment.id],
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const row = await db.auditLog.findFirstOrThrow({
      where: { entityPublicId: created.body!.id as string, action: "settlement.created" },
    });
    const AMOUNTS: StaffRole[] = ["super_admin", "finance", "disputes"];
    const failures: string[] = [];
    for (const role of STAFF_ROLES) {
      const { ctx } = await staffCtx(
        [role],
        `m5mx-mask-${role.replace(/_/g, "-")}-${w.t.slice(0, 6)}`,
      );
      const visible = AMOUNTS.includes(role);
      if (T_DVIEW.includes(`staff:${role}`)) {
        const r = await call(ctx, "GET", `${A}/disputes/${d.publicId}`);
        const masked = r.body?.masked;
        if (r.status !== 200 || masked !== !visible)
          failures.push(
            `ADSP-02 ${role}: ${r.status} masked=${String(masked)}, expected masked=${!visible}`,
          );
        const stake = r.body?.amountAtStake ?? r.body?.amountClaimed;
        if (visible && stake == null) failures.push(`ADSP-02 ${role}: amount missing`);
        if (!visible && stake != null)
          failures.push(`ADSP-02 ${role}: amount shown ${JSON.stringify(stake)}`);
      }
      if (T_DASH.includes(`staff:${role}`)) {
        const r = await call(ctx, "GET", `${A}/dashboard`);
        if (r.status !== 200 || r.body?.masked !== !visible)
          failures.push(
            `ADASH-01 ${role}: ${r.status} masked=${String(r.body?.masked)}, expected ${!visible}`,
          );
        const m = r.body?.marketplace as Record<string, unknown> | undefined;
        if (typeof m?.totalBuyers !== "number") failures.push(`ADASH-01 ${role}: counts hidden`);
      }
      if (T_AUDIT.includes(`staff:${role}`) && !SCOPED.includes(`staff:${role}`)) {
        const r = await call(ctx, "GET", `${A}/audit-logs/${row.id}`);
        if (r.status !== 200 || r.body?.masked !== !visible)
          failures.push(
            `AUD-02 ${role}: ${r.status} masked=${String(r.body?.masked)}, expected ${!visible}`,
          );
      }
    }
    expect(failures, failures.join("\n")).toEqual([]);
  });
});

// ---- 4. staff 2FA and idle timeout ---------------------------------------------------------------------------------

test.describe("@WF-058 @WF-071 @WF-073 @WF-074 @WF-078 staff 2FA and the 30-minute idle timeout on M5", () => {
  test("@WF-058 @WF-071 @WF-073 @WF-074 @WF-078 a password-only Super Admin session is refused every M5 console API with two_factor_required; writes change nothing", async () => {
    test.setTimeout(120_000);
    const w = await world();
    const { ctx } = await staffCtx(["super_admin"], `m5mx-no2fa-${w.t.slice(0, 6)}`, false);
    const p = await eligible(w);
    const d = await dispute(await order(w.buyer, w.s, "delivered"), w.buyer.owner, "open");
    const stl = await settlement(w.buyer, w.s, "scheduled");
    const tk = await ticket(w.buyer.owner, { buyerCompanyId: w.buyer.id });
    const calls: [string, Method, string, unknown?][] = [
      ["ADASH-01", "GET", `${A}/dashboard`],
      ["PAY-01", "GET", `${A}/finance/dashboard`],
      ["PAY-02", "GET", `${A}/finance/payments`],
      ["PAY-05", "POST", `${A}/finance/payments/${p.payment.id}/clear`, {}],
      [
        "PAY-06",
        "POST",
        `${A}/finance/payments/${p.payment.id}/hold`,
        { reason: "No 2FA attempt" },
      ],
      ["STL-01", "GET", `${A}/finance/settlements`],
      ["STL-04", "POST", `${A}/finance/settlements/${stl.publicId}/approve`, {}],
      ["INV-01", "GET", `${A}/finance/invoices`],
      // Served since D-31 (B-18 FF_BANK_RECONCILIATION, B-13 FF_PAYMENT_INSTALMENTS).
      ["STL-11", "GET", `${A}/finance/adjustments`],
      ["STL-14", "GET", `${A}/finance/bank-lines`],
      ["PAY-10", "POST", `${A}/finance/payments/${p.payment.id}/instalments`, { amountMinor: 1, label: "No 2FA" }],
      ["FX-02", "GET", `${A}/settings/fx-rates`],
      ["ADSP-01", "GET", `${A}/disputes`],
      ["ADSP-04", "POST", `${A}/disputes/${d.publicId}/start-investigation`, {}],
      ["AUD-01", "GET", `${A}/audit-logs`],
      ["SET-01", "GET", `${A}/settings/system`],
      ["ROLE-01", "GET", `${A}/settings/roles`],
      [
        "ROLE-02",
        "POST",
        `${A}/settings/roles`,
        { name: "No 2FA role", permissions: ["admin.audit.view"] },
      ],
      ["NTPL-01", "GET", `${A}/settings/notification-templates`],
      ["TKT-01", "GET", `${SU}/dashboard`],
      ["TKT-02", "GET", `${SU}/tickets`],
      ["TKT-09", "POST", `${SU}/tickets/${tk.publicId}/messages`, { body: "No 2FA" }],
      ["KB-01", "GET", `${SU}/kb/articles`],
      ["SSET-03", "GET", `${SU}/settings`],
    ];
    const failures: string[] = [];
    for (const [id, m, url, data] of calls) {
      const r = await call(ctx, m, url, data);
      if (r.status !== 403 || r.reason !== "two_factor_required")
        failures.push(
          `${id} ${m} ${url}: ${r.status} ${r.reason}, expected 403 two_factor_required`,
        );
    }
    expect(failures, failures.join("\n")).toEqual([]);
    expect((await db.payment.findUniqueOrThrow({ where: { id: p.payment.id } })).status).toBe(
      "pending_clearance",
    );
    expect((await db.dispute.findUniqueOrThrow({ where: { id: d.id } })).status).toBe("open");
    expect(
      (await db.settlement.findUniqueOrThrow({ where: { id: stl.id } })).firstApprovedById,
    ).toBeNull();
    expect(await db.ticketMessage.count({ where: { ticketId: tk.id } })).toBe(1);
  });

  test("@WF-058 @WF-071 @WF-073 @WF-074 @WF-078 a staff session idle for 31 minutes is refused (401 session_idle_timeout) on M5 console APIs; at 29 minutes it still works and the idle header is refreshed", async () => {
    test.setTimeout(120_000);
    const w = await world();
    for (const [role, url] of [
      ["finance", `${A}/finance/dashboard`],
      ["disputes", `${A}/disputes`],
      ["support", `${SU}/tickets`],
      ["super_admin", `${A}/audit-logs`],
    ] as const) {
      const { ctx, user } = await staffCtx(
        [role],
        `m5mx-idle-${role.replace(/_/g, "-")}-${w.t.slice(0, 6)}`,
      );
      await db.session.updateMany({
        where: { userId: user.id },
        data: { lastActiveAt: new Date(Date.now() - 29 * 60_000) },
      });
      const ok = await call(ctx, "GET", url);
      expect(ok.status, `${role} at 29 min`).toBe(200);
      expect(Number(ok.headers["x-session-idle-remaining"]), role).toBeGreaterThan(1700);
      await db.session.updateMany({
        where: { userId: user.id },
        data: { lastActiveAt: new Date(Date.now() - 31 * 60_000) },
      });
      const late = await call(ctx, "GET", url);
      expect([late.status, late.reason], `${role} at 31 min`).toEqual([
        401,
        "session_idle_timeout",
      ]);
      // The refusal ended the session: it stays refused.
      expect((await call(ctx, "GET", url)).status, role).toBe(401);
    }
  });
});

// ---- impersonation × every served M5 write (scope §7, §9 D13; BR-IMP-02, BR-IMP-04) ------------------------------------

test.describe("@WF-074 @WF-028 @WF-053 @WF-071 @WF-073 @WF-075 @WF-078 M5 impersonation is read-only on every write", () => {
  test("@WF-074 @WF-028 @WF-053 @WF-071 @WF-073 @WF-075 @WF-078 Super Admin and Support in a view-as session get 403 impersonation_read_only on every served M5 write (party, finance, dispute, support, KB, SLA, settings, roles); each refusal is audited; nothing changes", async () => {
    test.setTimeout(240_000);
    const w = await world();
    // Proposed operations with their flag off (ADSP-13) 404 for everyone and SLA-03 is B-101 (404 always): both are
    // covered by the matrix above, not here. CRON-* are not session calls.
    const cases: { staffRole: StaffRole; target: { id: string }; kind: "buyer" | "supplier" }[] = [
      { staffRole: "super_admin", target: w.s.members.owner, kind: "supplier" },
      { staffRole: "support", target: w.buyer.owner, kind: "buyer" },
    ];
    for (const { staffRole, target, kind } of cases) {
      const fresh = await order(w.buyer, w.s, "delivered");
      const p = await eligible(w);
      const stl = await settlement(w.buyer, w.s, "scheduled");
      const disputed = await order(w.buyer, w.s, "delivered");
      const d = await dispute(disputed, w.buyer.owner, "open");
      const tk = await ticket(w.buyer.owner, { buyerCompanyId: w.buyer.id });
      const esc = await escalation(tk.id, "finance");
      const ticketsBefore = await db.ticket.count({ where: { requesterId: w.buyer.owner.id } });
      const { ctx, user } = await staffCtx([staffRole], `m5mx-imp-${staffRole}-${w.t.slice(0, 5)}`);
      const start = await call(ctx, "POST", `${A}/impersonation`, {
        targetUserId: target.id,
        workspaceKind: kind,
        reason: "Fictional QA: M5 write sweep under view-as",
      });
      expect(start.status, JSON.stringify(start.body)).toBe(201);
      const impId = start.body!.id as string;
      const x = randomUUID();

      const writes: [string, Method, string][] = [
        ["PAY-03", "POST", `${A}/finance/payments/${p.payment.id}/record-received`],
        ["PAY-05", "POST", `${A}/finance/payments/${p.payment.id}/clear`],
        ["PAY-06", "POST", `${A}/finance/payments/${p.payment.id}/hold`],
        ["PAY-07", "POST", `${A}/finance/payments/${p.payment.id}/release`],
        ["PAY-08", "POST", `${A}/finance/payments/${p.payment.id}/record-refund`],
        ["STL-02", "POST", `${A}/finance/settlements`],
        ["STL-04", "POST", `${A}/finance/settlements/${stl.publicId}/approve`],
        ["STL-05", "POST", `${A}/finance/settlements/${stl.publicId}/mark-paid`],
        ["STL-06", "POST", `${A}/finance/settlements/${stl.publicId}/mark-failed`],
        ["STL-07", "POST", `${A}/finance/settlements/${stl.publicId}/retry`],
        ["INV-04", "POST", `${A}/finance/invoices`],
        // Served since D-31: B-13 instalments, B-97 close, B-18 reconciliation, B-19 receipts.
        ["PAY-10", "POST", `${A}/finance/payments/${p.payment.id}/instalments`],
        ["PAY-11", "POST", `${A}/finance/payments/${p.payment.id}/close`],
        ["STL-08", "POST", `${A}/finance/settlements/${stl.publicId}/reconcile`],
        ["STL-12", "POST", `${A}/finance/adjustments`],
        ["STL-13", "POST", `${A}/finance/bank-statements`],
        ["STL-15", "POST", `${A}/finance/bank-lines/${x}/match`],
        ["STL-16", "POST", `${A}/finance/bank-lines/${x}/unmatch`],
        ["INV-10", "POST", `${B}/payment-receipts`],
        ["FX-03", "PUT", `${A}/settings/fx-rates/USD-BDT`],
        ["DSP-01", "POST", `${B}/orders/${fresh.publicId}/disputes`],
        ["DSP-02", "POST", `${S}/orders/${fresh.publicId}/disputes`],
        ["DSP-05", "POST", `${B}/disputes/${d.publicId}/messages`],
        ["DSP-06", "POST", `${S}/disputes/${d.publicId}/messages`],
        ["DSP-07", "POST", `${B}/disputes/${d.publicId}/evidence`],
        ["DSP-08", "POST", `${S}/disputes/${d.publicId}/evidence`],
        // Served since D-31 approved FF_DISPUTE_APPEAL (B-31).
        ["DSP-09", "POST", `${B}/disputes/${d.publicId}/appeal`],
        ["DSP-10", "POST", `${S}/disputes/${d.publicId}/appeal`],
        ["ADSP-03", "POST", `${A}/disputes/${d.publicId}/assign`],
        ["ADSP-04", "POST", `${A}/disputes/${d.publicId}/start-investigation`],
        ["ADSP-05", "POST", `${A}/disputes/${d.publicId}/request-info`],
        ["ADSP-06", "POST", `${A}/disputes/${d.publicId}/resume`],
        ["ADSP-07", "POST", `${A}/disputes/${d.publicId}/escalate`],
        ["ADSP-08", "POST", `${A}/disputes/${d.publicId}/resolve`],
        ["ADSP-09", "POST", `${A}/disputes/${d.publicId}/close`],
        ["ADSP-11", "POST", `${A}/disputes/${d.publicId}/messages`],
        ["ADSP-12", "POST", `${A}/disputes/${d.publicId}/evidence`],
        ["NTPL-02", "PATCH", `${A}/settings/notification-templates/${x}`],
        ["TKT-03", "POST", `${SU}/tickets`],
        ["TKT-05", "PATCH", `${SU}/tickets/${tk.publicId}`],
        ["TKT-06", "POST", `${SU}/tickets/${tk.publicId}/assign`],
        ["TKT-07", "POST", `${SU}/tickets/${tk.publicId}/status`],
        ["TKT-09", "POST", `${SU}/tickets/${tk.publicId}/messages`],
        ["TKT-10", "POST", `${SU}/tickets/${tk.publicId}/escalate`],
        ["TKT-11", "POST", `${SU}/tickets/${tk.publicId}/merge`],
        ["TKT-12", "POST", `${SU}/tickets/${tk.publicId}/reopen`],
        ["TKT-13", "POST", `${SU}/tickets/bulk`],
        ["TKT-16", "POST", `${SU}/escalations/${esc.id}/close`],
        ["SLA-05", "POST", `${SU}/sla/escalation-rules`],
        ["SLA-06", "PATCH", `${SU}/sla/escalation-rules/${x}`],
        ["SLA-07", "DELETE", `${SU}/sla/escalation-rules/${x}`],
        ["KB-03", "POST", `${SU}/kb/articles`],
        ["KB-04", "PATCH", `${SU}/kb/articles/${x}`],
        ["KB-05", "POST", `${SU}/kb/articles/${x}/publish`],
        ["KB-06", "POST", `${SU}/kb/articles/${x}/archive`],
        ["KB-09", "POST", `${SU}/canned-responses`],
        ["KB-10", "PATCH", `${SU}/canned-responses/${x}`],
        ["KB-11", "DELETE", `${SU}/canned-responses/${x}`],
        ["SSET-02", "PATCH", `${SU}/settings/team/${user.id}`],
        ["SSET-04", "PUT", `${SU}/settings`],
        ["ROLE-02", "POST", `${A}/settings/roles`],
        ["ROLE-03", "PATCH", `${A}/settings/roles/${x}`],
        ["ROLE-04", "DELETE", `${A}/settings/roles/${x}`],
        ["SET-02", "PUT", `${A}/settings/orders`],
        ["SET-02", "PUT", `${A}/settings/system`],
      ];
      const failures: string[] = [];
      for (const [id, m, url] of writes) {
        const r = await call(ctx, m, url);
        if (r.status !== 403 || r.reason !== "impersonation_read_only")
          failures.push(`${staffRole} ${id} ${m} ${url}: ${r.status} ${r.reason ?? r.code}`);
      }
      expect((await call(ctx, "DELETE", `${A}/impersonation`)).status).toBe(204);
      expect(failures, failures.join("\n")).toEqual([]);

      // Each refusal is one audit row for the agent (method + path, never the body), between started and ended.
      const rows = await db.auditLog.findMany({
        where: { actorId: user.id, action: { startsWith: "impersonation." } },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      expect(rows[0]!.action).toBe("impersonation.started");
      expect(rows.at(-1)!.action).toBe("impersonation.ended");
      const refused = rows.filter((r) => r.action === "impersonation.write_refused");
      expect(refused).toHaveLength(writes.length);
      for (const r of refused)
        expect(r.metadata).toMatchObject({ impersonationId: impId, viewingAsUserId: target.id });

      // Nothing changed on the records the writes named.
      expect((await db.payment.findUniqueOrThrow({ where: { id: p.payment.id } })).status).toBe(
        "pending_clearance",
      );
      expect((await db.settlement.findUniqueOrThrow({ where: { id: stl.id } })).status).toBe(
        "scheduled",
      );
      const dAfter = await db.dispute.findUniqueOrThrow({ where: { id: d.id } });
      expect(dAfter.status).toBe("open");
      expect(dAfter.decision).toBeNull();
      expect(await db.dispute.count({ where: { orderId: fresh.id } })).toBe(0);
      expect(await db.evidence.count({ where: { disputeId: d.id } })).toBe(0);
      const tAfter = await db.ticket.findUniqueOrThrow({ where: { id: tk.id } });
      expect(tAfter.status).toBe("open");
      expect(tAfter.assigneeId).toBeNull();
      expect(await db.ticketMessage.count({ where: { ticketId: tk.id } })).toBe(1);
      expect(await db.ticket.count({ where: { requesterId: w.buyer.owner.id } })).toBe(
        ticketsBefore,
      );
      // The fixtures write no audit rows, so any row on these records would be a state change.
      for (const id of [p.payment.id, stl.id, d.id, tk.id])
        expect(await auditOf(id), id).toEqual([]);
    }
  });
});
