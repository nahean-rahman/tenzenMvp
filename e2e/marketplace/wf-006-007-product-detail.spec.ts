// WF-006 product detail `/p/:slug-:id` and WF-007 mobile sticky actions (T2-19; CTO D1, D3). Content is compared with
// CATL-03 (the same in-process service the page reads, BR-DISC-05). Covers: guest → auth prompt → sign-in → the inquiry
// modal resumes (BR-AUTH-16) → INQ-01 sent with PDF + XLSX attachments (DB row in `sent`, supplier notified); buyer
// owner / manager / viewer, supplier-only and staff action states; own company (D11d self_action); save heart
// (SAVE-01..03) and recent view (RECV-02); suspended supplier notice (BR-SUP-01, noindex, no JSON-LD); unknown and
// non-public products → 404 with search (BR-DISC-04); slug → 308 (ADR-007 §4); Product / BreadcrumbList JSON-LD
// (ADR-007 §6); USD / BDT display (FX-01, BR-DISC-01); the 375 px sticky bar; axe and overflow at every width.
import { randomUUID } from "node:crypto";
import { crc32 } from "node:zlib";
import { expect, test, type Page } from "@playwright/test";
import { baseUrl, createUser, isolateClient, siteUrl, TEST_PASSWORD } from "../auth/helpers";
import { staffPage } from "../admin/fixtures";
import { NEEDS_DB, REMOTE, getPacingRateLimit, gotoPacingRateLimit, authPost, submitAuthForm } from "../remote";
import { flagOn } from "../flags";
import { expectDetailMetrics, type DetailMetrics } from "./supplier-metrics";
import {
  BUYER_OWNER,
  PDF_BYTES,
  SUPPLIER_OWNER,
  db,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  isMobile,
  jutebagsCategory,
  signIn,
} from "../supplier/helpers";

const BUYER_MANAGER = "jonas.weber@example.test"; // BUY-2001 manager
const BUYER_VIEWER = "lena.fischer@example.test"; // BUY-2001 viewer
const TIERED = "PRD-5203"; // seed: tiered price table (scope §6.2)
const BDT_PRODUCT = "PRD-5803"; // seed: priced in BDT

interface Money {
  amountMinor: number;
  currency: string;
}
interface Detail {
  state: string;
  product: {
    id: string;
    slug: string;
    name: string;
    category: { name: string };
    priceMin: Money | null;
    priceMax: Money | null;
    displayPrice: { currency: string; min: Money | null; max: Money | null; converted: boolean };
    priceTiers: { minQty: number; unitPrice: Money }[];
    images: { url: string }[];
    documents: { title: string; downloadUrl: string | null }[];
    supplier: { id: string; slug: string; name: string; metrics?: DetailMetrics | null };
  };
}

test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

const memo = new Map<string, Promise<Detail>>();
function detail(page: Page, id: string, currency?: string): Promise<Detail> {
  const key = `${id}:${currency ?? ""}`;
  if (!memo.has(key)) {
    memo.set(
      key,
      getPacingRateLimit(page.request, `/api/v1/catalog/products/${id}${currency ? `?currency=${currency}` : ""}`)
        .then(async (r) => {
          expect(r.status(), `CATL-03 ${id}`).toBe(200);
          return (await r.json()) as Detail;
        })
        .catch((e: unknown) => {
          memo.delete(key); // a failed read must not fail every later test that asks for the same product
          throw e;
        }),
    );
  }
  return memo.get(key)!;
}

const pathOf = (p: { slug: string; id: string }) => `/p/${p.slug}-${p.id}`;
/** Origin for cookie-bearing POSTs (Better Auth / route CSRF checks), valid before the first navigation too. */
const originHeader = (_page?: Page) => ({ origin: new URL(baseUrl()).origin });

async function hydrated(page: Page) {
  await expect(page.locator("html[data-search-ready]")).toHaveCount(1);
}

/** The Send Inquiry trigger the visitor sees at this width (buy box ≥ 768 px, sticky bar below). */
function inquiryTrigger(page: Page) {
  return isMobile(page)
    ? page.getByTestId("sticky-action-bar").getByRole("button", { name: "Send Inquiry" })
    : page.getByTestId("pdp-send-inquiry");
}

async function jsonLd(page: Page, testId: string) {
  return JSON.parse((await page.getByTestId(testId).textContent()) ?? "") as Record<
    string,
    unknown
  >;
}

/** A minimal stored ZIP (an XLSX workbook skeleton the upload sniffing accepts). */
function zip(entries: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(entries)) {
    const data = Buffer.from(text);
    const nameBuf = Buffer.from(name);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(entries).length, 8);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}
