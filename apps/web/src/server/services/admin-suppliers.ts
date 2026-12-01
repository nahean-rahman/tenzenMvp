// ASUP-01..09: admin supplier management (WF-061, WF-062, WF-086). Staff-only, cross-tenant: the route's permission
// key is the role check (admin.suppliers.view includes Moderator, B-27); an unknown SUP- id is 404. Suspend and
// reactivate go through the supplier status machine (transition()); level changes follow BR-VER-22 (proposed,
// strictest reading: reason, BR-VER-04 for upgrades, supplier notified). Bank details: last4 view only for holders of
// admin.finance.amounts.view, and that access is audit-logged (D-25 J4).
import { type Prisma, type DbOrTx } from "@tenzen/db";
import {
  can,
  type VerificationLevelValue,
  type adminSuppliersExportQuerySchema,
  type adminSuppliersQuerySchema,
  type noteCreateSchema,
  type reasonRequestSchema,
  type verificationLevelRequestSchema,
} from "@tenzen/shared";
import type { z } from "zod";
import { SYSTEM_ACTOR, actorOf, audit, transition, type RequestMeta } from "../audit";
import { now } from "../clock";
import { bumpVersion } from "../concurrency";
import { db } from "../db";
import { getFlags } from "../flags";
import { conflict, notFound, validationFailed } from "../http/errors";
import type { SessionContext } from "../session";
import { companyView, latestCase } from "./supplier-company";
import { decodeCursor, encodeCursor } from "./uploads";
import { actorNames, auditEventDto, decodeOffset, encodeOffset, levelRank, missingForLevel, verificationDocs } from "./verification";
import { addInternalNote, setCompanyLevel, supplierEntityIds, supplierFlagHits, toCsv } from "./verification-review";
import { notifySupplierMembers, sendQueuedEmails } from "./verification-notify";
import { notifyTrade } from "./trade-notify";
import {
  TRADE_LOCK_BATCH,
  TRADE_SIDE_EFFECTS,
  applySideEffect,
  lockQuotations,
  runTradeTransaction,
  type TradeContext,
} from "./trade-state";

type Q<T extends z.ZodType> = z.infer<T>;
type CompanyRow = Prisma.SupplierCompanyGetPayload<object>;
const DAY = 86_400_000;
const LEVEL_LABEL: Record<string, string> = {
  unverified: "Unverified",
  verified: "Verified",
  verified_exporter: "Verified Exporter",
  audited: "Audited Factory",
};
const ALL_SUPPLIER_ROLES = ["owner", "manager", "sales", "logistics", "finance", "viewer"] as const;

async function companyByPublicId(tx: DbOrTx, publicId: string): Promise<CompanyRow> {
  const c = await tx.supplierCompany.findFirst({ where: { publicId, deletedAt: null } });
  if (!c) throw notFound("Supplier");
  return c;
}

function listWhere(q: Q<typeof adminSuppliersExportQuerySchema>): Prisma.SupplierCompanyWhereInput {
  const where: Prisma.SupplierCompanyWhereInput = { deletedAt: null };
  if (q.verificationLevel) where.verificationLevel = q.verificationLevel;
  if (q.status) where.status = q.status;
  if (q.companyType) where.companyType = q.companyType;
  if (q.division) where.division = { equals: q.division, mode: "insensitive" };
  if (q.district) where.district = { equals: q.district, mode: "insensitive" };
  if (q.flagged !== undefined) {
    const open = {
      OR: [
        { flagHits: { some: { status: "open" as const, targetType: "supplier" as const } } },
        { flags: { some: { status: "open" as const } } },
      ],
    };
    where.AND = [q.flagged ? open : { NOT: open }];
  }
  if (q.q) {
    where.OR = [
      { legalName: { contains: q.q, mode: "insensitive" } },
      { brandName: { contains: q.q, mode: "insensitive" } },
      { publicId: q.q.toUpperCase() },
    ];
  }
  return where;
}

