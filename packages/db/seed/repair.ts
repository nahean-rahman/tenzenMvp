// One-off repairs for rows that earlier seed versions wrote with wrong values. Seeding is insert-only (ON CONFLICT DO
// NOTHING), so an existing database (staging) keeps old rows. Each repair touches a seeded row only while it still
// holds the exact old seed value, so edits made through the app are never overwritten.
import { M1_SUPPLIERS } from "./data/supply";
import { SUPPLIERS } from "./data/parties";
import { categoryIdsFor, employeeRangeFor, log, uid, type Db } from "./helpers";

const OLD_EMPLOYEE_RANGES = ["11-50", "51-250", "251-1000", "1000+"];

/** UX review M1 UX-5: seeded suppliers stored category slugs and employee ranges the app doesn't accept. */
export async function repairSeedCompanies(db: Db): Promise<void> {
  const rows = [
    ...SUPPLIERS.map((s) => ({ id: s.id, staff: s.staff, slugs: s.topCategories })),
    ...M1_SUPPLIERS.map((s) => ({ id: s.id, staff: s.staff, slugs: s.categories })),
  ];
  // Self-check: every seeded category slug must resolve to a seeded category.
  const ids = [...new Set(rows.flatMap((r) => categoryIdsFor(r.slugs)))];
  const found = await db.category.count({ where: { id: { in: ids } } });
  if (found !== ids.length) throw new Error(`seed: ${ids.length - found} supplier category slug(s) match no seeded category`);

  let fixed = 0;
  for (const r of rows) {
    const id = uid(r.id);
    fixed += (
      await db.supplierCompany.updateMany({
        where: { id, mainCategories: { equals: [...r.slugs] } },
        data: { mainCategories: categoryIdsFor(r.slugs) },
      })
    ).count;
    fixed += (
      await db.supplierCompany.updateMany({
        where: { id, employeeRange: { in: OLD_EMPLOYEE_RANGES } },
        data: { employeeRange: employeeRangeFor(r.staff) },
      })
    ).count;
  }
  log("seed repairs (supplier categories, employee ranges)", fixed);
}