const XLSX = {
  name: "quantities.xlsx",
  mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  buffer: zip({
    "[Content_Types].xml": "<Types/>",
    "_rels/.rels": "<Relationships/>",
    "xl/workbook.xml": "<workbook/>",
    "xl/worksheets/sheet1.xml": "<worksheet/>",
  }),
};

/** A fictional supplier (active + verified unless overridden) with one approved product in the seeded Jute Bags leaf. */
async function fixtureProduct(
  over: { supplierStatus?: "active" | "suspended"; productStatus?: "approved" | "draft" } = {},
) {
  const tag = randomUUID().slice(0, 8);
  const { sub } = await jutebagsCategory();
  const supplier = await db.supplierCompany.create({
    data: {
      id: randomUUID(),
      legalName: `PDP Fixture ${tag} Ltd (fictional)`,
      slug: `pdp-fixture-${tag}`,
      companyType: "manufacturer",
      status: over.supplierStatus ?? "active",
      verificationLevel: "verified",
      division: "Khulna",
      district: "Khulna",
      exportMarkets: ["EU"],
      onboardingCompletedAt: new Date(),
    },
  });
  const product = await db.product.create({
    data: {
      id: randomUUID(),
      supplierId: supplier.id,
      categoryId: sub.id,
      name: `PDP fixture jute tote ${tag}`,
      slug: `pdp-fixture-jute-tote-${tag}`,
      currency: "USD",
      priceType: "range",
      priceMinMinor: 150n,
      priceMaxMinor: 210n,
      moq: 500,
      unit: "pc",
      stockType: "made_to_order",
      leadTimeDays: 30,
      exportMarkets: ["EU"],
      incoterms: ["FOB"],
      certifications: [],
      status: over.productStatus ?? "approved",
      publishedAt: (over.productStatus ?? "approved") === "approved" ? new Date() : null,
    },
  });
  return { supplier, product, path: `/p/${product.slug}-${product.publicId}` };
}

