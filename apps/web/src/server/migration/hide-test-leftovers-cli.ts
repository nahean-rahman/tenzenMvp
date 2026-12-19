// Hides automated-test leftovers from the public staging catalogue now that staging is shown on a public domain
// (founder, 20 Dec 2026). Reversible and non-destructive: "[TEST] …" products are archived (archived_from_status keeps
// "approved", so Unarchive restores them) and their throwaway suppliers are moved back to `pending` (profiles stay
// reachable, not listed). Nothing is deleted. Each change writes an audit row with source "hide-test-leftovers".
//   pnpm exec tsx src/server/migration/hide-test-leftovers-cli.ts [--dry-run]
import { writeAudit } from "@tenzen/db";
import { getEnv } from "@/env";
import { db } from "../db";

const dryRun = process.argv.includes("--dry-run");
if (getEnv().APP_ENV !== "staging") {
  console.error("hide-test-leftovers: staging only.");
  process.exit(2);
}
const ACTOR = { id: null, role: "system" } as const;
const meta = { source: "hide-test-leftovers" };
try {
  const products = await db().product.findMany({
    where: { name: { startsWith: "[TEST]" }, status: "approved", deletedAt: null },
    select: { id: true, name: true, supplierId: true },
  });
  // Throwaway e2e suppliers: "(fictional)" names carrying a random run token (8+ hex/alnum chars).
  const suppliers = await db().supplierCompany.findMany({
    where: { status: "active", legalName: { endsWith: "(fictional)" }, deletedAt: null },
    select: { id: true, legalName: true },
  });
  const throwaway = suppliers.filter((s) => /\b(tsup[a-z0-9]{6,}|[0-9a-f]{8})\b/.test(s.legalName));
  console.log(`${dryRun ? "would archive" : "archiving"} ${products.length} test products, ${dryRun ? "would unlist" : "unlisting"} ${throwaway.length} test suppliers`);
  if (!dryRun) {
    const now = new Date();
    for (const p of products) {
      await db().product.update({ where: { id: p.id }, data: { status: "archived", archivedFromStatus: "approved", archivedAt: now } });
      await writeAudit(db(), { actor: ACTOR, action: "product.archived", entityType: "Product", entityId: p.id, before: { status: "approved" }, after: { status: "archived" }, metadata: meta });
    }
    for (const s of throwaway) {
      await db().supplierCompany.update({ where: { id: s.id }, data: { status: "pending" } });
      await writeAudit(db(), { actor: ACTOR, action: "supplier_company.status_changed", entityType: "SupplierCompany", entityId: s.id, before: { status: "active" }, after: { status: "pending" }, metadata: meta });
    }
  }
} finally {
  await db().$disconnect();
}
