// T2-30: the M2 half of journey J1 (spec 08 Flow 1, steps 1-4) end to end through the real UI, plus the saved / recent
// flow, on the seeded catalogue (packages/db/seed: PRD-5101 "Laminated Jute Shopping Bag", SUP-1001):
//   a guest opens the search overlay from the home page, searches "jute shopping bag" → filters the results (Made to
//   order) → opens the product → opens the supplier profile from the product's supplier rail → Send Inquiry → the
//   auth prompt → signs in → the inquiry modal resumes on the profile → sends it → INQ-… is created with status Sent and
//   the supplier's Owner is notified; then the signed-in buyer opens the product again (recorded as recently viewed),
//   saves it, and finds it in /buyer/saved and /buyer/recent.
// Runs at 375, 768 and 1280 px, each width with its own buyer and client IP (rate classes). Locally the buyer comes from
// the run's throwaway database; remotely from the test-support API (./harness.ts) when its secret is configured, else
// the journey skips. The database checks (inquiry row, notification row, recent / saved rows) run locally only, as in
// M1 (REMOTE); the supplier notification is also checked through NTF-01 as the seeded SUP-1001 Owner, which runs in both.
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { TEST_PASSWORD, db, isolateClient } from "../auth/helpers";
import {
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  isMobile,
} from "../design-system/helpers";
import { SUPPLIER_OWNER, signIn } from "../shell/helpers";
import { REMOTE, submitAuthForm } from "../remote";
import {
  JOURNEY_NEEDS_HARNESS,
  JOURNEY_RUNNABLE,
  buyerAccount,
  cleanUp,
  newNamespace,
  rolePage,
} from "./harness";

const WIDTHS = ["chromium-375", "chromium-768", "chromium-1280"];
const PRODUCT = "PRD-5101"; // seed: Laminated Jute Shopping Bag 40x35x15cm, SUP-1001, made to order
const TERM = "jute shopping bag"; // spec 08 Flow 1 step 1

