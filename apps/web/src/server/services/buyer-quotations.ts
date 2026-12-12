// BQT-01…07: the buyer's received quotations (F-QT-02 `/buyer/quotations`, WF-017 responses, WF-018 compare actions,
// WF-019 inquiry quotation cards; 04 §9–§10). Contract: docs/api/openapi.yaml (T3-03). Binding decisions: ADR-008
// (trade-state module, lock order, effective expiry, accept = one transaction), ADR-009 (trade-access read predicate),
// CTO D2 (the order created on accept is returned as data only; notices link to the quotation until M4).
//
// - Who: `buyer.quotations.view` reads (owner, manager, viewer); `.respond` shortlists, requests revisions and rejects;
//   `.accept` accepts (owner, manager). The route checks the key; the service checks the quotation through
//   trade-access (`buyerCanReadQuotation`: the caller's company, never a draft, BR-QT-09) and answers 404 otherwise,
//   so another company's quotation, a draft, a revision snapshot id and an unknown id all look the same.
// - Preconditions: one rule table, `quotationActionRefusal` in rfq-responses.ts, decides both the `actions` the UI gets
//   and the 409 the action answers, judged on EFFECTIVE statuses under the row locks (ADR-008 item 6).
// - Status changes go only through trade-state `move()` / `applySideEffect()`; accept and the order insert are
//   `lockAcceptGraph` + `acceptLockedQuotation` in trade-state.ts. In-app notices are written in the transaction,
//   e-mails after commit.
import type { DbOrTx, Prisma } from "@tenzen/db";
import {
  QUOTATION_REJECT_REASON_LABELS,
  TRADE_AUDIT_ENTITY_TYPES,
  can,
  effectiveQuotationStatus,
  effectiveRfqStatus,
  type FlagKey,
  type InquiryStatus,
  type PermissionKey,
  type QuotationStatus,
  type RfqStatus,
} from "@tenzen/shared";
import { actorOf, audit, type RequestMeta } from "../audit";
import { isProductPublic, loadVisibility } from "../catalog/visibility";
import { now } from "../clock";
import { db } from "../db";
import { getFlags } from "../flags";
import { conflict, forbidden, notFound, validationFailed } from "../http/errors";
import type { QuotationSource } from "../notify/registry";
import type { SessionContext } from "../session";
import { servedUrls, uploadIdOfPath } from "./catalog/cards";
import { assertNotSelfOrder } from "./order-access";
import { offsetCursor, readOffset } from "./paging";
import {
  buyerQuotationActions,
  effectiveQuotationWhere,
  quotationActionRefusal,
  supplierRef,
  supplierSelect,
  type BuyerQuotationAction,
} from "./rfq-responses";
import { dtoSelect, quotationVersionView } from "./supplier-quotations";
import { buyerCanReadQuotation, buyerQuotationsWhere } from "./trade-access";
import { notifyTrade } from "./trade-notify";
import {
  TRADE_SIDE_EFFECTS,
  acceptLockedQuotation,
  applySideEffect,
  effectiveStatusOf,
  lockAcceptGraph,
  lockQuotationGraph,
  move,
  runTradeTransaction,
  type LockedInquiry,
  type LockedQuotation,
  type LockedRfq,
  type TradeContext,
} from "./trade-state";
import { containsText } from "./like";

type Flags = Record<FlagKey, boolean>;
/** BR-RFQ-11 (proposed, FF_RFQ_LIMITS, B-06): at most 3 shortlisted quotations per RFQ. */
export const RFQ_SHORTLIST_LIMIT = 3;

// ---- Caller and ownership -------------------------------------------------------------------------------------------
function buyerOf(ctx: SessionContext) {
  const m = ctx.memberships.find((x) => x.companyKind === "buyer");
  if (!m) throw forbidden("missing_permission");
  return m;
}

const headSelect = { id: true, publicId: true, supplierId: true, buyerCompanyId: true, status: true } as const;

