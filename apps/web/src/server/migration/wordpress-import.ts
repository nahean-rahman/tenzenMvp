// One-time import of the legacy tenzen.shop (WordPress + WooCommerce + Dokan) catalogue into this app's model
// (founder request, 20 Dec 2026: "bring the existing suppliers and products from the WordPress site but in this new
// website's structure"). The export JSON is produced read-only on the WordPress host (wp eval-file, no writes) and is
// NOT committed: it holds real contact data. Run from apps/web with the target environment loaded:
//   pnpm exec tsx src/server/migration/wordpress-import-cli.ts <export.json> [--dry-run]
//
// Founder decisions (20 Dec 2026): imported sellers are marked Verified (they already sold on tenzen.shop; recorded as
// an approved verification case + audit rows with source "wordpress-import"); each seller's owner gets a user with the
// WordPress e-mail and NO password and NO e-mail is sent (they use "Forgot password" when invited); WordPress passwords
// and bank details are never exported or imported. Missing pictures come from Pexels (PEXELS_API_KEY), labelled as
// sample images.
//
// Idempotent: every id is derived from the WordPress id (uuid v5-style), rows that exist are left alone, so a re-run
// only adds what is missing. Nothing is deleted or overwritten.
import { createHash } from "node:crypto";
import sharp from "sharp";
import { writeAudit, type Prisma } from "@tenzen/db";
import { sanitizeRichText } from "@tenzen/shared";
import { db } from "../db";
import { selectStorage, type StorageDriver } from "../storage";
import { generateRenditions } from "../images/renditions";
import { reencodeImage } from "../images/reencode";

export const IMPORT_SOURCE = "wordpress-import";

// ---- export shape ------------------------------------------------------------------------------------------------

export interface WpCategory {
  id: number;
  name: string;
  slug: string;
  parent: number;
}
export interface WpSeller {
  id: number;
  email: string;
  display_name: string;
  first_name?: string;
  last_name?: string;
  registered: string;
  enable_selling: string;
  store_name: string | null;
  phone: string | null;
  address: { street_1?: string; street_2?: string; city?: string; zip?: string; country?: string } | null;
  banner: string | null;
  logo: string | null;
}
export interface WpProduct {
  id: number;
  author: number;
  name: string;
  slug: string;
  type: string;
  sku: string;
  price: string;
  regular_price: string;
  description: string;
  short_description: string;
  categories: number[];
  tags: string[];
  images: (string | false)[];
  attributes: { name: string; options: string[] }[];
  variations: { price: string }[];
  stock_status: string;
  date: string | null;
}
export interface WpExport {
  categories: WpCategory[];
  sellers: WpSeller[];
  products: WpProduct[];
  currency: string;
}

// ---- deterministic ids -------------------------------------------------------------------------------------------

/** RFC 4122 v5-shaped id from a name, so re-runs address the same rows. */
export function stableId(name: string): string {
  const h = createHash("sha1").update(`tenzen:${IMPORT_SOURCE}:${name}`).digest();
  h[6] = (h[6]! & 0x0f) | 0x50;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
}

export function slugify(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");
}

/** Appends `-suffix` while keeping the slug within 80 characters (the suffix always survives). */
export function withSuffix(slug: string, suffix: string): string {
  return `${slug.slice(0, 79 - suffix.length).replace(/-+$/g, "")}-${suffix}`;
}

const titleCase = (s: string) =>
  s
    .trim()
    .replace(/[,\s]+$/g, "")
    .toLowerCase()
    .replace(/(^|[\s-])\p{L}/gu, (m) => m.toUpperCase());

// ---- selection rules ---------------------------------------------------------------------------------------------

/**
 * Sellers worth importing: those with published products, or with selling enabled in Dokan. Accounts with neither
 * (random-string names, foreign sign-ups, "Hi", a marketplace brand name) are spam or abandoned tests and are skipped.
 */
export function selectSellers(exp: WpExport): WpSeller[] {
  const withProducts = new Set(exp.products.map((p) => p.author));
  return exp.sellers.filter((s) => (withProducts.has(s.id) || s.enable_selling === "yes") && (s.store_name ?? "").trim().length > 1);
}

