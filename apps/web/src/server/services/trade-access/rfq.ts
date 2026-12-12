// ADR-009 item 1 (trade-access, RFQ part): the ONLY implementation of "may this caller see / quote on this RFQ".
// RFQ-04/05, SRFQ-01/02, SQT-02 (RFQ quotes), RFQ publish notices (BR-NOT-03 `rfq.matching` recipients), ATRD-01/02 and
// UPL-05 (`rfq_attachment`) call these functions; a second copy elsewhere is a blocking review finding.
//
// Supplier rules (ROLES_AND_PERMISSIONS "Ownership rules"; BR-RFQ-03, BR-VER-13; ADR-008 §8):
// - RFQ_VISIBLE = `isRfqVisible` (packages/shared/src/permissions.ts) with the supplier's invite and "already quoted"
//   facts, plus three guards this module owns: a Draft RFQ is never visible (it was never open and nobody can have
//   quoted it), a soft-deleted RFQ is never visible, and a held RFQ (`held_at` set, FF_TRADE_HOLD) is never visible to
//   suppliers until ATRD-13 releases it.
//   - `all_verified`: any active supplier company (Unverified sees it read-only), and (B-81, approved D-31) a `pending`
//     company that finished registration (`onboarding_completed_at` set), read-only with the quote lock
//     `supplier_not_verified`. It is not in the BR-NOT-03 `rfq.matching` audience (suppliersSeeingRfqWhere). A company
//     still in registration sees only the RFQs it is invited to.
//   - `exporters_only`: supplier level ≥ Verified Exporter.
//   - `invited`: the supplier has an `rfq_invites` row.
//   - Statuses: Published, Quotes Received, Shortlisted; any later status only for a supplier that quoted on it.
// - "Quoted" means the supplier has a non-draft head quotation on the RFQ (`parent_quotation_id IS NULL`, status ≠
//   draft). A draft is not a quote: the buyer never sees it (BR-QT-09) and ADR-008 §6 (CRON-03 notices) uses the same
//   "non-draft quotation" audience.
// - RFQ_QUOTABLE = `isRfqQuotable`: RFQ_VISIBLE, status open, deadline strictly after now (exclusive), supplier active,
//   level ≥ Verified (≥ Verified Exporter for `exporters_only`).
// Buyer rule: `buyer.rfqs.view` for `rfq.buyer_company_id` (any status, including draft). Staff: `admin.trade.view`.
import type { DbOrTx, Prisma } from "@tenzen/db";
import {
  can,
  isRfqQuotable,
  isRfqVisible,
  seesAllVerifiedRfqs,
  type RfqSupplierInput,
  type RfqVisibilityInput,
  type VerificationLevel,
} from "@tenzen/shared";
import type { SessionContext } from "../../session";

/** RFQ statuses in which an RFQ is open for quoting (and visible to every eligible supplier). */
export const RFQ_OPEN_STATUSES = ["published", "quotes_received", "shortlisted"] as const;

/** The RFQ columns the predicates read. */
export interface RfqAccessRow {
  id: string;
  buyerCompanyId: string;
  status: string;
  visibility: RfqVisibilityInput["visibility"];
  deadline: Date | null;
  heldAt: Date | null;
  deletedAt: Date | null;
}

/** Per-supplier facts about one RFQ. */
export interface RfqSupplierFacts {
  invited: boolean;
  quoted: boolean;
}

export type RfqSupplier = RfqSupplierInput;

export const rfqAccessSelect = {
  id: true,
  buyerCompanyId: true,
  status: true,
  visibility: true,
  deadline: true,
  heldAt: true,
  deletedAt: true,
} as const satisfies Prisma.RfqSelect;

function toInput(rfq: RfqAccessRow, supplier: RfqSupplier, facts: RfqSupplierFacts): RfqVisibilityInput {
  return {
    status: rfq.status,
    visibility: rfq.visibility,
    deadline: rfq.deadline,
    invitedSupplierIds: facts.invited ? [supplier.id] : [],
    quotedSupplierIds: facts.quoted ? [supplier.id] : [],
  };
}

/** Pure RFQ_VISIBLE for one supplier with its facts already loaded. */
export function rfqVisibleTo(rfq: RfqAccessRow, supplier: RfqSupplier, facts: RfqSupplierFacts): boolean {
  if (rfq.deletedAt || rfq.heldAt || rfq.status === "draft") return false;
  return isRfqVisible(toInput(rfq, supplier, facts), supplier);
}

/** Pure RFQ_QUOTABLE (BR-VER-13) for one supplier with its facts already loaded. */
export function rfqQuotableBy(rfq: RfqAccessRow, supplier: RfqSupplier, facts: RfqSupplierFacts, at: Date): boolean {
  if (!rfqVisibleTo(rfq, supplier, facts)) return false;
  return isRfqQuotable(toInput(rfq, supplier, facts), supplier, at);
}

