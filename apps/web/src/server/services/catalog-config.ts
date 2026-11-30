// CFG-01 (public runtime config) and CAT-01 (public category tree), both read from the database.
import {
  CURRENCIES,
  DEFAULT_CURRENCY,
  STAFF_IDLE_TIMEOUT_SECONDS,
  uploadLimits,
  type FlagKey,
} from "@tenzen/shared";
import { getEnv } from "@/env";
import { getAuthPolicy } from "../auth";
import { now } from "../clock";
import { db } from "../db";

function publicAppEnv(): "local" | "test" | "preview" | "staging" | "production" {
  const env = getEnv().APP_ENV;
  if (env === "development") return "local";
  if (env === "staging" && process.env.VERCEL_ENV === "preview") return "preview";
  return env;
}

async function setting<T>(key: string): Promise<T | null> {
  const row = await db().systemSetting.findUnique({ where: { key }, select: { value: true } });
  return (row?.value as T | undefined) ?? null;
}

export async function publicConfig(flags: Record<FlagKey, boolean>) {
  const [maintenance, localization, fx, policy] = await Promise.all([
    setting<{ enabled?: boolean; message?: string | null; until?: string | null }>("system.maintenance"),
    setting<{ defaultCurrency?: string; supportedCurrencies?: string[] }>("localization"),
    db().$queryRaw<{ base: string; quote: string; rate: string; effective_at: Date }[]>`
      SELECT DISTINCT ON (base, quote) base, quote, rate::text AS rate, effective_at
      FROM fx_rates WHERE effective_at <= ${now()} ORDER BY base, quote, effective_at DESC`,
    getAuthPolicy(),
  ]);
  const currencies = (localization?.supportedCurrencies ?? [...CURRENCIES]).filter((c) =>
    (CURRENCIES as readonly string[]).includes(c),
  );
  const defaultCurrency =
    localization?.defaultCurrency && currencies.includes(localization.defaultCurrency)
      ? localization.defaultCurrency
      : DEFAULT_CURRENCY;
  return {
    appEnv: publicAppEnv(),
    maintenance: {
      enabled: maintenance?.enabled === true,
      message: maintenance?.message ?? null,
      until: maintenance?.until ?? null,
    },
    languages: ["en"], // D-04
    currencies,
    defaultCurrency,
    uploadLimits: uploadLimits(flags),
    features: flags,
    staffIdleTimeoutSeconds: STAFF_IDLE_TIMEOUT_SECONDS,
    // Additive fields (clients ignore unknown fields): D-07 display FX rates and the active password rule.
    fxRates: fx.map((r) => ({
      base: r.base.trim(),
      quote: r.quote.trim(),
      rate: r.rate,
      effectiveAt: r.effective_at.toISOString(),
    })),
    auth: {
      passwordMinLength: policy.passwordMinLength,
      // Email verification code lifetime (WF-132); 5 with the library default, 15 while FF_AUTH_POLICY is on (B-24).
      otpExpiryMinutes: Math.round(policy.otpExpiresInSeconds / 60),
    },
  };
}

interface CategoryNode {
  id: string;
  slug: string;
  name: string;
  icon: string | null;
  imageUrl: string | null;
  productCount: number;
  children: CategoryNode[];
}

/** Public file route (UPL-09) for a category image; it serves the file only while the category is active and public. */
const categoryImageUrl = (uploadId: string | null) => (uploadId ? `/api/v1/files/${uploadId}` : null);