/** Products owned by an imported seller; Dokan's internal "Reverse Withdrawal Payment" item and admin-owned items are skipped. */
export function selectProducts(exp: WpExport, sellers: readonly WpSeller[]): WpProduct[] {
  const ids = new Set(sellers.map((s) => s.id));
  return exp.products.filter((p) => ids.has(p.author) && !/reverse withdrawal/i.test(p.name));
}

// WordPress product_cat slug -> this app's category slug. Categories marked `create` do not exist yet and are added
// under the given parent.
export const CATEGORY_MAP: Record<string, { slug: string; create?: { name: string; parent: string } }> = {
  "t-shirts": { slug: "t-shirts" },
  "polo-shirts": { slug: "polo-shirts" },
  "hoodies-sweatshirts": { slug: "hoodies-sweatshirts" },
  "sweaters-cardigans": { slug: "knitwear" },
  "pants-denim": { slug: "denim" },
  "kids-wear": { slug: "kids-wear", create: { name: "Kids Wear", parent: "garments-textiles" } },
  "traditional-wear": { slug: "traditional-wear", create: { name: "Traditional Wear", parent: "garments-textiles" } },
  rmg: { slug: "garments-textiles" },
  "terry-towel": { slug: "towels" },
  "handmade-crafts": { slug: "handicrafts" },
  jute: { slug: "jute-products" },
  leather: { slug: "leather-goods" },
  "dried-fish": { slug: "dried-fish", create: { name: "Dried Fish", parent: "seafood-processed-food" } },
};

/** The most specific mapped category of a product (a child before its parent), or null. */
export function mapCategory(p: WpProduct, cats: readonly WpCategory[]): string | null {
  const byId = new Map(cats.map((c) => [c.id, c]));
  const mine = p.categories.map((id) => byId.get(id)).filter((c): c is WpCategory => !!c);
  mine.sort((a, b) => Number(b.parent !== 0) - Number(a.parent !== 0));
  for (const c of mine) {
    const m = CATEGORY_MAP[c.slug] ?? CATEGORY_MAP[slugify(c.name)];
    if (m) return m.slug;
  }
  return null;
}

/** Minor units from a WooCommerce decimal string (BDT has 2 decimals). */
export function toMinor(v: string | null | undefined): bigint | null {
  if (!v || !/^\d+(\.\d+)?$/.test(v.trim())) return null;
  const n = Math.round(Number(v) * 100);
  return n > 0 ? BigInt(n) : null;
}

export function priceRange(p: WpProduct): { min: bigint | null; max: bigint | null } {
  const values = [p.price, ...p.variations.map((v) => v.price)].map(toMinor).filter((x): x is bigint => x !== null);
  if (!values.length) return { min: null, max: null };
  const min = values.reduce((a, b) => (b < a ? b : a));
  const max = values.reduce((a, b) => (b > a ? b : a));
  return { min, max };
}


// ---- description clean-up ----------------------------------------------------------------------------------------

type RtNode = string | { tag: string; href?: string; children: RtNode[] };
const INLINE = new Set(["strong", "em", "a", "br"]);

/** Parses sanitizeRichText() output (p, br, strong, em, ul, ol, li, a[href]) into a tree; tolerant of bad nesting. */
function parseRt(html: string): RtNode[] {
  const root: { tag: string; children: RtNode[] } = { tag: "#root", children: [] };
  const stack: { tag: string; children: RtNode[] }[] = [root];
  const re = /<(\/?)([a-z]+)([^>]*)>|([^<]+)/gi;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    const top = stack[stack.length - 1]!;
    if (m[4] !== undefined) {
      top.children.push(m[4]);
      continue;
    }
    const tag = m[2]!.toLowerCase();
    if (tag === "br") {
      top.children.push({ tag: "br", children: [] });
      continue;
    }
    if (m[1]) {
      const i = stack.map((n) => n.tag).lastIndexOf(tag);
      if (i > 0) stack.length = i;
      continue;
    }
    const href = /href="([^"]*)"/.exec(m[3] ?? "")?.[1];
    const node = { tag, ...(href ? { href } : {}), children: [] as RtNode[] };
    top.children.push(node);
    stack.push(node);
  }
  return root.children;
}

const hasBlock = (n: RtNode): boolean => typeof n !== "string" && (["ul", "ol", "p", "li"].includes(n.tag) || n.children.some(hasBlock));