/** The head quotation the caller reads as its buyer (trade-access), else 404. `key` (a write key) is checked too. */
async function buyerHead(ctx: SessionContext, publicId: string, key?: PermissionKey) {
  const row = await db().quotation.findFirst({ where: { publicId, parentQuotationId: null }, select: headSelect });
  if (!row || !buyerCanReadQuotation(ctx, row)) throw notFound("Quotation");
  if (key && !can(ctx.principal, key, { buyerCompanyId: row.buyerCompanyId })) throw notFound("Quotation");
  return row;
}

/** Under the lock: still the caller's non-draft head row (ownership never changes, but re-check, ADR-008 item 5). */
function assertLockedOwn(q: LockedQuotation | undefined, buyerCompanyId: string): asserts q is LockedQuotation {
  if (!q || q.parentQuotationId || q.buyerCompanyId !== buyerCompanyId || q.status === "draft") throw notFound("Quotation");
}

// ---- Preconditions (one rule table: quotationActionRefusal) -----------------------------------------------------------
const ACTION_NAME: Record<BuyerQuotationAction, string> = {
  shortlist: "shortlist",
  unshortlist: "unshortlist",
  requestRevision: "request_revision",
  reject: "reject",
  accept: "accept",
};
const REFUSED_MESSAGE: Record<BuyerQuotationAction, string> = {
  shortlist: "This quotation can't be shortlisted now.",
  unshortlist: "This quotation can't be removed from the shortlist now.",
  requestRevision: "You can't request changes to this quotation now.",
  reject: "This quotation can't be rejected now.",
  accept: "This quotation can't be accepted now.",
};

/**
 * Applies quotationActionRefusal to the locked rows and throws the contract's error: 409 `invalid_state_transition`
 * naming the quotation or the RFQ (with `effectiveStatus` when time ended it), or 409 `supplier_suspended` (BR-QT-14).
 */
async function assertAllowed(
  t: TradeContext,
  action: BuyerQuotationAction,
  g: { rfq: LockedRfq | null; quotation: LockedQuotation; inquiry: LockedInquiry | null },
  flags: Flags,
): Promise<{ shortlisted: boolean; supplierName: string }> {
  const extra = await t.tx.quotation.findUniqueOrThrow({
    where: { id: g.quotation.id },
    select: { shortlisted: true, supplier: { select: { status: true, brandName: true, legalName: true } } },
  });
  const qEff = effectiveStatusOf(t, "quotation", g.quotation);
  const rEff = g.rfq ? effectiveStatusOf(t, "rfq", g.rfq) : null;
  const refusal = quotationActionRefusal(
    action,
    {
      status: qEff,
      shortlisted: extra.shortlisted,
      rfqStatus: rEff,
      supplierSuspended: extra.supplier.status === "suspended",
      inquiryStatus: g.rfq ? null : (g.inquiry?.status ?? null),
    },
    flags,
  );
  const attemptedAction = ACTION_NAME[action];
  if (refusal === "quotation") {
    throw conflict("invalid_state_transition", REFUSED_MESSAGE[action], {
      entity: "quotation",
      currentStatus: g.quotation.status,
      attemptedAction,
      ...(qEff !== g.quotation.status ? { effectiveStatus: qEff } : {}),
    });
  }
  if (refusal === "rfq") {
    throw conflict("invalid_state_transition", "This RFQ is no longer open for this action.", {
      entity: "rfq",
      currentStatus: g.rfq!.status,
      attemptedAction,
      ...(rEff && rEff !== g.rfq!.status ? { effectiveStatus: rEff } : {}),
    });
  }
  if (refusal === "inquiry") {
    // T3-18: the supplier cannot revise on a closed inquiry (SQT-07), so a revision request there is a dead end.
    throw conflict("invalid_state_transition", "This inquiry is closed, so the supplier can't send a revised quotation.", {
      entity: "inquiry",
      currentStatus: g.inquiry!.status,
      attemptedAction,
    });
  }
  if (refusal === "supplier_suspended") {
    throw conflict("supplier_suspended", "This supplier is suspended, so the quotation can't be accepted.");
  }
  return { shortlisted: extra.shortlisted, supplierName: extra.supplier.brandName?.trim() || extra.supplier.legalName };
}