/** The supplier company as the predicates need it (fresh from the database, not from the session). */
export async function loadRfqSupplier(db: DbOrTx, supplierId: string): Promise<RfqSupplier | null> {
  const s = await db.supplierCompany.findFirst({
    where: { id: supplierId, deletedAt: null },
    select: { id: true, status: true, verificationLevel: true, onboardingCompletedAt: true },
  });
  return s ? rfqSupplierOf(s) : null;
}

/** RfqSupplier from a supplier_companies row (B-81: `onboarded` = registration finished). */
export function rfqSupplierOf(s: {
  id: string;
  status: RfqSupplier["status"];
  verificationLevel: string;
  onboardingCompletedAt: Date | null;
}): RfqSupplier {
  return {
    id: s.id,
    status: s.status,
    verificationLevel: s.verificationLevel as VerificationLevel,
    onboarded: s.onboardingCompletedAt !== null,
  };
}

/** Invite and "already quoted" facts of one supplier on one RFQ. */
export async function loadRfqSupplierFacts(db: DbOrTx, rfqId: string, supplierId: string): Promise<RfqSupplierFacts> {
  const [invite, quote] = await Promise.all([
    db.rfqInvite.findFirst({ where: { rfqId, supplierId }, select: { id: true } }),
    db.quotation.findFirst({
      where: { rfqId, supplierId, parentQuotationId: null, status: { not: "draft" } },
      select: { id: true },
    }),
  ]);
  return { invited: !!invite, quoted: !!quote };
}

/** RFQ_VISIBLE for a supplier company (loads the facts). */
export async function isRfqVisibleToSupplier(db: DbOrTx, rfq: RfqAccessRow, supplier: RfqSupplier): Promise<boolean> {
  if (rfq.deletedAt || rfq.heldAt || rfq.status === "draft") return false;
  return rfqVisibleTo(rfq, supplier, await loadRfqSupplierFacts(db, rfq.id, supplier.id));
}

/** RFQ_QUOTABLE for a supplier company (loads the facts). */
export async function isRfqQuotableBySupplier(
  db: DbOrTx,
  rfq: RfqAccessRow,
  supplier: RfqSupplier,
  at: Date,
): Promise<boolean> {
  if (rfq.deletedAt || rfq.heldAt || rfq.status === "draft") return false;
  return rfqQuotableBy(rfq, supplier, await loadRfqSupplierFacts(db, rfq.id, supplier.id), at);
}

const LEVELS_EXPORTER: VerificationLevel[] = ["verified_exporter", "audited"];

/** The visibility branches open to this supplier (BR-RFQ-03), as a Prisma `OR`. */
function visibilityBranches(supplier: RfqSupplier): Prisma.RfqWhereInput[] {
  const out: Prisma.RfqWhereInput[] = [{ visibility: "invited", invites: { some: { supplierId: supplier.id } } }];
  if (seesAllVerifiedRfqs(supplier)) out.push({ visibility: "all_verified" });
  if (LEVELS_EXPORTER.includes(supplier.verificationLevel)) out.push({ visibility: "exporters_only" });
  return out;
}

/**
 * SQL form of RFQ_VISIBLE for supplier lists (SRFQ-01, saved RFQs). Same rule as `rfqVisibleTo`; a unit test pins the
 * two together.
 */
export function rfqVisibleWhere(supplier: RfqSupplier): Prisma.RfqWhereInput {
  return {
    deletedAt: null,
    heldAt: null,
    status: { not: "draft" },
    AND: [
      { OR: visibilityBranches(supplier) },
      {
        OR: [
          { status: { in: [...RFQ_OPEN_STATUSES] } },
          { quotations: { some: { supplierId: supplier.id, parentQuotationId: null, status: { not: "draft" } } } },
        ],
      },
    ],
  };
}

/**
 * SQL form of "suppliers for whom RFQ_VISIBLE holds on this RFQ" (BR-NOT-03 `rfq.matching` recipients on publish,
 * BR-RFQ-03 invites). For a held, deleted or draft RFQ nobody qualifies. Callers may narrow further (for example by
 * category match) but never widen. `all_verified` keeps active companies only: a pending company that finished
 * registration may browse such an RFQ read-only (B-81) but is not in the `rfq.matching` notice audience.
 */