function inlineHtml(nodes: readonly RtNode[]): string {
  return nodes
    .map((n) => {
      if (typeof n === "string") return n.replace(/\s+/g, " ");
      if (n.tag === "br") return "<br>";
      if (INLINE.has(n.tag)) {
        const inner = inlineHtml(n.children);
        if (!inner.trim()) return "";
        return n.tag === "a" ? `<a href="${n.href ?? ""}">${inner}</a>` : `<${n.tag}>${inner}</${n.tag}>`;
      }
      return ` ${inlineHtml(n.children)} `; // p inside li etc.: keep the text
    })
    .join("")
    .replace(/\s+/g, " ");
}

/**
 * Flattens legacy WordPress description HTML (already sanitised) into clean blocks: list items that only wrap other
 * lists (theme "toggle" blocks) disappear, paragraphs inside list items are unwrapped, loose text becomes paragraphs
 * and empty elements are dropped. The result is sanitised again by the caller.
 */
export function normalizeDescription(sanitized: string): string {
  const blocks: { kind: "p" | "li"; html: string }[] = [];
  const pushP = (html: string) => {
    const t = html.trim().replace(/^(<br>\s*)+|(\s*<br>)+$/g, "").trim();
    if (t) blocks.push({ kind: "p", html: t });
  };
  const walk = (nodes: readonly RtNode[]) => {
    let inline: RtNode[] = [];
    const flushInline = () => {
      const html = inlineHtml(inline);
      for (const part of html.split(/(?:\s*<br>\s*){2,}/)) pushP(part);
      inline = [];
    };
    for (const n of nodes) {
      if (typeof n === "string") {
        const parts = n.split(/\n\s*\n/);
        parts.forEach((part, i) => {
          if (i > 0) flushInline();
          inline.push(part);
        });
        continue;
      }
      if (INLINE.has(n.tag) && !hasBlock(n)) {
        inline.push(n);
        continue;
      }
      flushInline();
      if (n.tag === "li" && !n.children.some((c) => typeof c !== "string" && (c.tag === "ul" || c.tag === "ol" || c.children.some(hasBlock) && c.tag !== "p"))) {
        const t = inlineHtml(n.children).trim();
        if (t) blocks.push({ kind: "li", html: t });
      } else if (n.tag === "p" && !n.children.some(hasBlock)) {
        pushP(inlineHtml(n.children));
      } else {
        walk(n.children);
      }
    }
    flushInline();
  };
  walk(parseRt(sanitized));
  let out = "";
  for (const [i, b] of blocks.entries()) {
    const prev = blocks[i - 1];
    const next = blocks[i + 1];
    if (b.kind === "li") out += `${prev?.kind === "li" ? "" : "<ul>"}<li>${b.html}</li>${next?.kind === "li" ? "" : "</ul>"}`;
    else out += `<p>${b.html}</p>`;
  }
  return out;
}

/** The stored description for a WordPress product: long + short description, cleaned and sanitised. */
export function productDescription(p: Pick<WpProduct, "name" | "description" | "short_description">): string {
  const long = normalizeDescription(sanitizeRichText(p.description) || "");
  const short = normalizeDescription(sanitizeRichText(p.short_description) || "");
  const html = [long, short && !long.includes(short) ? short : ""].filter(Boolean).join("");
  return sanitizeRichText(html) || `<p>${escapeHtml(p.name)}</p>`;
}

// ---- images ------------------------------------------------------------------------------------------------------

export interface ImageSource {
  /** Downloads a URL (WordPress media is public). */
  fetchBytes(url: string): Promise<Uint8Array | null>;
  /** A Pexels photo for a query, or null (no key / no result). */
  pexels(query: string, orientation: "landscape" | "square"): Promise<{ bytes: Uint8Array; credit: string } | null>;
}

