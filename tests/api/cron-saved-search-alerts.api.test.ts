// CRON-09 saved-search alerts (WF-013, D-10; BR-DISC-17 proposed, B-62; FF_SAVED_SEARCHES). Cron secret (401), the
// injected clock (`now` in development/test and the service's `at`), CATL-02 matching on public products only
// (BR-DISC-05), new matches counted from lastRunAt (or creation), one in-app notification plus email per the NPREF
// `saved_search.alert` switches (BR-NOT-17), a system audit row per notified search, idempotent re-runs, flag off → 404.
import { randomInt } from "node:crypto";
import type { Prisma } from "@tenzen/db";
import { afterAll, describe, expect, it } from "vitest";
import { GET as cron } from "../../apps/web/src/app/api/cron/saved-search-alerts/route";
import { DEV_ONLY_CRON_SECRET } from "../../apps/web/src/env";
import { ALERT_RUN_MAX_SEARCHES, runSavedSearchAlerts } from "../../apps/web/src/server/services/saved-search-alerts";
import { call, createBuyer, createSupplier, db, json } from "./_helpers";
import { withFlag } from "./_products";
import { makeCategory } from "./_supplier";
import { product, supplierCo } from "./_discovery";

afterAll(async () => db.$disconnect());

const PATH = "/api/cron/saved-search-alerts";
const auth = { authorization: `Bearer ${DEV_ONLY_CRON_SECRET}` };
const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);

/** A made-up word only this test's products contain, so the stored query matches nothing else in the database. */
function token(): string {
  const letters = "bcdfghjklmnpqrstvwxz";
  return `zor${Array.from({ length: 16 }, () => letters[randomInt(letters.length)]).join("")}`;
}

async function search(userId: string, over: { q?: string; kind?: "search" | "filter_set"; alerts?: boolean; query?: Record<string, unknown>; createdAt?: Date; lastRunAt?: Date | null; deleted?: boolean } = {}) {
  return db.savedSearch.create({
    data: {
      userId,
      name: "Woven baskets",
      kind: over.kind ?? "search",
      query: (over.query ?? { type: "products", q: over.q }) as Prisma.InputJsonValue,
      alertsEnabled: over.alerts ?? true,
      createdAt: over.createdAt ?? ago(10),
      lastRunAt: over.lastRunAt ?? null,
      deletedAt: over.deleted ? new Date() : null,
    },
  });
}

describe("CRON-09 authorization and flag", () => {
  it("401 without or with a wrong secret; 422 for a malformed now; 404 while FF_SAVED_SEARCHES is off", async () => {
    expect((await call(cron, PATH, { origin: null })).status).toBe(401);
    expect((await call(cron, PATH, { origin: null, headers: { authorization: "Bearer wrong" } })).status).toBe(401);
    expect((await call(cron, `${PATH}?now=soon`, { origin: null, headers: auth })).status).toBe(422);
    await withFlag("FF_SAVED_SEARCHES", false, async () => {
      expect((await call(cron, PATH, { origin: null, headers: auth })).status).toBe(404);
    });
  });
});

