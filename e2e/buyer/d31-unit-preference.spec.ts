// @WF-029 units preference (BR-ACC-16, B-64 (a), approved D-31; FF_UNIT_PREFERENCE, turned on here and restored):
// a buyer picks Imperial on "Language & Region" (ME-03 stores `users.units`), the choice survives a reload (ME-01), and
// a product stored per kg shows its MOQ and unit price in lb on the product page (WF-006), marked ≈. Counted units are
// never converted (unit tests). Runs once, at the wide project, because it flips a global flag; needs direct DB
// access (flag row, fixtures), so it skips remotely.
import { expect, test, type Page } from "@playwright/test";
import { createUser, db, isolateClient } from "../auth/helpers";
import { NEEDS_DB, REMOTE } from "../remote";
import { expectNoAxeViolations, expectNoHorizontalOverflow, pickOption, signInFresh } from "../supplier/helpers";

test.skip(REMOTE, NEEDS_DB);
const WIDE = "chromium-1280";

async function flagOn(page: Page): Promise<() => Promise<void>> {
  const key = "FF_UNIT_PREFERENCE";
  const before = await db.featureFlag.findUnique({ where: { key } });
  await db.featureFlag.upsert({ where: { key }, create: { key, enabled: true }, update: { enabled: true } });
  // The app caches flags for 10 s; CFG-01 shows when the row applies.
  await expect
    .poll(
      async () =>
        ((await (await page.request.get("/api/v1/config")).json()) as { features: Record<string, boolean> })
          .features[key],
      { timeout: 20_000, intervals: [1_000] },
    )
    .toBe(true);
  return async () => {
    if (before) await db.featureFlag.update({ where: { key }, data: { enabled: before.enabled } });
    else await db.featureFlag.delete({ where: { key } });
  };
}

test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

test("@WF-029 @WF-006 Imperial units are saved on Language & Region and convert a per-kg product's MOQ and price", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== WIDE, "flips a global flag: one project only");
  // A public product stored per kg (the seed lists several), with a price and an MOQ.
  const product = await db.product.findFirst({
    where: {
      unit: "kg",
      status: "approved",
      archivedAt: null,
      deletedAt: null,
      priceMinMinor: { not: null },
      moq: { gte: 50 }, // ≥ 100 lb, so the display rounds to a whole number
      supplier: { status: "active", deletedAt: null, verificationLevel: { not: "unverified" } },
      category: { status: "active", visibility: "public" },
    },
    select: { slug: true, publicId: true, moq: true },
  });
  test.skip(!product, "no public per-kg product in this database");

  const restore = await flagOn(page);
  try {
    const u = await createUser({ tag: "wf029-units", name: "Una Imperial (fictional)", buyerCompany: true });
    await signInFresh(page, u.email);
    await page.goto("/buyer/settings/region");
    const units = page.getByRole("combobox", { name: /Units/ });
    await expect(units).toBeVisible();
    await expect(units).toContainText("Metric");
    await expectNoAxeViolations(page);
    await expectNoHorizontalOverflow(page);

    await pickOption(page, /Units/, /^Imperial/);
    await page.getByTestId("region-save").click();
    await expect(page.getByText("Language and region saved")).toBeVisible();
    await expect.poll(async () => (await db.user.findUniqueOrThrow({ where: { id: u.id } })).units).toBe("imperial");

    await page.reload();
    await expect(page.getByRole("combobox", { name: /Units/ })).toContainText("Imperial");

    // WF-006: MOQ in lb (500 kg ≈ 1,102 lb), price per lb marked ≈.
    await page.goto(`/p/${product!.slug}-${product!.publicId}`);
    const lb = Math.round(product!.moq! * 2.20462262).toLocaleString("en-US");
    await expect(page.getByTestId("pdp-moq")).toContainText(`${lb} lb`);
    await expect(page.getByTestId("pdp-price")).toContainText("/ lb");
    await expect(page.getByTestId("pdp-price")).toContainText("≈");
  } finally {
    await restore();
  }
});
