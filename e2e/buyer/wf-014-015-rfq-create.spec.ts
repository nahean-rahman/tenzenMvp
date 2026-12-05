// WF-014 / WF-015 RFQ create (`/buyer/rfqs/new`, spec 04 §9 four steps + Preview, CTO D1; T3-22): RFQ-01 draft on the
// first save, RFQ-02 autosave on blur / every 10 s with ADR-005 versions (BR-GEN-13), RFQ-05 reload, RFQ-03 publish
// and the confirmation, CAT-01 categories, CATL-05 invite search, CATL-06 `?supplier=` pre-selection, INQ-08 prefill,
// `/rfq/new` sign-in prompt and guest resume (BR-AUTH-16 / BR-RFQ-17). Covers: the full journey with axe and no
// horizontal overflow on every step, blur-first validation and the error summary, the 409 stale_version reload /
// keep-my-changes choice, permission-denied for supplier-only users and buyer viewers (page and API), the error state
// when CAT-01 fails, and a missing draft. Every test makes its own fictional buyer, supplier (16-letter token) and
// RFQ in the run's throwaway database (NEEDS_DB). The pages are reached directly: the M3 switch only hides
// the entry points (ADR-007 §8), so no switch is turned on here.
import { randomInt, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { TEST_PASSWORD, createUser, db, isolateClient } from "../auth/helpers";
import { NEEDS_DB, REMOTE, submitAuthForm } from "../remote";
import {
  SUPPLIER_OWNER,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  jutebagsCategory,
  originHeader,
  pickOption,
  signIn,
  signInFresh,
} from "../supplier/helpers";

test.beforeEach(async ({ page }) => {
  test.skip(REMOTE, NEEDS_DB);
  await isolateClient(page);
});

/** A lower-case letters-only word no seed row contains (16 random letters, as the M2 visibility specs). */
function token(): string {
  const letters = "bcdfghjkmnpqrstvwxz";
  let t = "qr";
  for (let i = 0; i < 16; i++) t += letters[randomInt(letters.length)];
  return t;
}

/** A fresh fictional buyer company member, signed in on `page`. */
async function freshBuyer(page: Page, tag: string, role: "owner" | "manager" | "viewer" = "owner") {
  const u = await createUser({ tag, name: "Ines Moreau (fictional)", buyerCompany: true });
  if (role !== "owner") {
    await db.membership.updateMany({
      where: { userId: u.id, companyKind: "buyer" },
      data: { role },
    });
  }
  await signInFresh(page, u.email);
  return u;
}

/** An active, verified, listable supplier in the seeded Jute Bags leaf (so RFQ-03 notifies it). */
async function fixtureSupplier(tok: string, tag = "mills") {
  const { sub } = await jutebagsCategory();
  return db.supplierCompany.create({
    data: {
      id: randomUUID(),
      legalName: `${tok} ${tag} Jute Ltd (fictional)`,
      slug: `qa-rfq-${tok}-${tag}`,
      companyType: "manufacturer",
      status: "active",
      verificationLevel: "verified",
      division: "Khulna",
      district: "Khulna",
      mainCategories: [sub.id],
      mainProducts: [`${tok} sacks`],
      exportMarkets: ["EU"],
      onboardingStep: 3,
      onboardingCompletedAt: new Date(),
    },
    select: { id: true, publicId: true, legalName: true },
  });
}

const draftIdOf = (page: Page) => new URL(page.url()).searchParams.get("draft");
const saveState = (page: Page) => page.getByTestId("rfq-save-state");
const title = (page: Page) => page.getByRole("textbox", { name: /^Product name/ });

async function ready(page: Page) {
  await expect(page.getByRole("heading", { level: 1, name: "Create RFQ" })).toBeVisible();
  await expect(page.getByTestId("rfq-form")).toBeVisible();
}

async function checkPage(page: Page) {
  await expectNoHorizontalOverflow(page);
  await expectNoAxeViolations(page);
}

async function pickCategory(page: Page) {
  const { top, sub } = await jutebagsCategory();
  const box = page.getByRole("combobox", { name: /^Category/ });
  await box.fill(sub.name);
  await page.getByRole("option", { name: `${top.name} › ${sub.name}`, exact: true }).click();
  return `${top.name} › ${sub.name}`;
}

async function typeDescription(page: Page, text: string) {
  const editor = page.getByRole("textbox", { name: /^Description and specifications/ });
  await editor.click();
  await page.keyboard.type(text);
  await page.keyboard.press("Tab");
}

const continueTo = (page: Page, label: string) =>
  page.getByRole("button", { name: `Continue to ${label}` }).click();

async function rfqRow(publicId: string) {
  return db.rfq.findFirstOrThrow({
    where: { publicId },
    select: {
      id: true,
      status: true,
      version: true,
      title: true,
      quantity: true,
      unit: true,
      targetPriceMinor: true,
      currency: true,
      categoryId: true,
      destinationPort: true,
      incoterm: true,
      visibility: true,
      deadline: true,
      publishedAt: true,
      description: true,
      invites: { select: { supplierId: true } },
    },
  });
}

test.describe("@WF-014 @WF-015 RFQ create wizard (T3-22)", () => {
  test("@WF-014 @WF-015 create → autosave → reload keeps the draft → preview edit links → publish → confirmation", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const tok = token();
    await fixtureSupplier(tok);
    await freshBuyer(page, "rfq-journey");
    await page.goto("/buyer/rfqs/new");
    await ready(page);
    await expect(saveState(page)).toContainText("Not saved yet");
    await checkPage(page);

    // Step 1: the first valid product name creates the draft on blur (RFQ-01); the URL then carries it.
    await title(page).fill(`${tok} jute tote bags`);
    await title(page).press("Tab");
    await expect.poll(() => draftIdOf(page), { timeout: 15_000 }).toMatch(/^RFQ-\d+$/);
    const id = draftIdOf(page)!;
    await expect(saveState(page)).toContainText(/Saved · \d{2}:\d{2}/);
    // A11Y-05: the settled state is announced politely ("Saving…" and keystrokes are not).
    await expect(saveState(page).getByRole("status")).toHaveText("Draft saved.");
    expect((await rfqRow(id)).status).toBe("draft");

    const categoryLabel = await pickCategory(page);
    await typeDescription(page, "Natural jute, 38 x 42 cm, two-colour print.");
    await expect(saveState(page)).toContainText(/Saved ·/);
    await expect.poll(async () => (await rfqRow(id)).categoryId).not.toBeNull();
    await expect.poll(async () => (await rfqRow(id)).description).toContain("Natural jute");

    // Reload keeps the draft (RFQ-05 by `?draft=`).
    await page.reload();
    await ready(page);
    await expect(title(page)).toHaveValue(`${tok} jute tote bags`);
    await expect(page.getByRole("combobox", { name: /^Category/ })).toHaveValue(categoryLabel);
    await expect(saveState(page)).toContainText(id);

    // Step 2: quantity and target price; the live estimate is quantity × price.
    await continueTo(page, "Quantity & price");
    await expect(page.getByTestId("rfq-step-2")).toBeVisible();
    await page.getByRole("textbox", { name: /^Quantity/ }).fill("20,000");
    await pickOption(page, /^Unit/, "Pieces");
    await page.getByRole("textbox", { name: /^Target unit price/ }).fill("1.10");
    await page.getByRole("textbox", { name: /^Target unit price/ }).press("Tab");
    await expect(page.getByTestId("rfq-estimate")).toContainText("$22,000.00");
    await checkPage(page);

    // Step 3: delivery.
    await continueTo(page, "Delivery & shipping");
    await expect(page.getByTestId("rfq-step-3")).toBeVisible();
    await page.getByRole("textbox", { name: /^Destination port or city/ }).fill("Hamburg");
    await pickOption(page, /^Incoterm preference/, "FOB");
    await checkPage(page);

    // Step 4: payment and visibility (deadline left empty: publish + 30 days, BR-RFQ-04).
    await continueTo(page, "Payment & visibility");
    await expect(page.getByTestId("rfq-step-4")).toBeVisible();
    await expect(page.getByRole("radio", { name: /All verified suppliers/ })).toBeChecked();
    await checkPage(page);

    // Preview with an edit link per section.
    await page.getByRole("button", { name: "Review RFQ" }).click();
    const preview = page.getByTestId("rfq-preview");
    await expect(preview).toBeVisible();
    await expect(preview).toContainText("20,000 Pieces");
    await expect(preview).toContainText("$1.10 / Piece");
    await expect(preview).toContainText("Hamburg");
    await expect(preview).toContainText("30 days after you submit");
    await checkPage(page);
    await page.getByRole("button", { name: "Edit Quantity & price" }).click();
    await expect(page.getByTestId("rfq-step-2")).toBeVisible();
    await expect(page.getByRole("textbox", { name: /^Quantity/ })).toHaveValue("20,000");
    await page.getByRole("textbox", { name: /^Quantity/ }).fill("25,000");
    await continueTo(page, "Delivery & shipping");
    await continueTo(page, "Payment & visibility");
    await page.getByRole("button", { name: "Review RFQ" }).click();
    await expect(preview).toContainText("25,000 Pieces");

    // Submit (RFQ-03) → confirmation.
    await page.getByRole("button", { name: "Submit RFQ" }).click();
    const done = page.getByTestId("rfq-confirmation");
    await expect(done).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("heading", { level: 1, name: `${id} is live.` })).toBeVisible();
    await expect(page.getByTestId("rfq-notified")).toHaveText(
      /^We've notified \d+ matching suppliers?\.$/,
    );
    await expect(page.getByTestId("rfq-view-detail")).toHaveAttribute("href", `/buyer/rfqs/${id}`);
    await checkPage(page);

    const row = await rfqRow(id);
    expect(row.status).toBe("published");
    expect(row.title).toBe(`${tok} jute tote bags`);
    expect(row.quantity).toBe(25000);
    expect(row.unit).toBe("pc");
    expect(row.targetPriceMinor).toBe(110n);
    expect(row.currency).toBe("USD");
    expect(row.destinationPort).toBe("Hamburg");
    expect(row.incoterm).toBe("FOB");
    expect(row.visibility).toBe("all_verified");
    const days = (row.deadline!.getTime() - row.publishedAt!.getTime()) / 86_400_000;
    expect(Math.round(days)).toBe(30);

    // A reload of the old draft URL shows where the RFQ stands instead of an empty form.
    await page.reload();
    await expect(page.getByTestId("rfq-not-draft")).toBeVisible();
  });

  test("@WF-014 validation is blur-first; Continue lists what is missing and focuses it", async ({
    page,
  }) => {
    await freshBuyer(page, "rfq-validate");
    await page.goto("/buyer/rfqs/new");
    await ready(page);

    const field = title(page);
    await field.focus();
    await expect(page.getByText("Enter the product name.")).toHaveCount(0);
    await field.press("Tab");
    await expect(page.getByText("Enter the product name.")).toBeVisible();
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await field.fill("ab");
    // Errors clear as soon as the field changes; the next one appears on blur.
    await expect(page.getByText("Enter the product name.")).toHaveCount(0);
    await field.press("Tab");
    await expect(page.getByText("Use at least 3 characters for the product name.")).toBeVisible();
    // Nothing was saved: RFQ-01 needs a valid name.
    expect(draftIdOf(page)).toBeNull();

    await field.fill("Leather wallets");
    await page.getByRole("button", { name: "Continue to Quantity & price" }).click();
    const summary = page.getByTestId("error-summary");
    await expect(summary).toBeVisible();
    await expect(summary).toContainText("Category: Choose a category.");
    await expect(summary).toContainText("Description and specifications");
    // A11Y-08: the summary is the one alert; the field errors are linked to their fields but not live.
    await expect(summary.getByRole("alert")).toHaveCount(1);
    await expect(page.getByTestId("rfq-form").getByRole("alert")).toHaveCount(0);
    await expect(page.getByRole("combobox", { name: /^Category/ })).toBeFocused();
    await expectNoAxeViolations(page);

    await pickCategory(page);
    await typeDescription(page, "Full-grain leather, bifold.");
    await continueTo(page, "Quantity & price");
    const qty = page.getByRole("textbox", { name: /^Quantity/ });
    await qty.fill("12x");
    await qty.press("Tab");
    await expect(page.getByText("Enter a whole number, for example 1,500.")).toBeVisible();
    await qty.fill("1,500");
    await expect(page.getByText("Enter a whole number, for example 1,500.")).toHaveCount(0);
    await continueTo(page, "Delivery & shipping");
    await expect(page.getByTestId("error-summary")).toContainText("Unit: Choose a unit.");
  });

  test("@WF-014 a guest at /rfq/new signs in and resumes in the wizard with the supplier pre-selected", async ({
    page,
  }) => {
    const tok = token();
    const supplier = await fixtureSupplier(tok, "invite");
    const buyer = await createUser({ tag: "rfq-guest", buyerCompany: true });

    // The buyer portal itself sends a guest to sign in and back.
    await page.goto("/buyer/rfqs/new");
    await expect(page).toHaveURL(/\/auth\/sign-in\?next=%2Fbuyer%2Frfqs%2Fnew/);

    await page.goto(`/rfq/new?supplier=${supplier.publicId}`);
    const prompt = page.getByTestId("rfq-auth-prompt");
    await expect(
      prompt.getByRole("heading", { level: 1, name: "Sign in to post an RFQ" }),
    ).toBeVisible();
    const signInLink = prompt.getByRole("link", { name: "Sign In" });
    expect(decodeURIComponent((await signInLink.getAttribute("href"))!)).toContain(
      `next=/buyer/rfqs/new?supplier=${supplier.publicId}`,
    );
    await expect(prompt.getByRole("link", { name: "Create a Buyer Account" })).toBeVisible();
    await checkPage(page);

    await signInLink.click();
    await expect(page).toHaveURL(/\/auth\/sign-in\?next=/);
    await expect(page.locator("html[data-auth-ready]")).toHaveCount(1);
    await page.getByLabel("Work email").fill(buyer.email);
    await page.getByRole("textbox", { name: "Password", exact: true }).fill(TEST_PASSWORD);
    await submitAuthForm(page, page.getByRole("button", { name: "Sign In" }));

    await expect(page).toHaveURL(new RegExp(`/buyer/rfqs/new\\?supplier=${supplier.publicId}$`), {
      timeout: 15_000,
    });
    await ready(page);
    // Signed in, /rfq/new forwards straight to the wizard.
    await page.goto(`/rfq/new?supplier=${supplier.publicId}`);
    await expect(page).toHaveURL(new RegExp(`/buyer/rfqs/new\\?supplier=${supplier.publicId}$`));
    await ready(page);
    await title(page).fill(`${tok} sacks for export`);
    await title(page).press("Tab");
    await expect.poll(() => draftIdOf(page), { timeout: 15_000 }).toMatch(/^RFQ-\d+$/);
    const row = await rfqRow(draftIdOf(page)!);
    expect(row.visibility).toBe("invited");
    expect(row.invites.map((i) => i.supplierId)).toEqual([supplier.id]);
  });

  test("@WF-015 ?supplier= pre-selects the invite; the picker searches CATL-05, invites and removes", async ({
    page,
  }) => {
    const tok = token();
    const first = await fixtureSupplier(tok, "first");
    const second = await fixtureSupplier(tok, "second");
    await freshBuyer(page, "rfq-invite");
    await page.goto(`/buyer/rfqs/new?supplier=${first.publicId}`);
    await ready(page);
    await title(page).fill(`${tok} hessian rolls`);
    await title(page).press("Tab");
    await expect.poll(() => draftIdOf(page), { timeout: 15_000 }).toMatch(/^RFQ-\d+$/);
    const id = draftIdOf(page)!;

    await page.goto(`/buyer/rfqs/new?draft=${id}&step=4`);
    await ready(page);
    await expect(page.getByTestId("rfq-step-4")).toBeVisible();
    await expect(page.getByRole("radio", { name: /Invite specific suppliers/ })).toBeChecked();
    const invited = page.getByTestId("rfq-invited-list");
    await expect(invited).toContainText(first.legalName);
    await checkPage(page);

    await page.getByTestId("rfq-invite-search").fill(tok);
    const results = page.getByTestId("rfq-invite-results");
    await expect(results.getByRole("button", { name: `Invite ${second.legalName}` })).toBeVisible({
      timeout: 15_000,
    });
    await expect(
      results.getByRole("button", { name: `${first.legalName} is invited` }),
    ).toBeDisabled();
    await results.getByRole("button", { name: `Invite ${second.legalName}` }).click();
    await expect(invited).toContainText(second.legalName);
    await page.getByRole("button", { name: `Remove ${first.legalName}` }).click();
    await expect(invited).not.toContainText(first.legalName);
    await expect
      .poll(async () => (await rfqRow(id)).invites.map((i) => i.supplierId), { timeout: 15_000 })
      .toEqual([second.id]);

    // Visibility "invited" with nobody invited cannot be reviewed.
    await page.getByRole("button", { name: `Remove ${second.legalName}` }).click();
    await page.getByRole("button", { name: "Review RFQ" }).click();
    await expect(page.getByTestId("error-summary")).toContainText("Invite at least one supplier");
  });

  test("@WF-014 a draft created by Convert to RFQ (INQ-08) opens prefilled", async ({ page }) => {
    const tok = token();
    const supplier = await fixtureSupplier(tok, "inquiry");
    await freshBuyer(page, "rfq-inq");
    await page.goto("/buyer/rfqs/new");
    const headers = originHeader(page);
    const inq = await page.request.post("/api/v1/buyer/inquiries", {
      headers,
      data: {
        supplierId: supplier.publicId,
        quantity: 750,
        unit: "pc",
        message: `Please quote ${tok} jute sacks, 50 kg, laminated inside.`,
      },
    });
    expect(inq.status(), await inq.text()).toBe(201);
    const inquiryId = ((await inq.json()) as { id: string }).id;
    const conv = await page.request.post(`/api/v1/buyer/inquiries/${inquiryId}/convert-to-rfq`, {
      headers,
      data: {},
    });
    expect(conv.status(), await conv.text()).toBe(201);
    const rfqId = ((await conv.json()) as { rfq: { id: string } }).rfq.id;

    await page.goto(`/buyer/rfqs/new?draft=${rfqId}`);
    await ready(page);
    await expect(page.getByTestId("rfq-prefill-note")).toContainText(
      `Prefilled from inquiry ${inquiryId}`,
    );
    await expect(title(page)).not.toHaveValue("");
    await expect(
      page.getByRole("textbox", { name: /^Description and specifications/ }),
    ).toContainText(`${tok} jute sacks`);
    await checkPage(page);
    // INQ-08 sets no category when the inquiry has no product, so step 1 is not complete: open step 2 by URL.
    await page.goto(`/buyer/rfqs/new?draft=${rfqId}&step=2`);
    await ready(page);
    await expect(page.getByRole("textbox", { name: /^Quantity/ })).toHaveValue("750");
  });

  test("@WF-014 a stale version (409) offers reload or keep-my-changes", async ({ page }) => {
    await freshBuyer(page, "rfq-stale");
    await page.goto("/buyer/rfqs/new");
    await ready(page);
    await title(page).fill("Cotton canvas totes");
    await title(page).press("Tab");
    await expect.poll(() => draftIdOf(page), { timeout: 15_000 }).toMatch(/^RFQ-\d+$/);
    const id = draftIdOf(page)!;
    await expect(saveState(page)).toContainText(/Saved ·/);
    const headers = originHeader(page);

    /** Another tab (same company) saves first. */
    const otherTabSaves = async (newTitle: string) => {
      const cur = await page.request.get(`/api/v1/buyer/rfqs/${id}`);
      const { version } = (await cur.json()) as { version: number };
      const res = await page.request.patch(`/api/v1/buyer/rfqs/${id}`, {
        headers,
        data: { title: newTitle, version },
      });
      expect(res.status(), await res.text()).toBe(200);
    };

    // 1) Keep my changes: the latest version plus this page's edit.
    await otherTabSaves("Changed in another tab");
    await title(page).fill("Cotton canvas totes, 12 oz");
    await title(page).press("Tab");
    const banner = page.getByRole("region", { name: "Someone else changed this RFQ draft" });
    await expect(banner).toBeVisible({ timeout: 15_000 });
    await expect(banner).toBeFocused();
    await expect(saveState(page)).toContainText("Not saved: changed elsewhere");
    await expectNoAxeViolations(page);
    await banner.getByRole("button", { name: "View Changes" }).click();
    const dialog = page.getByRole("dialog", { name: "Compare your changes" });
    await expect(dialog).toContainText("Changed in another tab");
    await expect(dialog).toContainText("Cotton canvas totes, 12 oz");
    await dialog.getByRole("button", { name: "Keep My Changes" }).click();
    await expect(banner).toHaveCount(0);
    await expect.poll(async () => (await rfqRow(id)).title).toBe("Cotton canvas totes, 12 oz");

    // 2) Reload: this page's unsaved edit is dropped for the latest version.
    await otherTabSaves("Second edit elsewhere");
    await title(page).fill("My edit that loses");
    await title(page).press("Tab");
    await expect(banner).toBeVisible({ timeout: 15_000 });
    await banner.getByRole("button", { name: "Reload Latest Version" }).click();
    await expect(banner).toHaveCount(0);
    await expect(title(page)).toHaveValue("Second edit elsewhere");
    expect((await rfqRow(id)).title).toBe("Second edit elsewhere");
  });

  test("@WF-014 @WF-015 leaving with changes autosave has not saved asks first; saved drafts leave quietly (BR-RFQ-16)", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const tok = token();
    const u = await freshBuyer(page, "rfq-leave");
    const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
    const dlg = page.getByRole("alertdialog", { name: "Discard unsaved changes?" });
    const ownDrafts = () =>
      db.rfq.count({ where: { createdById: u.id, title: { contains: tok } } });

    // 1) Autosave fails: RFQ-01 never reaches the server (a dropped connection).
    let fail = true;
    // Part 2 holds RFQ-01 until released, so a save is still in flight when the person leaves.
    let release: () => void = () => {};
    let held: Promise<void> | null = null;
    await page.route("**/api/v1/buyer/rfqs", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      if (fail) return route.abort("failed");
      if (held) await held;
      return route.continue();
    });
    await page.goto("/buyer/rfqs/new");
    await ready(page);
    await title(page).fill(`${tok} jute sacks`);
    await title(page).press("Tab");
    await expect(page.getByTestId("rfq-save-error")).toBeVisible({ timeout: 15_000 });
    await expect(saveState(page)).toContainText("Not saved yet");

    // An in-app link opens the WF-119 dialog; focus starts on the safe option and nothing is lost.
    await crumbs.getByRole("link", { name: "RFQs" }).click();
    await expect(dlg).toBeVisible();
    await expect(dlg).toContainText("You changed 1 field on “Create RFQ”.");
    await expect(dlg.getByRole("button", { name: "Keep Editing" })).toBeFocused();
    await checkPage(page);
    await dlg.getByRole("button", { name: "Keep Editing" }).click();
    await expect(dlg).toBeHidden();
    expect(new URL(page.url()).pathname).toBe("/buyer/rfqs/new");
    await expect(title(page)).toHaveValue(`${tok} jute sacks`);

    // Cancel asks too; Esc keeps editing.
    await page.getByTestId("rfq-actions").getByRole("button", { name: "Cancel" }).click();
    await expect(dlg).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dlg).toBeHidden();
    expect(new URL(page.url()).pathname).toBe("/buyer/rfqs/new");

    // Closing or reloading the tab: the browser's own beforeunload prompt (dismissed = stay).
    const prompt = page.waitForEvent("dialog");
    await page.close({ runBeforeUnload: true });
    const native = await prompt;
    expect(native.type()).toBe("beforeunload");
    await native.dismiss();
    expect(page.isClosed()).toBe(false);
    await expect(title(page)).toHaveValue(`${tok} jute sacks`);

    // Discard Changes leaves; nothing was saved.
    await crumbs.getByRole("link", { name: "RFQs" }).click();
    await dlg.getByRole("button", { name: "Discard Changes" }).click();
    await page.waitForURL((url) => url.pathname === "/buyer/rfqs");
    expect(await ownDrafts()).toBe(0);

    // 2) A save still in flight (pending) also asks; once it is saved, leaving is quiet.
    fail = false;
    held = new Promise<void>((r) => (release = r));
    await page.goto("/buyer/rfqs/new");
    await ready(page);
    await title(page).fill(`${tok} cotton totes`);
    await title(page).press("Tab");
    await expect(saveState(page)).toContainText("Saving…");
    await crumbs.getByRole("link", { name: "RFQs" }).click();
    await expect(dlg).toBeVisible();
    await dlg.getByRole("button", { name: "Keep Editing" }).click();
    expect(new URL(page.url()).pathname).toBe("/buyer/rfqs/new");
    release();
    await expect(saveState(page)).toContainText(/Saved · \d{2}:\d{2}/, { timeout: 15_000 });
    await crumbs.getByRole("link", { name: "RFQs" }).click();
    await page.waitForURL((url) => url.pathname === "/buyer/rfqs");
    await expect(dlg).toHaveCount(0);
    expect(await ownDrafts()).toBe(1);
  });

  test("@WF-014 @WF-015 browser Back with unsaved changes asks first; Keep Editing stays, Discard leaves; nothing unsaved leaves quietly (BR-RFQ-16, T4-15)", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const tok = token();
    await freshBuyer(page, "rfq-back");
    const dlg = page.getByRole("alertdialog", { name: "Discard unsaved changes?" });
    const path = () => new URL(page.url()).pathname;
    // In-app Back never raises the browser's own beforeunload prompt on top of the dialog.
    const native: string[] = [];
    page.on("dialog", (d) => {
      native.push(d.type());
      void d.dismiss();
    });
    // RFQ-01 never reaches the server, so the edit stays unsaved (autosave cannot clear the guard).
    await page.route("**/api/v1/buyer/rfqs", (route) =>
      route.request().method() === "POST" ? route.abort("failed") : route.continue(),
    );

    // 1) Nothing unsaved: Back after in-app navigation leaves with no prompt.
    await page.goto("/buyer/rfqs");
    await page.getByTestId("rfq-new").first().click();
    await page.waitForURL((url) => url.pathname === "/buyer/rfqs/new");
    await ready(page);
    await page.goBack();
    await page.waitForURL((url) => url.pathname === "/buyer/rfqs");
    await expect(page.getByTestId("rfq-new").first()).toBeVisible();
    await expect(dlg).toHaveCount(0);

    // 2) Unsaved edit: Back opens the WF-119 dialog; the URL is restored and focus starts on Keep Editing.
    await page.getByTestId("rfq-new").first().click();
    await page.waitForURL((url) => url.pathname === "/buyer/rfqs/new");
    await ready(page);
    await title(page).fill(`${tok} jute sacks`);
    await title(page).press("Tab");
    await expect(page.getByTestId("rfq-save-error")).toBeVisible({ timeout: 15_000 });
    await page.goBack();
    await expect(dlg).toBeVisible();
    await expect(dlg).toContainText("You changed 1 field on “Create RFQ”.");
    await expect(dlg.getByRole("button", { name: "Keep Editing" })).toBeFocused();
    await expect.poll(path).toBe("/buyer/rfqs/new");
    await checkPage(page);

    // Keep Editing stays, with the edit and the same history (a second Back asks again).
    await dlg.getByRole("button", { name: "Keep Editing" }).click();
    await expect(dlg).toBeHidden();
    await expect(title(page)).toHaveValue(`${tok} jute sacks`);
    expect(path()).toBe("/buyer/rfqs/new");
    await page.goBack();
    await expect(dlg).toBeVisible();
    expect(await dlg.count()).toBe(1);
    await expect.poll(path).toBe("/buyer/rfqs/new");

    // Discard Changes completes the Back: one entry back, to the RFQ list.
    await dlg.getByRole("button", { name: "Discard Changes" }).click();
    await page.waitForURL((url) => url.pathname === "/buyer/rfqs");
    await expect(page.getByTestId("rfq-new").first()).toBeVisible();
    await expect(dlg).toHaveCount(0);
    // No guard entries were left behind: Forward returns to the wizard's entry, Back again reaches the list.
    await page.goForward();
    await page.waitForURL((url) => url.pathname === "/buyer/rfqs/new");
    await page.goBack();
    await page.waitForURL((url) => url.pathname === "/buyer/rfqs");
    await expect(dlg).toHaveCount(0);
    expect(native).toEqual([]);
  });

  test("@WF-014 permission denied: supplier-only user and buyer viewer (page and API)", async ({
    page,
  }) => {
    await signIn(page, SUPPLIER_OWNER);
    await page.goto("/buyer/rfqs/new");
    await expect(page.getByTestId("permission-denied")).toBeVisible();
    await expect(page.getByTestId("rfq-form")).toHaveCount(0);
    const sup = await page.request.post("/api/v1/buyer/rfqs", {
      headers: originHeader(page),
      data: { title: "Not allowed here" },
    });
    expect(sup.status()).toBe(403);
    await expectNoAxeViolations(page);

    await page.context().clearCookies();
    await freshBuyer(page, "rfq-viewer", "viewer");
    await page.goto("/buyer/rfqs/new");
    const denied = page.getByTestId("permission-denied");
    await expect(denied).toBeVisible();
    await expect(denied).toContainText("creating RFQs");
    const viewer = await page.request.post("/api/v1/buyer/rfqs", {
      headers: originHeader(page),
      data: { title: "Not allowed either" },
    });
    expect(viewer.status()).toBe(403);
    await checkPage(page);
  });

  test("@WF-014 error state when categories fail, Try Again recovers; a missing draft says so", async ({
    page,
  }) => {
    await freshBuyer(page, "rfq-error");
    let fail = true;
    await page.route("**/api/v1/categories*", (route) =>
      fail
        ? route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({
              error: { code: "INTERNAL", message: "boom", requestId: "req-e2e-rfq" },
            }),
          })
        : route.continue(),
    );
    await page.goto("/buyer/rfqs/new");
    const err = page.getByTestId("load-error");
    await expect(err).toBeVisible();
    await expect(err).toContainText("We couldn't load the RFQ form");
    await expect(err).toContainText("req-e2e-rfq");
    await checkPage(page);
    fail = false;
    await err.getByRole("button", { name: /Try Again/ }).click();
    await ready(page);

    await page.goto("/buyer/rfqs/new?draft=RFQ-999999999");
    await expect(page.getByTestId("rfq-not-found")).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 1, name: "We couldn't find that draft" }),
    ).toBeVisible();
    await checkPage(page);
  });
});