export function createImageSource(pexelsKey: string | undefined, fetchImpl: typeof fetch = fetch): ImageSource {
  const used = new Set<number>();
  return {
    async fetchBytes(url) {
      try {
        const r = await fetchImpl(url, { signal: AbortSignal.timeout(30_000) });
        if (!r.ok) return null;
        return new Uint8Array(await r.arrayBuffer());
      } catch {
        return null;
      }
    },
    async pexels(query, orientation) {
      if (!pexelsKey) return null;
      const u = new URL("https://api.pexels.com/v1/search");
      u.searchParams.set("query", query);
      u.searchParams.set("per_page", "15");
      u.searchParams.set("orientation", orientation);
      const r = await fetchImpl(u, { headers: { Authorization: pexelsKey }, signal: AbortSignal.timeout(30_000) });
      if (!r.ok) return null;
      const data = (await r.json()) as { photos?: { id: number; photographer: string; src: { large2x: string } }[] };
      const photo = data.photos?.find((ph) => !used.has(ph.id));
      if (!photo) return null;
      used.add(photo.id);
      const bytes = await this.fetchBytes(photo.src.large2x);
      return bytes ? { bytes, credit: photo.photographer } : null;
    },
  };
}

interface StoredImage {
  fileId: string;
  url: string;
}

/** Normalises any image to JPEG (fit inside `box`, or cropped to it), re-encodes it (L-2) and stores it with renditions. */
export async function storeImage(
  driver: StorageDriver,
  bytes: Uint8Array,
  o: { fileId: string; purpose: string; box: [number, number]; crop: boolean; ownerId: string | null; companyId: string | null; attachedType: string; attachedId: string; name: string },
  dryRun: boolean,
): Promise<StoredImage | null> {
  const url = `/api/v1/files/${o.fileId}`;
  if (await db().fileObject.findUnique({ where: { id: o.fileId }, select: { id: true } })) return { fileId: o.fileId, url };
  let jpeg: Uint8Array;
  try {
    const resized = await sharp(bytes, { failOn: "error", limitInputPixels: 40_000_000 })
      .rotate()
      .resize(o.box[0], o.box[1], { fit: o.crop ? "cover" : "inside", withoutEnlargement: !o.crop })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 88, mozjpeg: true })
      .toBuffer();
    jpeg = await reencodeImage(new Uint8Array(resized), "image/jpeg");
  } catch {
    return null;
  }
  if (dryRun) return { fileId: o.fileId, url };
  const storageKey = `public/${o.purpose}/${o.fileId}.jpg`;
  const ref = { id: o.fileId, storageKey, access: "public" as const };
  await driver.overwrite(ref, jpeg, "image/jpeg");
  await generateRenditions(driver, ref, jpeg);
  await db().fileObject.create({
    data: {
      id: o.fileId,
      storageKey,
      driver: driver.name,
      visibility: "public",
      mime: "image/jpeg",
      sizeBytes: jpeg.length,
      sha256: createHash("sha256").update(jpeg).digest("hex"),
      originalName: o.name.slice(0, 200),
      purpose: o.purpose,
      status: "attached",
      ownerId: o.ownerId,
      companyKind: o.companyId ? "supplier" : null,
      companyId: o.companyId,
      attachedType: o.attachedType,
      attachedId: o.attachedId,
    },
  });
  return { fileId: o.fileId, url };
}

// ---- import ------------------------------------------------------------------------------------------------------

export interface ImportResult {
  categoriesCreated: number;
  suppliersCreated: number;
  suppliersExisting: number;
  usersCreated: number;
  productsCreated: number;
  productsExisting: number;
  productsSkipped: { id: number; name: string; reason: string }[];
  imagesStored: number;
  pexelsImages: number;
}

const ACTOR = { id: null, role: "system" } as const;