async function summaries(tx: DbOrTx, rows: CompanyRow[]) {
  const ids = rows.map((r) => r.id);
  if (ids.length === 0) return [];
  const since = new Date(now().getTime() - 30 * DAY);
  const [cases, products, approved, orders, inquiries, flags] = await Promise.all([
    tx.verificationCase.findMany({ where: { supplierId: { in: ids } }, orderBy: { createdAt: "desc" }, select: { supplierId: true, status: true } }),
    tx.product.groupBy({ by: ["supplierId"], where: { supplierId: { in: ids }, deletedAt: null }, _count: { _all: true } }),
    tx.product.groupBy({ by: ["supplierId"], where: { supplierId: { in: ids }, deletedAt: null, status: "approved" }, _count: { _all: true } }),
    tx.order.groupBy({ by: ["supplierId"], where: { supplierId: { in: ids } }, _count: { _all: true } }),
    tx.inquiry.groupBy({ by: ["supplierId"], where: { supplierId: { in: ids }, createdAt: { gte: since } }, _count: { _all: true } }),
    supplierFlagHits(tx, ids, new Map(rows.map((r) => [r.id, r.publicId]))),
  ]);
  const count = (list: { supplierId: string; _count: { _all: number } }[], id: string) => list.find((x) => x.supplierId === id)?._count._all ?? 0;
  return rows.map((c) => ({
    id: c.publicId,
    legalName: c.legalName,
    brandName: c.brandName,
    companyType: c.companyType,
    division: c.division ?? "",
    district: c.district ?? "",
    verificationLevel: c.verificationLevel,
    status: c.status,
    caseStatus: cases.find((x) => x.supplierId === c.id)?.status ?? "not_started",
    products: { approved: count(approved, c.id), total: count(products, c.id) },
    orders: count(orders, c.id),
    inquiries30d: count(inquiries, c.id),
    responseRate: c.responseRate === null ? null : Number(c.responseRate),
    riskFlags: flags.get(c.id) ?? [],
    createdAt: c.createdAt.toISOString(),
  }));
}

async function summaryOf(tx: DbOrTx, id: string) {
  const c = await tx.supplierCompany.findUniqueOrThrow({ where: { id } });
  return (await summaries(tx, [c]))[0]!;
}

// ---- ASUP-01 -------------------------------------------------------------------------------------------------------

export async function listSuppliers(q: Q<typeof adminSuppliersQuerySchema>) {
  const tx = db();
  const orderBy: Prisma.SupplierCompanyOrderByWithRelationInput[] =
    q.sort === "name_asc"
      ? [{ legalName: "asc" }, { id: "asc" }]
      : q.sort === "response_rate_desc"
        ? [{ responseRate: { sort: "desc", nulls: "last" } }, { id: "asc" }]
        : [{ createdAt: "desc" }, { id: "desc" }];
  const offset = decodeOffset(q.cursor);
  const rows = await tx.supplierCompany.findMany({ where: listWhere(q), orderBy, skip: offset, take: q.limit + 1 });
  const page = rows.slice(0, q.limit);
  return { items: await summaries(tx, page), nextCursor: rows.length > q.limit ? encodeOffset(offset + q.limit) : null };
}

// ---- ASUP-09 (proposed, FF_EXTRA_EXPORTS; route is flag-gated) -----------------------------------------------------

export async function exportSuppliers(ctx: SessionContext, q: Q<typeof adminSuppliersExportQuerySchema>, meta: RequestMeta) {
  const tx = db();
  const rows = await tx.supplierCompany.findMany({ where: listWhere(q), orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 50_000 });
  const items: Awaited<ReturnType<typeof summaries>> = [];
  for (let i = 0; i < rows.length; i += 500) items.push(...(await summaries(tx, rows.slice(i, i + 500))));
  const csv = toCsv([
    ["id", "legal_name", "brand_name", "company_type", "division", "district", "verification_level", "status", "case_status", "approved_products", "total_products", "created_at"],
    ...items.map((s) => [s.id, s.legalName, s.brandName ?? "", s.companyType, s.division, s.district, s.verificationLevel, s.status, s.caseStatus, s.products.approved, s.products.total, s.createdAt]),
  ]);
  await audit(db(), {
    actor: actorOf(ctx),
    action: "supplier_company.exported",
    entityType: "SupplierCompany",
    metadata: { rows: items.length, filters: q },
    meta,
  });
  return csv;
}

// ---- ASUP-02 -------------------------------------------------------------------------------------------------------

