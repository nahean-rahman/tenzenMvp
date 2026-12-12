// WF-046 supplier RFQ opportunities (`/supplier/rfqs`; spec 05 §8; T3-27), the spec-only RFQ detail
// (`/supplier/rfqs/:id`) and saved list (`/supplier/rfqs/saved`). Covers: Matching vs All for a supplier with a chosen
// main category, the 05 §8 filters (URL state, chips, search, response status), Save → listed under Saved (per user),
// Not interested hides the RFQ for this user only while FF_RFQ_FEED_RULES is off (a teammate still sees it; no Undo),
// invite-only and exporters-only visibility (RFQ_VISIBLE), the Unverified lock with the server's reason and a link to
// the Verification Center (Quote Now disabled), Quote Now → the WF-047 composer prefilled, no buyer name or contact
// anywhere in the detail DOM (BR-RFQ-13), a closed RFQ the company quoted on stays reachable with a link to its own
// quotation, permission denied (Finance member and buyer-only user; Logistics views without Save / Not interested),
// the error state with Try Again, axe and no horizontal overflow. Every fixture (buyer, supplier, RFQ, quotation) is
// new and fictional (16-letter tokens) in the run's throwaway database; seed rows are only read. Reached directly:
// the M3 switch only hides entry points (ADR-007 §8), so no switch is turned on here.
import { randomInt, randomUUID } from "node:crypto";
import { expect, request, test, type APIRequestContext, type Page } from "@playwright/test";
import { TEST_PASSWORD, createUser, db, isolateClient } from "../auth/helpers";
import { FLAG_OFF, flagOn } from "../flags";
import { NEEDS_DB, REMOTE, authPost } from "../remote";
import {
  BUYER_OWNER,
  createSupplier,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  originHeader,
  signIn,
  signInFresh,
} from "./helpers";

test.beforeEach(async ({ page }) => {
  test.skip(REMOTE, NEEDS_DB);
  await isolateClient(page);
});

/** 16 random lower-case letters: a word no seed row contains. */
const token = () =>
  Array.from({ length: 16 }, () => String.fromCharCode(97 + randomInt(26))).join("");
const ip = () => `10.${randomInt(1, 255)}.${randomInt(0, 256)}.${randomInt(1, 255)}`;
const isoDay = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

/** A signed-in API session for a fictional account (own client IP: the auth rate limit is per IP). */
async function apiSession(email: string): Promise<APIRequestContext> {
  const use = test.info().project.use;
  const ctx = await request.newContext({
    baseURL: use.baseURL,
    extraHTTPHeaders: {
      ...(use.extraHTTPHeaders ?? {}),
      "x-forwarded-for": ip(),
      origin: new URL(use.baseURL ?? "http://localhost:3100").origin,
    },
  });
  const res = await authPost(ctx, "/api/auth/sign-in/email", {
    data: { email, password: TEST_PASSWORD },
  });
  expect(res.status(), `sign-in for ${email}`).toBe(200);
  return ctx;
}

/** A fictional buyer company owner (API session only). Its company name carries the token. */
async function fixtureBuyer(tok: string) {
  const tag = `rfqb-${tok}`;
  const u = await createUser({ tag, name: `Lena Fischer ${tok} (fictional)`, buyerCompany: true });
  return { ...u, tag, companyName: `${tag} GmbH (fictional)`, api: await apiSession(u.email) };
}

/** Two public top-level categories: the fixture supplier's main category (A) and another one (B). */
async function twoCategories() {
  const cats = await db.category.findMany({
    where: { status: "active", visibility: "public", parentId: null },
    orderBy: { position: "asc" },
    take: 2,
  });
  expect(cats.length, "seed has two public top-level categories").toBe(2);
  return { a: cats[0]!, b: cats[1]! };
}

interface RfqOpts {
  title: string;
  categoryId: string;
  quantity?: number;
  destinationCountry?: string;
  deadlineDays?: number;
  certificationsRequired?: string[];
  visibility?: "all_verified" | "exporters_only" | "invited";
  invitedSupplierIds?: string[];
}

