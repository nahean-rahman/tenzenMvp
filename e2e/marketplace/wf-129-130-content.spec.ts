// WF-129 About Us and WF-130 Contact Us (T2-22), plus the spec 03 §A info pages /how-it-works, /trade-assurance and
// /sell (no wireframe; B-35 / D-19 DRAFT). Static content marked DRAFT; contact facts are labelled placeholders and the
// wireframes' phone, email, address, DBID number, founding year and map are absent (BR-DISC-07 rejected, D-18, B-03).
// The contact form (CONT-01) shows under FF_CONTACT_FORM_TICKETS (B-35 approved): a guest's message is received, a
// signed-in buyer's or supplier's becomes their ticket. Metadata and
// canonical URLs come from the site URL (ADR-007); every staging-config response is noindex (BR-MKT-04).
import { expect, test, type Page } from "@playwright/test";
import { isolateClient, siteAbs } from "../auth/helpers";
import {
  BUYER_OWNER,
  SUPPLIER_OWNER,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  signIn,
} from "../supplier/helpers";

/** BR-DISC-07: the wireframes' real-looking contact facts never render. */
const REJECTED = [
  /\+880/,
  /1601-622105/,
  /gmail\.com/i,
  /Tejgaon/i,
  /Tejkunipara/i,
  /DBID/i,
  /Founded 2021/i,
];

async function expectNoRejectedContent(page: Page) {
  const text = await page.locator("main").innerText();
  for (const re of REJECTED) expect(text, String(re)).not.toMatch(re);
}

/** ADR-007 §3: title, description, canonical and og:url from the site URL (never the Host header). */
async function expectPublicMeta(page: Page, path: string, title: RegExp) {
  await expect(page).toHaveTitle(title);
  const canonical = await page.locator('link[rel="canonical"]').getAttribute("href");
  expect(canonical).toBe(siteAbs(path));
  await expect(page.locator('meta[property="og:url"]')).toHaveAttribute("content", canonical!);
  const description = await page.locator('meta[name="description"]').getAttribute("content");
  expect(description?.length ?? 0).toBeGreaterThan(20);
  expect(description!.length).toBeLessThanOrEqual(160);
}

// Own client IP per test: public and account pages share the per-IP rate classes (QA T2-28/T2-29).
test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

test.describe("@WF-129 about us", () => {
  test("@WF-129 a guest reads the DRAFT story with placeholder facts, the steps and the CTAs", async ({
    page,
  }) => {
    const res = await page.goto("/about");
    expect(res?.status()).toBe(200);
    expect(res?.headers()["x-robots-tag"]).toContain("noindex");
    const about = page.getByTestId("about-page");
    await expect(
      about.getByRole("heading", {
        level: 1,
        name: "Connecting Bangladesh to the world, one verified trade at a time",
      }),
    ).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(about.getByTestId("draft-label")).toHaveText("DRAFT – not legal advice");
    await expect(about.getByTestId("draft-notice")).toBeVisible();
    for (const h of [
      "Why We Started",
      "Where We Operate",
      "How Tenzen Works",
      "What Makes Us Different",
    ])
      await expect(about.getByRole("heading", { level: 2, name: h })).toBeVisible();
    await expect(about.getByTestId("about-steps").getByRole("listitem")).toHaveCount(4);
    // D-18 / B-03: the head office is a labelled placeholder.
    await expect(about.getByTestId("about-where").getByTestId("pending-fact")).toContainText(
      "Pending confirmation",
    );
    await expectNoRejectedContent(page);
    // Footer "Careers" / "Press" anchors land on real sections.
    await expect(page.locator("#careers")).toBeAttached();
    await expect(page.locator("#press")).toBeAttached();
    // One orange primary in the CTA region; both targets are real pages.
    const cta = about.getByTestId("about-cta");
    await expect(cta.locator('[data-variant="primary"]')).toHaveCount(1);
    await expect(cta.getByRole("link", { name: "Contact Us" })).toHaveAttribute("href", "/contact");
    await expect(cta.getByRole("link", { name: "Become a Seller" })).toHaveAttribute(
      "href",
      "/sell",
    );
    await expectPublicMeta(page, "/about", /^About Us \| Tenzen\.shop$/);
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    await cta.getByRole("link", { name: "Become a Seller" }).click();
    await expect(page).toHaveURL(/\/sell$/);
    await expect(page.getByTestId("sell-page")).toBeVisible();
  });
});

