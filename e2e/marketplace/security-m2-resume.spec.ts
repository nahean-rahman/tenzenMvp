// Security review M2 L-5: `?resume=save.<ID>` performs a write (SAVE-02), so it runs on return only when this tab
// started the sign-in for that save (one-time sessionStorage marker, BR-AUTH-16 flow unchanged; covered by the WF-005
// "guest's save … finishes after it" journey). A crafted link opened by a signed-in buyer saves nothing: the page
// points at Save and waits for a click. Uses its own fictional buyer in the run's throwaway database (NEEDS_DB).
import { expect, test, type Page } from "@playwright/test";
import { createUser, db } from "../auth/helpers";
import { NEEDS_DB, REMOTE } from "../remote";
import { signInFresh } from "../supplier/helpers";

async function publicProduct() {
  const p = await db.product.findFirst({
    where: {
      status: "approved",
      archivedAt: null,
      deletedAt: null,
      supplier: { status: "active", deletedAt: null, verificationLevel: { not: "unverified" } },
      category: { status: "active", visibility: "public" },
    },
    orderBy: { createdAt: "asc" },
    select: { id: true, publicId: true, slug: true, name: true },
  });
  if (!p) throw new Error("no public product in the seed");
  return p;
}

async function freshBuyer(page: Page, tag: string) {
  const u = await createUser({ tag, name: "Ines Moreau (fictional)", buyerCompany: true });
  await signInFresh(page, u.email);
  return u;
}

const savedCount = (userId: string, itemId: string) => db.savedItem.count({ where: { userId, itemId } });

test.describe("@WF-006 @WF-005 crafted resume=save links do not save (security M2 L-5)", () => {
  test.beforeEach(() => {
    test.skip(REMOTE, NEEDS_DB);
  });

  test("@WF-006 product page: no save without a click; the click saves", async ({ page }) => {
    const p = await publicProduct();
    const buyer = await freshBuyer(page, "l5-pdp");
    await page.goto(`/p/${p.slug}-${p.publicId}?resume=save.${p.publicId}`);
    await expect(page).toHaveURL(new RegExp(`/p/${p.slug}-${p.publicId}$`));
    await expect(page.getByText("Save this product?")).toBeVisible();
    // Give a would-be automatic save time to land, then check nothing was written.
    await page.waitForTimeout(1500);
    expect(await savedCount(buyer.id, p.id)).toBe(0);

    await page.getByRole("button", { name: `Save ${p.name}` }).filter({ visible: true }).first().click();
    await expect.poll(() => savedCount(buyer.id, p.id)).toBe(1);
  });

  test("@WF-005 search results: no save without a click", async ({ page }) => {
    const p = await publicProduct();
    const buyer = await freshBuyer(page, "l5-search");
    await page.goto(`/search?q=${encodeURIComponent(p.name)}&resume=save.${p.publicId}`);
    await expect(page).not.toHaveURL(/resume=/);
    await expect(page.getByText(`Save ${p.publicId}?`)).toBeVisible();
    await page.waitForTimeout(1500);
    expect(await savedCount(buyer.id, p.id)).toBe(0);
  });
});
