// FLAG-01..06 (WF-090 rules editor, WF-063/064 product hits, WF-061/062/086 supplier hits). D-09 / BR-PRD-12: rules
// only flag (or hold) for human review, never auto-ban, no scoring. Rule definitions live in flag_rules.conditions as
// `{ matchType, config }`; each match writes one row in `flag_hits` (the M1 polymorphic table; `supplier_flags` from
// M0 stays the WF-061 risk-flag list). `hold` behaves like `flag` for products and suppliers: every product and
// supplier is human-reviewed anyway (FlagRuleAction description). `warn` (BR-PRD-22) is accepted and acted on only
// while FF_FLAG_RULE_EXTRAS is on; FLAG-05 dry run is served only while it is on (flag gate in the route).
//
// Match semantics (FlagRuleConfig):
// - keyword_any: any keyword appears (case-insensitive, word boundary) in the target's text fields;
// - field_missing: any listed field is empty;
// - numeric_range: the field's value lies inside [min, max] (either bound optional; money in major units);
// - document_expired: the supplier holds a verification document in `expired`.
import { type Prisma, type DbOrTx } from "@tenzen/db";
import {
  can,
  isHoldUnavailable,
  richTextPlain,
  type flagRuleCreateSchema,
  type flagRuleDryRunSchema,
  type flagRuleUpdateSchema,
  type flagHitResolveSchema,
} from "@tenzen/shared";
import type { z } from "zod";
import { actorOf, audit, transition, type RequestMeta } from "../audit";
import { now } from "../clock";
import { db } from "../db";
import { getFlags } from "../flags";
import { forbidden, notFound, validationFailed } from "../http/errors";
import type { SessionContext } from "../session";
import { offsetCursor, readOffset } from "./paging";

type RuleRow = Prisma.FlagRuleGetPayload<object>;
type HitRow = Prisma.FlagHitGetPayload<{
  include: { product: { select: { publicId: true } }; supplier: { select: { publicId: true } }; resolvedBy: { select: { id: true; name: true } } };
}>;
export type MatchType = "keyword_any" | "field_missing" | "numeric_range" | "document_expired";
export interface RuleConfig {
  keywords?: string[];
  fields?: string[];
  field?: string;
  min?: number;
  max?: number;
}
export interface RuleDefinition {
  matchType: MatchType;
  config: RuleConfig;
}

const DAY_MS = 86_400_000;
const M1_TARGETS = new Set(["product", "supplier"]);

// ---- field catalogues per target ------------------------------------------------------------------------------

/** Product fields a rule may test (API names, ProductFields). */
export const PRODUCT_RULE_FIELDS = {
  text: ["name", "description", "keywords", "materials", "packaging", "samplePolicy", "sku"],
  presence: [
    "description",
    "keywords",
    "hsCode",
    "images",
    "videoUrl",
    "documents",
    "materials",
    "certifications",
    "priceMin",
    "priceMax",
    "moq",
    "unit",
    "leadTimeDays",
    "packaging",
    "exportMarkets",
    "portOfLoading",
    "incoterms",
    "samplePolicy",
  ],
  numeric: ["priceMin", "priceMax", "moq", "leadTimeDays", "availableQty", "monthlyCapacity"],
} as const;

const SUPPLIER_RULE_FIELDS = {
  text: ["legalName", "brandName", "about", "website"],
  presence: ["brandName", "about", "website", "establishedYear", "factoryAreaSqft", "logoUrl", "certifications"],
  numeric: ["establishedYear", "factoryAreaSqft", "monthlyCapacity", "productionLines"],
} as const;

/**
 * Inquiry fields a rule may test (INQ-01 InquiryCreate; CTO decision D11b: inquiry rules run from M2). Text is the
 * first message; `attachments` is the attached file count.
 */
export const INQUIRY_RULE_FIELDS = {
  text: ["message", "unit"],
  presence: ["productId", "quantity", "unit", "attachments"],
  numeric: ["quantity", "attachments"],
} as const;

