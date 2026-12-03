#!/usr/bin/env node
// Dev-time tool, never run by the app, the seed, CI or staging: fetches the seed's sample photos from Pexels
// (free licence, https://www.pexels.com/license/), crops them to the exact sizes the seed needs, draws a small
// "Sample · Photo: <name> / Pexels" tag on each one (D-20: sample images stay labelled; Pexels asks for credit) and
// writes them to database/seed/assets/photos/ with credits.json. The output is committed, so the seed needs no key.
//
//   PEXELS_API_KEY in .env.local, then: node scripts/fetch-seed-photos.mjs [--only PRD-5101,SUP-1001] [--force]
//
// Picks the best-ranked Pexels results for each hand-written query, never reuses a photo, and keeps existing files
// unless --force or --only names them (so a re-run only fills gaps). Review the contact sheet it writes afterwards.
import { Buffer } from "node:buffer";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
// Node 18+ global; named here so eslint (no browser globals in *.mjs) sees it.
const { fetch } = globalThis;

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const sharp = createRequire(join(ROOT, "apps/web/package.json"))("sharp");
const OUT = join(ROOT, "database/seed/assets/photos");
const CREDITS = join(OUT, "credits.json");

const key =
  process.env.PEXELS_API_KEY ??
  (existsSync(join(ROOT, ".env.local"))
    ? /^PEXELS_API_KEY=(.+)$/m.exec(readFileSync(join(ROOT, ".env.local"), "utf8"))?.[1]?.trim()
    : undefined);
if (!key) throw new Error("PEXELS_API_KEY is not set (.env.local)");

const args = process.argv.slice(2);
const force = args.includes("--force");
const only = new Set((args[args.indexOf("--only") + 1] ?? "").split(",").filter((s) => args.includes("--only") && s));

// A product query is one string for all three slots or one per slot. Product sizes = productImageVariants() (BR-PRD-04); supplier sizes = MEDIA in seed/discovery.ts.
const PRODUCT_SIZES = [
  [1200, 900],
  [1000, 1000],
  [900, 1200],
];
const PRODUCTS = {
  "PRD-5101": ["jute shopping bag", "jute shopping bag", "plain jute bag"],
  "PRD-5102": ["burlap hessian fabric", "burlap texture", "burlap hessian fabric"],
  "PRD-5201": "plain white cotton t-shirt",
  "PRD-5202": ["grey hoodie", "grey hoodie", "hoodie on hanger"],
  "PRD-5301": "denim jeans",
  "PRD-5401": "leather wallet",
  "PRD-5501": "brown leather derby shoes",
  "PRD-5601": "white bed sheets bedroom",
  "PRD-5701": "seagrass storage basket",
  "PRD-5801": "rice grains",
  "PRD-5901": "bicycle crankset",
  "PRD-6001": "white porcelain dinnerware set",
  "PRD-6101": ["cardboard boxes", "cardboard boxes", "stacked cardboard boxes warehouse"],
  "PRD-6201": "raw shrimp prawns",
  "PRD-6301": "wooden dining table",
  "PRD-6303": "woven placemat table setting",
  "PRD-6304": "tote bag",
  "PRD-6305": ["plain burlap sack", "burlap sack with potatoes", "burlap sack bag"],
  "PRD-6306": "christmas stocking",
  "PRD-6307": "leather card holder",
  "PRD-5103": "jute twine",
  "PRD-5104": ["plain jute tote bag", "woman carrying straw tote bag", "jute tote bag"],
  "PRD-5203": "polo shirt",
  "PRD-5204": "folded t-shirts",
  "PRD-5205": ["woman wearing hoodie", "beige hoodie", "woman wearing hoodie"],
  "PRD-5302": "denim jacket",
  "PRD-5303": "denim fabric texture",
  "PRD-5402": "leather belt",
  "PRD-5403": "leather messenger bag",
  "PRD-5502": "canvas sneakers",
  "PRD-5503": "leather loafers",
  "PRD-5602": "white bath towels",
  "PRD-5603": "embroidered cushion",
  "PRD-5604": "tea towel",
  "PRD-5702": "quilted throw blanket",
  "PRD-5703": "round woven rug",
  "PRD-5704": ["bamboo fruit basket", "fruit in woven basket", "bamboo fruit basket"],
  "PRD-5802": "turmeric powder",
  "PRD-5803": "puffed rice",
  "PRD-5902": "hex bolts",
  "PRD-5903": "manhole cover",
  "PRD-6002": "handmade ceramic mug",
  "PRD-6102": "kraft paper shopping bag",
  "PRD-6202": "cooked crab",
};
// Supplier media: cover 1600x400 and photos 1200x900 (factory exterior, production floor, office / showroom).
const SUPPLIERS = {
  "SUP-1001": ["jute", "jute mill", "jute factory workers", "jute products"],
  "SUP-1002": ["clothing rack", "garment factory", "sewing machines factory", "clothing showroom"],
  "SUP-1003": ["denim", "textile mill", "denim factory", "denim store"],
  "SUP-1004": ["leather workshop", "leather craftsman", "leather crafting tools", "leather goods shop"],
  "SUP-1005": ["shoes", "shoe factory", "shoemaker", "shoe store"],
  "SUP-1006": ["folded towels", "weaving loom", "textile factory", "home textile store"],
  "SUP-1007": ["handicraft baskets", "artisan workshop", "basket weaving", "handicraft shop"],
  "SUP-1008": ["rice field", "rice mill", "food processing factory", "spices market"],
  "SUP-1009": ["metal parts", "machine shop", "metal lathe", "engineer office"],
  "SUP-1010": ["ceramic plates", "pottery workshop", "pottery wheel", "ceramics shop"],
  "SUP-1011": ["cardboard", "warehouse", "packaging factory", "office"],
  "SUP-1012": ["fishing net", "seafood processing", "fish market", "frozen seafood"],
  "SUP-1013": ["wood planks", "carpentry workshop", "woodworking", "furniture showroom"],
};
const SUPPLIER_SLOTS = [
  ["cover", 1600, 400],
  ["photo1", 1200, 900],
  ["photo2", 1200, 900],
  ["photo3", 1200, 900],
];