const sourceOf = (g: { rfq: { publicId: string } | null; inquiry: { publicId: string } | null }): QuotationSource =>
  g.rfq ? { kind: "rfq", publicId: g.rfq.publicId } : { kind: "inquiry", publicId: g.inquiry!.publicId };
const heldOf = (g: { rfq: LockedRfq | null; inquiry: LockedInquiry | null }) => !!(g.rfq?.heldAt ?? g.inquiry?.heldAt);
/**
 * Supplier-facing decision notices (BR-NOT-05). BR-RFQ-13 / SQT-03 contract (security review M3 M-1): an RFQ
 * quotation never names the buyer company to the supplier; an inquiry quotation does (the inquiry buyer is known).
 */
const supplierNoticeParams = (
  g: { rfq: { publicId: string } | null; inquiry: { publicId: string } | null },
  buyerCompanyName: string,
  p: { quotationPublicId: string; note?: string | null },
) => {
  const source = sourceOf(g);
  return { ...p, source, buyerCompanyName: source.kind === "inquiry" ? buyerCompanyName : null };
};
const supplierAudience = (supplierId: string) =>
  ({ kind: "supplier", companyId: supplierId, permission: "supplier.quotations.view" }) as const;

/** Locks the quotation graph (RFQ → quotation → inquiry) and re-checks ownership under the lock. */
async function lockOwn(t: TradeContext, headId: string, buyerCompanyId: string) {
  const g = await lockQuotationGraph(t, headId);
  assertLockedOwn(g?.quotation, buyerCompanyId);
  return g!;
}

// ---- DTOs -----------------------------------------------------------------------------------------------------------
const buyerSelect = {
  ...dtoSelect,
  supplier: { select: { ...supplierSelect, status: true } },
} as const satisfies Prisma.QuotationSelect;
type BuyerRow = Prisma.QuotationGetPayload<{ select: typeof buyerSelect }>;

const money = (m: bigint | null, currency: string) => ({ amountMinor: Number(m ?? 0n), currency });
const utcDay = (d: Date) => d.toISOString().slice(0, 10);

function summaryOf(r: BuyerRow, at: Date, visibility: Awaited<ReturnType<typeof loadVisibility>>, logos: ReadonlyMap<string, string>) {
  const status = effectiveQuotationStatus(r.status as QuotationStatus, r.validUntil, at);
  const rfqStatus = r.rfq ? effectiveRfqStatus(r.rfq.status as RfqStatus, r.rfq.deadline, at) : null;
  return {
    id: r.publicId,
    version: r.version,
    status,
    shortlisted: r.shortlisted,
    source: {
      kind: r.rfq ? ("rfq" as const) : ("inquiry" as const),
      rfq: r.rfq ? { id: r.rfq.publicId, title: r.rfq.title, status: rfqStatus!, deadline: r.rfq.deadline?.toISOString() ?? null } : null,
      inquiry: r.inquiry ? { id: r.inquiry.publicId, status: r.inquiry.status } : null,
    },
    supplier: supplierRef(r.supplier, logos),
    product: r.product
      ? { id: r.product.publicId, name: r.product.name, slug: r.product.slug, public: isProductPublic(r.product, r.product.supplier, visibility) }
      : null,
    quantity: r.quantity ?? 0,
    unit: r.unit ?? "",
    unitPrice: money(r.unitPriceMinor, r.currency),
    total: money(r.totalMinor, r.currency),
    leadTimeDays: r.leadTimeDays,
    validUntil: r.validUntil ? utcDay(r.validUntil) : null,
    submittedAt: (r.submittedAt ?? r.createdAt).toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    // The order created on accept; the UI links it to WF-026 (CTO D2 / D11).
    order: r.orders[0] ? { id: r.orders[0].publicId, status: r.orders[0].status } : null,
    _state: {
      status,
      rfqStatus,
      supplierSuspended: r.supplier.status === "suspended",
      inquiryStatus: r.rfq ? null : ((r.inquiry?.status as InquiryStatus | undefined) ?? null),
    },
  };
}

