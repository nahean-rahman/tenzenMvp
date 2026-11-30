// One-off repairs for rows that earlier seed versions wrote with wrong values. Seeding is insert-only (ON CONFLICT DO
// NOTHING), so an existing database (staging) keeps old rows. Each repair touches a seeded row only while it still
// holds the exact old seed value, so edits made through the app are never overwritten.
import { M1_SUPPLIERS } from "./data/supply";
import { BUYERS, SUPPLIERS, buyerContactOf } from "./data/parties";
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

/**
 * UX review M1 UX-26: seeded flag hits carried labels of rules that no longer exist in that form, and the SUP-1014
 * risk flag pointed at FR-0002 although no rule tests response rate. Converge rows still holding the old seed values.
 */
export async function repairSeedFlagHits(db: Db): Promise<void> {
  const hits: { id: string; oldReason: string; reason: string; matched: string; matchType: string }[] = [
    {
      id: uid("hit:PRD-6303:FR-0003"),
      oldReason: "Price is 41% of the category median",
      reason: "Unusually low unit price",
      matched: "priceMin = 0.38",
      matchType: "numeric_range",
    },
    {
      id: uid("hit:PRD-6304:FR-0005"),
      oldReason: "Image text matches the protected brand list",
      reason: "Brand or logo keywords",
      matched: "brand print",
      matchType: "keyword_any",
    },
    {
      id: uid("hit:SUP-1014:FR-0001"),
      oldReason: "Unverified for more than 14 days",
      reason: "Supplier profile missing key details",
      matched: "Missing: website, certifications",
      matchType: "field_missing",
    },
  ];
  let fixed = 0;
  for (const h of hits) {
    fixed += (
      await db.flagHit.updateMany({
        where: { id: h.id, reason: h.oldReason },
        data: { reason: h.reason, matched: h.matched, details: { matchType: h.matchType } },
      })
    ).count;
  }
  fixed += (
    await db.supplierFlag.updateMany({
      where: { id: uid("flag:1014:fr2"), ruleId: uid("FR-0002"), reason: "Response rate 72% is below 80%" },
      data: { ruleId: null },
    })
  ).count;
  log("seed repairs (flag hits)", fixed);
}

/**
 * UX review M2 UX-9: seeded buyer companies had an empty contact block, so the Owner could not save a one-field change
 * on WF-029 Company. Fill each contact field from the owner only while it is still empty (app edits are never
 * overwritten).
 */
export async function repairSeedBuyerContacts(db: Db): Promise<void> {
  let fixed = 0;
  for (const b of BUYERS) {
    const id = uid(b.id);
    const c = buyerContactOf(b);
    for (const v of [null, ""] as const) {
      fixed += (await db.buyerCompany.updateMany({ where: { id, contactName: v }, data: { contactName: c.contactName } })).count;
      fixed += (await db.buyerCompany.updateMany({ where: { id, contactPhone: v }, data: { contactPhone: c.contactPhone } })).count;
      fixed += (await db.buyerCompany.updateMany({ where: { id, contactEmail: v }, data: { contactEmail: c.contactEmail } })).count;
    }
  }
  log("seed repairs (buyer company contacts)", fixed);
}