export async function getAdminSupplier(ctx: SessionContext, publicId: string, meta: RequestMeta) {
  const tx = db();
  const c = await companyByPublicId(tx, publicId);
  const view = await companyView(tx, c.id, false);
  const [members, vcase, summary] = await Promise.all([
    tx.membership.findMany({
      where: { companyKind: "supplier", supplierCompanyId: c.id },
      include: { user: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
    latestCase(tx, c.id),
    summaryOf(tx, c.id),
  ]);
  const assignee = vcase?.assignedToId ? await tx.user.findUnique({ where: { id: vcase.assignedToId }, select: { id: true, name: true } }) : null;
  const ownerM = members.find((m) => m.role === "owner") ?? members[0];
  const rfqQuotes = await tx.quotation.count({ where: { supplierId: c.id } });

  // D-25 J4: bank last4 only for Super Admin / Finance (admin.finance.amounts.view); the access is audited.
  // BR-FIN-14 (security L-2): staff see the bank name and last 4 only, never holder name, branch or SWIFT.
  let bankAccount: { bankName: string; last4: string; updatedAt: string } | null = null;
  if (can(ctx.principal, "admin.finance.amounts.view")) {
    const bank = await tx.supplierBankAccount.findFirst({ where: { supplierId: c.id, isPrimary: true, deletedAt: null }, orderBy: { createdAt: "desc" } });
    if (bank) {
      bankAccount = { bankName: bank.bankName, last4: bank.last4, updatedAt: bank.updatedAt.toISOString() };
      await audit(tx, {
        actor: actorOf(ctx),
        action: "supplier_bank_account.accessed",
        entityType: "SupplierBankAccount",
        entityId: bank.id,
        entityPublicId: c.publicId,
        metadata: { via: "admin_supplier_detail" },
        meta,
      });
    }
  }

  const decide = can(ctx.principal, "admin.suppliers.decide");
  const review = can(ctx.principal, "admin.verification.review");
  const allowedActions: string[] = [];
  if (decide && c.status !== "suspended") allowedActions.push("suspend");
  if (decide && c.status === "suspended") allowedActions.push("reactivate");
  if (decide) allowedActions.push("change_level");
  if (review && vcase?.status === "in_review") allowedActions.push("request_info");
  if (review && (vcase?.status === "in_review" || vcase?.status === "escalated")) allowedActions.push("approve", "reject");
  if (decide) allowedActions.push("note");

  return {
    company: { ...view.dto, bankAccount },
    owner: ownerM
      ? {
          id: ownerM.user.id,
          name: ownerM.user.name,
          email: ownerM.user.email,
          type: "supplier",
          company: { id: c.publicId, name: c.brandName ?? c.legalName, kind: "supplier" },
          country: ownerM.user.signupCountry ?? null,
          roles: [ownerM.role],
          status: ownerM.user.status,
          verificationLevel: c.verificationLevel,
          emailVerified: ownerM.user.emailVerified,
          twoFactorEnabled: ownerM.user.twoFactorEnabled,
          joinedAt: ownerM.user.createdAt.toISOString(),
          lastActiveAt: ownerM.user.lastLoginAt?.toISOString() ?? null,
        }
      : null,
    team: members.map((m) => ({
      membershipId: m.id,
      userId: m.userId,
      name: m.user.name,
      email: m.user.email,
      role: m.role,
      joinedAt: m.createdAt.toISOString(),
      lastActiveAt: m.user.lastLoginAt?.toISOString() ?? null,
    })),
    verificationCase: vcase
      ? {
          id: vcase.id,
          status: vcase.status,
          levelRequested: vcase.levelRequested,
          assignee: assignee ? { id: assignee.id, name: assignee.name, kind: "staff", role: "staff" } : null,
        }
      : { id: null, status: "not_started", levelRequested: null, assignee: null },
    counts: {
      productsApproved: summary.products.approved,
      productsTotal: summary.products.total,
      orders: summary.orders,
      inquiries30d: summary.inquiries30d,
      rfqQuotes,
    },
    riskFlags: summary.riskFlags,
    allowedActions,
  };
}

// ---- ASUP-03 / ASUP-04 ------------------------------------------------------------------------------------------------

/** BR-SUP-03: the withdraw reason written on each quotation the suspension withdraws. */
export const SUPPLIER_SUSPENDED_REASON = "Supplier suspended";

/**
 * BR-SUP-03 (ADR-008 item 3, "Suspend supplier" row): every open head RFQ quotation of the supplier (`rfq_id` set;
 * `submitted`, `revision_requested`, `revised`) → `withdrawn` (`supplier_suspended`, system actor, one audit row each,
 * `withdraw_reason` "Supplier suspended") in the suspension transaction. Locks wait (no SKIP LOCKED, so none is missed),
 * ascending id, in batches of TRADE_LOCK_BATCH. The buyer hears about it only with FF_NOTIFY_TRADE_EVENTS (BR-NOT-20,
 * trade-notify gate); a held RFQ is not notified (ADR-008 item 8). Returns the public IDs withdrawn.
 */
async function withdrawOpenRfqQuotations(t: TradeContext, ctx: SessionContext, c: CompanyRow, meta: RequestMeta): Promise<string[]> {
  const open = await t.tx.quotation.findMany({
    where: { supplierId: c.id, rfqId: { not: null }, parentQuotationId: null, status: { in: ["submitted", "revision_requested", "revised"] } },
    select: { id: true },
    orderBy: { id: "asc" },
  });
  const ids = open.map((q) => q.id);
  const supplierName = c.brandName ?? c.legalName;
  const withdrawn: string[] = [];
  for (let i = 0; i < ids.length; i += TRADE_LOCK_BATCH) {
    for (const q of await lockQuotations(t, ids.slice(i, i + TRADE_LOCK_BATCH))) {
      const r = await applySideEffect(t, TRADE_SIDE_EFFECTS.quotationOnSupplierSuspended, q, {
        actor: SYSTEM_ACTOR,
        data: { withdrawReason: SUPPLIER_SUSPENDED_REASON, withdrawnAt: t.at },
        after: { withdrawReason: SUPPLIER_SUSPENDED_REASON },
        metadata: { triggeredBy: ctx.user.id, supplierId: c.publicId },
        meta,
      });
      if (r !== "applied") continue;
      withdrawn.push(q.publicId);
      const rfq = await t.tx.rfq.findUniqueOrThrow({ where: { id: q.rfqId! }, select: { publicId: true, heldAt: true } });
      await notifyTrade(
        t,
        "quotation.withdrawn",
        { kind: "buyer", companyId: q.buyerCompanyId, permission: "buyer.quotations.view" },
        { quotationPublicId: q.publicId, supplierName, reason: SUPPLIER_SUSPENDED_REASON, source: { kind: "rfq", publicId: rfq.publicId } },
        { held: !!rfq.heldAt, data: { quotationId: q.publicId } },
      );
    }
  }
  return withdrawn;
}

async function changeStatus(ctx: SessionContext, publicId: string, action: "suspend" | "reactivate", body: Q<typeof reasonRequestSchema>, meta: RequestMeta) {
  const actor = actorOf(ctx);
  const flags = await getFlags();
  // One trade transaction (ADR-008 item 5): the company first (trade paths never lock it), then the quotations.
  await runTradeTransaction(
    async (t) => {
      const tx = t.tx;
      const c = await companyByPublicId(tx, publicId);
      const to = action === "suspend" ? "suspended" : "active";
      if (action === "suspend" && c.status === "suspended") {
        throw conflict("already_suspended", "This supplier is already suspended.", { currentStatus: c.status, attemptedAction: action });
      }
      if (action === "reactivate" && c.status !== "suspended") {
        throw conflict("not_suspended", "This supplier is not suspended.", { currentStatus: c.status, attemptedAction: action });
      }
      await transition(tx, {
        entity: "supplier",
        entityId: c.id,
        entityPublicId: c.publicId,
        from: c.status,
        to,
        action,
        actor,
        after: { reason: body.reason },
        meta,
      });
      const r = await tx.supplierCompany.updateMany({ where: { id: c.id, status: c.status }, data: { status: to, ...bumpVersion } });
      if (r.count !== 1) throw conflict("stale_version", "This supplier changed meanwhile. Reload to see the changes.");
      if (action === "suspend") await withdrawOpenRfqQuotations(t, ctx, c, meta);
      // BR-SUP-05: the supplier is told, with the reason. Suspension concerns every member.
      t.queueEmails(
        await notifySupplierMembers(
          tx,
          c.id,
          action === "suspend"
            ? { type: "account.supplier_suspended", title: "Your supplier account was suspended", body: body.reason, link: "/supplier", data: { category: "account" } }
            : { type: "account.supplier_reactivated", title: "Your supplier account was reactivated", body: body.reason, link: "/supplier", data: { category: "account" } },
          ALL_SUPPLIER_ROLES,
        ),
      );
    },
    { flags },
  );
  return summaryOf(db(), (await companyByPublicId(db(), publicId)).id);
}

export const suspendSupplier = (ctx: SessionContext, id: string, body: Q<typeof reasonRequestSchema>, meta: RequestMeta) =>
  changeStatus(ctx, id, "suspend", body, meta);
export const reactivateSupplier = (ctx: SessionContext, id: string, body: Q<typeof reasonRequestSchema>, meta: RequestMeta) =>
  changeStatus(ctx, id, "reactivate", body, meta);

// ---- ASUP-05 -------------------------------------------------------------------------------------------------------

export async function setSupplierLevel(ctx: SessionContext, publicId: string, body: Q<typeof verificationLevelRequestSchema>, meta: RequestMeta) {
  const actor = actorOf(ctx);
  const emails = await db().$transaction(async (tx) => {
    const c = await companyByPublicId(tx, publicId);
    if (c.verificationLevel === body.level) {
      throw validationFailed([{ path: "level", code: "unchanged", message: `The supplier is already ${LEVEL_LABEL[body.level]}.` }]);
    }
    // BR-VER-22 (proposed, strictest): an upgrade only to a level whose documents BR-VER-04 satisfies.
    if (levelRank(body.level) > levelRank(c.verificationLevel)) {
      const missingKinds = missingForLevel(body.level as VerificationLevelValue, await verificationDocs(tx, c.id), now());
      if (missingKinds.length) {
        throw conflict("requirements_not_met", "Every required document must be approved and current first.", { missingKinds });
      }
    }
    const vcase = await latestCase(tx, c.id);
    await setCompanyLevel(tx, c, body.level as VerificationLevelValue, actor, { reason: body.reason, caseId: vcase?.id ?? null }, meta);
    return notifySupplierMembers(tx, c.id, {
      type: "verification.level_changed",
      title: `Verification level changed to ${LEVEL_LABEL[body.level]}`,
      body: body.reason,
      link: "/supplier/verification",
      data: { level: body.level },
    });
  });
  await sendQueuedEmails(emails);
  return summaryOf(db(), (await companyByPublicId(db(), publicId)).id);
}

// ---- ASUP-06 / ASUP-07 ------------------------------------------------------------------------------------------------

export async function listSupplierNotes(publicId: string, q: { cursor?: string; limit: number }) {
  const tx = db();
  const c = await companyByPublicId(tx, publicId);
  const cur = decodeCursor(q.cursor);
  const rows = await tx.internalNote.findMany({
    where: {
      supplierId: c.id,
      ...(cur ? { OR: [{ createdAt: { lt: cur.createdAt } }, { createdAt: cur.createdAt, id: { lt: cur.id } }] } : {}),
    },
    include: { author: { select: { id: true, name: true } } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: q.limit + 1,
  });
  const page = rows.slice(0, q.limit);
  const last = page.at(-1);
  return {
    items: page.map((n) => ({
      id: n.id,
      body: n.body,
      author: n.author
        ? { id: n.author.id, name: n.author.name, kind: "staff", role: n.authorRole }
        : { id: null, name: "Former staff member", kind: "staff", role: n.authorRole },
      createdAt: n.createdAt.toISOString(),
    })),
    nextCursor: rows.length > q.limit && last ? encodeCursor(last.createdAt, last.id) : null,
  };
}

export async function addSupplierNote(ctx: SessionContext, publicId: string, body: Q<typeof noteCreateSchema>, meta: RequestMeta) {
  const c = await companyByPublicId(db(), publicId);
  return addInternalNote(ctx, { supplierId: c.id, supplierPublicId: c.publicId }, body, meta);
}

// ---- ASUP-08 -------------------------------------------------------------------------------------------------------

export async function supplierActivity(publicId: string, q: { cursor?: string; limit: number }) {
  const tx = db();
  const c = await companyByPublicId(tx, publicId);
  const { ids } = await supplierEntityIds(tx, [c.id]);
  const cur = decodeCursor(q.cursor);
  const rows = await tx.auditLog.findMany({
    where: {
      OR: [{ entityId: { in: ids } }, { entityPublicId: c.publicId }],
      ...(cur ? { AND: [{ OR: [{ createdAt: { lt: cur.createdAt } }, { createdAt: cur.createdAt, id: { lt: cur.id } }] }] } : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: q.limit + 1,
  });
  const page = rows.slice(0, q.limit);
  const names = await actorNames(tx, page);
  const last = page.at(-1);
  return { items: page.map((r) => auditEventDto(r, names)), nextCursor: rows.length > q.limit && last ? encodeCursor(last.createdAt, last.id) : null };
}