/** The summary without the internal `_state` used for the actions. */
function publicSummary(s: ReturnType<typeof summaryOf>) {
  const out: Partial<ReturnType<typeof summaryOf>> = { ...s };
  delete out._state;
  return out as Omit<ReturnType<typeof summaryOf>, "_state">;
}

const logosOf = (rows: BuyerRow[]) => servedUrls(db(), rows.map((r) => uploadIdOfPath(r.supplier.logoUrl)));

/** BQT-02 body (also the `quotation` of every BQT action result). */
async function buyerQuotationDto(client: DbOrTx, ctx: SessionContext, id: string) {
  const [flags, visibility] = [await getFlags(), await loadVisibility()];
  const at = now();
  const r = await client.quotation.findUniqueOrThrow({ where: { id }, select: buyerSelect });
  const { _state, ...summary } = summaryOf(r, at, visibility, await logosOf([r]));
  const view = await quotationVersionView(client, r, summary.status, flags, summary.product?.public ?? false);
  return {
    ...summary,
    ...view.terms,
    revisionRequest: view.revisionRequest,
    decision: view.decision,
    versions: view.versions,
    diff: view.diff,
    actions: buyerQuotationActions(ctx, r.buyerCompanyId, { ..._state, shortlisted: r.shortlisted }, flags),
  };
}

// ---- BQT-01 list ----------------------------------------------------------------------------------------------------
export interface BuyerQuotationsQuery {
  status?: QuotationStatus[];
  source?: "rfq" | "inquiry";
  rfqId?: string;
  inquiryId?: string;
  supplierId?: string;
  shortlisted?: boolean;
  sort: "updated_desc" | "valid_until_asc" | "total_asc";
  q?: string;
  cursor?: string;
  limit: number;
}

export async function listBuyerQuotations(ctx: SessionContext, q: BuyerQuotationsQuery) {
  const buyer = buyerOf(ctx);
  if (!can(ctx.principal, "buyer.quotations.view", { buyerCompanyId: buyer.companyId })) throw forbidden("missing_permission");
  const at = now();
  const filters: Prisma.QuotationWhereInput[] = [buyerQuotationsWhere(buyer.companyId)];
  if (q.status?.length) filters.push({ OR: q.status.map((s) => effectiveQuotationWhere(s, at)) });
  if (q.source === "rfq") filters.push({ rfqId: { not: null } });
  if (q.source === "inquiry") filters.push({ inquiryId: { not: null } });
  if (q.rfqId) filters.push({ rfq: { publicId: q.rfqId } });
  if (q.inquiryId) filters.push({ inquiry: { publicId: q.inquiryId } });
  if (q.supplierId) filters.push({ supplier: { publicId: q.supplierId } });
  if (q.shortlisted !== undefined) filters.push({ shortlisted: q.shortlisted });
  if (q.q) {
    const contains = containsText(q.q);
    filters.push({
      OR: [
        { publicId: contains },
        { supplier: { legalName: contains } },
        { supplier: { brandName: contains } },
        { rfq: { title: contains } },
        { product: { name: contains } },
      ],
    });
  }
  const orderBy: Prisma.QuotationOrderByWithRelationInput[] =
    q.sort === "valid_until_asc"
      ? [{ validUntil: { sort: "asc", nulls: "last" } }, { id: "asc" }]
      : q.sort === "total_asc"
        ? [{ currency: "asc" }, { totalMinor: { sort: "asc", nulls: "last" } }, { id: "asc" }]
        : [{ updatedAt: "desc" }, { id: "desc" }];
  const offset = readOffset(q.cursor);
  const [rows, visibility] = await Promise.all([
    db().quotation.findMany({ where: { AND: filters }, orderBy, skip: offset, take: q.limit + 1, select: buyerSelect }),
    loadVisibility(),
  ]);
  const page = rows.slice(0, q.limit);
  const logos = await logosOf(page);
  return {
    items: page.map((r) => publicSummary(summaryOf(r, at, visibility, logos))),
    nextCursor: rows.length > q.limit ? offsetCursor(offset + q.limit) : null,
  };
}

