// SQT-09…12: the supplier company's quotation templates (WF-047 "Quotation Templates"; BR-QT-11 proposed, B-08). Served
// only while FF_QUOTATION_TEMPLATES is on (the routes are wrapped in flagGate: off → 404 for every caller). Contract:
// docs/api/openapi.yaml (T3-03); store S1 `quotation_templates`.
//
// B-08 default as contracted: templates are per supplier company and prefill the composer's terms (never quantity or
// unit price); applying one is client-side. Any member holding `supplier.quotations.write` (owner, manager, sales) may
// list, add, edit (ADR-005 `version`) and delete any template of the company; B-08 sets no count limit (cursor pages,
// most recently updated first). `name` is unique per company, case-insensitive (409 `already_exists`; creates and
// renames are serialised per company). `terms.freight` uses the template's `currency` when both are set (the
// contract's "same currency as unitPrice": `currency` is the template's price currency; 422 `currency_mismatch`, as
// SQT-02/04). Another company's template is 404. A member of a suspended company gets 403 `supplier_suspended` on
// writes (B-25 off-behaviour); impersonation is refused by the route wrapper. Every write has an audit row
// (`quotation_template.created|updated|deleted`).
import type { DbOrTx, Prisma } from "@tenzen/db";
import { MONEY_MINOR_MAX, can, type quotationTemplateTermsSchema } from "@tenzen/shared";
import type { z } from "zod";
import { actorOf, audit, type RequestMeta } from "../audit";
import { staleVersion } from "../concurrency";
import { db } from "../db";
import { conflict, forbidden, notFound, validationFailed } from "../http/errors";
import type { SessionContext } from "../session";
import { offsetCursor, readOffset } from "./paging";
import { loadRfqSupplier } from "./trade-access";

type TermsInput = z.infer<typeof quotationTemplateTermsSchema>;

const TERM_KEYS = [
  "unit",
  "moq",
  "leadTimeDays",
  "incoterm",
  "port",
  "paymentTerms",
  "sampleTerms",
  "notes",
  "freight",
  "validityDays",
  "currency",
] as const;
type TermKey = (typeof TERM_KEYS)[number];

/** Stored form (jsonb): every key present, money as a decimal string of minor units (no float, no bigint in JSON). */
type StoredTerms = Record<Exclude<TermKey, "freight">, string | number | null> & {
  freight: { amountMinor: string; currency: string } | null;
};

const select = {
  id: true,
  name: true,
  terms: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  createdBy: { select: { id: true, name: true } },
} as const;

type Row = Prisma.QuotationTemplateGetPayload<{ select: typeof select }>;

function storedOf(json: Prisma.JsonValue): StoredTerms {
  const src = (json && typeof json === "object" && !Array.isArray(json) ? json : {}) as Record<string, unknown>;
  const out = {} as Record<string, unknown>;
  for (const k of TERM_KEYS) out[k] = src[k] ?? null;
  return out as StoredTerms;
}

/** Omitted keys keep `base`; null clears (the composer's PATCH semantics, SQT-04). */
function mergeTerms(base: StoredTerms, input: TermsInput): StoredTerms {
  const out: StoredTerms = { ...base };
  for (const k of TERM_KEYS) {
    const v = input[k];
    if (v === undefined) continue;
    if (k === "freight") {
      const f = v as TermsInput["freight"];
      // Security review M3 L-2: no negative or oversized freight in a template either.
      if (f && (f.amountMinor < 0n || f.amountMinor > MONEY_MINOR_MAX)) {
        throw validationFailed([
          { path: "terms.freight.amountMinor", code: f.amountMinor < 0n ? "too_small" : "too_big", message: "Enter a freight amount of 0 or more." },
        ]);
      }
      out.freight = f ? { amountMinor: f.amountMinor.toString(), currency: f.currency } : null;
    } else {
      (out as Record<string, unknown>)[k] = v;
    }
  }
  if (out.freight && out.currency && out.freight.currency !== out.currency) {
    throw validationFailed([{ path: "terms.freight.currency", code: "currency_mismatch", message: "Use the template currency." }]);
  }
  return out;
}