test.describe("@WF-130 contact us", () => {
  test("@WF-130 a guest sees placeholder details and sends a message through the contact form (FF_CONTACT_FORM_TICKETS)", async ({
    page,
  }) => {
    const res = await page.goto("/contact");
    expect(res?.status()).toBe(200);
    expect(res?.headers()["x-robots-tag"]).toContain("noindex");
    const contact = page.getByTestId("contact-page");
    await expect(
      contact.getByRole("heading", {
        level: 1,
        name: "We’re here to help you trade with confidence",
      }),
    ).toBeVisible();
    const details = contact.getByTestId("contact-details");
    // D-18 (UX-15): contact facts carry the placeholder label, not the D-19 legal "DRAFT – not legal advice" one.
    await expect(details.getByTestId("placeholder-label")).toHaveText(
      "Placeholder – pending confirmation",
    );
    await expect(details.getByTestId("draft-label")).toHaveCount(0);
    await expect(details.getByTestId("contact-placeholder")).toHaveText(
      "Contact details pending confirmation",
    );
    await expect(details.getByTestId("pending-fact")).toHaveCount(3);
    for (const label of ["Phone", "Email", "Office"]) await expect(details).toContainText(label);
    // No map embed and no social URLs until confirmed (BR-DISC-07).
    await expect(contact.getByTestId("contact-map-placeholder")).toBeVisible();
    await expect(contact.locator("iframe")).toHaveCount(0);
    await expect(contact.locator('a[href*="facebook"], a[href*="linkedin"]')).toHaveCount(0);
    await expectNoRejectedContent(page);

    // FF_CONTACT_FORM_TICKETS (B-35 approved): the form (CONT-01) replaces the sign-in / Help Center routes.
    const message = contact.getByTestId("contact-message");
    const form = message.getByTestId("contact-form");
    await expect(form).toBeVisible();
    await expect(message.getByTestId("contact-sign-in")).toHaveCount(0);
    await expect(message.locator('[data-variant="primary"]')).toHaveCount(1);
    await expect(contact.getByTestId("contact-vendor").getByRole("link")).toHaveAttribute(
      "href",
      "/sell",
    );
    await expectPublicMeta(page, "/contact", /^Contact Us \| Tenzen\.shop$/);
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    // Validation, then a guest message: received (no account, so no ticket) and acknowledged.
    await form.getByTestId("contact-submit").click();
    await expect(form.getByText("Enter your name.")).toBeVisible();
    await expect(form.getByText("Write at least 10 characters so we can help.")).toBeVisible();
    await form.getByRole("textbox", { name: "Your name" }).fill("Ola Nordmann (fictional)");
    await form.getByRole("textbox", { name: "Email" }).fill("ola.nordmann@example.test");
    await form.getByRole("textbox", { name: "Message" }).fill("Hello there, a question about jute sacks.");
    await form.getByTestId("contact-submit").click();
    const sent = message.getByTestId("contact-sent");
    await expect(sent).toContainText("Message sent");
    await expect(sent).toContainText("We received your message and reply by email.");
    await expect(sent).toBeFocused();
    await expectNoAxeViolations(page);
  });

  test("@WF-130 a signed-in buyer's or supplier's message becomes their support ticket (B-35)", async ({
    page,
  }) => {
    test.skip(test.info().project.name !== "chromium-1280", "role variants, one width is enough");
    for (const [email, portal] of [
      [BUYER_OWNER, "buyer"],
      [SUPPLIER_OWNER, "supplier"],
    ] as const) {
      await page.context().clearCookies();
      await signIn(page, email);
      await page.goto("/contact");
      const message = page.getByTestId("contact-message");
      const form = message.getByTestId("contact-form");
      await expect(message.getByTestId("contact-create-ticket"), portal).toHaveCount(0);
      await expect(message.getByTestId("contact-help"), portal).toHaveCount(0);
      // Prefilled from the account.
      await expect(form.getByRole("textbox", { name: "Email" }), portal).toHaveValue(email);
      const subject = `Contact form ${portal} ${Date.now()} (fictional)`;
      await form.getByRole("textbox", { name: "Subject" }).fill(subject);
      await form.getByRole("textbox", { name: "Message" }).fill("A question about payment clearance (fictional).");
      await form.getByTestId("contact-submit").click();
      const sent = message.getByTestId("contact-sent");
      await expect(sent, portal).toContainText(/Your message is ticket TKT-\d+; we reply by email\./);
      if (portal === "buyer") await expectNoAxeViolations(page);
      const id = /TKT-\d+/.exec((await sent.innerText()) ?? "")![0];
      // The ticket is the requester's own (RTKT-03), category Other.
      await page.goto(`/${portal}/support/${id}`);
      const detail = page.getByTestId("ticket-detail");
      await expect(detail, portal).toHaveAttribute("data-status", "open");
      await expect(detail.getByRole("heading", { level: 1 }), portal).toHaveText(subject);
      await expect(detail, portal).toContainText("Other");
    }
  });
});