// ---- BQT-02 detail --------------------------------------------------------------------------------------------------
export async function getBuyerQuotation(ctx: SessionContext, publicId: string) {
  const head = await buyerHead(ctx, publicId);
  return buyerQuotationDto(db(), ctx, head.id);
}

async function actionResult(ctx: SessionContext, headId: string, rfq: LockedRfq | null) {
  return {
    quotation: await buyerQuotationDto(db(), ctx, headId),
    rfq: rfq ? { id: rfq.publicId, status: rfq.status } : null,
  };
}

// ---- BQT-03 shortlist / BQT-07 unshortlist ----------------------------------------------------------------------------
export async function shortlistQuotation(ctx: SessionContext, publicId: string, meta: RequestMeta) {
  const flags = await getFlags();
  const head = await buyerHead(ctx, publicId, "buyer.quotations.respond");
  const actor = actorOf(ctx, "buyer");
  const rfq = await runTradeTransaction(
    async (t) => {
      const g = await lockOwn(t, head.id, head.buyerCompanyId);
      await assertAllowed(t, "shortlist", g, flags);
      if (flags.FF_RFQ_LIMITS) {
        const count = await t.tx.quotation.count({ where: { rfqId: g.rfq!.id, parentQuotationId: null, shortlisted: true } });
        if (count >= RFQ_SHORTLIST_LIMIT) {
          throw conflict("limit_reached", `You can shortlist up to ${RFQ_SHORTLIST_LIMIT} quotations on one RFQ.`);
        }
      }
      // A flag, not a status (BR-GEN-07): a plain audited write; the RFQ moves through the side effect (BR-RFQ-07).
      await t.tx.quotation.update({ where: { id: head.id }, data: { shortlisted: true, shortlistedAt: t.at } });
      await audit(t.tx, {
        actor,
        action: "quotation.shortlisted",
        entityType: TRADE_AUDIT_ENTITY_TYPES.quotation,
        entityId: head.id,
        entityPublicId: head.publicId,
        before: { shortlisted: false },
        after: { shortlisted: true },
        meta,
      });
      await applySideEffect(t, TRADE_SIDE_EFFECTS.rfqOnShortlist, g.rfq!, { actor, metadata: { quotationId: head.publicId }, meta });
      return g.rfq;
    },
    { flags },
  );
  return actionResult(ctx, head.id, rfq);
}

/** BQT-07 (proposed, FF_QUOTATION_REASON_CODES; the route answers 404 while off). */
export async function unshortlistQuotation(ctx: SessionContext, publicId: string, meta: RequestMeta) {
  const flags = await getFlags();
  const head = await buyerHead(ctx, publicId, "buyer.quotations.respond");
  const actor = actorOf(ctx, "buyer");
  const rfq = await runTradeTransaction(
    async (t) => {
      const g = await lockOwn(t, head.id, head.buyerCompanyId);
      await assertAllowed(t, "unshortlist", g, flags);
      await t.tx.quotation.update({ where: { id: head.id }, data: { shortlisted: false, shortlistedAt: null } });
      await audit(t.tx, {
        actor,
        action: "quotation.unshortlisted",
        entityType: TRADE_AUDIT_ENTITY_TYPES.quotation,
        entityId: head.id,
        entityPublicId: head.publicId,
        before: { shortlisted: true },
        after: { shortlisted: false },
        meta,
      });
      const left = await t.tx.quotation.count({ where: { rfqId: g.rfq!.id, parentQuotationId: null, shortlisted: true } });
      if (left === 0 && g.rfq!.status === "shortlisted") {
        await move(t, "rfq", g.rfq!, { to: "quotes_received", action: "unshortlist", actor, metadata: { quotationId: head.publicId }, meta });
      }
      return g.rfq;
    },
    { flags },
  );
  return actionResult(ctx, head.id, rfq);
}

