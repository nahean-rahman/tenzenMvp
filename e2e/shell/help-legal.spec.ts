// UX review M0 (WF-116/122/131/132): every recovery and consent link on the M0 screens resolves to a real page.
// /help is the Help Center landing (also the target of "Contact Support" until /contact ships); /legal/:doc carry the
// full draft texts (SEO-17), each clearly marked "DRAFT – not legal advice" with the "DRAFT – not approved" banner
// until LEGAL_TEXT_APPROVED is true. (QA journeys, extended by frontend.)
import { expect, test, type Page } from "@playwright/test";
import { ready } from "../auth/helpers";
import { expectNoAxeViolations, expectNoHorizontalOverflow, hydrated } from "./helpers";

const LEGAL = [
  ["terms", "Terms of Use"],
  ["privacy", "Privacy Policy"],
  ["cookies", "Cookie Policy"],
  ["supplier-terms", "Supplier Terms"],
  ["buyer-terms", "Buyer Terms"],
  ["refund", "Refund Policy"],
  ["shipping", "Shipping Policy"],
  ["dispute-resolution", "Dispute Policy"],
  ["prohibited-items", "Prohibited Items"],
] as const;

/** Each href answers 200 (no 404) when requested directly. */
async function expectResolves(page: Page, hrefs: string[]) {
  for (const href of new Set(hrefs)) {
    const res = await page.request.get(href.split("#")[0]!);
    expect(res.status(), href).toBe(200);
  }
}

test.describe("@WF-116 help and policy pages", () => {
  test("@WF-116 footer Help, Contact and Policies links open real pages, each policy marked DRAFT", async ({
    page,
  }) => {
    await page.goto("/");
    await hydrated(page);
    const footer = page.getByTestId("site-footer");
    const hrefs: string[] = [];
    for (const col of ["Support", "Policies"]) {
      for (const a of await footer.getByRole("navigation", { name: col }).getByRole("link").all()) {
        const href = await a.getAttribute("href");
        if (href?.startsWith("/help") || href?.startsWith("/legal/")) hrefs.push(href);
      }
    }
    // WF-130 Contact Us exists since T2-22, so the footer links there instead of the Help Center note.
    const contact = footer.getByRole("link", { name: "Contact", exact: true });
    await expect(contact).toHaveAttribute("href", "/contact");
    hrefs.push("/contact");
    // Every policy page is linked from the footer (Dispute Policy from Support, the rest from Policies).
    expect(new Set(hrefs.filter((h) => h.startsWith("/legal/")))).toEqual(
      new Set(LEGAL.map(([slug]) => `/legal/${slug}`)),
    );
    await expectResolves(page, hrefs);

    await footer.getByRole("link", { name: "Privacy" }).click();
    await expect(page).toHaveURL(/\/legal\/privacy$/);
    const doc = page.getByTestId("legal-page");
    await expect(doc.getByRole("heading", { level: 1 })).toHaveText("Privacy Policy");
    await expect(doc.getByTestId("draft-label")).toHaveText("DRAFT – not legal advice");
    await expect(doc.getByTestId("legal-draft-banner")).toContainText(
      "This Privacy Policy is a draft. It has not been approved or published yet",
    );
    await expect(doc.getByTestId("legal-effective-date")).toHaveText(
      "Effective date: [to be set on approval]",
    );
    await expect(page).toHaveTitle("Privacy Policy (Draft) | Tenzen.shop");
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });

  test("@WF-116 every policy page is a labelled draft and links to the others", async ({
    page,
  }) => {
    for (const [slug, title] of LEGAL) {
      const res = await page.goto(`/legal/${slug}`);
      expect(res?.status(), slug).toBe(200);
      const doc = page.getByTestId("legal-page");
      await expect(doc.getByRole("heading", { level: 1 })).toHaveText(title);
      await expect(doc.getByTestId("draft-label")).toHaveText("DRAFT – not legal advice");
      // SEO-17: LEGAL_TEXT_APPROVED is unset (false) in every test run, so the banner shows.
      await expect(doc.getByTestId("legal-draft-banner")).toContainText("DRAFT – not approved");
      await expect(doc.getByTestId("legal-effective-date")).toContainText(
        "[to be set on approval]",
      );
      // The full text: a contents list whose entries open the numbered sections below it.
      const sections = doc.getByTestId("legal-body").locator("section");
      const entries = doc.getByTestId("legal-contents").getByRole("link");
      expect(await sections.count(), slug).toBeGreaterThan(2);
      await expect(entries).toHaveCount(await sections.count());
      await expect(page).toHaveTitle(`${title} (Draft) | Tenzen.shop`);
      await expect(doc.getByRole("link", { name: title, exact: true })).toHaveCount(0);
      await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    }
  });

  test("@WF-116 the Help Center is a labelled draft with the contact note and no invented details", async ({
    page,
  }) => {
    await page.goto("/help#contact");
    await hydrated(page);
    const help = page.getByTestId("help-center");
    await expect(help.getByRole("heading", { level: 1 })).toHaveText("Help Center");
    await expect(help.getByTestId("draft-label")).toHaveText("Draft");
    // D-18: labelled placeholder for contact details.
    await expect(page.getByTestId("help-contact")).toContainText(
      "Contact details pending confirmation",
    );
    await expect(page.getByTestId("help-contact")).not.toContainText(/@|\+\d/);
    const hrefs = await help
      .getByRole("link")
      .evaluateAll((els) => els.map((e) => e.getAttribute("href") ?? ""));
    await expectResolves(
      page,
      hrefs.filter((h) => h.startsWith("/")),
    );
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });
});