export function suppliersSeeingRfqWhere(
  rfq: Pick<RfqAccessRow, "id" | "status" | "visibility" | "heldAt" | "deletedAt">,
): Prisma.SupplierCompanyWhereInput {
  const none: Prisma.SupplierCompanyWhereInput = { id: { in: [] } };
  if (rfq.deletedAt || rfq.heldAt || rfq.status === "draft") return none;
  const branch: Prisma.SupplierCompanyWhereInput =
    rfq.visibility === "all_verified"
      ? { status: "active" }
      : rfq.visibility === "exporters_only"
        ? { verificationLevel: { in: LEVELS_EXPORTER } }
        : rfq.visibility === "invited"
          ? { rfqInvites: { some: { rfqId: rfq.id } } }
          : none;
  const open = (RFQ_OPEN_STATUSES as readonly string[]).includes(rfq.status);
  const quotedOnly: Prisma.SupplierCompanyWhereInput = {
    quotations: { some: { rfqId: rfq.id, parentQuotationId: null, status: { not: "draft" } } },
  };
  return { deletedAt: null, AND: [branch, ...(open ? [] : [quotedOnly])] };
}

/**
 * Buyer arm of canReadRfq as a list / lookup filter (RFQ-02/04/05 and the buyer RFQ actions; reviewer M3 R-1): the
 * buyer company's own RFQs that are not soft-deleted, in any status (held or not: the buyer company posted it).
 */
export function buyerRfqWhere(buyerCompanyId: string): Prisma.RfqWhereInput {
  return { buyerCompanyId, deletedAt: null };
}

/** Row form of buyerRfqWhere (re-checked under the lock). */
export function buyerOwnsRfq(rfq: Pick<RfqAccessRow, "buyerCompanyId" | "deletedAt">, buyerCompanyId: string): boolean {
  return !rfq.deletedAt && rfq.buyerCompanyId === buyerCompanyId;
}

export type RfqReadVia = "buyer" | "supplier" | "staff";

/**
 * canReadRfq (ADR-009 item 1): buyer `buyer.rfqs.view` for the owning company (any status); supplier
 * `supplier.rfqs.view` with RFQ_VISIBLE for the caller's supplier company; staff `admin.trade.view`. Returns how the
 * read is granted, or null (the caller answers 404).
 */
export async function canReadRfq(db: DbOrTx, ctx: SessionContext, rfq: RfqAccessRow): Promise<RfqReadVia | null> {
  if (rfq.deletedAt) return null;
  if (can(ctx.principal, "buyer.rfqs.view", { buyerCompanyId: rfq.buyerCompanyId })) return "buyer";
  for (const m of ctx.memberships) {
    if (m.companyKind !== "supplier") continue;
    const supplier = await loadRfqSupplier(db, m.companyId);
    if (!supplier) continue;
    const facts = await loadRfqSupplierFacts(db, rfq.id, supplier.id);
    // `can` checks the role (supplier.rfqs.view, so Finance never reads) and isRfqVisible for this company;
    // rfqVisibleTo adds the draft / held / deleted guards.
    const input = toInput(rfq, supplier, facts);
    if (can(ctx.principal, "supplier.rfqs.view", { rfq: input, supplier }) && rfqVisibleTo(rfq, supplier, facts)) {
      return "supplier";
    }
  }
  if (can(ctx.principal, "admin.trade.view")) return "staff";
  return null;
}

/** components/schemas/RfqQuoteLock reasons (BR-VER-13 locked CTA, SRFQ-01/02, SQT-02/03/05). */
export type RfqQuoteLockReason =
  | "supplier_not_verified"
  | "verified_exporter_required"
  | "supplier_suspended"
  | "deadline_passed"
  | "rfq_not_open";

const LEVEL_ORDER: readonly VerificationLevel[] = ["unverified", "verified", "verified_exporter", "audited"];

/**
 * Why RFQ_QUOTABLE fails for this supplier, or null when it holds. The decision is `rfqQuotableBy`; the reason only
 * explains it (a unit test pins `rfqQuoteLock(...) === null` ⇔ `rfqQuotableBy(...)`).
 */
export function rfqQuoteLock(
  rfq: RfqAccessRow,
  supplier: RfqSupplier,
  facts: RfqSupplierFacts,
  at: Date,
): RfqQuoteLockReason | null {
  if (rfqQuotableBy(rfq, supplier, facts, at)) return null;
  if (!rfqVisibleTo(rfq, supplier, facts) || !(RFQ_OPEN_STATUSES as readonly string[]).includes(rfq.status)) {
    return "rfq_not_open";
  }
  if (!rfq.deadline || rfq.deadline.getTime() <= at.getTime()) return "deadline_passed";
  // B-81: a pending company (verification not approved yet) is locked as not verified, whatever its stored level.
  if (supplier.status === "pending") return "supplier_not_verified";
  const min: VerificationLevel = rfq.visibility === "exporters_only" ? "verified_exporter" : "verified";
  if (LEVEL_ORDER.indexOf(supplier.verificationLevel) < LEVEL_ORDER.indexOf(min)) {
    return rfq.visibility === "exporters_only" ? "verified_exporter_required" : "supplier_not_verified";
  }
  return "supplier_suspended";
}