// ---- BQT-04 request revision ----------------------------------------------------------------------------------------
export async function requestQuotationRevision(
  ctx: SessionContext,
  publicId: string,
  input: { note: string; fields?: string[] },
  meta: RequestMeta,
) {
  const flags = await getFlags();
  if (input.fields !== undefined && !flags.FF_QUOTATION_REASON_CODES) {
    throw validationFailed([{ path: "fields", code: "not_available", message: "Choosing fields is not available yet. Describe the changes in the note." }]);
  }
  const head = await buyerHead(ctx, publicId, "buyer.quotations.respond");
  const buyer = buyerOf(ctx);
  const actor = actorOf(ctx, "buyer");
  const fields = input.fields ?? [];
  const rfq = await runTradeTransaction(
    async (t) => {
      const g = await lockOwn(t, head.id, head.buyerCompanyId);
      await assertAllowed(t, "requestRevision", g, flags);
      // T3-14 hand-off: decided_at / decided_by_id are read back as revisionRequest.requestedAt / requestedBy.
      await move(t, "quotation", g.quotation, {
        to: "revision_requested",
        action: "request_revision",
        actor,
        data: { revisionRequestNote: input.note, revisionRequestFields: fields, decidedAt: t.at, decidedById: ctx.user.id },
        after: { note: input.note, fields },
        meta,
      });
      // BR-NOT-05 → the quoting supplier's members holding supplier.quotations.view.
      await notifyTrade(
        t,
        "quotation.revision_requested",
        supplierAudience(g.quotation.supplierId),
        supplierNoticeParams(g, buyer.companyName, { quotationPublicId: head.publicId, note: input.note }),
        { held: heldOf(g), data: { quotationId: head.publicId } },
      );
      return g.rfq;
    },
    { flags },
  );
  return actionResult(ctx, head.id, rfq);
}

// ---- BQT-05 reject --------------------------------------------------------------------------------------------------
export async function rejectQuotation(
  ctx: SessionContext,
  publicId: string,
  input: { reason?: string; reasonCode?: string; note?: string },
  meta: RequestMeta,
) {
  const flags = await getFlags();
  // B-74: off → free-text `reason` required, `reasonCode` not available; on → `reasonCode` required.
  if (flags.FF_QUOTATION_REASON_CODES) {
    if (!input.reasonCode) throw validationFailed([{ path: "reasonCode", code: "required", message: "Choose a reason." }]);
  } else {
    if (input.reasonCode !== undefined) {
      throw validationFailed([{ path: "reasonCode", code: "not_available", message: "Reason codes are not available yet. Type the reason." }]);
    }
    if (!input.reason) throw validationFailed([{ path: "reason", code: "required", message: "Tell the supplier why you're rejecting it." }]);
  }
  const reason = flags.FF_QUOTATION_REASON_CODES ? input.reasonCode! : input.reason!;
  const note = input.note?.trim() ? input.note.trim() : (flags.FF_QUOTATION_REASON_CODES ? input.reason : undefined) ?? null;
  // The supplier notice names the chosen reason by its label plus the buyer's note (B-74), never the raw code.
  const noticeReason = flags.FF_QUOTATION_REASON_CODES
    ? [QUOTATION_REJECT_REASON_LABELS[input.reasonCode as keyof typeof QUOTATION_REJECT_REASON_LABELS], note].filter(Boolean).join(" — ")
    : reason;
  const head = await buyerHead(ctx, publicId, "buyer.quotations.respond");
  const buyer = buyerOf(ctx);
  const actor = actorOf(ctx, "buyer");
  const rfq = await runTradeTransaction(
    async (t) => {
      const g = await lockOwn(t, head.id, head.buyerCompanyId);
      await assertAllowed(t, "reject", g, flags);
      await move(t, "quotation", g.quotation, {
        to: "rejected",
        action: "reject",
        actor,
        data: { rejectReason: reason, rejectNote: note, decidedAt: t.at, decidedById: ctx.user.id },
        after: { rejectReason: reason, rejectNote: note },
        meta,
      });
      await notifyTrade(
        t,
        "quotation.rejected",
        supplierAudience(g.quotation.supplierId),
        supplierNoticeParams(g, buyer.companyName, { quotationPublicId: head.publicId, note: noticeReason }),
        { held: heldOf(g), data: { quotationId: head.publicId } },
      );
      return g.rfq;
    },
    { flags },
  );
  return actionResult(ctx, head.id, rfq);
}