test.describe("@WF-006 product detail", () => {
  test("@WF-006 a guest sees the product from CATL-03 with tiers, tabs, supplier rail, SEO and no rejected content", async ({
    page,
  }) => {
    const d = await detail(page, TIERED);
    const p = d.product;
    const res = await gotoPacingRateLimit(page, pathOf(p));
    expect(res?.status()).toBe(200);
    expect(res?.headers()["x-robots-tag"]).toContain("noindex");
    const box = page.getByTestId("pdp-buy-box");
    await expect(page.getByRole("heading", { level: 1, name: p.name })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(box).toContainText(p.id);
    await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText(
      p.category.name,
    );

    // Tier table: one row per stored tier, in quantity order.
    expect(p.priceTiers.length).toBeGreaterThan(1);
    const tiers = box.getByRole("table", { name: /Price by order quantity/ });
    await expect(tiers.locator("tbody tr")).toHaveCount(p.priceTiers.length);

    // Canonical and JSON-LD (ADR-007 §4, §6).
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      `${siteUrl()}${pathOf(p)}`,
    );
    const ld = await jsonLd(page, "jsonld-product");
    expect(ld).toMatchObject({
      "@context": "https://schema.org",
      "@type": "Product",
      name: p.name,
      sku: p.id,
      url: `${siteUrl()}${pathOf(p)}`,
    });
    const lo = Math.min(...p.priceTiers.map((t) => t.unitPrice.amountMinor));
    const hi = Math.max(...p.priceTiers.map((t) => t.unitPrice.amountMinor));
    expect(ld.offers).toMatchObject({
      "@type": "AggregateOffer",
      priceCurrency: p.priceMin!.currency,
      lowPrice: (lo / 100).toFixed(2),
      highPrice: (hi / 100).toFixed(2),
    });
    expect(JSON.stringify(ld)).not.toMatch(/aggregateRating|"review"/);
    const crumbs = await jsonLd(page, "jsonld-breadcrumbs");
    expect(crumbs["@type"]).toBe("BreadcrumbList");
    const items = crumbs.itemListElement as { position: number; name: string; item: string }[];
    expect(items[0]).toMatchObject({ position: 1, name: "Home" });
    expect(items.at(-1)).toMatchObject({ name: p.name, item: `${siteUrl()}${pathOf(p)}` });

    // Tabs (accordions below 768 px): Description, Specifications, Packaging & Shipping, Documents.
    const labels = ["Description", "Specifications", "Packaging & Shipping", /^Documents/];
    if (isMobile(page)) {
      const acc = page.getByTestId("pdp-accordion");
      for (const l of labels) await expect(acc.getByRole("button", { name: l })).toBeVisible();
      const pack = acc.getByRole("button", { name: "Packaging & Shipping" });
      await expect(pack).toHaveAttribute("aria-expanded", "false");
      await pack.click();
      await expect(pack).toHaveAttribute("aria-expanded", "true");
      await expect(page.getByTestId("pdp-packaging")).toBeVisible();
    } else {
      await hydrated(page);
      const list = page.getByRole("tablist", { name: "Product information" });
      for (const l of labels) await expect(list.getByRole("tab", { name: l })).toBeVisible();
      await list.getByRole("tab", { name: "Specifications" }).focus();
      await page.keyboard.press("ArrowRight");
      await expect(list.getByRole("tab", { name: "Packaging & Shipping" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await expect(page.getByTestId("pdp-packaging")).toBeVisible();
    }

    // Supplier rail: name, verified badge, the API's metrics (B-23, "—" until CRON-11 computes one), profile link.
    const rail = page.getByTestId("pdp-supplier");
    await expect(rail.getByRole("heading", { name: p.supplier.name })).toBeVisible();
    await expectDetailMetrics(page.getByTestId("pdp-supplier-metrics"), p.supplier.metrics);
    await expect(rail.getByTestId("pdp-supplier-profile")).toHaveAttribute(
      "href",
      `/s/${p.supplier.slug}-${p.supplier.id}`,
    );
    await expect(page.getByTestId("pdp-related")).toBeVisible();

    // Rejected / deferred wireframe content (D-01, B-23, BR-DISC-08).
    const body = page.locator("main");
    await expect(body).not.toContainText(
      /Buy Now|Add to Cart|Shipping & Returns|reviews\)|Sourcing Insights/,
    );
    await expect(body).not.toContainText(/★|\d reviews|Sourcing Insights/);
    // D3 release switch: the M3 switch ships on (T3-30, ADR-007 §8 amendment), so Request Quote shows (the
    // buy box from 768 px, the sticky bar below) as the one orange button, and for a guest it opens the sign-in prompt.
    const quote = isMobile(page)
      ? page.getByTestId("sticky-action-bar").getByRole("button", { name: "Request Quote" })
      : page.getByTestId("pdp-request-quote");
    await expect(quote).toBeVisible();
    await expect(quote).toHaveText("Request Quote");

    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
    await hydrated(page);
    await quote.click();
    await expect(page.getByRole("dialog", { name: "Sign in to request a quote" })).toBeVisible();
  });

  test("@WF-006 another slug answers 308 to the canonical URL, keeping the query", async ({
    page,
  }) => {
    const p = (await detail(page, TIERED)).product;
    const r = await page.request.get(`/p/old-name-${p.id}?currency=BDT`, { maxRedirects: 0 });
    expect(r.status()).toBe(308);
    expect(r.headers().location).toBe(`${pathOf(p)}?currency=BDT`);
    await gotoPacingRateLimit(page, `/p/${p.id}`);
    await expect(page).toHaveURL(new RegExp(`${pathOf(p)}$`));
    await expect(page.getByRole("heading", { level: 1, name: p.name })).toBeVisible();
  });

  test("@WF-006 unknown, malformed and non-public products are 404 with a search box", async ({
    page,
  }) => {
    for (const path of ["/p/no-such-product-PRD-99999999", "/p/no-id-here"]) {
      const r = await gotoPacingRateLimit(page, path);
      expect(r?.status(), path).toBe(404);
      const nf = page.getByTestId("pdp-not-found");
      await expect(
        nf.getByRole("heading", { level: 1, name: "This product isn't available" }),
      ).toBeVisible();
      await expect(
        nf.getByRole("search", { name: "Search products" }).getByRole("textbox"),
      ).toBeVisible();
    }
    test.skip(REMOTE, NEEDS_DB);
    const draft = await fixtureProduct({ productStatus: "draft" });
    const r = await gotoPacingRateLimit(page, draft.path);
    expect(r?.status()).toBe(404);
    await expect(page.getByTestId("pdp-not-found")).toBeVisible();
    // The 404 search works.
    await page.getByTestId("pdp-not-found").getByRole("textbox").fill("jute");
    await page.getByTestId("pdp-not-found").getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/search\?type=products&q=jute/);
  });

  test("@WF-006 a suspended supplier's product shows the notice, no actions, noindex and no JSON-LD (BR-SUP-01)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const f = await fixtureProduct({ supplierStatus: "suspended" });
    const r = await gotoPacingRateLimit(page, f.path);
    expect(r?.status()).toBe(200);
    await expect(page.getByTestId("pdp-suspended-notice")).toContainText(
      "isn't available right now",
    );
    await expect(page.getByRole("heading", { level: 1, name: f.product.name })).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    await expect(page.locator('script[type="application/ld+json"]')).toHaveCount(0);
    await expect(page.getByTestId("pdp-buy-box")).toHaveCount(0);
    await expect(page.getByTestId("sticky-action-bar")).toHaveCount(0);
    await expect(page.getByTestId("pdp-send-inquiry")).toHaveCount(0);
    await expect(page.getByTestId("pdp-alternatives")).toBeVisible();
    await expect(page.locator("main")).not.toContainText(f.supplier.legalName);
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });

  test("@WF-006 prices follow the display currency: BDT product converted to USD, and ?currency=BDT", async ({
    page,
  }) => {
    const usd = (await detail(page, BDT_PRODUCT)).product;
    expect(usd.priceMin!.currency).toBe("BDT");
    expect(usd.displayPrice).toMatchObject({ currency: "USD", converted: true });
    await gotoPacingRateLimit(page, pathOf(usd));
    const price = page.getByTestId("pdp-price");
    await expect(price).toContainText(`≈ $${(usd.displayPrice.min!.amountMinor / 100).toFixed(2)}`);
    await expect(page.getByTestId("pdp-price-original")).toContainText("BDT ");
    await expect(page.getByTestId("pdp-currency")).toContainText("Prices shown in USD.");

    const bdt = (await detail(page, BDT_PRODUCT, "BDT")).product;
    await page.getByTestId("pdp-currency-switch").click();
    await expect(page).toHaveURL(new RegExp(`${pathOf(usd)}\\?currency=BDT$`));
    const min = bdt.displayPrice.min!.amountMinor;
    const formatted = `BDT ${Math.floor(min / 100).toLocaleString("en-US")}.${String(min % 100).padStart(2, "0")}`;
    await expect(page.getByTestId("pdp-price")).toContainText(formatted);
    await expect(page.getByTestId("pdp-price")).not.toContainText("≈");
    await expect(page.getByTestId("pdp-price-original")).toHaveCount(0);
    // A query string is not the canonical page (ADR-007 §4).
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      `${siteUrl()}${pathOf(usd)}`,
    );
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  });
});

