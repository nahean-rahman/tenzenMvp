// SINQ-09…12: the supplier company's saved replies (WF-045 "Saved replies"; BR-INQ-17 proposed, B-73). Served only
// while FF_SAVED_REPLIES is on (the routes are wrapped in flagGate: off → 404 for every caller). B-73 default: per
// company, at most 20 replies of at most 1,000 characters, plain text; any member holding `supplier.inquiries.write`
// may list, add, edit (ADR-005 `version`) and delete any reply of the company. Another company's reply is 404. A member
// of a suspended company gets 403 `supplier_suspended` on writes (B-25 off-behaviour); impersonation is refused by
// the route wrapper. Every write has an audit row (`saved_reply.created|updated|deleted`).
import { can } from "@tenzen/shared";
import { actorOf, audit, type RequestMeta } from "../audit";
import { staleVersion } from "../concurrency";
import { db } from "../db";
import { conflict, forbidden, notFound } from "../http/errors";
import type { SessionContext } from "../session";
import { loadRfqSupplier } from "./trade-access";

/** B-73 default: at most 20 saved replies per company. */
export const SAVED_REPLY_MAX = 20;

const select = {
  id: true,
  body: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  createdBy: { select: { id: true, name: true } },
} as const;

type Row = { id: string; body: string; version: number; createdAt: Date; updatedAt: Date; createdBy: { id: string; name: string } | null };

const dto = (r: Row) => ({
  id: r.id,
  body: r.body,
  createdBy: r.createdBy ? { id: r.createdBy.id, name: r.createdBy.name } : null,
  version: r.version,
  createdAt: r.createdAt.toISOString(),
  updatedAt: r.updatedAt.toISOString(),
});

/** The caller's supplier company holding `supplier.inquiries.write` (the route checked the key). */
async function companyOf(ctx: SessionContext, opts: { write: boolean }): Promise<string> {
  const m = ctx.memberships.find(
    (x) => x.companyKind === "supplier" && can(ctx.principal, "supplier.inquiries.write", { supplierCompanyId: x.companyId }),
  );
  if (!m) throw forbidden("missing_permission");
  if (opts.write) {
    const s = await loadRfqSupplier(db(), m.companyId);
    if (!s) throw forbidden("missing_permission");
    if (s.status === "suspended") {
      throw forbidden("supplier_suspended", "Your company is suspended, so saved replies can't be changed.");
    }
  }
  return m.companyId;
}

const isUuid = (v: string | undefined): v is string => !!v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

/** The company's reply by id, else 404 (malformed ids too). */
async function ownReply(companyId: string, id: string | undefined) {
  if (!isUuid(id)) throw notFound("Saved reply");
  const r = await db().savedReply.findFirst({ where: { id, supplierId: companyId }, select: { ...select, supplierId: true } });
  if (!r) throw notFound("Saved reply");
  return r;
}

// ---- SINQ-09 list -------------------------------------------------------------------------------------------------

export async function listSavedReplies(ctx: SessionContext) {
  const companyId = await companyOf(ctx, { write: false });
  const rows = await db().savedReply.findMany({
    where: { supplierId: companyId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: SAVED_REPLY_MAX,
    select,
  });
  return { items: rows.map(dto), max: SAVED_REPLY_MAX };
}

// ---- SINQ-10 create -----------------------------------------------------------------------------------------------

export async function createSavedReply(ctx: SessionContext, input: { body: string }, meta: RequestMeta) {
  const companyId = await companyOf(ctx, { write: true });
  return db().$transaction(async (tx) => {
    // Serialise creates per company so two parallel requests can't both take the 20th slot.
    await tx.$queryRaw`SELECT id FROM supplier_companies WHERE id = ${companyId}::uuid FOR UPDATE`;
    const count = await tx.savedReply.count({ where: { supplierId: companyId } });
    if (count >= SAVED_REPLY_MAX) {
      throw conflict("limit_reached", `You can keep up to ${SAVED_REPLY_MAX} saved replies. Delete one to add another.`, {
        max: SAVED_REPLY_MAX,
      });
    }
    const r = await tx.savedReply.create({ data: { supplierId: companyId, body: input.body, createdById: ctx.user.id }, select });
    await audit(tx, {
      actor: actorOf(ctx, "supplier"),
      action: "saved_reply.created",
      entityType: "SavedReply",
      entityId: r.id,
      after: { length: input.body.length },
      metadata: { supplierId: companyId },
      meta,
    });
    return dto(r);
  });
}

// ---- SINQ-11 update -----------------------------------------------------------------------------------------------

export async function updateSavedReply(
  ctx: SessionContext,
  id: string | undefined,
  input: { body: string; version: number },
  meta: RequestMeta,
) {
  const companyId = await companyOf(ctx, { write: true });
  const current = await ownReply(companyId, id);
  return db().$transaction(async (tx) => {
    const res = await tx.savedReply.updateMany({
      where: { id: current.id, supplierId: companyId, version: input.version },
      data: { body: input.body, version: { increment: 1 } },
    });
    if (res.count !== 1) {
      const latest = await tx.savedReply.findFirst({ where: { id: current.id, supplierId: companyId }, select: { version: true } });
      if (!latest) throw notFound("Saved reply");
      throw staleVersion(latest.version, "saved reply");
    }
    const r = await tx.savedReply.findUniqueOrThrow({ where: { id: current.id }, select });
    await audit(tx, {
      actor: actorOf(ctx, "supplier"),
      action: "saved_reply.updated",
      entityType: "SavedReply",
      entityId: r.id,
      before: { version: input.version, length: current.body.length },
      after: { version: r.version, length: r.body.length },
      metadata: { supplierId: companyId },
      meta,
    });
    return dto(r);
  });
}

// ---- SINQ-12 delete -----------------------------------------------------------------------------------------------

export async function deleteSavedReply(ctx: SessionContext, id: string | undefined, meta: RequestMeta): Promise<void> {
  const companyId = await companyOf(ctx, { write: true });
  const current = await ownReply(companyId, id);
  await db().$transaction(async (tx) => {
    const res = await tx.savedReply.deleteMany({ where: { id: current.id, supplierId: companyId } });
    if (res.count !== 1) throw notFound("Saved reply");
    await audit(tx, {
      actor: actorOf(ctx, "supplier"),
      action: "saved_reply.deleted",
      entityType: "SavedReply",
      entityId: current.id,
      before: { version: current.version, length: current.body.length },
      metadata: { supplierId: companyId },
      meta,
    });
  });
}