// ---- BQT-06 accept → order ----------------------------------------------------------------------------------------
export async function acceptQuotation(ctx: SessionContext, publicId: string, meta: RequestMeta) {
  if (!ctx.user.emailVerified) throw forbidden("email_not_verified", "Verify your email address to accept a quotation.");
  const flags = await getFlags();
  const head = await buyerHead(ctx, publicId, "buyer.quotations.accept");
  // B-95 (FF_BLOCK_SELF_ORDERS on): accepting creates an order; refused when the caller belongs to both companies.
  assertNotSelfOrder(ctx, head.buyerCompanyId, head.supplierId, flags);
  const buyer = buyerOf(ctx);
  const actor = actorOf(ctx, "buyer");

  const done = await runTradeTransaction(
    async (t) => {
      const g = await lockAcceptGraph(t, head.id);
      assertLockedOwn(g?.quotation, head.buyerCompanyId);
      const { supplierName } = await assertAllowed(t, "accept", g!, flags);
      const res = await acceptLockedQuotation(t, g!, { userId: ctx.user.id, actor, meta, acceptShipTo: flags.FF_ACCEPT_SHIP_TO });

      const source = sourceOf(g!);
      const held = heldOf(g!);
      const data = { quotationId: head.publicId, orderId: res.order.publicId };
      // BR-NOT-05: accepted → the quoting supplier.
      await notifyTrade(
        t,
        "quotation.accepted",
        supplierAudience(g!.quotation.supplierId),
        supplierNoticeParams(g!, buyer.companyName, { quotationPublicId: head.publicId }),
        { held, data },
      );
      // BR-NOT-06: order created → buyer and supplier. ADR-008 item 4.7: the notices link to the order pages (CTO D11;
      // unconditional since the M4 orders release switch was removed, T5-00, M5 D1).
      const order = { orderPublicId: res.order.publicId, quotationPublicId: head.publicId, source };
      await notifyTrade(
        t,
        "order.created_buyer",
        { kind: "buyer", companyId: head.buyerCompanyId, permission: "buyer.orders.view" },
        { ...order, companyName: supplierName },
        { held, data },
      );
      await notifyTrade(
        t,
        "order.created_supplier",
        { kind: "supplier", companyId: g!.quotation.supplierId, permission: "supplier.orders.view" },
        { ...order, companyName: source.kind === "inquiry" ? buyer.companyName : null },
        { held, data },
      );
      // BR-NOT-20 (proposed, B-68): Not Selected notices only with FF_NOTIFY_TRADE_EVENTS on (notifyTrade gates it).
      for (const s of res.notSelected) {
        await notifyTrade(t, "quotation.not_selected", supplierAudience(s.supplierId), { quotationPublicId: s.publicId, source }, {
          held,
          data: { quotationId: s.publicId },
        });
      }
      return {
        rfq: g!.rfq ? { id: g!.rfq.publicId, status: g!.rfq.status, awardedQuotationId: head.publicId } : null,
        inquiry: g!.inquiry ? { id: g!.inquiry.publicId, status: g!.inquiry.status } : null,
        notSelectedQuotationIds: res.notSelected.map((s) => s.publicId),
        order: res.order,
      };
    },
    { flags },
  );

  const quotation = await buyerQuotationDto(db(), ctx, head.id);
  const o = done.order;
  return {
    quotation,
    rfq: done.rfq,
    inquiry: done.inquiry,
    notSelectedQuotationIds: done.notSelectedQuotationIds,
    order: {
      id: o.publicId,
      status: o.status,
      currency: o.currency,
      subtotal: money(o.subtotalMinor, o.currency),
      shippingCost: money(o.shippingCostMinor, o.currency),
      total: money(o.totalMinor, o.currency),
      fxRateToUsd: o.fxRateToUsd,
      incoterm: o.incoterm,
      paymentTerms: o.paymentTerms,
      acceptanceDeadline: o.acceptanceDeadline.toISOString(),
      quotationId: head.publicId,
      quotationVersion: o.quotationVersion,
      supplier: quotation.supplier,
      shipTo: o.shipTo,
      createdAt: o.createdAt.toISOString(),
    },
  };
}