test.describe("@WF-006 @WF-007 send inquiry", () => {
  test("@WF-006 @WF-007 a guest signs in from the auth prompt and the inquiry modal resumes; INQ-01 sent with PDF + XLSX", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const buyer = await createUser({ tag: "pdp-guest", buyerCompany: true });
    const p = (await detail(page, TIERED)).product;
    await gotoPacingRateLimit(page, pathOf(p));
    await hydrated(page);
    await inquiryTrigger(page).click();
    const prompt = page.getByRole("dialog", { name: "Sign in to send an inquiry" });
    await expect(prompt).toBeVisible();
    const signInLink = prompt.getByRole("link", { name: "Sign In" });
    const href = await signInLink.getAttribute("href");
    expect(decodeURIComponent(href!)).toContain(
      `${pathOf(p)}?resume=inquiry.${p.supplier.id}.${p.id}`,
    );
    await expectNoAxeViolations(page);
    await signInLink.click();

    await expect(page).toHaveURL(/\/auth\/sign-in\?next=/);
    await expect(page.locator("html[data-auth-ready]")).toHaveCount(1);
    await page.getByLabel("Work email").fill(buyer.email);
    await page.getByRole("textbox", { name: "Password", exact: true }).fill(TEST_PASSWORD);
    await submitAuthForm(page, page.getByRole("button", { name: "Sign In" }));

    // Back on the product with the modal open; `resume` is dropped from the URL.
    const modal = page.getByRole("dialog", { name: "Send inquiry" });
    await expect(modal).toBeVisible({ timeout: 15_000 });
    await expect(page).toHaveURL(new RegExp(`${pathOf(p)}$`));
    await expect(modal.getByTestId("inquiry-product")).toContainText(p.name);

    // Validation: an empty message is refused with a focused, described error.
    await modal.getByTestId("inquiry-message").fill("Hi");
    await modal.getByTestId("inquiry-quantity").fill("12x");
    // Submit from the keyboard (the field errors that appear on blur must not swallow a pointer click mid-shift).
    await modal.getByTestId("inquiry-submit").focus();
    await page.keyboard.press("Enter");
    await expect(modal.getByTestId("error-summary")).toBeVisible();
    await expect(modal.getByTestId("inquiry-quantity")).toBeFocused();
    await expect(modal.getByTestId("inquiry-quantity")).toHaveAttribute("aria-invalid", "true");

    const message = `Please quote 2,000 pieces with a one-colour print, delivery to Hamburg (fictional ${randomUUID().slice(0, 6)}).`;
    await modal.getByTestId("inquiry-quantity").fill("2000");
    await modal.getByTestId("inquiry-unit").fill("pieces");
    await modal.getByTestId("inquiry-message").fill(message);
    await modal
      .locator('input[type="file"]')
      .setInputFiles([{ name: "spec.pdf", mimeType: "application/pdf", buffer: PDF_BYTES }, XLSX]);
    const list = modal.getByTestId("inquiry-attachment-list");
    await expect(list.getByRole("listitem")).toHaveCount(2);
    await expect(list).toContainText("spec.pdf");
    await expect(list).toContainText("quantities.xlsx");
    await expect
      .poll(async () =>
        db.fileObject.count({
          where: { ownerId: buyer.id, purpose: "inquiry_attachment", status: "ready" },
        }),
      )
      .toBe(2);
    await modal.getByRole("switch", { name: "Share my business card with this supplier" }).click();
    await expectNoAxeViolations(page);
    await modal.getByTestId("inquiry-submit").click();

    const done = page.getByRole("dialog", { name: "Inquiry sent" });
    const ok = done.getByTestId("inquiry-success-message");
    await expect(ok).toBeVisible();
    await expect(ok).toBeFocused();
    await expect(ok).toContainText(new RegExp(`Inquiry INQ-\\d+ sent to ${p.supplier.name}`));
    const inqId = (await ok.textContent())!.match(/INQ-\d+/)![0];
    // C9 / the M3 switch on (T3-30, ADR-007 §8 amendment): INQ-01 returns the thread path, so the success
    // state links to the buyer's inquiry thread (WF-019) instead of the supplier profile; the thread renders below.
    await expect(done.getByTestId("inquiry-success-supplier")).toHaveCount(0);
    await expect(done.getByTestId("inquiry-success-thread")).toHaveAttribute(
      "href",
      `/buyer/inquiries/${inqId}`,
    );

    const row = await db.inquiry.findUniqueOrThrow({
      where: { publicId: inqId },
      include: {
        product: { select: { publicId: true } },
        supplier: { select: { publicId: true, id: true } },
      },
    });
    expect(row).toMatchObject({
      status: "sent",
      quantity: 2000,
      unit: "pieces",
      shareBusinessCard: true,
      quoteRequested: false,
      createdById: buyer.id,
    });
    expect(row.product?.publicId).toBe(p.id);
    expect(row.supplier.publicId).toBe(p.supplier.id);
    const msg = await db.message.findFirstOrThrow({
      where: { threadType: "inquiry", threadId: row.id },
    });
    expect(msg.body).toBe(message);
    expect(msg.attachmentFileIds).toHaveLength(2);
    const files = await db.fileObject.findMany({ where: { id: { in: msg.attachmentFileIds } } });
    expect(files.map((f) => f.mime).sort()).toEqual(["application/pdf", XLSX.mimeType].sort());
    expect(files.every((f) => f.status === "attached")).toBe(true);
    // BR-NOT-01: the supplier's members are notified in-app.
    const notes = await db.notification.findMany({
      where: { type: "inquiry.received", link: `/supplier/inquiries/${inqId}` },
    });
    expect(notes.length).toBeGreaterThan(0);
    const supplierOwner = await db.membership.findFirstOrThrow({
      where: { companyKind: "supplier", supplierCompanyId: row.supplier.id, role: "owner" },
      select: { userId: true },
    });
    expect(notes.map((n) => n.userId)).toContain(supplierOwner.userId);

    // Close returns focus to the page; the modal is gone.
    await done.getByTestId("inquiry-success-close").click();
    await expect(done).toHaveCount(0);

    // The thread the success state linked to renders for this buyer.
    await page.goto(`/buyer/inquiries/${inqId}`);
    await expect(page.getByTestId("inquiry-detail")).toBeVisible();
    await expect(page.getByTestId("inquiry-detail")).toContainText(message);
  });

  test("@WF-006 buyer manager can open the modal; closing a changed form asks first; Esc keeps focus management", async ({
    page,
  }) => {
    await signIn(page, BUYER_MANAGER);
    const p = (await detail(page, TIERED)).product;
    await gotoPacingRateLimit(page, pathOf(p));
    await hydrated(page);
    const trigger = inquiryTrigger(page);
    await expect(trigger).not.toHaveAttribute("aria-disabled", "true");
    await trigger.click();
    const modal = page.getByRole("dialog", { name: "Send inquiry" });
    await expect(modal).toBeVisible();
    await expect(modal.getByTestId("inquiry-message")).toHaveValue(new RegExp(p.supplier.name));
    await modal.getByTestId("inquiry-quantity").fill("1500");
    await page.keyboard.press("Escape");
    const confirm = modal.getByRole("alertdialog", { name: "Discard this inquiry?" });
    await expect(confirm).toBeVisible();
    await expect(confirm.getByRole("button", { name: "Keep Editing" })).toBeFocused();
    await expect(modal.getByTestId("inquiry-quantity")).toBeHidden();
    await confirm.getByRole("button", { name: "Keep Editing" }).click();
    await expect(modal.getByTestId("inquiry-quantity")).toHaveValue("1500");
    await expect(modal.getByTestId("inquiry-quantity")).toBeFocused();
    await modal.getByTestId("inquiry-cancel").click();
    await confirm.getByRole("button", { name: "Discard Changes" }).click();
    await expect(modal).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });

  test("@WF-006 Esc pressed right after typing still asks first (the close check sees the change at once)", async ({
    page,
  }) => {
    // Staging run 47467515090: on a busy runner Esc reached the modal's close check before it saw the form's change,
    // so a typed inquiry closed without the discard prompt. Here the keystroke and Esc are dispatched with only
    // microtasks between them (no task for a deferred re-render to run in), as on a slow device.
    await signIn(page, BUYER_MANAGER);
    const p = (await detail(page, TIERED)).product;
    await gotoPacingRateLimit(page, pathOf(p));
    await hydrated(page);
    await inquiryTrigger(page).click();
    const modal = page.getByRole("dialog", { name: "Send inquiry" });
    await expect(modal).toBeVisible();
    const quantity = modal.getByTestId("inquiry-quantity");
    await expect(quantity).toHaveValue("");
    await quantity.evaluate(async (el: HTMLInputElement) => {
      el.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, "1500");
      el.dispatchEvent(new Event("input", { bubbles: true }));
      for (let i = 0; i < 5; i++) await Promise.resolve();
      el.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }),
      );
    });
    const confirm = modal.getByRole("alertdialog", { name: "Discard this inquiry?" });
    await expect(confirm).toBeVisible();
    await confirm.getByRole("button", { name: "Keep Editing" }).click();
    await expect(quantity).toHaveValue("1500");
  });

  test("@WF-006 viewer, supplier-only and staff see Send Inquiry disabled with the reason", async ({
    page,
  }) => {
    const p = (await detail(page, TIERED)).product;
    const cases: [string, RegExp, (pg: Page) => Promise<unknown>][] = [
      [BUYER_VIEWER, /role is Viewer/, (pg) => signIn(pg, BUYER_VIEWER)],
      [SUPPLIER_OWNER, /sent from a buyer account/, (pg) => signIn(pg, SUPPLIER_OWNER)],
    ];
    if (!REMOTE)
      cases.push([
        "staff",
        /Staff accounts can't send inquiries/,
        (pg) => staffPage(pg, ["support"], "pdp-staff"),
      ]);
    for (const [who, reason, login] of cases) {
      await page.context().clearCookies();
      await login(page);
      await gotoPacingRateLimit(page, pathOf(p));
      await hydrated(page);
      const trigger = inquiryTrigger(page);
      await expect(trigger, who).toHaveAttribute("aria-disabled", "true");
      const describedBy = await trigger.getAttribute("aria-describedby");
      await expect(page.locator(`[id="${describedBy}"]`), who).toHaveText(reason);
      await trigger.click({ force: true });
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }
  });

  test("@WF-006 a buyer who belongs to the supplier cannot inquire it (D11d self_action)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const f = await fixtureProduct();
    const u = await createUser({ tag: "pdp-self", buyerCompany: true });
    await db.membership.create({
      data: {
        id: randomUUID(),
        userId: u.id,
        companyKind: "supplier",
        supplierCompanyId: f.supplier.id,
        role: "owner",
      },
    });
    const login = await authPost(page.request, "/api/auth/sign-in/email", {
      headers: originHeader(page),
      data: { email: u.email, password: TEST_PASSWORD },
    });
    expect(login.status()).toBe(200);
    await gotoPacingRateLimit(page, f.path);
    await hydrated(page);
    const trigger = inquiryTrigger(page);
    await expect(trigger).toHaveAttribute("aria-disabled", "true");
    const describedBy = await trigger.getAttribute("aria-describedby");
    await expect(page.locator(`[id="${describedBy}"]`)).toHaveText(/your own company/);
    // The server refuses it as well.
    const res = await page.request.post("/api/v1/buyer/inquiries", {
      headers: originHeader(page),
      data: {
        supplierId: f.supplier.publicId,
        productId: f.product.publicId,
        message: "Self inquiry should be refused (fictional).",
      },
    });
    expect(res.status()).toBe(409);
    expect(
      ((await res.json()) as { error: { details: { reason: string } } }).error.details.reason,
    ).toBe("self_action");
  });
});

