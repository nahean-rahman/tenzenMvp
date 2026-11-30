// Generates the neutral sample images and the sample PDF used by the seed (D-20, G-07).
// Output is committed; re-run with `pnpm --filter @tenzen/db exec tsx seed/make-assets.ts` only to change it.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";
import { TOP_CATEGORIES } from "./data/catalog";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "..");
const imgDir = join(root, "apps", "web", "public", "sample");
mkdirSync(imgDir, { recursive: true });

// Neutral slate tones only; the label makes it unmistakable that the picture is a placeholder.
for (const [i, c] of TOP_CATEGORIES.entries()) {
  const shade = ["#e8edf0", "#e3e9ec", "#dde4e8"][i % 3];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600" role="img" aria-label="Sample image: ${c.name}">
  <rect width="800" height="600" fill="${shade}"/>
  <rect x="300" y="190" width="200" height="150" rx="12" fill="none" stroke="#7a8b95" stroke-width="6"/>
  <circle cx="352" cy="240" r="18" fill="#7a8b95"/>
  <path d="M312 330l56-52 40 36 28-24 52 40z" fill="#7a8b95"/>
  <text x="400" y="420" text-anchor="middle" font-family="sans-serif" font-size="30" fill="#4b5a63">Sample image</text>
  <text x="400" y="462" text-anchor="middle" font-family="sans-serif" font-size="22" fill="#4b5a63">${c.name.replace("&", "&amp;")}</text>
  <text x="400" y="560" text-anchor="middle" font-family="sans-serif" font-size="16" fill="#6b7a84">Fictional seed data. Not a real product photo.</text>
</svg>
`;
  writeFileSync(join(imgDir, `${c.slug}.svg`), svg);
}

// A tiny valid single-page PDF used as every seeded document.
const body =
  "BT /F1 18 Tf 72 720 Td (Sample document - fictional seed data, not a real certificate.) Tj ET";
const objs = [
  "<< /Type /Catalog /Pages 2 0 R >>",
  "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
  "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
  `<< /Length ${body.length} >>\nstream\n${body}\nendstream`,
  "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
];
let pdf = "%PDF-1.4\n";
const offsets: number[] = [];
objs.forEach((o, i) => {
  offsets.push(pdf.length);
  pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
});
const xref = pdf.length;
pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
for (const off of offsets) pdf += `${String(off).padStart(10, "0")} 00000 n \n`;
pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
writeFileSync(join(root, "database", "seed", "assets", "sample-document.pdf"), pdf, "latin1");

// A tiny valid PNG (160x120, neutral slate placeholder with a picture glyph) for seeded photo evidence, so the
// WF-086 viewer has a real image to open. No text: it is visibly a placeholder, not a real factory photo.
const W = 160;
const H = 120;
const px = (x: number, y: number): [number, number, number] => {
  const border = x < 3 || y < 3 || x >= W - 3 || y >= H - 3;
  const frame = x >= 50 && x < 110 && y >= 30 && y < 80 && (x < 53 || x >= 107 || y < 33 || y >= 77);
  const sun = (x - 66) ** 2 + (y - 44) ** 2 <= 36;
  const hill = y >= 50 && y < 77 && x >= 53 && x < 107 && y >= 77 - (x < 80 ? x - 53 : 107 - x);
  return border || frame || sun || hill ? [0x7a, 0x8b, 0x95] : [0xe3, 0xe9, 0xec];
};
const raw = Buffer.alloc((W * 3 + 1) * H);
for (let y = 0; y < H; y++) {
  raw[y * (W * 3 + 1)] = 0; // filter: none
  for (let x = 0; x < W; x++) raw.set(px(x, y), y * (W * 3 + 1) + 1 + x * 3);
}
const chunk = (type: string, data: Buffer) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr.set([8, 2, 0, 0, 0], 8); // 8-bit RGB, deflate, no filter, no interlace
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);
writeFileSync(join(root, "database", "seed", "assets", "sample-photo.png"), png);
console.log("assets written");