// Reviewed on the contact sheet and rejected: brand names or logos, text, a flag, a child, or a poor match.
const REJECT = new Set([4008507, 4115457, 4271563, 4389910, 5102006, 5490970, 5699380, 5865162, 6491386, 7180275, 7192236, 7217904, 7534226, 7772027, 8005509, 9261414, 10819616, 11777392, 11792273, 12384832, 12384924, 13430430, 14786461, 18063571, 19359151, 20217030, 27645535, 27829281, 28119588, 28463359, 30154784, 31935097, 32858924, 34348527, 35145486, 35996127, 36339342, 37163700, 37393894, 37783290, 37785750, 38352190, 38883219, 39512380, 39514873, 40033807, 41367341, 41381446]);

const credits = existsSync(CREDITS) ? JSON.parse(readFileSync(CREDITS, "utf8")) : {};
const used = new Set(Object.values(credits).map((c) => c.pexelsId));
const cache = new Map();

async function search(query) {
  if (cache.has(query)) return cache.get(query);
  const url = `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=40`;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: { Authorization: key } });
    if (res.status === 429 && attempt < 3) {
      await sleep(5000 * (attempt + 1));
      continue;
    }
    if (!res.ok) throw new Error(`pexels ${res.status} for "${query}"`);
    const photos = (await res.json()).photos;
    cache.set(query, photos);
    return photos;
  }
}

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

async function render(photo, width, height) {
  const src = Buffer.from(await (await fetch(photo.src.original)).arrayBuffer());
  const label = `Sample · Photo: ${photo.photographer} / Pexels`;
  const fs = Math.max(13, Math.round(Math.min(width, height) / 50));
  const pad = Math.round(fs * 0.6);
  const w = Math.round(label.length * fs * 0.56) + pad * 2;
  const h = fs + pad * 2;
  const tag = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" rx="${pad}" fill="#000" fill-opacity="0.55"/>` +
      `<text x="${pad}" y="${pad + fs * 0.82}" font-family="Helvetica, Arial, sans-serif" font-size="${fs}" fill="#fff">${esc(label)}</text></svg>`,
  );
  return sharp(src)
    .rotate()
    .resize(width, height, { fit: "cover", position: sharp.strategy.attention })
    .composite([{ input: tag, left: width - w - pad, top: height - h - pad }])
    .jpeg({ quality: 80, mozjpeg: true })
    .toBuffer();
}

async function fill(file, query, width, height) {
  const id = file.replace(/\.jpg$/, "");
  const name = id.split("/").pop();
  const want = force || [...only].some((o) => name.startsWith(o));
  if (existsSync(join(OUT, file)) && credits[id] && !want) return;
  if (only.size && !want) return;
  if (credits[id]) used.delete(credits[id].pexelsId);
  const ratio = width / height;
  // Best-ranked unused photo large enough for the crop, preferring the orientation closest to the target.
  const photos = (await search(query)).filter((p) => !used.has(p.id) && !REJECT.has(p.id) && Math.min(p.width / width, p.height / height) >= 1);
  // Stable sort: Pexels relevance order within each group; a crop that keeps most of the photo goes first.
  const offShape = (p) => (Math.abs(Math.log(p.width / p.height / ratio)) > 0.35 ? 1 : 0);
  photos.sort((a, b) => offShape(a) - offShape(b));
  const photo = photos[0];
  if (!photo) {
    console.warn(`no photo for ${id} ("${query}")`);
    return;
  }
  writeFileSync(join(OUT, file), await render(photo, width, height));
  used.add(photo.id);
  credits[id] = { query, pexelsId: photo.id, url: photo.url, photographer: photo.photographer, photographerUrl: photo.photographer_url, alt: photo.alt };
  console.log(`${id}  ${photo.url}`);
}

mkdirSync(join(OUT, "products"), { recursive: true });
mkdirSync(join(OUT, "suppliers"), { recursive: true });
for (const [prd, query] of Object.entries(PRODUCTS))
  for (const [k, [w, h]] of PRODUCT_SIZES.entries())
    await fill(`products/${prd}-${k}.jpg`, Array.isArray(query) ? query[k] : query, w, h);
for (const [sup, queries] of Object.entries(SUPPLIERS))
  for (const [k, [slot, w, h]] of SUPPLIER_SLOTS.entries()) await fill(`suppliers/${sup}-${slot}.jpg`, queries[k], w, h);
writeFileSync(CREDITS, `${JSON.stringify(Object.fromEntries(Object.entries(credits).sort()), null, 2)}\n`);
console.log(`credits: ${Object.keys(credits).length} photos`);
