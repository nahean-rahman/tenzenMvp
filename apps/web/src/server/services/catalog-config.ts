// CFG-01 (public runtime config), CAT-01 (public category tree) and CAT-02 (one category), read from the database.
import {
  CURRENCIES,
  DEFAULT_CURRENCY,
  STAFF_IDLE_TIMEOUT_SECONDS,
  uploadLimits,
  type FlagKey,
} from "@tenzen/shared";
import { getEnv } from "@/env";
import { getAuthPolicy } from "../auth";
import { loadVisibility } from "../catalog/visibility";
import { now } from "../clock";
import { db } from "../db";
import { categoryImageUrl, categoryNode, findPublicCategory, loadPublicCategoryTree } from "./catalog/categories";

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
      // BR-AUTH-12 (FF_AUTH_POLICY): new passwords must differ from the e-mail and show a strength meter.
      passwordNotEmail: policy.passwordNotEmail,
      passwordStrengthMeter: policy.strengthMeter,
    },
  };
}

/**
 * CAT-01: visible + active categories (a hidden or archived parent hides its subtree, BR-CAT-06 off-behaviour);
 * productCount counts the subtree's products that pass the BR-DISC-05 predicate (ADR-006 §9; the visibility module,
 * never a copy of the rule).
 */
export async function categoryTree(depth: number) {
  const tree = await loadPublicCategoryTree(await loadVisibility());
  return tree.roots.map((c) => categoryNode(c, depth));
}

/**
 * CAT-02: one visible, active category by id or slug, with its breadcrumb, attribute definitions and visible
 * children. Hidden or archived categories (or a category under a hidden/archived parent) are 404 for the public.
 * `productCount` (here and on each child) counts BR-DISC-05 public products of the subtree (the CATL-02 facet roll-up).
 */
export async function categoryDetail(key: string) {
  const tree = await loadPublicCategoryTree(await loadVisibility());
  const node = findPublicCategory(tree, key);
  if (!node) return null;
  const cat = await db().category.findUnique({
    where: { id: node.id },
    include: { attributes: { orderBy: [{ position: "asc" }, { name: "asc" }] } },
  });
  if (!cat) return null;
  return {
    id: cat.id,
    slug: cat.slug,
    name: cat.name,
    description: cat.description,
    icon: cat.icon,
    imageUrl: categoryImageUrl(cat.imageUploadId),
    hsHint: cat.hsHint,
    path: node.path,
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
    children: node.children.map((ch) => categoryNode(ch, 1)),
    productCount: node.count,
  };
}
