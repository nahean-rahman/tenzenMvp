// Saved searches and filter sets SAVE-04..07 (WF-013, D-10; BR-DISC-17 proposed, B-62; served only while
// FF_SAVED_SEARCHES is on, the routes answer 404 otherwise).
// - Ownership SELF (BR-DISC-02): saved_search.user_id = caller; another user's id or a deleted one is 404.
// - Permission `account.saved.manage` (buyer owner / manager / viewer; supplier-only and staff 403) is checked by the
//   route wrapper.
// - The stored `query` must replay as CATL-02 (`type: products`) or CATL-05 (`type: suppliers`) parameters: it is
//   checked with the same shared query schemas those operations use, plus the flag-dependent values they reject
//   (`exporter` / the four stored supplier types per FF_SUPPLIER_TYPE_BUCKETS, response-rate filter and sort only with
//   FF_SUPPLIER_METRICS) and the category (must be public, BR-DISC-05). page, pageSize and facets are never stored.
// - A `filter_set` carries no `q`; alerts only for `kind = search` and `type = products` (CRON-09 counts products).
// - Every write is audited (BR-GEN-07; the proposed exemption BR-GEN-23 / B-65 is not approved).
import type { DbOrTx, Prisma } from "@tenzen/db";
import {
  SAVED_SEARCH_LIMITS,
  catalogProductsQuerySchema,
  catalogSuppliersQuerySchema,
  searchQuerySchema,
  type FlagKey,
  type SavedSearchCreateInput,
  type SavedSearchUpdateInput,
  type SearchQueryInput,
} from "@tenzen/shared";
import { actorOf, audit, type RequestMeta } from "../audit";
import { loadVisibility, publicCategoryWhere } from "../catalog/visibility";
import { now } from "../clock";
import { db } from "../db";
import { getFlags } from "../flags";
import { ApiError, notFound, validationFailed, type ValidationIssue } from "../http/errors";
import type { SessionContext } from "../session";
import { decodeCursor, encodeCursor } from "./uploads";

type SavedSearchRow = Prisma.SavedSearchGetPayload<object>;
type Flags = Record<FlagKey, boolean>;

const ENTITY = "SavedSearch";

/** Keys each stored query type may carry (the CATL-02 / CATL-05 parameter names minus page, pageSize, facets). */
const PRODUCT_KEYS = new Set([
  "type", "q", "category", "verification", "supplierType", "division", "district", "area", "supplierCountry",
  "moqMin", "moqMax", "priceMin", "priceMax", "currency", "availability", "exportMarkets", "certifications",
  "leadTimeMax", "incoterms", "sort",
]);
const SUPPLIER_KEYS = new Set([
  "type", "q", "category", "verification", "supplierType", "division", "district", "area", "exportMarkets",
  "certifications", "yearsInBusiness", "employeeRange", "responseRateMin", "sort",
]);
const STORED_SUPPLIER_TYPES = new Set(["manufacturer", "trader", "manufacturer_exporter", "buying_house"]);
const BUCKET_SUPPLIER_TYPES = new Set(["manufacturer", "trader", "exporter"]);

/** The stored query as CATL-02 / CATL-05 query-string values (what `searchParamsObject` would hand the schema). */
export function asQueryParams(q: SearchQueryInput): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [k, v] of Object.entries(q)) {
    if (k === "type" || v === undefined) continue;
    out[k] = Array.isArray(v) ? v.map(String) : String(v);
  }
  return out;
}

/**
 * Checks a stored query against the CATL-02 / CATL-05 rules (BR-DISC-17: a saved query always replays) and the
 * saved-search kind. Returns the issues (paths prefixed with `query.`); an empty list means valid.
 */
