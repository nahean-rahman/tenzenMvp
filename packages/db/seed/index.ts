// Seed entry point. FICTIONAL data only (docs/spec/11-sample-data.md, D-20). Idempotent: every row has a
// deterministic id and is inserted with ON CONFLICT DO NOTHING, so running it twice changes nothing.
// Never run against production: the script refuses when APP_ENV=production.
import { getDb } from "../src/index";
import { seedCatalog } from "./catalog";
import { seedDiscovery } from "./discovery";
import { seedDocumentFiles } from "./files";
import { seedFulfilment } from "./fulfilment";
import { log, type Db } from "./helpers";
import { seedMoneySupport } from "./money-support";
import { resolveSeedPassword, seedIdentity } from "./identity";
import { seedProductImageFiles } from "./product-images";
import { repairSeedBuyerContacts, repairSeedCompanies, repairSeedFlagHits } from "./repair";
import { seedOps } from "./ops";
import { seedQuoting } from "./quoting";
import { seedSupply } from "./supply";
import { seedTrade } from "./trade";


async function raiseCounters(db: Db): Promise<void> {
  // Keep id_counter above every seeded public id so server-issued IDs never collide with seed IDs.
  const tables: [string, string][] = [
    ["BUY", "buyer_companies"],
    ["SUP", "supplier_companies"],
    ["PRD", "products"],
    ["INQ", "inquiries"],
    ["RFQ", "rfqs"],
    ["QT", "quotations"],
    ["ORD", "orders"],
    ["SHP", "shipments"],
    ["STL", "settlements"],
    ["INV", "invoices"],
    ["VC", "verification_cases"],
    ["DSP", "disputes"],
    ["TKT", "tickets"],
    ["KB", "kb_articles"],
    ["FR", "flag_rules"],
  ];
  for (const [prefix, table] of tables) {
    await db.$executeRawUnsafe(
      `INSERT INTO id_counter (prefix, value) SELECT $1, COALESCE(MAX(substring(public_id from '[0-9]+$')::bigint), 0) FROM ${table}
       ON CONFLICT (prefix) DO UPDATE SET value = GREATEST(id_counter.value, EXCLUDED.value)`,
      prefix,
    );
  }
}

async function main(): Promise<void> {
  const appEnv = process.env.APP_ENV ?? "development";
  if (appEnv === "production") throw new Error("seed: refusing to run with APP_ENV=production");
  resolveSeedPassword(); // fail fast on staging without SEED_USER_PASSWORD
  // ADR-013: no local fallback. Development seeds the cloud `tenzen-dev` database (`pnpm db:dev:seed`), tests a
  // throwaway database (scripts/with-db.mjs), staging its Neon database from vercel-build.sh.
  if (!process.env.DATABASE_URL) throw new Error("seed: DATABASE_URL is not set (run `pnpm env:pull`, then `pnpm db:dev:seed`)");
  const db = getDb(process.env.DATABASE_URL);
  console.log(`seed: fictional sample data (docs/spec/11), APP_ENV=${appEnv}`);
  try {
    await seedIdentity(db);
    await seedCatalog(db);
    await seedTrade(db);
    await seedOps(db);
    await seedSupply(db); // M1 supply side: verification states, moderation states, invites
    await seedDiscovery(db); // M2 discovery: catalogue breadth, synonyms, featured suppliers, addresses, saved items
    await seedDocumentFiles(db); // stored bytes for every seeded verification document (UPL-05, WF-086)
    await seedProductImageFiles(db); // stored images for every non-draft seeded product (UX-25, BR-PRD-04)
    await seedQuoting(db); // M3 quoting: inquiries, RFQs and quotations in every status, order on accept, trade flag
    await seedFulfilment(db); // M4 fulfilment: carriers, orders in every status, shipments, payments (D1), timeline
    await seedMoneySupport(db); // M5: payments, settlements, invoices, disputes, tickets, KB drafts, templates, SLA
    await repairSeedCompanies(db);
    await repairSeedFlagHits(db);
    await repairSeedBuyerContacts(db);
    await raiseCounters(db);
    log("done", 0);
  } finally {
    await db.$disconnect();
  }
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