test.describe("@WF-006 @WF-007 save and recently viewed", () => {
  test("@WF-006 a buyer saves and unsaves the product (SAVE-02/03) and the view is recorded (RECV-02)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const u = await createUser({ tag: "pdp-save", buyerCompany: true });
    const login = await authPost(page.request, "/api/auth/sign-in/email", {
      headers: originHeader(page),
      data: { email: u.email, password: TEST_PASSWORD },
    });
    expect(login.status()).toBe(200);
    const p = (await detail(page, TIERED)).product;
    const prod = await db.product.findUniqueOrThrow({
      where: { publicId: p.id },
      select: { id: true },
    });
    await gotoPacingRateLimit(page, pathOf(p));
    await hydrated(page);
    await expect
      .poll(() => db.recentView.count({ where: { userId: u.id, productId: prod.id } }))
      .toBe(1);

    const heart = isMobile(page)
      ? page.getByTestId("sticky-action-bar").getByRole("button", { name: `Save ${p.name}` })
      : page.getByTestId("pdp-buy-box").getByRole("button", { name: `Save ${p.name}` });
    await expect(heart).toHaveAttribute("aria-pressed", "false");
    await heart.click();
    await expect(heart).toHaveAttribute("aria-pressed", "true");
    await expect
      .poll(() =>
        db.savedItem.count({ where: { userId: u.id, itemType: "product", itemId: prod.id } }),
      )
      .toBe(1);
    await page.reload();
    await hydrated(page);
    await expect(heart).toHaveAttribute("aria-pressed", "true");
    await heart.click();
    await expect(heart).toHaveAttribute("aria-pressed", "false");
    await expect
      .poll(() =>
        db.savedItem.count({ where: { userId: u.id, itemType: "product", itemId: prod.id } }),
      )
      .toBe(0);
  });

  test("@WF-006 a guest's save opens the auth prompt carrying the save action", async ({
    page,
  }) => {
    const p = (await detail(page, TIERED)).product;
    await gotoPacingRateLimit(page, pathOf(p));
    await hydrated(page);
    const heart = isMobile(page)
      ? page.getByTestId("sticky-action-bar").getByRole("button", { name: `Save ${p.name}` })
      : page.getByTestId("pdp-buy-box").getByRole("button", { name: `Save ${p.name}` });
    await heart.click();
    const prompt = page.getByRole("dialog", { name: "Sign in to save products" });
    await expect(prompt).toBeVisible();
    expect(
      decodeURIComponent(
        (await prompt.getByRole("link", { name: "Sign In" }).getAttribute("href"))!,
      ),
    ).toContain(`resume=save.${p.id}`);
    await page.keyboard.press("Escape");
    await expect(prompt).toHaveCount(0);
    await expect(heart).toBeFocused();
  });

  test("@WF-007 below 768 px the sticky bar holds [Save] [Send Inquiry] [Request Quote] [Request order] above the bottom nav; from 768 px it is hidden", async ({
    page,
  }) => {
    await signIn(page, BUYER_OWNER);
    const p = (await detail(page, TIERED)).product;
    await gotoPacingRateLimit(page, pathOf(p));
    await hydrated(page);
    const bar = page.getByTestId("sticky-action-bar");
    if (!isMobile(page)) {
      await expect(bar).toBeHidden();
      await expect(page.getByTestId("pdp-actions")).toBeVisible();
      return;
    }
    await expect(bar).toBeVisible();
    await expect(page.getByTestId("pdp-actions")).toBeHidden();
    // CTO D3: the M3 switch ships on (T3-30, ADR-007 §8 amendment), so the bar holds Request Quote; WF-007
    // adds Request order in M4 (D-01), shown since the M4 switch shipped in T4-36 (CTO D11; three actions
    // before). Request order is an outline action: the bar keeps one orange button (spec 02 §8).
    const buttons = bar.getByRole("button");
    await expect(buttons).toHaveCount(4);
    await expect(buttons.nth(0)).toHaveAccessibleName(`Save ${p.name}`);
    await expect(buttons.nth(1)).toHaveAccessibleName("Send Inquiry");
    await expect(buttons.nth(2)).toHaveAccessibleName("Request Quote");
    await expect(buttons.nth(3)).toHaveAccessibleName("Request order");
    await expect(bar.locator('[data-variant="primary"]')).toHaveCount(1);
    for (let i = 0; i < 4; i++)
      expect((await buttons.nth(i).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(bar).toContainText(/MOQ/);
    // The bar never covers the bottom navigation.
    const b = (await bar.boundingBox())!;
    const nav = (await page.getByTestId("bottom-nav").boundingBox())!;
    expect(b.y + b.height).toBeLessThanOrEqual(nav.y + 1);
    // The end of the page stays reachable above both bars.
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
    // One orange button in the bar (spec 02 §8): Request Quote, which opens the inquiry modal in quote mode.
    expect(await bar.locator('[data-variant="primary"]').count()).toBe(1);
    await expect(buttons.nth(2)).toHaveAttribute("data-variant", "primary");
    // The modal is titled "Request a quote" while FF_PDP_REQUEST_QUOTE (BR-INQ-16, approved D-31) is on.
    await buttons.nth(2).click();
    const quoteTitle = (await flagOn("FF_PDP_REQUEST_QUOTE")) ? "Request a quote" : "Send inquiry";
    await expect(page.getByRole("dialog", { name: quoteTitle })).toBeVisible();
  });

  test("@WF-007 keyboard focus is never hidden under the fixed bars (A11Y-02)", async ({
    page,
  }) => {
    // WCAG 2.4.7 / 2.4.11: Tab forward through the page from the top; every focused control in the page body that
    // the browser scrolls into view stays above the sticky action bar and the bottom nav, and below the header.
    const p = (await detail(page, TIERED)).product;
    await gotoPacingRateLimit(page, pathOf(p));
    await hydrated(page);
    // The similar products / suppliers stream in after hydration (React reveals Suspense boundaries in batches), adding
    // ~1,500 px above the footer. Tabbing faster than a frame while that lands can leave the focused link where the
    // browser had no frame to pick a scroll anchor; that is a race with the reveal, not fixed chrome over focus.
    await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0);
    const hidden: string[] = [];
    // Tab until the last footer link has had focus (not a fixed count): the end of the page is where fixed chrome can
    // cover a control that scroll-padding cannot lift any further (gate run at 42c0360 caught the footer case).
    const lastFooterLink = page.getByRole("contentinfo").getByRole("link").last();
    let reachedFooterEnd = false;
    for (let i = 0; i < 400; i++) {
      await page.keyboard.press("Tab");
      if (await lastFooterLink.evaluate((el) => el === document.activeElement)) {
        const r = await lastFooterLink.evaluate((el) => {
          const floor = Math.min(
            window.innerHeight,
            ...[
              ...document.querySelectorAll<HTMLElement>(
                "[data-testid=bottom-nav], [data-testid=sticky-action-bar]",
              ),
            ]
              .filter((x) => getComputedStyle(x).display !== "none")
              .map((x) => x.getBoundingClientRect().top),
          );
          return el.getBoundingClientRect().bottom > floor + 1
            ? `A ${el.textContent?.trim().slice(0, 40)}`
            : null;
        });
        if (r) hidden.push(r);
        reachedFooterEnd = true;
        break;
      }
      const r = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el || el === document.body) return null;
        // Controls inside the fixed chrome itself (and the fixed skip link) are never covered by it.
        if (
          el.closest("header, [data-testid=bottom-nav], [data-testid=sticky-action-bar]") ||
          el.getAttribute("href") === "#main"
        )
          return null;
        const box = el.getBoundingClientRect();
        const tops = [
          ...document.querySelectorAll<HTMLElement>(
            "[data-testid=bottom-nav], [data-testid=sticky-action-bar]",
          ),
        ]
          .filter((x) => getComputedStyle(x).display !== "none")
          .map((x) => x.getBoundingClientRect().top);
        const header = document.querySelector("header")?.getBoundingClientRect().bottom ?? 0;
        const floor = Math.min(window.innerHeight, ...tops);
        if (box.height === 0) return null;
        return box.bottom > floor + 1 || box.top < header - 1
          ? `${el.tagName} ${el.textContent?.trim().slice(0, 40)}`
          : null;
      });
      if (r) hidden.push(r);
    }
    expect(reachedFooterEnd, "Tab reached the last footer link").toBe(true);
    expect(hidden).toEqual([]);
  });
});
