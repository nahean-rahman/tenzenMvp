// Entry point for the WordPress import (./wordpress-import.ts). From apps/web, with the target environment loaded:
//   pnpm exec tsx src/server/migration/wordpress-import-cli.ts <export.json> [--dry-run]
// PEXELS_API_KEY (optional) fills missing pictures. Reads DATABASE_URL and BLOB_READ_WRITE_TOKEN like the app and never
// prints them.
import { readFileSync } from "node:fs";
import { getEnv } from "@/env";
import { db } from "../db";
import { createImageSource, importWordpress, type WpExport } from "./wordpress-import";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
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
  const r = await importWordpress(exp, { dryRun, images: createImageSource(process.env.PEXELS_API_KEY), log: (l) => console.log(l) });
  console.log(`${dryRun ? "dry run: " : ""}${JSON.stringify(r, null, 2)}`);
} finally {
  await db().$disconnect();
}