/** Visible + active categories; productCount = approved products of active suppliers in the subtree. */
export async function categoryTree(depth: number): Promise<CategoryNode[]> {
  const [cats, counts] = await Promise.all([
    db().category.findMany({
      where: { status: "active", visibility: "public" },
      select: { id: true, slug: true, name: true, icon: true, imageUploadId: true, parentId: true, position: true },
      orderBy: [{ position: "asc" }, { name: "asc" }],
    }),
    db().$queryRaw<{ category_id: string; n: bigint }[]>`
      SELECT p.category_id, count(*) AS n
      FROM products p JOIN supplier_companies s ON s.id = p.supplier_id
      WHERE p.status = 'approved' AND p.deleted_at IS NULL AND s.status = 'active' AND s.deleted_at IS NULL
      GROUP BY p.category_id`,
  ]);
  const own = new Map(counts.map((c) => [c.category_id, Number(c.n)]));
  const visible = new Set(cats.map((c) => c.id));
  const byParent = new Map<string | null, typeof cats>();
  for (const c of cats) {
    // A child of a hidden/inactive parent is hidden too.
    const parent = c.parentId && visible.has(c.parentId) ? c.parentId : c.parentId ? "__orphan__" : null;
    if (!byParent.has(parent)) byParent.set(parent, []);
    byParent.get(parent)!.push(c);
  }
  const build = (parentId: string | null, level: number): CategoryNode[] =>
    (byParent.get(parentId) ?? []).map((c) => {
      const all = buildAll(c.id);
      return {
        id: c.id,
        slug: c.slug,
        name: c.name,
        icon: c.icon,
        imageUrl: categoryImageUrl(c.imageUploadId),
        productCount: (own.get(c.id) ?? 0) + all,
        children: level < depth ? build(c.id, level + 1) : [],
      };
    });
  const buildAll = (id: string): number =>
    (byParent.get(id) ?? []).reduce((sum, c) => sum + (own.get(c.id) ?? 0) + buildAll(c.id), 0);
  return build(null, 1);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * CAT-02: one visible, active category by id or slug, with its breadcrumb, attribute definitions and visible
 * children. Hidden or archived categories (or a category under a hidden/archived parent) are 404 for the public.
 */
export async function categoryDetail(key: string) {
  const where = UUID_RE.test(key) ? { id: key.toLowerCase() } : { slug: key.toLowerCase() };
  const cat = await db().category.findFirst({
    where: { ...where, status: "active", visibility: "public" },
    include: { attributes: { orderBy: [{ position: "asc" }, { name: "asc" }] } },
  });
  if (!cat) return null;
  // Breadcrumb from the root; any hidden or archived ancestor hides the category (CAT-01 rule).
  const path: { id: string; slug: string; name: string }[] = [];
  let parentId = cat.parentId;
  for (let guard = 0; parentId && guard < 20; guard++) {
    const p = await db().category.findUnique({
      where: { id: parentId },
      select: { id: true, slug: true, name: true, parentId: true, status: true, visibility: true },
    });
    if (!p || p.status !== "active" || p.visibility !== "public") return null;
    path.unshift({ id: p.id, slug: p.slug, name: p.name });
    parentId = p.parentId;
  }
  path.push({ id: cat.id, slug: cat.slug, name: cat.name });
  const tree = await categoryTree(20);
  const find = (nodes: CategoryNode[]): CategoryNode | null => {
    for (const n of nodes) {
      if (n.id === cat.id) return n;
      const hit = find(n.children);
      if (hit) return hit;
    }
    return null;
  };
  const node = find(tree);
  const strip = (n: CategoryNode): CategoryNode => ({ ...n, children: [] });
  return {
    id: cat.id,
    slug: cat.slug,
    name: cat.name,
    description: cat.description,
    icon: cat.icon,
    imageUrl: categoryImageUrl(cat.imageUploadId),
    hsHint: cat.hsHint,
    path,
    attributes: cat.attributes.map((a) => ({
      id: a.id,
      key: a.key,
      name: a.name,
      type: a.type,
      options: a.options,
      unit: a.unit,
      required: a.required,
      filterable: a.filterable,
      showOnCard: a.showOnCard,
      position: a.position,
    })),
    children: (node?.children ?? []).map(strip),
    productCount: node?.productCount ?? 0,
  };
}
