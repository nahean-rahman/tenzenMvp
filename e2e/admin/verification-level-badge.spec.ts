// BR-VER-14: the verification badge reflects verification_level (Verified, Verified Exporter, Audited Factory) and
// there is no verification badge for Unverified. M1 shows the badge on WF-061 Supplier Management (Level column).
import { expect, test } from "@playwright/test";
import { NEEDS_STAFF_FIXTURE, REMOTE } from "../remote";
import { db, loaded, makeSupplier, ready, shown, staffPage } from "./fixtures";

const LEVELS = [
  { level: "verified", label: "Verified", tone: "teal" },
  { level: "verified_exporter", label: "Verified Exporter", tone: "teal" },
  { level: "audited", label: "Audited Factory", tone: "action" },
] as const;

test.describe("@WF-061 verification level badge (BR-VER-14)", () => {
  test.skip(REMOTE, NEEDS_STAFF_FIXTURE);

  test("@WF-061 each level shows its badge; an unverified supplier shows no verification badge", async ({
    page,
  }) => {
    const tag = `Badge${Date.now().toString(36)}`;
    const rows: { name: string; level: string }[] = [];
    for (const l of [...LEVELS.map((x) => x.level), "unverified" as const]) {
      const s = await makeSupplier({
        level: l === "unverified" ? "unverified" : "verified",
        name: `E2E ${tag} ${l} Ltd (fictional)`,
      });
      if (l !== "unverified" && l !== "verified")
        await db.supplierCompany.update({ where: { id: s.id }, data: { verificationLevel: l } });
      rows.push({ name: s.legalName, level: l });
    }
    // B-46 (approved D-31): a support-only user holds no Admin console; a Moderator views suppliers (B-27).
    await staffPage(page, ["moderator"], "badge");
    await page.goto(`/admin/suppliers?q=${encodeURIComponent(`E2E ${tag}`)}`);
    await ready(page);
    await loaded(page);
    const row = (name: string) => shown(page.locator("tr, li").filter({ hasText: name }));

    for (const { level, label, tone } of LEVELS) {
      const r = row(`E2E ${tag} ${level} Ltd (fictional)`);
      await expect(r).toBeVisible();
      const badge = r
        .locator(`[data-tone="${tone}"]`)
        .filter({ hasText: new RegExp(`^${label}$`) });
      await expect(badge).toHaveCount(1);
      // The badge carries its shield / check icon (decorative, next to the text label).
      await expect(badge.locator('span[aria-hidden="true"] svg')).toHaveCount(1);
    }
    const unverified = row(`E2E ${tag} unverified Ltd (fictional)`);
    await expect(unverified).toBeVisible();
    for (const { label } of LEVELS) {
      await expect(
        unverified
          .locator('[data-tone="teal"], [data-tone="action"]')
          .filter({ hasText: new RegExp(`^${label}$`) }),
      ).toHaveCount(0);
    }
    // Staff still see the level as plain neutral text, never as a trust badge.
    await expect(
      unverified.locator('[data-tone="neutral"]').filter({ hasText: /^Unverified$/ }),
    ).toHaveCount(1);
  });
});