describe("CRON-09 new matches", () => {
  it("counts public matches published since creation, notifies in-app + email, audits as system, and is idempotent", async () => {
    const t = token();
    const buyer = await createBuyer("alerts");
    const s = await search(buyer.id, { q: t });
    await product({ name: `Woven ${t} basket`, publishedAt: ago(5) });
    await product({ name: `Large ${t} basket`, publishedAt: ago(1) });
    await product({ name: `Old ${t} basket`, publishedAt: ago(20) }); // before the search existed
    await product({ name: `Pending ${t} basket`, state: "pending", publishedAt: ago(2) });
    await product({ name: `Suspended ${t} basket`, supplierId: (await supplierCo("suspended")).id, publishedAt: ago(2) });
    await product({ name: `Unverified ${t} basket`, supplierId: (await supplierCo("unverified")).id, publishedAt: ago(2) });
    const hidden = await makeCategory({ visibility: "hidden" });
    await product({ name: `Hidden ${t} basket`, categoryId: hidden.id, publishedAt: ago(2) });
    await product({ name: "Unrelated seagrass rug", publishedAt: ago(2) });

    const at = new Date();
    const res = await call(cron, `${PATH}?now=${at.toISOString()}`, { origin: null, headers: auth });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body).toMatchObject({ job: "saved-search-alerts", ranAt: at.toISOString() });
    expect(body.affectedIds).toContain(s.id);

    const after = await db.savedSearch.findUniqueOrThrow({ where: { id: s.id } });
    expect(after.newMatchCount).toBe(2);
    expect(after.lastRunAt?.toISOString()).toBe(at.toISOString());
    const notes = await db.notification.findMany({ where: { userId: buyer.id, type: "saved_search.new_matches" } });
    expect(notes).toHaveLength(1);
    // Security review M2 L-2: the title is fixed text; the user's own search name is a quoted, labelled body line.
    expect(notes[0]).toMatchObject({
      title: "2 new products match your saved search",
      body: "Saved search: “Woven baskets”",
      link: `/buyer/saved?tab=searches&search=${s.id}`,
    });
    expect(notes[0]!.data).toMatchObject({ workspace: "buyer", event: "saved_search.alert", savedSearchId: s.id, newMatches: 2 });
    expect(await db.emailOutbox.count({ where: { toEmail: buyer.email } })).toBe(1);
    const audit = await db.auditLog.findFirstOrThrow({ where: { entityId: s.id, action: "saved_search.alerted" } });
    expect(audit).toMatchObject({ actorId: null, actorRole: "system", entityType: "SavedSearch" });
    expect(audit.after).toMatchObject({ newMatchCount: 2, newMatches: 2 });

    // Same window again: nothing new, nothing sent.
    const again = await runSavedSearchAlerts(at);
    expect(again.affectedIds).not.toContain(s.id);
    expect((await db.savedSearch.findUniqueOrThrow({ where: { id: s.id } })).newMatchCount).toBe(2);
    expect(await db.notification.count({ where: { userId: buyer.id } })).toBe(1);
    expect(await db.auditLog.count({ where: { entityId: s.id, action: "saved_search.alerted" } })).toBe(1);
    // A clock behind the last run changes nothing either.
    await runSavedSearchAlerts(new Date(at.getTime() - DAY));
    expect((await db.savedSearch.findUniqueOrThrow({ where: { id: s.id } })).lastRunAt?.toISOString()).toBe(at.toISOString());

    // A product published after the last run is counted on the next run and added to the unseen count.
    await product({ name: `New ${t} basket`, publishedAt: new Date(at.getTime() + 60_000) });
    const later = new Date(at.getTime() + DAY);
    const third = await runSavedSearchAlerts(later);
    expect(third.affectedIds).toContain(s.id);
    expect((await db.savedSearch.findUniqueOrThrow({ where: { id: s.id } })).newMatchCount).toBe(3);
    const latest = await db.notification.findFirstOrThrow({ where: { userId: buyer.id }, orderBy: { createdAt: "desc" } });
    expect(latest.title).toBe("1 new product matches your saved search");
  });

  it("products published after the run clock are not counted yet; a run with no new matches only advances lastRunAt", async () => {
    const t = token();
    const buyer = await createBuyer("alerts-clock");
    const s = await search(buyer.id, { q: t, lastRunAt: ago(3) });
    await product({ name: `Future ${t} tote`, publishedAt: new Date() });
    const at = ago(1);
    const r = await runSavedSearchAlerts(at);
    expect(r.affectedIds).not.toContain(s.id);
    const row = await db.savedSearch.findUniqueOrThrow({ where: { id: s.id } });
    expect(row).toMatchObject({ newMatchCount: 0 });
    expect(row.lastRunAt?.toISOString()).toBe(at.toISOString());
    expect(await db.notification.count({ where: { userId: buyer.id } })).toBe(0);
    expect(await db.auditLog.count({ where: { entityId: s.id } })).toBe(0);
  });

  it("filters of the stored query apply (CATL-02 semantics); a query whose category is now hidden matches nothing", async () => {
    const t = token();
    const buyer = await createBuyer("alerts-filters");
    const cat = await makeCategory();
    const s = await search(buyer.id, { query: { type: "products", q: t, moqMax: 500, category: cat.slug } });
    await product({ name: `Small ${t} bag`, moq: 200, categoryId: cat.id, publishedAt: ago(1) });
    await product({ name: `Bulk ${t} bag`, moq: 5000, categoryId: cat.id, publishedAt: ago(1) });
    await product({ name: `Other ${t} bag`, moq: 200, publishedAt: ago(1) });
    await runSavedSearchAlerts(new Date());
    expect((await db.savedSearch.findUniqueOrThrow({ where: { id: s.id } })).newMatchCount).toBe(1);

    const cat2 = await makeCategory();
    const s2 = await search(buyer.id, { query: { type: "products", q: t, category: cat2.slug } });
    await product({ name: `Hidden ${t} bag`, categoryId: cat2.id, publishedAt: ago(1) });
    await db.category.update({ where: { id: cat2.id }, data: { visibility: "hidden" } });
    const r = await runSavedSearchAlerts(new Date());
    expect(r.affectedIds).not.toContain(s2.id);
    expect((await db.savedSearch.findUniqueOrThrow({ where: { id: s2.id } })).newMatchCount).toBe(0);
  });

  it("skips alerts off, filter sets, supplier searches, deleted searches and owners without a buyer membership or not active", async () => {
    const t = token();
    const buyer = await createBuyer("alerts-skip");
    const supplierOnly = await createSupplier("alerts-skip-sup");
    const suspended = await createBuyer("alerts-skip-suspended");
    await db.user.update({ where: { id: suspended.id }, data: { status: "suspended" } });
    await product({ name: `Skip ${t} mat`, publishedAt: ago(1) });
    const skipped = [
      await search(buyer.id, { q: t, alerts: false }),
      await search(buyer.id, { kind: "filter_set", query: { type: "products", moqMax: 99999 } }),
      await search(buyer.id, { query: { type: "suppliers", q: t } }),
      await search(buyer.id, { q: t, deleted: true }),
      await search(supplierOnly.id, { q: t }),
      await search(suspended.id, { q: t }),
    ];
    const r = await runSavedSearchAlerts(new Date());
    for (const s of skipped) {
      expect(r.affectedIds).not.toContain(s.id);
      expect((await db.savedSearch.findUniqueOrThrow({ where: { id: s.id } })).lastRunAt).toBeNull();
    }
    for (const u of [buyer, supplierOnly, suspended]) {
      expect(await db.notification.count({ where: { userId: u.id, type: "saved_search.new_matches" } })).toBe(0);
    }
  });

  it("NPREF saved_search.alert: email off → in-app only; in-app off → email only (BR-NOT-17)", async () => {
    const t = token();
    const emailOff = await createBuyer("alerts-email-off");
    const inAppOff = await createBuyer("alerts-inapp-off");
    await db.notificationPreference.create({ data: { userId: emailOff.id, eventKey: "saved_search.alert", emailEnabled: false, inAppEnabled: true } });
    await db.notificationPreference.create({ data: { userId: inAppOff.id, eventKey: "saved_search.alert", emailEnabled: true, inAppEnabled: false } });
    const a = await search(emailOff.id, { q: t });
    const b = await search(inAppOff.id, { q: t });
    await product({ name: `Pref ${t} runner`, publishedAt: ago(1) });
    const r = await runSavedSearchAlerts(new Date());
    expect(r.affectedIds).toEqual(expect.arrayContaining([a.id, b.id]));
    expect(await db.notification.count({ where: { userId: emailOff.id } })).toBe(1);
    expect(await db.emailOutbox.count({ where: { toEmail: emailOff.email } })).toBe(0);
    expect(await db.notification.count({ where: { userId: inAppOff.id } })).toBe(0);
    expect(await db.emailOutbox.count({ where: { toEmail: inAppOff.email } })).toBe(1);
  });
});

