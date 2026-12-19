// Entry point for the WordPress import (./wordpress-import.ts). From apps/web, with the target environment loaded:
//   pnpm exec tsx src/server/migration/wordpress-import-cli.ts <export.json> [--dry-run]
// PEXELS_API_KEY (optional) fills missing pictures. Reads DATABASE_URL and BLOB_READ_WRITE_TOKEN like the app and never
// prints them.
import { readFileSync } from "node:fs";
import { getEnv } from "@/env";
import { db } from "../db";
import { writeAudit } from "@tenzen/db";
import { createImageSource, importWordpress, IMPORT_SOURCE, productDescription, selectProducts, selectSellers, stableId, type WpExport } from "./wordpress-import";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
// --refresh-descriptions: re-clean the descriptions of imported products that were never edited in the app (version 1).
const refresh = args.includes("--refresh-descriptions");
const file = args.find((a) => !a.startsWith("--"));
if (!file) {
  console.error("usage: wordpress-import-cli.ts <export.json> [--dry-run]");
  process.exit(2);
}
if (getEnv().APP_ENV === "production") {
  console.error("wordpress-import: refusing to run against production.");
  process.exit(2);
}
const exp = JSON.parse(readFileSync(file, "utf8")) as WpExport;
try {
  if (refresh) {
    let changed = 0;
    for (const p of selectProducts(exp, selectSellers(exp))) {
      const id = stableId(`product:${p.id}`);
      const row = await db().product.findUnique({ where: { id }, select: { description: true, version: true } });
      const next = productDescription(p);
      if (!row || row.version !== 1 || row.description === next) continue;
      changed += 1;
      if (dryRun) continue;
      await db().product.updateMany({ where: { id, version: 1 }, data: { description: next } });
      await writeAudit(db(), { actor: { id: null, role: "system" }, action: "product.updated", entityType: "Product", entityId: id, before: { description: "(legacy import)" }, after: { description: "(cleaned)" }, metadata: { source: IMPORT_SOURCE, wordpressProductId: p.id } });
    }
    console.log(`${dryRun ? "dry run: " : ""}descriptions refreshed: ${changed}`);
    process.exit(0);
  }
  const r = await importWordpress(exp, { dryRun, images: createImageSource(process.env.PEXELS_API_KEY), log: (l) => console.log(l) });
  console.log(`${dryRun ? "dry run: " : ""}${JSON.stringify(r, null, 2)}`);
} finally {
  await db().$disconnect();
}