export async function storedQueryIssues(
  query: SearchQueryInput,
  kind: "search" | "filter_set",
  flags: Flags,
): Promise<ValidationIssue[]> {
  const issues: ValidationIssue[] = [];
  const products = query.type === "products";
  const allowed = products ? PRODUCT_KEYS : SUPPLIER_KEYS;
  for (const k of Object.keys(query)) {
    if (!allowed.has(k)) {
      issues.push({ path: `query.${k}`, code: "not_allowed", message: `Not a ${query.type} search filter.` });
    }
  }
  const schema = products ? catalogProductsQuerySchema : catalogSuppliersQuerySchema;
  const parsed = schema.safeParse(asQueryParams(query));
  if (!parsed.success) {
    for (const i of parsed.error.issues) {
      issues.push({ path: ["query", ...i.path.map(String)].join("."), code: i.code, message: i.message });
    }
  }
  if (kind === "filter_set" && query.q !== undefined) {
    issues.push({ path: "query.q", code: "not_allowed", message: "A filter set has no search words." });
  }
  const types = query.supplierType ?? [];
  const typeSet = flags.FF_SUPPLIER_TYPE_BUCKETS ? BUCKET_SUPPLIER_TYPES : STORED_SUPPLIER_TYPES;
  types.forEach((t, i) => {
    if (!typeSet.has(t)) {
      issues.push({ path: `query.supplierType.${i}`, code: "invalid_value", message: "This supplier type is not available." });
    }
  });
  if (!flags.FF_SUPPLIER_METRICS) {
    if (query.responseRateMin !== undefined) {
      issues.push({ path: "query.responseRateMin", code: "flag_off", message: "Response-rate filtering is not available." });
    }
    if (query.sort === "response_rate_desc") {
      issues.push({ path: "query.sort", code: "flag_off", message: "Sorting by response rate is not available." });
    }
  }
  if (query.moqMin !== undefined && query.moqMax !== undefined && query.moqMin > query.moqMax) {
    issues.push({ path: "query.moqMax", code: "invalid_range", message: "Maximum MOQ must be at least the minimum." });
  }
  if (query.priceMin !== undefined && query.priceMax !== undefined && query.priceMin > query.priceMax) {
    issues.push({ path: "query.priceMax", code: "invalid_range", message: "Maximum price must be at least the minimum." });
  }
  if (query.category !== undefined && !(await categoryIsPublic(query.category))) {
    issues.push({ path: "query.category", code: "unknown_category", message: "Choose a category from the list." });
  }
  return issues;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** CATL-02 `category`: a UUID or slug of a public category (BR-DISC-05 / BR-CAT-06). */
async function categoryIsPublic(ref: string): Promise<boolean> {
  const ctx = await loadVisibility();
  const where = UUID_RE.test(ref) ? { id: ref.toLowerCase() } : { slug: ref };
  const hit = await db().category.findFirst({ where: { AND: [where, publicCategoryWhere(ctx)] }, select: { id: true } });
  return hit !== null;
}

/**
 * The stored JSON as a SearchQuery. Rows written before the `type` field existed (seed) are product searches; a
 * stored value that no longer parses is returned with its type only, so the list still renders.
 */
export function storedQueryOf(raw: Prisma.JsonValue): SearchQueryInput {
  const obj = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const withType = { type: "products", ...obj };
  const parsed = searchQuerySchema.safeParse(withType);
  if (parsed.success) return parsed.data;
  return { type: withType.type === "suppliers" ? "suppliers" : "products" };
}

export function savedSearchDto(s: SavedSearchRow) {
  return {
    id: s.id,
    name: s.name,
    kind: s.kind,
    query: storedQueryOf(s.query),
    alertsEnabled: s.alertsEnabled,
    newMatchCount: s.newMatchCount,
    lastRunAt: s.lastRunAt?.toISOString() ?? null,
    lastSeenAt: s.lastSeenAt?.toISOString() ?? null,
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
  };
}

function alertsIssue(kind: string, query: SearchQueryInput, alertsEnabled: boolean): ValidationIssue[] {
  if (!alertsEnabled || (kind === "search" && query.type === "products")) return [];
  return [
    {
      path: "alertsEnabled",
      code: "not_allowed",
      message: "Alerts are available for product searches only.",
    },
  ];
}

async function ownSearch(ctx: SessionContext, id: string): Promise<SavedSearchRow> {
  const row = await db().savedSearch.findFirst({ where: { id, userId: ctx.user.id, deletedAt: null } });
  if (!row) throw notFound("Saved search");
  return row;
}

// ---- SAVE-04 ----------------------------------------------------------------------------------------------------------

export async function listSavedSearches(
  ctx: SessionContext,
  q: { kind?: "search" | "filter_set"; cursor?: string; limit: number },
) {
  const after = decodeCursor(q.cursor);
  const rows = await db().savedSearch.findMany({
    where: {
      userId: ctx.user.id,
      deletedAt: null,
      ...(q.kind ? { kind: q.kind } : {}),
      ...(after
        ? {
            OR: [
              { createdAt: { lt: after.createdAt } },
              { createdAt: after.createdAt, id: { lt: after.id } },
            ],
          }
        : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: q.limit + 1,
  });
  const page = rows.slice(0, q.limit);
  const last = page.at(-1);
  return {
    items: page.map(savedSearchDto),
    nextCursor: rows.length > q.limit && last ? encodeCursor(last.createdAt, last.id) : null,
  };
}

// ---- B-67 (a) limits ------------------------------------------------------------------------------------------------

/**
 * B-67 (a), approved D-31: at most 25 saved searches per user, 10 of them with alerts. Runs inside the write transaction
 * after a per-user advisory lock, so parallel requests cannot pass the cap together. 429 RATE_LIMITED with a reason;
 * no Retry-After, because the cap frees up only when the user deletes a search or turns its alerts off.
 */
async function assertSavedSearchLimits(tx: DbOrTx, userId: string, adding: { search: boolean; alert: boolean }) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`saved-search:${userId}`}))`;
  const where = { userId, deletedAt: null };
  if (adding.search && (await tx.savedSearch.count({ where })) >= SAVED_SEARCH_LIMITS.total) {
    throw new ApiError("RATE_LIMITED", `You can keep up to ${SAVED_SEARCH_LIMITS.total} saved searches. Delete one to save a new search.`, {
      reason: "saved_search_limit",
      limit: SAVED_SEARCH_LIMITS.total,
    });
  }
  if (adding.alert && (await tx.savedSearch.count({ where: { ...where, alertsEnabled: true } })) >= SAVED_SEARCH_LIMITS.withAlerts) {
    throw new ApiError(
      "RATE_LIMITED",
      `Alerts can be on for up to ${SAVED_SEARCH_LIMITS.withAlerts} saved searches. Turn alerts off on another search first.`,
      { reason: "saved_search_alert_limit", limit: SAVED_SEARCH_LIMITS.withAlerts },
    );
  }
}

// ---- SAVE-05 ----------------------------------------------------------------------------------------------------------

export async function createSavedSearch(ctx: SessionContext, input: SavedSearchCreateInput, meta: RequestMeta) {
  const flags = await getFlags();
  const issues = [
    ...(await storedQueryIssues(input.query, input.kind, flags)),
    ...alertsIssue(input.kind, input.query, input.alertsEnabled),
  ];
  if (issues.length) throw validationFailed(issues);
  const row = await db().$transaction(async (tx) => {
    await assertSavedSearchLimits(tx, ctx.user.id, { search: true, alert: input.alertsEnabled === true });
    const created = await tx.savedSearch.create({
      data: {
        userId: ctx.user.id,
        name: input.name,
        kind: input.kind,
        query: input.query as Prisma.InputJsonValue,
        alertsEnabled: input.alertsEnabled,
      },
    });
    await audit(tx, {
      actor: actorOf(ctx, "buyer"),
      action: "saved_search.created",
      entityType: ENTITY,
      entityId: created.id,
      after: { name: created.name, kind: created.kind, query: input.query, alertsEnabled: created.alertsEnabled },
      meta,
    });
    return created;
  });
  return savedSearchDto(row);
}

// ---- SAVE-06 ----------------------------------------------------------------------------------------------------------

export async function updateSavedSearch(
  ctx: SessionContext,
  id: string,
  input: SavedSearchUpdateInput,
  meta: RequestMeta,
) {
  const current = await ownSearch(ctx, id);
  const flags = await getFlags();
  const query = input.query ?? storedQueryOf(current.query);
  const alertsEnabled = input.alertsEnabled ?? current.alertsEnabled;
  const issues = [
    ...(input.query ? await storedQueryIssues(input.query, current.kind, flags) : []),
    ...(input.query !== undefined || input.alertsEnabled !== undefined
      ? alertsIssue(current.kind, query, alertsEnabled)
      : []),
  ];
  if (issues.length) throw validationFailed(issues);

  const data: Prisma.SavedSearchUpdateManyMutationInput = {};
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  if (input.name !== undefined) {
    data.name = input.name;
    before.name = current.name;
    after.name = input.name;
  }
  if (input.query !== undefined) {
    data.query = input.query as Prisma.InputJsonValue;
    before.query = current.query;
    after.query = input.query;
  }
  if (input.alertsEnabled !== undefined) {
    data.alertsEnabled = input.alertsEnabled;
    before.alertsEnabled = current.alertsEnabled;
    after.alertsEnabled = input.alertsEnabled;
  }
  if (input.markSeen) {
    const at = now();
    data.lastSeenAt = at;
    data.newMatchCount = 0;
    before.lastSeenAt = current.lastSeenAt?.toISOString() ?? null;
    before.newMatchCount = current.newMatchCount;
    after.lastSeenAt = at.toISOString();
    after.newMatchCount = 0;
  }

  const row = await db().$transaction(async (tx) => {
    if (input.alertsEnabled === true && !current.alertsEnabled) {
      await assertSavedSearchLimits(tx, ctx.user.id, { search: false, alert: true });
    }
    const r = await tx.savedSearch.updateMany({ where: { id, userId: ctx.user.id, deletedAt: null }, data });
    if (r.count !== 1) throw notFound("Saved search");
    await audit(tx, {
      actor: actorOf(ctx, "buyer"),
      action: "saved_search.updated",
      entityType: ENTITY,
      entityId: id,
      before,
      after,
      meta,
    });
    return tx.savedSearch.findUniqueOrThrow({ where: { id } });
  });
  return savedSearchDto(row);
}

// ---- SAVE-07 ----------------------------------------------------------------------------------------------------------

export async function deleteSavedSearch(ctx: SessionContext, id: string, meta: RequestMeta): Promise<void> {
  const current = await ownSearch(ctx, id);
  await db().$transaction(async (tx) => {
    const r = await tx.savedSearch.updateMany({
      where: { id, userId: ctx.user.id, deletedAt: null },
      data: { deletedAt: now() },
    });
    if (r.count !== 1) throw notFound("Saved search");
    await audit(tx, {
      actor: actorOf(ctx, "buyer"),
      action: "saved_search.deleted",
      entityType: ENTITY,
      entityId: id,
      before: { name: current.name, kind: current.kind, alertsEnabled: current.alertsEnabled },
      meta,
    });
  });
}
