// T4-F7 backfill entry point (docs/DEPLOYMENT_GUIDE.md "Image renditions backfill"). From apps/web:
//   pnpm exec tsx src/server/images/backfill-cli.ts [--dry-run] [--batch-size=100]
// Reads DATABASE_URL and the storage settings (BLOB_READ_WRITE_TOKEN, or the local driver in development / test) from
// the environment like the app; it never prints them. Idempotent: re-running writes only renditions still missing.
import { db } from "../db";
import { backfillRenditions } from "./backfill";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const batchArg = args.find((a) => a.startsWith("--batch-size="));
const batchSize = batchArg ? Number(batchArg.split("=")[1]) : 100;
const unknown = args.filter((a) => a !== "--dry-run" && !a.startsWith("--batch-size="));
if (unknown.length > 0 || !Number.isInteger(batchSize) || batchSize < 1 || batchSize > 1000) {
  console.error("usage: backfill-cli.ts [--dry-run] [--batch-size=1..1000]");
  process.exit(2);
}

try {
  const r = await backfillRenditions({ dryRun, batchSize, log: (line) => console.log(line) });
  console.log(
    `${dryRun ? "dry run: " : ""}scanned ${r.scanned}, ${dryRun ? "would update" : "updated"} ${r.updated} ` +
      `(${r.renditionsWritten} renditions), already complete ${r.complete}, failed ${r.failed}`,
  );
  process.exitCode = r.failed > 0 ? 1 : 0;
} finally {
  await db().$disconnect();
}