describe("CRON-09 bounded runs (security review M2 L-6)", () => {
  it("handles at most maxSearches per run, least recently run first; the rest are first in line next run", async () => {
    expect(ALERT_RUN_MAX_SEARCHES).toBeGreaterThan(0);
    // Bring every due search in the database up to date, so only this test's searches are never-run.
    const at0 = new Date();
    await runSavedSearchAlerts(at0, { maxSearches: 100_000 });
    const t = token();
    const buyer = await createBuyer("alerts-bounded");
    const s1 = await search(buyer.id, { q: t, createdAt: ago(12) });
    const s2 = await search(buyer.id, { q: t, createdAt: ago(11) });
    const s3 = await search(buyer.id, { q: t, createdAt: ago(10) });
    await product({ name: `Bounded ${t} crate`, publishedAt: ago(1) });

    const at1 = new Date(at0.getTime() + 1000);
    const first = await runSavedSearchAlerts(at1, { maxSearches: 2 });
    expect(first.processed).toBe(2);
    const lastRun = async (id: string) => (await db.savedSearch.findUniqueOrThrow({ where: { id } })).lastRunAt?.toISOString() ?? null;
    expect(await lastRun(s1.id)).toBe(at1.toISOString());
    expect(await lastRun(s2.id)).toBe(at1.toISOString());
    expect(await lastRun(s3.id)).toBeNull();
    expect(first.affectedIds).toEqual(expect.arrayContaining([s1.id, s2.id]));

    // The next run starts with the one left over; its window still begins at its creation, so nothing is lost.
    const second = await runSavedSearchAlerts(at1, { maxSearches: 2 });
    expect(second.affectedIds).toContain(s3.id);
    expect(await lastRun(s3.id)).toBe(at1.toISOString());
    expect((await db.savedSearch.findUniqueOrThrow({ where: { id: s3.id } })).newMatchCount).toBe(1);
  });

  it("stops starting new searches once the time budget is spent", async () => {
    const at0 = new Date(Date.now() + 5000);
    await runSavedSearchAlerts(at0, { maxSearches: 100_000 });
    const t = token();
    const buyer = await createBuyer("alerts-time");
    const a = await search(buyer.id, { q: t, createdAt: ago(12) });
    const b = await search(buyer.id, { q: t, createdAt: ago(11) });
    let tick = 0;
    const clock = () => (tick += 60); // 60 ms per look: the second search would start at 120 ms > 100 ms
    const r = await runSavedSearchAlerts(new Date(at0.getTime() + 1000), { timeBudgetMs: 100, elapsedClock: clock });
    expect(r.processed).toBe(1);
    expect((await db.savedSearch.findUniqueOrThrow({ where: { id: a.id } })).lastRunAt).not.toBeNull();
    expect((await db.savedSearch.findUniqueOrThrow({ where: { id: b.id } })).lastRunAt).toBeNull();
  });
});