test.describe("@WF-122 not-found links", () => {
  test("@WF-122 every 404 action resolves; unknown policy docs are 404", async ({ page }) => {
    await page.goto("/no-such-page-zz9");
    await hydrated(page);
    const box = page.getByTestId("not-found");
    await expect(box.getByRole("link", { name: "Browse Products" })).toHaveAttribute("href", "/");
    await expect(box.getByRole("link", { name: "Contact Support" })).toHaveAttribute(
      "href",
      "/help",
    );
    const hrefs = await box
      .getByRole("link")
      .evaluateAll((els) => els.map((e) => e.getAttribute("href") ?? ""));
    expect(hrefs).toHaveLength(3);
    await expectResolves(page, hrefs);

    const res = await page.goto("/legal/not-a-policy");
    expect(res?.status()).toBe(404);
    await expect(page.getByTestId("not-found")).toBeVisible();
  });
});

test.describe("@WF-132 @WF-131 consent and recovery links on the auth screens", () => {
  test("@WF-132 the Terms and Privacy links users agree to open the DRAFT policies", async ({
    page,
  }) => {
    await page.goto("/auth/sign-up?type=buyer");
    await ready(page);
    const card = page.getByTestId("sign-up-card");
    const terms = card.getByRole("link", { name: "Terms", exact: true });
    const privacy = card.getByRole("link", { name: "Privacy Policy" });
    await expect(terms).toHaveAttribute("href", "/legal/terms");
    await expect(privacy).toHaveAttribute("href", "/legal/privacy");
    await expectResolves(page, ["/legal/terms", "/legal/privacy"]);
    await terms.click();
    await expect(page).toHaveURL(/\/legal\/terms$/);
    await expect(page.getByTestId("draft-label")).toHaveText("DRAFT – not legal advice");
  });

  test("@WF-131 @WF-132 auth top bar Help Center and Contact Us resolve", async ({ page }) => {
    await page.goto("/auth/sign-in");
    await ready(page);
    const bar = page.getByTestId("auth-topbar");
    await expect(bar.getByRole("link", { name: "Help Center" })).toHaveAttribute("href", "/help");
    await expect(bar.getByRole("link", { name: "Contact Us" })).toHaveAttribute(
      "href",
      "/help#contact",
    );
    await expectResolves(page, ["/help"]);
    await bar.getByRole("link", { name: "Contact Us" }).click();
    await expect(page).toHaveURL(/\/help#contact$/);
    await expect(page.getByTestId("help-contact")).toBeVisible();
  });
});
