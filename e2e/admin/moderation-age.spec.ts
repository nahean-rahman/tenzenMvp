// BR-PRD-16: the moderation queue shows each listing's age (spec 06 §6 "age"; 24 h turnaround target, spec 01).
// Asserted: the Waiting value in hours under 48 h, in days from 48 h, with the submitted date as its title, at every
// width. Not built, so not asserted: any marker of the 24 h target itself (reported as a defect).
import { expect, test } from "@playwright/test";
import { NEEDS_STAFF_FIXTURE, REMOTE } from "../remote";
import { db, loaded, makePendingProduct, ready, shown, staffPage } from "./fixtures";

const HOUR = 3_600_000;

test.describe("@WF-063 moderation queue age (BR-PRD-16)", () => {
  test.skip(REMOTE, NEEDS_STAFF_FIXTURE);

  test("@WF-063 each listing shows how long it has waited", async ({ page }) => {
    // Defect (QA M1, BR-PRD-16): below 768px the queue cards have no Waiting field, so the age is not shown at all
    // (queue-screen.tsx "waiting" column has no `mobile` slot). Remove this line once the cards show the age.
    test.fail(
      (page.viewportSize()?.width ?? 1280) < 768,
      "BR-PRD-16: queue cards (< 768px) do not show the age",
    );
    const tag = `age${Date.now().toString(36)}`;
    const fresh = await makePendingProduct(`${tag} fresh`);
    const day = await makePendingProduct(`${tag} day`);
    const old = await makePendingProduct(`${tag} old`);
    const at = (h: number) => new Date(Date.now() - h * HOUR - 5 * 60_000);
    await db.product.update({ where: { id: day.product.id }, data: { updatedAt: at(30) } });
    await db.product.update({ where: { id: old.product.id }, data: { updatedAt: at(73) } });

    await staffPage(page, ["moderator"]);
    await page.goto("/admin/moderation");
    await ready(page);
    await loaded(page);
    await page.getByTestId("queue-search").fill(`E2E ${tag}`);
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await loaded(page);
    const row = (name: string) => shown(page.locator("tr, li").filter({ hasText: name }));
    for (const [p, text] of [
      [fresh, "<1h"],
      [day, "30h"],
      [old, "3d"],
    ] as const) {
      const r = row(p.name);
      await expect(r).toBeVisible();
      await expect(r.locator("time")).toHaveText(text);
      await expect(r.locator("time")).toHaveAttribute(
        "title",
        /^Submitted \d{1,2} [A-Z][a-z]{2} \d{4}$/,
      );
    }
    // Oldest first (BR-PRD-16 / FF_MODERATION_PRIORITY off).
    const names = await page
      .getByTestId("queue-product-link")
      .filter({ visible: true })
      .allTextContents();
    expect(names.filter((n) => n.includes(tag))).toEqual([old.name, day.name, fresh.name]);
  });
});