/**
 * RFQ fields a rule may test (RFQ-03 publish, D-09; RfqFields API names). Text covers the buyer-typed fields;
 * `targetUnitPrice` is in major units like product money; `attachments` is the attached file count.
 */
export const RFQ_RULE_FIELDS = {
  text: ["title", "description", "unit", "packaging", "destinationPort"],
  presence: ["categoryId", "quantity", "unit", "targetUnitPrice", "destinationCountry", "attachments", "requiredBy"],
  numeric: ["quantity", "targetUnitPrice", "attachments"],
} as const;

/** The flat, evaluable view of a product (API-shaped fields; money in major units). */
export type ProductFacts = Record<string, unknown> & { supplierId: string };

function fieldsFor(target: string) {
  return target === "product"
    ? PRODUCT_RULE_FIELDS
    : target === "supplier"
      ? SUPPLIER_RULE_FIELDS
      : target === "inquiry"
        ? INQUIRY_RULE_FIELDS
        : target === "rfq"
          ? RFQ_RULE_FIELDS
          : null;
}

/** Config must fit the match type (422 per field); fields must exist for M1 targets. */
export function assertRuleDefinition(target: string, def: RuleDefinition, path = "config"): void {
  const c = def.config;
  const issues: { path: string; code: string; message: string }[] = [];
  const known = fieldsFor(target);
  switch (def.matchType) {
    case "keyword_any":
      if (!c.keywords?.length) issues.push({ path: `${path}.keywords`, code: "required", message: "Add at least one keyword." });
      break;
    case "field_missing":
      if (!c.fields?.length) issues.push({ path: `${path}.fields`, code: "required", message: "Pick at least one field." });
      else if (known)
        for (const f of c.fields)
          if (!(known.presence as readonly string[]).includes(f))
            issues.push({ path: `${path}.fields`, code: "unknown_field", message: `${f} can't be tested for ${target}s.` });
      break;
    case "numeric_range":
      if (!c.field) issues.push({ path: `${path}.field`, code: "required", message: "Pick a numeric field." });
      else if (known && !(known.numeric as readonly string[]).includes(c.field))
        issues.push({ path: `${path}.field`, code: "unknown_field", message: `${c.field} is not a numeric ${target} field.` });
      if (c.min === undefined && c.max === undefined)
        issues.push({ path: `${path}.min`, code: "required", message: "Set a minimum, a maximum or both." });
      if (c.min !== undefined && c.max !== undefined && c.min > c.max)
        issues.push({ path: `${path}.max`, code: "invalid_range", message: "Maximum must be at least the minimum." });
      break;
    case "document_expired":
      break;
  }
  if (issues.length) throw validationFailed(issues);
}

export function definitionOf(rule: Pick<RuleRow, "conditions">): RuleDefinition {
  const c = (rule.conditions ?? {}) as { matchType?: MatchType; config?: RuleConfig };
  return { matchType: c.matchType ?? "keyword_any", config: c.config ?? {} };
}

// ---- evaluation ---------------------------------------------------------------------------------------------------

const isEmpty = (v: unknown) =>
  v === undefined ||
  v === null ||
  (typeof v === "string" && v.trim() === "") ||
  (Array.isArray(v) && v.length === 0) ||
  (typeof v === "object" && !Array.isArray(v) && Object.keys(v as object).length === 0);

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function textOf(v: unknown): string {
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.map(textOf).join(" ");
  return "";
}