/** RFQ-01 + RFQ-03 through the buyer API. */
async function publishedRfq(buyer: APIRequestContext, o: RfqOpts) {
  const res = await buyer.post("/api/v1/buyer/rfqs", {
    headers: { "idempotency-key": randomUUID() },
    data: {
      title: o.title,
      categoryId: o.categoryId,
      description: "<p>Natural jute, 40 x 35 cm, two-colour logo print (fictional).</p>",
      quantity: o.quantity ?? 2000,
      unit: "pcs",
      targetUnitPrice: { amountMinor: 150, currency: "USD" },
      destinationCountry: o.destinationCountry ?? "DE",
      destinationPort: "Hamburg",
      incoterm: "FOB",
      deadline: `${isoDay(o.deadlineDays ?? 20)}T12:00:00.000Z`,
      certificationsRequired: o.certificationsRequired ?? [],
      visibility: o.visibility ?? "all_verified",
      ...(o.invitedSupplierIds ? { invitedSupplierIds: o.invitedSupplierIds } : {}),
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  const rfq = (await res.json()) as { id: string; title: string };
  const p = await buyer.post(`/api/v1/buyer/rfqs/${rfq.id}/publish`, { data: {} });
  expect(p.status(), await p.text()).toBe(200);
  return rfq;
}

/** SQT-02 (+ SQT-05) through the supplier API. */
async function apiQuotation(supplier: APIRequestContext, rfqId: string, submit: boolean) {
  const c = await supplier.post("/api/v1/supplier/quotations", {
    headers: { "idempotency-key": randomUUID() },
    data: {
      rfqId,
      unitPrice: { amountMinor: 145, currency: "USD" },
      moq: 500,
      leadTimeDays: 30,
      port: "Chattogram",
      notes: "Natural jute, laminated inside (fictional).",
    },
  });
  expect(c.status(), await c.text()).toBe(201);
  const q = (await c.json()) as { id: string };
  if (submit) {
    const s = await supplier.post(`/api/v1/supplier/quotations/${q.id}/submit`, { data: {} });
    expect(s.status(), await s.text()).toBe(200);
  }
  return q;
}

/** The feed narrowed to this test's RFQs (`q` matches the token in their titles). */
const feed = (tok: string, extra = "") => `/supplier/rfqs?q=${tok}${extra ? `&${extra}` : ""}`;
const item = (page: Page, id: string) => page.locator(`li[data-rfq-id="${id}"]`);
const items = (page: Page) => page.getByTestId("rfq-feed-item");

/** Signs a different fictional user in on the same page (drops the previous session cookie first). */
async function switchUser(page: Page, email: string) {
  await page.context().clearCookies();
  await signInFresh(page, email);
}

async function checkPage(page: Page) {
  await expectNoHorizontalOverflow(page);
  await expectNoAxeViolations(page);
}

test.describe("@WF-046 supplier RFQ opportunities (T3-27)", () => {
  test("@WF-046 Matching vs All, filters, search and response status", async ({ page }) => {
    test.setTimeout(120_000);
    const tok = token();
    const { a, b } = await twoCategories();
    const buyer = await fixtureBuyer(tok);
    const s = await createSupplier({ tag: `rfq-m-${tok.slice(0, 6)}`, level: "verified" });
    await db.supplierCompany.update({
      where: { id: s.companyId },
      data: { mainCategories: [a.id] },
    });
    const inCat = await publishedRfq(buyer.api, {
      title: `Jute tote bags ${tok} (fictional)`,
      categoryId: a.id,
      quantity: 2000,
      destinationCountry: "DE",
      deadlineDays: 10,
      certificationsRequired: ["GOTS"],
    });
    const other = await publishedRfq(buyer.api, {
      title: `Corrugated cartons ${tok} (fictional)`,
      categoryId: b.id,
      quantity: 50000,
      destinationCountry: "US",
      deadlineDays: 40,
    });
    await signInFresh(page, s.owner.email);

    // Matching (default): only the RFQ in the supplier's main category.
    await page.goto(feed(tok));
    await expect(page.getByRole("heading", { level: 1, name: "RFQ Marketplace" })).toBeVisible();
    await expect(items(page)).toHaveCount(1);
    await expect(item(page, inCat.id)).toContainText("Matches your categories");
    await expect(item(page, inCat.id)).toContainText("Not responded");
    await expect(item(page, inCat.id)).toContainText("Germany");
    await expect(
      item(page, inCat.id).getByRole("link", { name: `Quote Now on ${inCat.id}` }),
    ).toHaveAttribute("href", `/supplier/quotations/new?rfq=${inCat.id}`);
    await checkPage(page);

    // All Open: both.
    await page.getByRole("radio", { name: "All Open" }).click();
    await expect(page).toHaveURL(/view=all/);
    await expect(items(page)).toHaveCount(2);
    await expect(item(page, other.id)).not.toContainText("Matches your categories");

    // A facet from the filter panel (the aside from 1024 px, the Filters sheet below it: T3-30 moved the aside to lg,
    // the card actions overflowed into it at 768 px beside the portal sidebar).
    const narrow = (page.viewportSize()?.width ?? 1280) < 1024;
    if (narrow) await page.getByRole("button", { name: /^Filters/ }).click();
    const panel = narrow
      ? page.getByRole("dialog", { name: "Filters" })
      : page.getByRole("complementary", { name: "RFQ filters" });
    await panel.getByRole("textbox", { name: "Max Quantity" }).fill("10000");
    await panel.getByRole("button", { name: "Apply Quantity" }).click();
    await expect(page).toHaveURL(/quantityMax=10000/);
    if (narrow) await panel.getByRole("button", { name: "Apply Filters" }).click();
    await expect(items(page)).toHaveCount(1);
    await expect(item(page, inCat.id)).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Remove filter: Quantity: up to 10,000" }),
    ).toBeVisible();
    await checkPage(page);

    // Filters through the URL (shareable); chips name them and remove them.
    await page.goto(feed(tok, "view=all&destinationCountry=US"));
    await expect(items(page)).toHaveCount(1);
    await expect(item(page, other.id)).toBeVisible();
    await page.getByRole("button", { name: "Remove filter: Destination: United States" }).click();
    await expect(items(page)).toHaveCount(2);
    await expect(page).not.toHaveURL(/destinationCountry/);

    await page.goto(feed(tok, "view=all&certifications=GOTS&quantityMax=10000"));
    await expect(items(page)).toHaveCount(1);
    await expect(item(page, inCat.id)).toBeVisible();
    // Deadline on or before: whole UTC day, inclusive (T3-13).
    await page.goto(feed(tok, `view=all&deadlineBefore=${isoDay(10)}`));
    await expect(items(page)).toHaveCount(1);
    await expect(item(page, inCat.id)).toBeVisible();
    await page.goto(feed(tok, `view=all&category=${b.slug}`));
    await expect(items(page)).toHaveCount(1);
    await expect(item(page, other.id)).toBeVisible();
    await page.goto(feed(tok, `view=all&postedAfter=${isoDay(1)}`));
    await expect(page.getByTestId("rfq-feed-empty")).toContainText("No RFQs match");
    await checkPage(page);
    await page.getByRole("button", { name: "Clear Filters" }).click();
    await expect(page).toHaveURL(/\/supplier\/rfqs\?view=all$/);

    // Search box (q) and response status.
    await page.getByTestId("rfq-search").fill(other.id);
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(items(page)).toHaveCount(1);
    await expect(item(page, other.id)).toBeVisible();
    const s2 = await apiSession(s.owner.email);
    const draft = await apiQuotation(s2, inCat.id, false);
    await page.goto(feed(tok, "view=all&responseStatus=draft_quote"));
    await expect(items(page)).toHaveCount(1);
    await expect(item(page, inCat.id)).toContainText(`Draft quote · ${draft.id}`);
    await expect(
      item(page, inCat.id).getByRole("link", { name: "Continue Draft" }),
    ).toHaveAttribute("href", `/supplier/quotations/${draft.id}`);
    await checkPage(page);
    await s2.dispose();
    await buyer.api.dispose();
  });

  test("@WF-046 save → listed under Saved; Not interested hides it for the company with Undo and a Hidden list (B-72)", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const tok = token();
    const { a } = await twoCategories();
    const buyer = await fixtureBuyer(tok);
    const s = await createSupplier({
      tag: `rfq-s-${tok.slice(0, 6)}`,
      level: "verified",
      members: ["sales"],
    });
    const rfq = await publishedRfq(buyer.api, {
      title: `Jute gift pouch ${tok} (fictional)`,
      categoryId: a.id,
    });
    await signInFresh(page, s.owner.email);

    await page.goto(feed(tok, "view=all"));
    const card = item(page, rfq.id);
    await card.getByRole("button", { name: `Save ${rfq.title} (${rfq.id})` }).click();
    await expect(page.getByTestId("rfq-feed-notice")).toContainText(`${rfq.id} was saved`);
    await expect(
      card.getByRole("button", { name: `Save ${rfq.title} (${rfq.id})` }),
    ).toHaveAttribute("aria-pressed", "true");

    await page.getByTestId("rfq-tab-saved").click();
    await expect(page.getByRole("heading", { level: 1, name: "Saved RFQs" })).toBeVisible();
    await expect(item(page, rfq.id)).toBeVisible();
    await checkPage(page);

    // Not interested (FF_RFQ_FEED_RULES on, B-72 approved D-31, BR-RFQ-19): hidden for the whole supplier company, with
    // Undo on the collapsed card and a "Hidden" list (SRFQ-06).
    await page.goto(feed(tok, "view=all"));
    await card.getByRole("button", { name: "Not Interested" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("rfq-feed-notice")).toContainText(
      `${rfq.id} is hidden for your company. Find it under Hidden.`,
    );
    // A11Y-04: the button is gone; focus moves to Undo on the collapsed card, not to <body>.
    await expect(card).toContainText("is hidden as not interested");
    await expect(card.getByRole("button", { name: "Undo" })).toBeFocused();
    await expect(page.getByTestId("rfq-tab-hidden")).toHaveText("Hidden");
    await page.reload();
    await expect(page.getByTestId("rfq-feed-empty")).toBeVisible();
    await expect(items(page)).toHaveCount(0);
    const rows = await db.rfqDismissal.findMany({
      where: { supplierId: s.companyId },
      select: { userId: true },
    });
    expect(rows).toEqual([{ userId: s.owner.id }]);
    await checkPage(page);

    // A teammate no longer sees it in the feed (per company), finds it under Hidden, and has saved nothing (saved is
    // per user).
    await switchUser(page, s.members.sales!.email);
    await page.goto(feed(tok, "view=all"));
    await expect(page.getByTestId("rfq-feed-empty")).toBeVisible();
    await expect(item(page, rfq.id)).toHaveCount(0);
    await page.goto(`/supplier/rfqs/saved?q=${tok}`);
    await expect(page.getByTestId("rfq-feed-empty")).toBeVisible();
    await page.goto(feed(tok, "hidden=1"));
    await expect(page.getByTestId("rfq-tab-hidden")).toHaveAttribute("aria-current", "page");
    const hidden = item(page, rfq.id);
    await expect(hidden).toContainText("is hidden as not interested");
    // The teammate's Undo restores it for the company (SRFQ-06 deletes the company's dismissal).
    await hidden.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByTestId("rfq-feed-notice")).toContainText(`${rfq.id} shows in your RFQ feed again.`);
    await expect.poll(() => db.rfqDismissal.count({ where: { supplierId: s.companyId } })).toBe(0);
    await page.goto(feed(tok, "view=all"));
    await expect(item(page, rfq.id)).toBeVisible();
    await expect(item(page, rfq.id)).not.toContainText("is hidden as not interested");
    await buyer.api.dispose();
  });

  test("@WF-046 invite-only and exporters-only RFQs are visible only to their audience", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const tok = token();
    const { a } = await twoCategories();
    const buyer = await fixtureBuyer(tok);
    const outsider = await createSupplier({ tag: `rfq-o-${tok.slice(0, 6)}`, level: "verified" });
    const invitee = await createSupplier({ tag: `rfq-i-${tok.slice(0, 6)}`, level: "verified" });
    const exporter = await createSupplier({
      tag: `rfq-e-${tok.slice(0, 6)}`,
      level: "verified_exporter",
    });
    const invited = await publishedRfq(buyer.api, {
      title: `Invite only rugs ${tok} (fictional)`,
      categoryId: a.id,
      visibility: "invited",
      invitedSupplierIds: [invitee.publicId],
    });
    const exportersOnly = await publishedRfq(buyer.api, {
      title: `Exporters only cartons ${tok} (fictional)`,
      categoryId: a.id,
      visibility: "exporters_only",
    });

    await signInFresh(page, outsider.owner.email);
    await page.goto(feed(tok, "view=all"));
    await expect(page.getByTestId("rfq-feed-empty")).toBeVisible();
    await expect(items(page)).toHaveCount(0);
    await page.goto(`/supplier/rfqs/${invited.id}`);
    await expect(page.getByTestId("rfq-not-found")).toContainText("We couldn't find that RFQ");
    await page.goto(`/supplier/rfqs/${exportersOnly.id}`);
    await expect(page.getByTestId("rfq-not-found")).toBeVisible();

    await switchUser(page, invitee.owner.email);
    await page.goto(feed(tok, "view=all"));
    await expect(items(page)).toHaveCount(1);
    await expect(item(page, invited.id)).toContainText("Invited");

    await switchUser(page, exporter.owner.email);
    await page.goto(feed(tok, "view=all"));
    await expect(items(page)).toHaveCount(1);
    await expect(item(page, exportersOnly.id)).toContainText("Verified Exporters only");
    await checkPage(page);
    await buyer.api.dispose();
  });

  test("@WF-046 an Unverified supplier sees the lock reason and a verification link; Quote Now is disabled", async ({
    page,
  }) => {
    const tok = token();
    const { a } = await twoCategories();
    const buyer = await fixtureBuyer(tok);
    const rfq = await publishedRfq(buyer.api, {
      title: `Jute floor rug ${tok} (fictional)`,
      categoryId: a.id,
    });
    const s = await createSupplier({ tag: `rfq-u-${tok.slice(0, 6)}`, level: "unverified" });
    // Active but Unverified: the RFQ is visible (all_verified needs an active company) but not quotable (BR-VER-13).
    await db.supplierCompany.update({ where: { id: s.companyId }, data: { status: "active" } });
    await signInFresh(page, s.owner.email);

    const api = await page.request.get(`/api/v1/supplier/rfqs/${rfq.id}`);
    const body = (await api.json()) as {
      quotable: boolean;
      quoteLock: { reason: string; message: string };
    };
    expect(body.quotable).toBe(false);
    expect(body.quoteLock.reason).toBe("supplier_not_verified");

    await page.goto(feed(tok, "view=all"));
    const card = item(page, rfq.id);
    await expect(card).toContainText(body.quoteLock.message);
    await expect(card.getByRole("link", { name: "Go to Verification" })).toHaveAttribute(
      "href",
      "/supplier/verification",
    );
    const locked = card.getByRole("button", { name: "Quote Now" });
    await expect(locked).toHaveAttribute("aria-disabled", "true");
    await expect(card.getByRole("link", { name: /Quote Now/ })).toHaveCount(0);
    await checkPage(page);

    await page.goto(`/supplier/rfqs/${rfq.id}`);
    const lock = page.getByTestId("rfq-quote-lock");
    await expect(lock).toContainText(body.quoteLock.message);
    await expect(lock.getByRole("link", { name: "Go to Verification" })).toHaveAttribute(
      "href",
      "/supplier/verification",
    );
    await expect(page.getByTestId("rfq-detail-quote")).toHaveAttribute("aria-disabled", "true");
    await page.getByTestId("rfq-detail-quote").click({ force: true });
    await expect(page).toHaveURL(new RegExp(`/supplier/rfqs/${rfq.id}$`));
    await checkPage(page);
    await buyer.api.dispose();
  });

  test("@WF-046 B-81: a pending company that finished registration reads open RFQs locked; one still registering is sent to registration", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const tok = token();
    const { a } = await twoCategories();
    const buyer = await fixtureBuyer(tok);
    const rfq = await publishedRfq(buyer.api, {
      title: `Jute rug ${tok} (fictional)`,
      categoryId: a.id,
    });
    // createSupplier: Unverified companies are `pending` until verification is approved (verification-review.ts), and
    // registration is finished (onboarding_completed_at set).
    const s = await createSupplier({ tag: `rfq-p-${tok.slice(0, 6)}`, level: "unverified" });
    await db.supplierCompany.update({
      where: { id: s.companyId },
      data: { mainCategories: [a.id] },
    });
    await signInFresh(page, s.owner.email);

    // B-81 (approved D-31): RFQ_VISIBLE shows all_verified RFQs read-only, quote lock supplier_not_verified.
    const api = await page.request.get(`/api/v1/supplier/rfqs/${rfq.id}`);
    expect(api.status()).toBe(200);
    const body = (await api.json()) as { quotable: boolean; quoteLock: { reason: string; message: string } };
    expect(body).toMatchObject({ quotable: false, quoteLock: { reason: "supplier_not_verified" } });

    await page.goto(feed(tok, "view=all"));
    const pending = page.getByTestId("rfq-feed-pending");
    await expect(pending).toHaveAttribute("data-standing", "verification");
    await expect(pending).toContainText("Your company isn't verified yet");
    await expect(pending).toContainText("you can quote only after Tenzen approves your verification");
    await expect(pending.getByRole("link", { name: "Go to Verification" })).toHaveAttribute(
      "href",
      "/supplier/verification",
    );
    const card = item(page, rfq.id);
    await expect(card).toContainText(body.quoteLock.message);
    await expect(card.getByRole("button", { name: "Quote Now" })).toHaveAttribute("aria-disabled", "true");
    await checkPage(page);

    await page.goto(`/supplier/rfqs/${rfq.id}`);
    await expect(page.getByTestId("rfq-quote-lock")).toContainText(body.quoteLock.message);
    await expect(page.getByTestId("rfq-detail-quote")).toHaveAttribute("aria-disabled", "true");
    await checkPage(page);

    // Still registering: only invited RFQs; the feed and the detail say why and link to registration.
    await db.supplierCompany.update({ where: { id: s.companyId }, data: { onboardingCompletedAt: null } });
    expect((await page.request.get(`/api/v1/supplier/rfqs/${rfq.id}`)).status()).toBe(404);
    // No search term: a filtered list shows the no-results state instead (nothing is invited to this new company).
    await page.goto("/supplier/rfqs?view=all");
    await expect(pending).toHaveAttribute("data-standing", "registration");
    await expect(pending.getByRole("link", { name: "Finish registration" })).toHaveAttribute(
      "href",
      "/onboarding/supplier",
    );
    const empty = page.getByTestId("rfq-feed-empty");
    await expect(empty).toContainText("No RFQs to show until you finish registration");
    await expect(empty.getByRole("link", { name: "Finish registration" })).toHaveAttribute(
      "href",
      "/onboarding/supplier",
    );
    await checkPage(page);

    await page.goto(`/supplier/rfqs/${rfq.id}`);
    const nf = page.getByTestId("rfq-not-found");
    await expect(nf).toContainText("finished registration");
    await expect(nf.getByRole("link", { name: "Finish registration" })).toHaveAttribute(
      "href",
      "/onboarding/supplier",
    );
    await checkPage(page);
    await buyer.api.dispose();
  });

  test("@WF-046 detail: Quote Now opens the composer prefilled; no buyer name or contact in the DOM", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const tok = token();
    const { a } = await twoCategories();
    const buyer = await fixtureBuyer(tok);
    const rfq = await publishedRfq(buyer.api, {
      title: `Organic cotton tote ${tok} (fictional)`,
      categoryId: a.id,
      certificationsRequired: ["GOTS"],
    });
    const s = await createSupplier({ tag: `rfq-d-${tok.slice(0, 6)}`, level: "verified" });
    await signInFresh(page, s.owner.email);

    await page.goto(`/supplier/rfqs/${rfq.id}`);
    const detail = page.getByTestId("rfq-detail");
    await expect(detail.getByRole("heading", { level: 1, name: rfq.title })).toBeVisible();
    await expect(page.getByTestId("rfq-detail-description")).toContainText("Natural jute");
    await expect(detail).toContainText("Certifications required");
    await expect(detail).toContainText("GOTS");
    await expect(detail).toContainText("Hamburg, Germany");
    await expect(page.getByTestId("rfq-detail-buyer")).toContainText("Germany");
    await expect(page.getByTestId("rfq-detail-buyer")).toContainText("Importer");
    // BR-RFQ-13: nothing that names or reaches the buyer, anywhere in the document.
    const html = await page.content();
    for (const secret of [
      buyer.companyName,
      buyer.tag,
      `Lena Fischer ${tok}`,
      buyer.email,
      "Berlin",
    ]) {
      expect(html, `detail DOM must not contain ${secret}`).not.toContain(secret);
    }
    await checkPage(page);

    await page.getByTestId("rfq-detail-quote").click();
    await expect(page).toHaveURL(`/supplier/quotations/new?rfq=${rfq.id}`);
    await expect(page.getByRole("heading", { level: 1, name: "Quotation Composer" })).toBeVisible();
    await expect(page.getByTestId("quotation-source-line")).toContainText(rfq.id);
    await expect(page.getByRole("textbox", { name: /^Quantity/ })).toHaveValue("2,000");
    await buyer.api.dispose();
  });

  test("@WF-046 a closed RFQ the company quoted on stays reachable with a link to its quotation", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const tok = token();
    const { a } = await twoCategories();
    const buyer = await fixtureBuyer(tok);
    const rfq = await publishedRfq(buyer.api, {
      title: `Jute shopping bag ${tok} (fictional)`,
      categoryId: a.id,
    });
    const s = await createSupplier({ tag: `rfq-c-${tok.slice(0, 6)}`, level: "verified" });
    const sApi = await apiSession(s.owner.email);
    const q = await apiQuotation(sApi, rfq.id, true);
    const saved = await sApi.put(`/api/v1/supplier/rfqs/${rfq.id}/saved`);
    expect(saved.status(), await saved.text()).toBe(200);
    // BQT-06 accept → Awarded, then RFQ-08 close.
    const acc = await buyer.api.post(`/api/v1/buyer/quotations/${q.id}/accept`, {
      headers: { "idempotency-key": randomUUID() },
      data: {},
    });
    expect(acc.status(), await acc.text()).toBe(200);
    const close = await buyer.api.post(`/api/v1/buyer/rfqs/${rfq.id}/close`, { data: {} });
    expect(close.status(), await close.text()).toBe(200);
    await signInFresh(page, s.owner.email);

    // Not in the open feed any more …
    await page.goto(feed(tok, "view=all"));
    await expect(page.getByTestId("rfq-feed-empty")).toBeVisible();
    // … but saved and the detail still show it, with the company's quotation.
    await page.goto(`/supplier/rfqs/saved?q=${tok}`);
    await expect(item(page, rfq.id)).toContainText("Closed");
    await expect(item(page, rfq.id).getByRole("link", { name: "View Quotation" })).toHaveAttribute(
      "href",
      `/supplier/quotations/${q.id}`,
    );
    await page.goto(`/supplier/rfqs/${rfq.id}`);
    await expect(page.getByTestId("rfq-detail-status")).toContainText("Closed");
    await expect(page.getByTestId("rfq-detail-response")).toContainText(`Accepted · ${q.id}`);
    const link = page.getByTestId("rfq-detail-quotation");
    await expect(link).toHaveText("View Quotation");
    await expect(page.getByTestId("rfq-quote-lock")).toHaveCount(0);
    await checkPage(page);
    await link.click();
    await expect(page).toHaveURL(`/supplier/quotations/${q.id}`);
    await sApi.dispose();
    await buyer.api.dispose();
  });

  test("@WF-046 permission denied: Finance member and buyer-only user; Logistics views without write actions", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const tok = token();
    const { a } = await twoCategories();
    const buyer = await fixtureBuyer(tok);
    const rfq = await publishedRfq(buyer.api, {
      title: `Packaging boxes ${tok} (fictional)`,
      categoryId: a.id,
    });
    const s = await createSupplier({
      tag: `rfq-p-${tok.slice(0, 6)}`,
      level: "verified",
      members: ["finance", "logistics"],
    });

    // Finance has no supplier.rfqs.view (ROLES).
    await signInFresh(page, s.members.finance!.email);
    for (const path of ["/supplier/rfqs", "/supplier/rfqs/saved", `/supplier/rfqs/${rfq.id}`]) {
      await page.goto(path);
      await expect(page.getByTestId("permission-denied")).toBeVisible();
      await expect(page.getByTestId("rfq-feed")).toHaveCount(0);
      await expect(page.getByTestId("rfq-detail")).toHaveCount(0);
    }
    await checkPage(page);
    expect((await page.request.get("/api/v1/supplier/rfqs")).status()).toBe(403);

    // Logistics: view yes, write no.
    await switchUser(page, s.members.logistics!.email);
    await page.goto(feed(tok, "view=all"));
    await expect(item(page, rfq.id)).toBeVisible();
    await expect(item(page, rfq.id).getByRole("button", { name: /^Save / })).toHaveCount(0);
    await expect(item(page, rfq.id).getByRole("button", { name: "Not Interested" })).toHaveCount(0);
    // No supplier.quotations.write: no Quote Now (link or locked button), no button that ends in a denial (T3-30).
    await expect(item(page, rfq.id).getByText("Quote Now")).toHaveCount(0);
    await expect(
      item(page, rfq.id).getByRole("link", { name: "View RFQ " + rfq.id }),
    ).toBeVisible();
    await page.goto(`/supplier/rfqs/${rfq.id}`);
    await expect(page.getByTestId("rfq-detail")).toBeVisible();
    await expect(page.getByTestId("rfq-detail-dismiss")).toHaveCount(0);
    await expect(page.getByTestId("rfq-detail-quote")).toHaveCount(0);
    await expect(page.getByTestId("rfq-quote-lock")).toHaveCount(0);
    const put = await page.request.put(`/api/v1/supplier/rfqs/${rfq.id}/saved`, {
      headers: originHeader(page),
    });
    expect(put.status()).toBe(403);

    await page.context().clearCookies();
    await signIn(page, BUYER_OWNER);
    await page.goto("/supplier/rfqs");
    await expect(page.getByTestId("permission-denied")).toBeVisible();
    await expect(page.getByTestId("rfq-feed")).toHaveCount(0);
    expect((await page.request.get("/api/v1/supplier/rfqs")).status()).toBe(403);
    await buyer.api.dispose();
  });

  test("@WF-046 load failure shows the error state with Try Again", async ({ page }) => {
    const tok = token();
    const s = await createSupplier({ tag: `rfq-x-${tok.slice(0, 6)}`, level: "verified" });
    await signInFresh(page, s.owner.email);
    let fail = true;
    const body = JSON.stringify({
      error: { code: "INTERNAL_ERROR", message: "x", requestId: "req_wf046" },
    });
    await page.route("**/api/v1/supplier/rfqs?*", (route) =>
      fail
        ? route.fulfill({ status: 500, contentType: "application/json", body })
        : route.continue(),
    );
    await page.goto(feed(tok));
    const err = page.getByTestId("load-error");
    await expect(err).toContainText("We couldn't load RFQs");
    await expect(err).toContainText("req_wf046");
    await checkPage(page);
    fail = false;
    await err.getByRole("button", { name: /Try Again/ }).click();
    await expect(page.getByTestId("rfq-feed-empty")).toBeVisible();

    await page.route("**/api/v1/supplier/rfqs/RFQ-*", (route) =>
      route.fulfill({ status: 500, contentType: "application/json", body }),
    );
    await page.goto("/supplier/rfqs/RFQ-1001");
    await expect(page.getByTestId("load-error")).toContainText("We couldn't load this RFQ");
    await checkPage(page);
    await page.unroute("**/api/v1/supplier/rfqs/RFQ-*");
    await page.goto("/supplier/rfqs/RFQ-99999999");
    await expect(page.getByTestId("rfq-not-found")).toContainText("We couldn't find that RFQ");
  });
});