export async function importWordpress(
  exp: WpExport,
  opts: { dryRun?: boolean; images: ImageSource; log?: (s: string) => void },
): Promise<ImportResult> {
  const log = opts.log ?? (() => undefined);
  const dryRun = opts.dryRun ?? false;
  const driver = selectStorage();
  const res: ImportResult = {
    categoriesCreated: 0,
    suppliersCreated: 0,
    suppliersExisting: 0,
    usersCreated: 0,
    productsCreated: 0,
    productsExisting: 0,
    productsSkipped: [],
    imagesStored: 0,
    pexelsImages: 0,
  };
  const currency = /^[A-Z]{3}$/.test(exp.currency) ? exp.currency : "BDT";

  // 1. categories
  const catBySlug = new Map((await db().category.findMany({ select: { id: true, slug: true, parentId: true } })).map((c) => [c.slug, c]));
  for (const m of Object.values(CATEGORY_MAP)) {
    if (!m.create || catBySlug.has(m.slug)) continue;
    const parent = catBySlug.get(m.create.parent);
    if (!parent) throw new Error(`Parent category ${m.create.parent} is missing`);
    const id = stableId(`category:${m.slug}`);
    if (!dryRun) {
      const pos = await db().category.count({ where: { parentId: parent.id } });
      await db().category.create({ data: { id, name: m.create.name, slug: m.slug, parentId: parent.id, position: pos } });
      await writeAudit(db(), { actor: ACTOR, action: "category.created", entityType: "Category", entityId: id, after: { name: m.create.name, slug: m.slug }, metadata: { source: IMPORT_SOURCE } });
    }
    catBySlug.set(m.slug, { id, slug: m.slug, parentId: parent.id });
    res.categoriesCreated += 1;
  }
  const topOf = (catId: string): string => {
    const byId = new Map([...catBySlug.values()].map((c) => [c.id, c]));
    let cur = byId.get(catId);
    while (cur?.parentId && byId.get(cur.parentId)) cur = byId.get(cur.parentId);
    return cur?.id ?? catId;
  };

  const sellers = selectSellers(exp);
  const products = selectProducts(exp, sellers);
  const usedSlugs = new Set((await db().supplierCompany.findMany({ select: { slug: true } })).map((s) => s.slug));

  for (const s of sellers) {
    const supplierId = stableId(`supplier:${s.id}`);
    const userId = stableId(`user:${s.id}`);
    const legalName = s.store_name!.trim().replace(/\s+/g, " ");
    const own = products.filter((p) => p.author === s.id);
    const catIds = [...new Set(own.map((p) => mapCategory(p, exp.categories)).filter((x): x is string => !!x).map((slug) => topOf(catBySlug.get(slug)!.id)))];
    const existing = await db().supplierCompany.findUnique({ where: { id: supplierId }, select: { id: true } });
    if (existing) {
      res.suppliersExisting += 1;
    } else {
      let slug = slugify(legalName) || `supplier-${s.id}`;
      if (usedSlugs.has(slug)) slug = withSuffix(slug, "bd");
      if (usedSlugs.has(slug)) slug = withSuffix(slug, String(s.id));
      usedSlugs.add(slug);
      const email = s.email.trim().toLowerCase();
      const city = s.address?.city ? titleCase(s.address.city) : null;
      const street = [s.address?.street_1, s.address?.street_2].map((x) => (x ?? "").trim()).filter(Boolean).join(", ") || null;
      const personName = [s.first_name, s.last_name].map((x) => (x ?? "").trim()).filter(Boolean).join(" ") || s.display_name.trim() || legalName;
      const catNames = catIds.map((id) => [...catBySlug.values()].find((c) => c.id === id)?.slug.replace(/-/g, " ")).filter(Boolean);
      const about = `${legalName} is a supplier based in ${city ? `${city}, ` : ""}Bangladesh${catNames.length ? `, offering ${catNames.join(", ")}` : ""}. Listed on Tenzen.shop since ${new Date(s.registered.replace(" ", "T") + "Z").toLocaleDateString("en-GB", { month: "long", year: "numeric" })}.`;
      const registered = new Date(s.registered.replace(" ", "T") + "Z");
      log(`supplier ${legalName} (${own.length} products)`);
      if (!dryRun) {
        await db().$transaction(async (tx) => {
          const userExists = await tx.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } }, select: { id: true } });
          const ownerId = userExists?.id ?? userId;
          if (!userExists) {
            await tx.user.create({
              data: { id: userId, name: personName.slice(0, 120), email, emailVerified: true, status: "active", phone: s.phone, signupAccountType: "supplier", signupCountry: "BD", createdAt: registered },
            });
            res.usersCreated += 1;
          }
          await tx.supplierCompany.create({
            data: {
              id: supplierId,
              legalName,
              slug,
              companyType: "manufacturer",
              country: "BD",
              district: city,
              address: street,
              postcode: s.address?.zip?.trim() || null,
              mainCategories: catIds,
              about,
              verificationLevel: "verified",
              status: "active",
              contactName: personName.slice(0, 120),
              contactPhone: s.phone?.trim() || null,
              contactEmail: email,
              onboardingStep: 8,
              onboardingCompletedAt: new Date(),
              createdAt: registered,
            },
          });
          const membership = await tx.membership.findUnique({ where: { userId_companyKind: { userId: ownerId, companyKind: "supplier" } }, select: { id: true } });
          if (!membership) await tx.membership.create({ data: { userId: ownerId, companyKind: "supplier", supplierCompanyId: supplierId, role: "owner" } });
          const caseId = stableId(`verification:${s.id}`);
          await tx.verificationCase.create({
            data: {
              id: caseId,
              supplierId,
              levelRequested: "verified",
              levelGranted: "verified",
              status: "approved",
              submittedAt: new Date(),
              decidedAt: new Date(),
              decisionReason: "Migrated from the tenzen.shop WordPress marketplace, where the supplier was already selling (founder decision, 20 Dec 2026).",
            } as Prisma.VerificationCaseUncheckedCreateInput,
          });
          const meta = { source: IMPORT_SOURCE, wordpressUserId: s.id };
          await writeAudit(tx, { actor: ACTOR, action: "supplier_company.created", entityType: "SupplierCompany", entityId: supplierId, after: { legalName, slug }, metadata: meta });
          await writeAudit(tx, { actor: ACTOR, action: "verification_case.approved", entityType: "VerificationCase", entityId: caseId, after: { status: "approved", levelGranted: "verified" }, metadata: meta });
          await writeAudit(tx, { actor: ACTOR, action: "supplier_company.level_changed", entityType: "SupplierCompany", entityId: supplierId, before: { verificationLevel: "unverified" }, after: { verificationLevel: "verified" }, metadata: meta });
          // An offline tool, often far from the database region: allow for round-trip latency.
        }, { timeout: 120_000, maxWait: 30_000 });
      }
      res.suppliersCreated += 1;
    }

    // supplier media: WordPress logo / banner, else a Pexels cover matching the supplier's main category
    const ownerId = (await db().membership.findFirst({ where: { supplierCompanyId: supplierId, role: "owner" }, select: { userId: true } }))?.userId ?? userId;
    const company = dryRun ? null : await db().supplierCompany.findUnique({ where: { id: supplierId }, select: { logoUrl: true, coverUrl: true } });
    const media = { ownerId, companyId: supplierId, attachedType: "SupplierCompany", attachedId: supplierId };
    if (company && !company.logoUrl && s.logo) {
      const b = await opts.images.fetchBytes(s.logo);
      const img = b && (await storeImage(driver, b, { ...media, fileId: stableId(`logo:${s.id}`), purpose: "company_logo", box: [400, 400], crop: true, name: "logo.jpg" }, dryRun));
      if (img) {
        await db().supplierCompany.update({ where: { id: supplierId }, data: { logoUrl: img.url } });
        res.imagesStored += 1;
      }
    }
    if (company && !company.coverUrl) {
      let img: StoredImage | null = null;
      const fileId = stableId(`cover:${s.id}`);
      const box: [number, number] = [1600, 400];
      if (s.banner) {
        const b = await opts.images.fetchBytes(s.banner);
        img = b && (await storeImage(driver, b, { ...media, fileId, purpose: "company_cover", box, crop: true, name: "cover.jpg" }, dryRun));
      }
      if (!img) {
        const topSlug = [...catBySlug.values()].find((c) => c.id === catIds[0])?.slug ?? "garments-textiles";
        const ph = await opts.images.pexels(COVER_QUERY[topSlug] ?? `${topSlug.replace(/-/g, " ")} factory`, "landscape");
        img = ph && (await storeImage(driver, ph.bytes, { ...media, fileId, purpose: "company_cover", box, crop: true, name: `cover-pexels-${slugify(ph.credit)}.jpg` }, dryRun));
        if (img) res.pexelsImages += 1;
      }
      if (img) {
        await db().supplierCompany.update({ where: { id: supplierId }, data: { coverUrl: img.url } });
        res.imagesStored += 1;
      }
    }

    // products
    const productSlugs = new Set((await db().product.findMany({ where: { supplierId }, select: { slug: true } })).map((p) => p.slug));
    for (const p of own) {
      const productId = stableId(`product:${p.id}`);
      if (await db().product.findUnique({ where: { id: productId }, select: { id: true } })) {
        res.productsExisting += 1;
        continue;
      }
      const catSlug = mapCategory(p, exp.categories) ?? fallbackCategory(catIds, catBySlug);
      const category = catSlug ? catBySlug.get(catSlug) : undefined;
      if (!category) {
        res.productsSkipped.push({ id: p.id, name: p.name, reason: "no matching category" });
        continue;
      }
      let slug = slugify(p.slug || p.name) || `product-${p.id}`;
      if (productSlugs.has(slug)) slug = withSuffix(slug, String(p.id));
      productSlugs.add(slug);
      const { min, max } = priceRange(p);
      const description = productDescription(p);
      const customSpecs = p.attributes.filter((a) => a.options.length).map((a) => ({ name: a.name.slice(0, 60), value: a.options.join(", ").slice(0, 200) }));
      const created = p.date ? new Date(p.date) : new Date();
      const unit = /dried fish|shrimp|prawn|chingri|fish/i.test(`${p.name} ${catSlug}`) ? "kg" : "pc";
      log(`  product ${p.name}`);
      if (!dryRun) {
        await db().product.create({
          data: {
            id: productId,
            supplierId,
            categoryId: category.id,
            name: p.name.trim().slice(0, 200),
            slug,
            sku: p.sku?.trim() || null,
            keywords: p.tags.slice(0, 20),
            description,
            customSpecs,
            priceType: min !== null && max !== null && min !== max ? "range" : "fixed",
            priceMinMinor: min,
            priceMaxMinor: max,
            currency,
            moq: 1,
            unit,
            stockType: p.stock_status === "instock" ? "in_stock" : "made_to_order",
            status: "approved",
            publishedAt: created,
            createdAt: created,
          },
        });
        const meta = { source: IMPORT_SOURCE, wordpressProductId: p.id };
        await writeAudit(db(), { actor: ACTOR, action: "product.created", entityType: "Product", entityId: productId, after: { name: p.name, status: "approved" }, metadata: meta });
        await writeAudit(db(), { actor: ACTOR, action: "product.approved", entityType: "Product", entityId: productId, before: { status: "pending_review" }, after: { status: "approved" }, metadata: meta });
      }
      res.productsCreated += 1;

      // product images: WordPress gallery, else one Pexels sample photo
      const urls = p.images.filter((u): u is string => typeof u === "string" && /^https:\/\//.test(u)).slice(0, 8);
      const pimg = { ownerId, companyId: supplierId, attachedType: "Product", attachedId: productId };
      let position = 0;
      for (const [k, u] of urls.entries()) {
        const b = await opts.images.fetchBytes(u);
        const img = b && (await storeImage(driver, b, { ...pimg, fileId: stableId(`img:${p.id}:${k}`), purpose: "product_image", box: [1600, 1600], crop: false, name: u.split("/").pop() ?? "image.jpg" }, dryRun));
        if (img && !dryRun) {
          await db().productImage.create({ data: { id: stableId(`pimg:${p.id}:${k}`), productId, fileObjectId: img.fileId, url: img.url, position: position++, alt: p.name.slice(0, 200) } });
          res.imagesStored += 1;
        }
      }
      if (position === 0 && !dryRun) {
        const ph = await opts.images.pexels(p.name, "square");
        const img = ph && (await storeImage(driver, ph.bytes, { ...pimg, fileId: stableId(`img:${p.id}:pexels`), purpose: "product_image", box: [1000, 1000], crop: true, name: `pexels-${slugify(ph.credit)}.jpg` }, dryRun));
        if (img) {
          await db().productImage.create({ data: { id: stableId(`pimg:${p.id}:pexels`), productId, fileObjectId: img.fileId, url: img.url, position: 0, alt: `Sample image for ${p.name}`.slice(0, 200), isSample: true } });
          res.imagesStored += 1;
          res.pexelsImages += 1;
        }
      }
    }
  }
  return res;
}

function fallbackCategory(catIds: readonly string[], catBySlug: ReadonlyMap<string, { id: string; slug: string }>): string | null {
  const first = catIds[0];
  return first ? ([...catBySlug.values()].find((c) => c.id === first)?.slug ?? null) : null;
}

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Pexels queries for supplier covers by top category. */
export const COVER_QUERY: Record<string, string> = {
  "garments-textiles": "garment factory sewing",
  "home-textiles": "towels textile",
  "jute-products": "jute fiber",
  "leather-goods": "leather workshop",
  handicrafts: "handmade crafts workshop",
  "seafood-processed-food": "fish market seafood",
};