/** Returns the matched text, or null when the definition does not match. */
export function evaluate(
  def: RuleDefinition,
  facts: Record<string, unknown>,
  target: "product" | "supplier" | "inquiry" | "rfq",
  hasExpiredDocument: boolean,
): string | null {
  const known = fieldsFor(target)!;
  const c = def.config;
  switch (def.matchType) {
    case "keyword_any": {
      const corpus = known.text.map((f) => textOf(facts[f])).join("\n");
      for (const kw of c.keywords ?? []) {
        const k = kw.trim();
        if (!k) continue;
        if (new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(k)}($|[^\\p{L}\\p{N}])`, "iu").test(corpus)) return k.slice(0, 300);
      }
      return null;
    }
    case "field_missing": {
      const missing = (c.fields ?? []).filter((f) => isEmpty(facts[f]));
      return missing.length ? `Missing: ${missing.join(", ")}`.slice(0, 300) : null;
    }
    case "numeric_range": {
      const v = c.field ? facts[c.field] : undefined;
      if (typeof v !== "number" || Number.isNaN(v)) return null;
      if (c.min !== undefined && v < c.min) return null;
      if (c.max !== undefined && v > c.max) return null;
      return `${c.field} = ${v}`;
    }
    case "document_expired":
      return hasExpiredDocument ? "Expired verification document" : null;
  }
}

async function supplierHasExpiredDocument(tx: DbOrTx, supplierId: string): Promise<boolean> {
  return (
    (await tx.document.count({
      where: { ownerType: "supplier_company", ownerId: supplierId, status: "expired", deletedAt: null },
    })) > 0
  );
}

export interface RecordedHit {
  id: string;
  ruleId: string;
  action: string;
}

/**
 * Evaluates every enabled product rule against a submitted product (D-09) and stores open FlagHits. An open hit of
 * the same rule on the same product is not duplicated. Returns the new hits.
 */
export async function recordProductHits(
  tx: DbOrTx,
  p: { id: string; supplierId: string; revisionId: string | null; facts: Record<string, unknown> },
): Promise<RecordedHit[]> {
  const rules = await tx.flagRule.findMany({ where: { target: "product", enabled: true }, orderBy: { createdAt: "asc" } });
  if (rules.length === 0) return [];
  const flags = await getFlags();
  const expired = rules.some((r) => definitionOf(r).matchType === "document_expired")
    ? await supplierHasExpiredDocument(tx, p.supplierId)
    : false;
  const open = new Set(
    (
      await tx.flagHit.findMany({ where: { productId: p.id, status: "open", ruleId: { not: null } }, select: { ruleId: true } })
    ).map((h) => h.ruleId),
  );
  const out: RecordedHit[] = [];
  for (const r of rules) {
    if (open.has(r.id)) continue;
    const matched = evaluate(definitionOf(r), p.facts, "product", expired);
    if (matched === null) continue;
    // `warn` without FF_FLAG_RULE_EXTRAS acts as a plain flag (BR-PRD-22 off).
    const action = r.action === "warn" && !flags.FF_FLAG_RULE_EXTRAS ? "flag" : r.action;
    const hit = await tx.flagHit.create({
      data: {
        ruleId: r.id,
        targetType: "product",
        targetId: p.id,
        productId: p.id,
        productRevisionId: p.revisionId,
        supplierId: p.supplierId,
        action,
        severity: r.severity,
        reason: r.name,
        matched,
        details: { matchType: definitionOf(r).matchType },
      },
      select: { id: true },
    });
    out.push({ id: hit.id, ruleId: r.id, action });
  }
  return out;
}

/**
 * INQ-01 (D-09, CTO decision D11b): evaluates every enabled `inquiry` rule against a new inquiry and stores one open
 * FlagHit per matching rule (target_type `inquiry`, target_id the inquiry). Rules only flag for human review: the
 * inquiry is delivered either way (BR-PRD-12, no auto-ban) unless held. `hold` (CTO D3, ADR-008 §8, B-70): while
 * FF_TRADE_HOLD is off it is refused for inquiry rules (FLAG_RULE_HOLD_UNAVAILABLE_TARGETS) and a rule stored with `hold`
 * is evaluated and recorded as `flag`; with it on the hit is recorded as `hold` and the caller (INQ-01) holds the inquiry
 * (`held_at`, `hold_flag_hit_id`) and suppresses the supplier notification until staff release it (T3-09 hand-off).
 * `warn` is recorded as the rule's action and has no further effect in M2. `document_expired` never matches an
 * inquiry. The hit carries no product or supplier link, so it never shows on the WF-061/063 supplier or product lists.
 */
export async function recordInquiryHits(
  tx: DbOrTx,
  i: { id: string; publicId: string; facts: Record<string, unknown> },
  opts: { tradeHold?: boolean } = {},
): Promise<RecordedHit[]> {
  const rules = await tx.flagRule.findMany({ where: { target: "inquiry", enabled: true }, orderBy: { createdAt: "asc" } });
  const out: RecordedHit[] = [];
  for (const r of rules) {
    const def = definitionOf(r);
    const matched = evaluate(def, i.facts, "inquiry", false);
    if (matched === null) continue;
    const action = r.action === "hold" && !opts.tradeHold ? "flag" : r.action;
    const hit = await tx.flagHit.create({
      data: {
        ruleId: r.id,
        targetType: "inquiry",
        targetId: i.id,
        action,
        severity: r.severity,
        reason: r.name,
        matched,
        details: { matchType: def.matchType, inquiryId: i.publicId },
      },
      select: { id: true },
    });
    out.push({ id: hit.id, ruleId: r.id, action });
  }
  return out;
}

/**
 * RFQ-03 publish (D-09): evaluates every enabled `rfq` rule against the RFQ being published and stores one open FlagHit
 * per matching rule (target_type `rfq`). Rules only flag for human review (BR-PRD-12). `hold` (CTO D3, ADR-008 item 8)
 * is recorded as `hold` only while FF_TRADE_HOLD is on (B-70: the caller then keeps the RFQ out of supplier feeds and
 * notices); off, a rule stored with `hold` is recorded as `flag`. `document_expired` never matches an RFQ.
 */
export async function recordRfqHits(
  tx: DbOrTx,
  r: { id: string; publicId: string; facts: Record<string, unknown> },
  opts: { tradeHold: boolean },
): Promise<RecordedHit[]> {
  const rules = await tx.flagRule.findMany({ where: { target: "rfq", enabled: true }, orderBy: { createdAt: "asc" } });
  const out: RecordedHit[] = [];
  for (const rule of rules) {
    const def = definitionOf(rule);
    const matched = evaluate(def, r.facts, "rfq", false);
    if (matched === null) continue;
    const action = rule.action === "hold" && !opts.tradeHold ? "flag" : rule.action;
    const hit = await tx.flagHit.create({
      data: {
        ruleId: rule.id,
        targetType: "rfq",
        targetId: r.id,
        action,
        severity: rule.severity,
        reason: rule.name,
        matched,
        details: { matchType: def.matchType, rfqId: r.publicId },
      },
      select: { id: true },
    });
    out.push({ id: hit.id, ruleId: rule.id, action });
  }
  return out;
}

// ---- DTOs ---------------------------------------------------------------------------------------------------------

const hitInclude = {
  product: { select: { publicId: true } },
  supplier: { select: { publicId: true } },
  resolvedBy: { select: { id: true, name: true } },
} as const;

export function flagHitDto(h: HitRow) {
  const targetId =
    h.targetType === "product" ? (h.product?.publicId ?? h.targetId) : h.targetType === "supplier" ? (h.supplier?.publicId ?? h.targetId) : h.targetId;
  return {
    id: h.id,
    ruleId: h.ruleId,
    label: h.reason,
    severity: h.severity,
    action: h.action,
    status: h.status,
    targetType: h.targetType,
    targetId,
    matchedText: h.matched,
    createdAt: h.createdAt.toISOString(),
    resolvedAt: h.resolvedAt ? h.resolvedAt.toISOString() : null,
    resolvedBy: h.resolvedBy ? { id: h.resolvedBy.id, name: h.resolvedBy.name, kind: "staff" as const, role: null } : null,
    resolutionNote: h.resolutionNote,
  };
}

export async function hitsForProduct(tx: DbOrTx, productId: string, openOnly = false) {
  const rows = await tx.flagHit.findMany({
    where: { productId, ...(openOnly ? { status: "open" as const } : {}) },
    include: hitInclude,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  return rows.map(flagHitDto);
}

function ruleDto(r: RuleRow, counts: { hits30d: number; open: number }) {
  const def = definitionOf(r);
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    target: r.target,
    matchType: def.matchType,
    config: def.config,
    severity: r.severity,
    action: r.action,
    enabled: r.enabled,
    hitCount30d: counts.hits30d,
    openHitCount: counts.open,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

async function countsFor(ruleIds: string[]) {
  if (ruleIds.length === 0) return new Map<string, { hits30d: number; open: number }>();
  const since = new Date(now().getTime() - 30 * DAY_MS);
  const [recent, open] = await Promise.all([
    db().flagHit.groupBy({ by: ["ruleId"], where: { ruleId: { in: ruleIds }, createdAt: { gte: since } }, _count: { _all: true } }),
    db().flagHit.groupBy({ by: ["ruleId"], where: { ruleId: { in: ruleIds }, status: "open" }, _count: { _all: true } }),
  ]);
  const m = new Map<string, { hits30d: number; open: number }>();
  for (const id of ruleIds) m.set(id, { hits30d: 0, open: 0 });
  for (const r of recent) if (r.ruleId) m.get(r.ruleId)!.hits30d = r._count._all;
  for (const r of open) if (r.ruleId) m.get(r.ruleId)!.open = r._count._all;
  return m;
}

// ---- FLAG-01..04 --------------------------------------------------------------------------------------------------

export async function listFlagRules(q: { target?: string; enabled?: boolean; cursor?: string; limit: number }) {
  const offset = readOffset(q.cursor);
  const rows = await db().flagRule.findMany({
    where: {
      ...(q.target ? targetWhere(q.target) : {}),
      ...(q.enabled !== undefined ? { enabled: q.enabled } : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: offset,
    take: q.limit + 1,
  });
  const page = rows.slice(0, q.limit);
  const counts = await countsFor(page.map((r) => r.id));
  return {
    items: page.map((r) => apiRule(r, counts.get(r.id)!)),
    nextCursor: rows.length > q.limit ? offsetCursor(offset + q.limit) : null,
  };
}

async function assertActionAllowed(action: string | undefined, target: string) {
  if (action === "warn" && !(await getFlags()).FF_FLAG_RULE_EXTRAS) {
    throw validationFailed([{ path: "action", code: "not_available", message: "Warn sender is not available." }]);
  }
  // CTO D3 / ADR-008 item 8 (reviewer M2 R-4): hold on trade content (inquiry, rfq, message) is refused while
  // FF_TRADE_HOLD is off (BR-ADM-16 proposed, B-70); quotation hold is never available.
  if (action === "hold" && isHoldUnavailable(target, { tradeHold: (await getFlags()).FF_TRADE_HOLD })) {
    throw validationFailed([
      {
        path: "action",
        code: "not_available",
        message: `Hold for review is not available for ${target} rules yet. Use Flag for review.`,
      },
    ]);
  }
}

/** FLAG-01 filter: the API target is the DB `flag_target` value (incl. `inquiry`, migration 20261130000100). */
function targetWhere(target: string): Prisma.FlagRuleWhereInput {
  return { target: target as RuleRow["target"] };
}

export async function createFlagRule(ctx: SessionContext, input: z.infer<typeof flagRuleCreateSchema>, meta: RequestMeta) {
  await assertActionAllowed(input.action, input.target);
  const def: RuleDefinition = { matchType: input.matchType, config: input.config };
  assertRuleDefinition(input.target, def);
  const row = await db().$transaction(async (tx) => {
    const r = await tx.flagRule.create({
      data: {
        name: input.name,
        description: input.description ?? null,
        target: input.target as RuleRow["target"],
        conditions: def as unknown as Prisma.InputJsonValue,
        action: input.action,
        severity: input.severity,
        enabled: input.enabled ?? true,
        createdById: ctx.user.id,
      },
    });
    await audit(tx, {
      actor: actorOf(ctx),
      action: "flag_rule.created",
      entityType: "FlagRule",
      entityId: r.id,
      entityPublicId: r.publicId,
      after: { name: r.name, target: input.target, ...def, severity: r.severity, action: r.action, enabled: r.enabled },
      meta,
    });
    return r;
  });
  return apiRule(row, { hits30d: 0, open: 0 });
}

function apiRule(r: RuleRow, counts: { hits30d: number; open: number }) {
  return ruleDto(r, counts);
}

export async function updateFlagRule(
  ctx: SessionContext,
  ruleId: string,
  input: z.infer<typeof flagRuleUpdateSchema>,
  meta: RequestMeta,
) {
  const row = await db().$transaction(async (tx) => {
    const r = await tx.flagRule.findUnique({ where: { id: ruleId } });
    if (!r) throw notFound("Flag rule");
    await assertActionAllowed(input.action, r.target);
    const before = definitionOf(r);
    const apiTarget = r.target;
    const def: RuleDefinition = { matchType: before.matchType, config: input.config ?? before.config };
    if (input.config) assertRuleDefinition(apiTarget, def);
    const data: Prisma.FlagRuleUpdateInput = { version: { increment: 1 } };
    if (input.name !== undefined) data.name = input.name;
    if (input.description !== undefined) data.description = input.description;
    if (input.config !== undefined) data.conditions = def as unknown as Prisma.InputJsonValue;
    if (input.severity !== undefined) data.severity = input.severity;
    if (input.action !== undefined) data.action = input.action;
    if (input.enabled !== undefined) data.enabled = input.enabled;
    const u = await tx.flagRule.update({ where: { id: r.id }, data });
    await audit(tx, {
      actor: actorOf(ctx),
      action: "flag_rule.updated",
      entityType: "FlagRule",
      entityId: r.id,
      entityPublicId: r.publicId,
      before: { name: r.name, config: before.config, severity: r.severity, action: r.action, enabled: r.enabled },
      after: { name: u.name, config: def.config, severity: u.severity, action: u.action, enabled: u.enabled },
      meta,
    });
    return u;
  });
  const counts = await countsFor([row.id]);
  return apiRule(row, counts.get(row.id)!);
}

export async function deleteFlagRule(ctx: SessionContext, ruleId: string, meta: RequestMeta): Promise<void> {
  await db().$transaction(async (tx) => {
    const r = await tx.flagRule.findUnique({ where: { id: ruleId } });
    if (!r) throw notFound("Flag rule");
    // Hits are kept (rule_id → NULL by the FK); their label and severity were copied at hit time.
    await tx.flagRule.delete({ where: { id: r.id } });
    await audit(tx, {
      actor: actorOf(ctx),
      action: "flag_rule.deleted",
      entityType: "FlagRule",
      entityId: r.id,
      entityPublicId: r.publicId,
      before: { name: r.name, target: r.target, ...definitionOf(r), severity: r.severity, action: r.action, enabled: r.enabled },
      meta,
    });
  });
}

// ---- FLAG-05 dry run (FF_FLAG_RULE_EXTRAS) -------------------------------------------------------------------------

/** Recent products as evaluable facts (supplied by the products service, which owns the field mapping). */
export type RecentProductFacts = (since: Date) => Promise<{ publicId: string; name: string; supplierId: string; facts: Record<string, unknown> }[]>;

export async function dryRunFlagRule(input: z.infer<typeof flagRuleDryRunSchema>, recentProducts: RecentProductFacts) {
  const def: RuleDefinition = { matchType: input.matchType, config: input.config };
  assertRuleDefinition(input.target, def);
  if (input.ruleId && !(await db().flagRule.findUnique({ where: { id: input.ruleId }, select: { id: true } }))) {
    throw notFound("Flag rule");
  }
  const result = { windowDays: 30 as const, matchCount: 0, samples: [] as { targetType: string; targetId: string; label: string; matchedText: string | null }[] };
  if (!M1_TARGETS.has(input.target)) return result;
  const since = new Date(now().getTime() - 30 * DAY_MS);
  const expiredSuppliers = new Set(
    def.matchType === "document_expired"
      ? (
          await db().document.findMany({
            where: { ownerType: "supplier_company", status: "expired", deletedAt: null },
            select: { ownerId: true },
            distinct: ["ownerId"],
          })
        ).map((d) => d.ownerId)
      : [],
  );
  const push = (targetType: string, targetId: string, label: string, matched: string | null) => {
    if (matched === null) return;
    result.matchCount += 1;
    if (result.samples.length < 20) result.samples.push({ targetType, targetId, label, matchedText: matched });
  };
  if (input.target === "product") {
    for (const r of await recentProducts(since)) {
      push("product", r.publicId, r.name, evaluate(def, r.facts, "product", expiredSuppliers.has(r.supplierId)));
    }
  } else {
    const rows = await db().supplierCompany.findMany({
      where: { deletedAt: null, updatedAt: { gte: since } },
      orderBy: { updatedAt: "desc" },
      take: 5000,
    });
    for (const s of rows) {
      const facts: Record<string, unknown> = {
        legalName: s.legalName,
        brandName: s.brandName,
        about: richTextPlain(s.about),
        website: s.website,
        establishedYear: s.establishedYear,
        factoryAreaSqft: s.factoryAreaSqft,
        monthlyCapacity: s.monthlyCapacity,
        productionLines: s.productionLines,
        logoUrl: s.logoUrl,
        certifications: s.certifications,
      };
      push("supplier", s.publicId, s.brandName ?? s.legalName, evaluate(def, facts, "supplier", expiredSuppliers.has(s.id)));
    }
  }
  return result;
}


// ---- FLAG-06 ------------------------------------------------------------------------------------------------------

export async function resolveFlagHit(
  ctx: SessionContext,
  hitId: string,
  input: z.infer<typeof flagHitResolveSchema>,
  meta: RequestMeta,
) {
  return db().$transaction(async (tx) => {
    const h = await tx.flagHit.findUnique({ where: { id: hitId }, include: hitInclude });
    if (!h) throw notFound("Flag hit");
    const key = h.targetType === "supplier" ? "admin.verification.review" : "admin.moderation.decide";
    if (!can(ctx.principal, key)) throw forbidden("missing_permission");
    const to = input.resolution;
    await transition(tx, {
      entity: "flag_hit",
      entityId: h.id,
      entityPublicId: h.product?.publicId ?? h.supplier?.publicId ?? null,
      from: h.status,
      to,
      action: to === "dismissed" ? "dismiss" : "action",
      actor: actorOf(ctx),
      after: { note: input.note },
      metadata: { ruleId: h.ruleId, targetType: h.targetType, targetId: h.targetId },
      meta,
    });
    const r = await tx.flagHit.updateMany({
      where: { id: h.id, status: "open" },
      data: { status: to, resolvedAt: now(), resolvedById: ctx.user.id, resolutionNote: input.note },
    });
    // Lost a race with another resolver: the transition check above saw `open`, the row no longer is.
    if (r.count !== 1) {
      const cur = await tx.flagHit.findUniqueOrThrow({ where: { id: h.id }, select: { status: true } });
      await transition(tx, { entity: "flag_hit", entityId: h.id, from: cur.status, to, action: to === "dismissed" ? "dismiss" : "action", actor: actorOf(ctx) });
    }
    return flagHitDto(await tx.flagHit.findUniqueOrThrow({ where: { id: h.id }, include: hitInclude }));
  });
}