interface Detail {
  product: {
    id: string;
    slug: string;
    name: string;
    supplier: { id: string; slug: string; name: string };
  };
}
interface Results {
  total: number;
  items: { id: string }[];
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function searchReady(page: Page) {
  await expect(page.locator("html[data-search-ready]")).toHaveCount(1);
}

async function results(page: Page) {
  await expect(page.getByTestId("search-loading")).toHaveCount(0, { timeout: 20_000 });
  return page.getByTestId("search-results");
}

/** The facet panel on wide screens; the "Filters" sheet below 768 px. */
async function facetScope(page: Page) {
  if (isMobile(page)) {
    await page.getByRole("button", { name: /^Filters/ }).click();
    return page.getByRole("dialog", { name: "Filters" });
  }
  return page.getByRole("complementary", { name: "Product filters" });
}

async function applyIfSheet(page: Page) {
  const sheet = page.getByRole("dialog", { name: "Filters" });
  if (await sheet.isVisible()) {
    await sheet.getByRole("button", { name: /^(Show \d+ Results?|Apply Filters)$/ }).click();
  }
}

async function catl02(page: Page, query: string): Promise<Results> {
  const res = await page.request.get(`/api/v1/catalog/products?${query}&pageSize=48&facets=false`);
  expect(res.status(), `CATL-02 ${query}`).toBe(200);
  return (await res.json()) as Results;
}

test.describe("@J1 M2 discovery journey", () => {
  test.skip(!JOURNEY_RUNNABLE, JOURNEY_NEEDS_HARNESS);

  test("@J1 @WF-001 @WF-113 @WF-003 @WF-005 @WF-006 @WF-007 @WF-009 @WF-131 @WF-012 guest finds a product and sends an inquiry: search → filter → product → supplier → Send Inquiry → sign in → resume → INQ- Sent, supplier notified; then saves it and sees it in saved and recent", async ({
    page,
    browser,
  }, info) => {
    test.skip(!WIDTHS.includes(info.project.name), "journey runs at 375, 768 and 1280 px");
    test.setTimeout(240_000);
    const ns = newNamespace("j1m2");
    await isolateClient(page);
    const buyer = await buyerAccount(page, ns);
    const seed = (
      (await (await page.request.get(`/api/v1/catalog/products/${PRODUCT}`)).json()) as Detail
    ).product;
    const productPath = `/p/${seed.slug}-${seed.id}`;
    const profilePath = `/s/${seed.supplier.slug}-${seed.supplier.id}`;

    try {
      // ---- 1. Search from the home page overlay (WF-001, WF-113 → WF-003) ----------------------------------------
      await page.goto("/");
      await searchReady(page);
      await page.keyboard.press("/");
      const overlay = page.getByRole("dialog", { name: "Search Tenzen" });
      await expect(overlay).toBeVisible();
      await page.getByTestId("search-overlay-input").fill(TERM);
      await expect(overlay.getByTestId("search-overlay-products")).toContainText(seed.name);
      await page.getByTestId("search-overlay-input").press("Enter");
      await expect(page).toHaveURL(/\/search\?q=jute\+shopping\+bag&type=products$/);
      const all = await catl02(page, `q=${encodeURIComponent(TERM)}`);
      expect(all.items.map((i) => i.id)).toContain(PRODUCT);
      let list = await results(page);
      await expect(list.locator("article")).toHaveCount(Math.min(all.total, 24));
      await expect(list.locator("article", { hasText: seed.name })).toHaveCount(1);
      await expectNoHorizontalOverflow(page);

      // ---- 2. Filter: Made to order (in the URL, as a chip; the grid equals CATL-02 with the same filter) ---------
      const scope = await facetScope(page);
      await scope.getByRole("checkbox", { name: /^Made to order/ }).check();
      await applyIfSheet(page);
      await expect(page).toHaveURL(/availability=made_to_order/);
      await expect(page.getByTestId("active-filters")).toContainText("Made to order");
      const filtered = await catl02(
        page,
        `q=${encodeURIComponent(TERM)}&availability=made_to_order`,
      );
      // A filter never widens the result. Compare with the unfiltered total read AFTER the filtered one: other
      // workers create approved made-to-order jute products in the same leaf while this runs (M3/M4 fixtures, e.g.
      // the T4-40 permission matrix), so a total read before the filter can be smaller than a later filtered one.
      // Rows are only added meanwhile, so filtered(t1) <= filtered(t2) <= all(t2) holds.
      const allAfter = await catl02(page, `q=${encodeURIComponent(TERM)}`);
      expect(filtered.total).toBeLessThanOrEqual(allAfter.total);
      expect(filtered.items.map((i) => i.id)).toContain(PRODUCT);
      list = await results(page);
      await expect(list.locator("article")).toHaveCount(Math.min(filtered.total, 24));
      const card = list.locator("article", { hasText: seed.name });
      await expect(card.getByRole("button", { name: "Contact Supplier" })).toBeVisible();
      await expectNoAxeViolations(page);

      // ---- 3. Product detail (WF-006; the sticky bar at 375 px is WF-007) -----------------------------------------
      await card.getByRole("link", { name: seed.name }).click();
      await expect(page).toHaveURL(new RegExp(`${escape(productPath)}$`));
      await expect(page.getByRole("heading", { level: 1, name: seed.name })).toBeVisible();
      await expect(page.getByTestId("pdp-buy-box")).toContainText(PRODUCT);
      if (isMobile(page)) {
        await expect(
          page.getByTestId("sticky-action-bar").getByRole("button", { name: "Send Inquiry" }),
        ).toBeVisible();
      }
      await expectNoHorizontalOverflow(page);

      // ---- 4. Supplier profile from the product's supplier rail (WF-009) -----------------------------------------
      const rail = page.getByTestId("pdp-supplier");
      await expect(rail).toContainText(seed.supplier.name);
      await rail.getByTestId("pdp-supplier-profile").click();
      await expect(page).toHaveURL(new RegExp(`${escape(profilePath)}$`));
      await searchReady(page);
      await expect(page.getByRole("heading", { level: 1, name: seed.supplier.name })).toBeVisible();
      await expect(page.getByTestId("profile-contact")).toHaveAttribute("data-mode", "via_tenzen");

      // ---- 5. Send Inquiry as a guest → auth prompt → sign in (WF-131) → the modal resumes (BR-AUTH-16) ----------
      await page.getByTestId("profile-send-inquiry").click();
      const prompt = page.getByRole("dialog", { name: "Sign in to send an inquiry" });
      await expect(prompt).toBeVisible();
      const signInLink = prompt.getByRole("link", { name: "Sign In" });
      expect(decodeURIComponent((await signInLink.getAttribute("href"))!)).toContain(
        `${profilePath}?resume=inquiry.${seed.supplier.id}`,
      );
      await signInLink.click();
      await expect(page).toHaveURL(/\/auth\/sign-in\?next=/);
      await expect(page.locator("html[data-auth-ready]")).toHaveCount(1);
      await page.getByLabel("Work email").fill(buyer.email);
      await page.getByRole("textbox", { name: "Password", exact: true }).fill(TEST_PASSWORD);
      await submitAuthForm(page, page.getByRole("button", { name: "Sign In" }));

      const modal = page.getByRole("dialog", { name: "Send inquiry" });
      await expect(modal).toBeVisible({ timeout: 15_000 });
      await expect(page).toHaveURL(new RegExp(`${escape(profilePath)}$`));
      await expect(modal.getByTestId("inquiry-message")).toHaveValue(
        new RegExp(escape(seed.supplier.name)),
      );
      const message = `We are looking for 5,000 laminated jute shopping bags with a two-colour print for Hamburg (fictional ${randomUUID().slice(0, 6)}).`;
      await modal.getByTestId("inquiry-quantity").fill("5000");
      await modal.getByTestId("inquiry-unit").fill("pieces");
      await modal.getByTestId("inquiry-message").fill(message);
      await expectNoAxeViolations(page);
      await modal.getByTestId("inquiry-submit").click();

      // ---- 6. INQ- created and Sent; the supplier is notified (INQ-01, BR-NOT-01) --------------------------------
      const done = page.getByRole("dialog", { name: "Inquiry sent" });
      const ok = done.getByTestId("inquiry-success-message");
      await expect(ok).toBeVisible();
      await expect(ok).toContainText(
        new RegExp(`Inquiry INQ-\\d+ sent to ${escape(seed.supplier.name)}`),
      );
      const inqId = (await ok.textContent())!.match(/INQ-\d+/)![0];
      await done.getByTestId("inquiry-success-close").click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      // Signed in, the buyer now sees the contact details the supplier shares with buyers (BR-ACC-10).
      await page.reload();
      await expect(page.getByTestId("profile-contact")).toHaveAttribute("data-mode", "shown");

      // The SUP-1001 Owner's supplier workspace feed holds the inquiry notification (NTF-01; local and remote).
      const supplier = await rolePage(browser);
      await signIn(supplier, SUPPLIER_OWNER);
      await expect
        .poll(async () => {
          const r = await supplier.request.get("/api/v1/notifications?workspace=supplier&limit=50");
          if (r.status() !== 200) return [];
          return ((await r.json()) as { items: { link: string }[] }).items.map((n) => n.link);
        })
        .toContain(`/supplier/inquiries/${inqId}`);
      await supplier.context().close();

      if (!REMOTE) {
        const row = await db.inquiry.findUniqueOrThrow({
          where: { publicId: inqId },
          include: { supplier: { select: { id: true, publicId: true } } },
        });
        expect(row).toMatchObject({
          status: "sent",
          quantity: 5000,
          unit: "pieces",
          productId: null,
          createdById: buyer.id,
        });
        expect(row.supplier.publicId).toBe(seed.supplier.id);
        const msg = await db.message.findFirstOrThrow({
          where: { threadType: "inquiry", threadId: row.id },
        });
        expect(msg.body).toBe(message);
        const owner = await db.membership.findFirstOrThrow({
          where: { companyKind: "supplier", supplierCompanyId: row.supplier.id, role: "owner" },
          select: { userId: true },
        });
        const notes = await db.notification.findMany({
          where: { type: "inquiry.received", link: `/supplier/inquiries/${inqId}` },
        });
        expect(notes.map((n) => n.userId)).toContain(owner.userId);
      }

      // ---- 7. Back to the product signed in: recorded as viewed (RECV-02), saved with the heart (SAVE-02) --------
      await page.goto(productPath);
      await searchReady(page);
      const heart = isMobile(page)
        ? page.getByTestId("sticky-action-bar").getByRole("button", { name: `Save ${seed.name}` })
        : page.getByTestId("pdp-buy-box").getByRole("button", { name: `Save ${seed.name}` });
      await expect(heart).toHaveAttribute("aria-pressed", "false");
      await heart.click();
      await expect(heart).toHaveAttribute("aria-pressed", "true");
      if (!REMOTE) {
        const prod = await db.product.findUniqueOrThrow({
          where: { publicId: PRODUCT },
          select: { id: true },
        });
        await expect
          .poll(() => db.recentView.count({ where: { userId: buyer.id, productId: prod.id } }))
          .toBe(1);
        await expect
          .poll(() =>
            db.savedItem.count({
              where: { userId: buyer.id, itemType: "product", itemId: prod.id },
            }),
          )
          .toBe(1);
      }

      // ---- 8. Saved products (WF-012) ---------------------------------------------------------------------------
      await page.goto("/buyer/saved?tab=products");
      await expect(page.getByRole("heading", { level: 1, name: "Saved Products" })).toBeVisible();
      const saved = page.getByTestId("saved-item");
      await expect(saved).toHaveCount(1);
      await expect(saved.first()).toHaveAttribute("data-item-id", PRODUCT);
      await expect(saved.first().getByRole("link", { name: seed.name })).toHaveAttribute(
        "href",
        new RegExp(`${escape(productPath)}$`),
      );
      await expect(page.getByTestId("saved-count")).toHaveText(/^1 product saved\./);
      await expectNoHorizontalOverflow(page);

      // ---- 9. Recently viewed (/buyer/recent, RECV-01) and the recent strip on search --------------------------
      await page.goto("/buyer/recent");
      await expect(page.getByRole("heading", { level: 1, name: "Recently Viewed" })).toBeVisible();
      const recent = page.getByTestId("recent-item");
      await expect(recent).toHaveCount(1);
      await expect(recent.first()).toHaveAttribute("data-item-id", PRODUCT);
      await expect(recent.first()).toContainText(seed.name);
      await expect(
        recent.first().getByRole("button", { name: `Save ${seed.name}` }),
      ).toHaveAttribute("aria-pressed", "true");
      await expectNoHorizontalOverflow(page);
      await expectNoAxeViolations(page);

      await page.goto(`/search?q=${encodeURIComponent(TERM).replace(/%20/g, "+")}`);
      await results(page);
      const strip = page.getByTestId("search-recently-viewed");
      await expect(strip.getByRole("heading", { name: "Recently viewed" })).toBeVisible();
      await expect(strip).toContainText(seed.name);
    } finally {
      await cleanUp(page, [ns]);
    }
  });
});