test.describe("@WF-046 feed rules (B-72, FF_RFQ_FEED_RULES; approved D-31)", () => {
  test("@WF-046 the card says \"Email verified\" for an RFQ whose author verified their e-mail, never naming the buyer", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.skip(!(await flagOn("FF_RFQ_FEED_RULES")), FLAG_OFF("FF_RFQ_FEED_RULES"));
    test.setTimeout(90_000);
    const tok = token();
    const { a } = await twoCategories();
    const buyer = await fixtureBuyer(tok);
    const rfq = await publishedRfq(buyer.api, { title: `Jute rug ${tok} (fictional)`, categoryId: a.id });
    const s = await createSupplier({ tag: `rfq-ev-${tok.slice(0, 6)}`, level: "verified" });
    await signInFresh(page, s.owner.email);

    await page.goto(feed(tok, "view=all"));
    const card = item(page, rfq.id);
    await expect(card).toContainText("Email verified");
    // BR-RFQ-13: the summary only (country, type), never the buyer's company or person.
    await expect(card).not.toContainText(buyer.companyName);
    await expect(card).not.toContainText("Lena Fischer");
    await checkPage(page);

    // An author who has not verified their e-mail: no such line.
    await db.user.update({ where: { id: buyer.id }, data: { emailVerified: false } });
    await page.reload();
    await expect(item(page, rfq.id)).toBeVisible();
    await expect(item(page, rfq.id)).not.toContainText("Email verified");
    await buyer.api.dispose();
  });
});