test.describe("@WF-129 @WF-130 info pages", () => {
  const PAGES = [
    {
      path: "/how-it-works",
      testId: "how-it-works-page",
      title: /^How Tenzen Works \| Tenzen\.shop$/,
    },
    {
      path: "/trade-assurance",
      testId: "trade-assurance-page",
      title: /^Trade Assurance \| Tenzen\.shop$/,
    },
    { path: "/sell", testId: "sell-page", title: /^Sell on Tenzen \| Tenzen\.shop$/ },
  ] as const;

  for (const p of PAGES) {
    test(`@WF-129 ${p.path} renders as a DRAFT info page with its own canonical`, async ({
      page,
    }) => {
      const res = await page.goto(p.path);
      expect(res?.status()).toBe(200);
      expect(res?.headers()["x-robots-tag"]).toContain("noindex");
      const root = page.getByTestId(p.testId);
      await expect(root.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
      await expect(root.getByTestId("draft-label")).toHaveText("DRAFT – not legal advice");
      // A11Y-06: no heading level is skipped inside the page (axe heading-order).
      const levels = await root
        .locator("h1, h2, h3, h4")
        .evaluateAll((hs) => hs.map((h) => Number(h.tagName.slice(1))));
      levels.forEach((l, i) => {
        if (i > 0) expect(l - levels[i - 1]!, `heading ${i} on ${p.path}`).toBeLessThanOrEqual(1);
      });
      await expectNoRejectedContent(page);
      await expectPublicMeta(page, p.path, p.title);
      await expectNoHorizontalOverflow(page);
      await expectNoAxeViolations(page);
    });
  }

  test("@WF-129 /sell starts supplier registration for guests and opens the workspace for suppliers", async ({
    page,
  }) => {
    test.skip(test.info().project.name !== "chromium-1280", "role variants, one width is enough");
    await page.goto("/sell");
    await expect(page.getByTestId("sell-start")).toHaveAttribute(
      "href",
      "/auth/sign-up?type=supplier",
    );
    await signIn(page, SUPPLIER_OWNER);
    await page.goto("/sell");
    await expect(page.getByTestId("sell-start")).toHaveAttribute("href", "/supplier");
  });
});