const dto = (r: Row) => {
  const t = storedOf(r.terms);
  return {
    id: r.id,
    name: r.name,
    terms: { ...t, freight: t.freight ? { amountMinor: Number(t.freight.amountMinor), currency: t.freight.currency } : null },
    version: r.version,
    createdBy: r.createdBy ? { id: r.createdBy.id, name: r.createdBy.name } : null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
};

/** The caller's supplier company holding `supplier.quotations.write` (the route checked the key). */
async function companyOf(ctx: SessionContext, opts: { write: boolean }): Promise<string> {
  const m = ctx.memberships.find(
    (x) => x.companyKind === "supplier" && can(ctx.principal, "supplier.quotations.write", { supplierCompanyId: x.companyId }),
  );
  if (!m) throw forbidden("missing_permission");
  if (opts.write) {
    const s = await loadRfqSupplier(db(), m.companyId);
    if (!s) throw forbidden("missing_permission");
    if (s.status === "suspended") {
      throw forbidden("supplier_suspended", "Your company is suspended, so quotation templates can't be changed.");
    }
  }
  return m.companyId;
}

const isUuid = (v: string | undefined): v is string => !!v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

/** The company's template by id, else 404 (malformed ids too). */
async function ownTemplate(companyId: string, id: string | undefined) {
  if (!isUuid(id)) throw notFound("Quotation template");
  const r = await db().quotationTemplate.findFirst({ where: { id, supplierId: companyId }, select });
  if (!r) throw notFound("Quotation template");
  return r;
}

/** Serialises creates / renames per company, then refuses a name already used (case-insensitive). */
async function assertNameFree(tx: DbOrTx, companyId: string, name: string, exceptId?: string) {
  await tx.$queryRaw`SELECT id FROM supplier_companies WHERE id = ${companyId}::uuid FOR UPDATE`;
  const clash = await tx.quotationTemplate.findFirst({
    where: { supplierId: companyId, name: { equals: name, mode: "insensitive" }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true },
  });
  if (clash) throw conflict("already_exists", "A template with this name already exists. Choose another name.");
}

const auditTerms = (t: StoredTerms) => TERM_KEYS.filter((k) => t[k] !== null);

// ---- SQT-09 list --------------------------------------------------------------------------------------------------

export async function listQuotationTemplates(ctx: SessionContext, query: { cursor?: string; limit: number }) {
  const companyId = await companyOf(ctx, { write: false });
  const offset = readOffset(query.cursor);
  const rows = await db().quotationTemplate.findMany({
    where: { supplierId: companyId },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    skip: offset,
    take: query.limit + 1,
    select,
  });
  return {
    items: rows.slice(0, query.limit).map(dto),
    nextCursor: rows.length > query.limit ? offsetCursor(offset + query.limit) : null,
  };
}

// ---- SQT-10 create ------------------------------------------------------------------------------------------------

export async function createQuotationTemplate(
  ctx: SessionContext,
  input: { name: string; terms: TermsInput },
  meta: RequestMeta,
) {
  const companyId = await companyOf(ctx, { write: true });
  const terms = mergeTerms(storedOf({}), input.terms);
  return db().$transaction(async (tx) => {
    await assertNameFree(tx, companyId, input.name);
    const r = await tx.quotationTemplate.create({
      data: { supplierId: companyId, name: input.name, terms, createdById: ctx.user.id },
      select,
    });
    await audit(tx, {
      actor: actorOf(ctx, "supplier"),
      action: "quotation_template.created",
      entityType: "QuotationTemplate",
      entityId: r.id,
      after: { name: r.name, terms: auditTerms(terms) },
      metadata: { supplierId: companyId },
      meta,
    });
    return dto(r);
  });
}

// ---- SQT-11 update ------------------------------------------------------------------------------------------------

export async function updateQuotationTemplate(
  ctx: SessionContext,
  id: string | undefined,
  input: { version: number; name?: string; terms?: TermsInput },
  meta: RequestMeta,
) {
  const companyId = await companyOf(ctx, { write: true });
  const current = await ownTemplate(companyId, id);
  const before = storedOf(current.terms);
  const terms = input.terms ? mergeTerms(before, input.terms) : before;
  return db().$transaction(async (tx) => {
    if (input.name !== undefined && input.name !== current.name) await assertNameFree(tx, companyId, input.name, current.id);
    const res = await tx.quotationTemplate.updateMany({
      where: { id: current.id, supplierId: companyId, version: input.version },
      data: { ...(input.name !== undefined ? { name: input.name } : {}), terms, version: { increment: 1 } },
    });
    if (res.count !== 1) {
      const latest = await tx.quotationTemplate.findFirst({ where: { id: current.id, supplierId: companyId }, select: { version: true } });
      if (!latest) throw notFound("Quotation template");
      throw staleVersion(latest.version, "template");
    }
    const r = await tx.quotationTemplate.findUniqueOrThrow({ where: { id: current.id }, select });
    const changed = TERM_KEYS.filter((k) => JSON.stringify(before[k]) !== JSON.stringify(terms[k]));
    await audit(tx, {
      actor: actorOf(ctx, "supplier"),
      action: "quotation_template.updated",
      entityType: "QuotationTemplate",
      entityId: r.id,
      before: { version: input.version, name: current.name },
      after: { version: r.version, name: r.name, changedTerms: changed },
      metadata: { supplierId: companyId },
      meta,
    });
    return dto(r);
  });
}

// ---- SQT-12 delete ------------------------------------------------------------------------------------------------

export async function deleteQuotationTemplate(ctx: SessionContext, id: string | undefined, meta: RequestMeta): Promise<void> {
  const companyId = await companyOf(ctx, { write: true });
  const current = await ownTemplate(companyId, id);
  await db().$transaction(async (tx) => {
    const res = await tx.quotationTemplate.deleteMany({ where: { id: current.id, supplierId: companyId } });
    if (res.count !== 1) throw notFound("Quotation template");
    await audit(tx, {
      actor: actorOf(ctx, "supplier"),
      action: "quotation_template.deleted",
      entityType: "QuotationTemplate",
      entityId: current.id,
      before: { version: current.version, name: current.name },
      metadata: { supplierId: companyId },
      meta,
    });
  });
}
