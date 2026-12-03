// "Request order" entry points (D-01 label for the wireframes' "Buy Now"; ORD-01, CTO D6) that appear with
// FF_RELEASE_M4_ORDERS (T4-36, ADR-007 §8 M4 amendment, CTO D11): WF-006 buy box (≥ 768 px), WF-007 mobile sticky bar
// (< 768 px) and the WF-019 inquiry thread. A buyer Owner's click adds the product to the company's direct-request
// Draft for that supplier (the cart) and opens WF-020; a Viewer sees the action disabled with the reason (M3 D4: no
// action that ends in a denial); a visitor is sent to sign in and comes back. Every buyer is a new fictional company;
// seed products are only read.
import { randomInt, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { createUser, db, isolateClient } from "../auth/helpers";
import { NEEDS_DB, REMOTE } from "../remote";
import {
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  isMobile,
  signIn,
  signInFresh,
} from "../supplier/helpers";

const token = () =>
  Array.from({ length: 10 }, () => String.fromCharCode(97 + randomInt(26))).join("");

test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

type Product = { id: string; slug: string; name: string; moq: number | null; supplierId: string; supplierDbId: string };

/** A seeded, public, priced USD product of a verified active supplier (ORD-01 accepts it). Read only. */
async function orderableProduct(): Promise<Product> {
  const p = await db.product.findFirstOrThrow({
    where: {
      status: "approved",
      archivedAt: null,
      deletedAt: null,
      currency: "USD",
      supplier: { status: "active", deletedAt: null, verificationLevel: { not: "unverified" } },
      OR: [{ priceType: "tiered" }, { priceMinMinor: { not: null } }],
    },
    select: {
      publicId: true,
      slug: true,
      name: true,
      moq: true,
      supplier: { select: { id: true, publicId: true } },
    },
    orderBy: { publicId: "asc" },
  });
  return {
    id: p.publicId,
    slug: p.slug,
    name: p.name,
    moq: p.moq,
    supplierId: p.supplier.publicId,
    supplierDbId: p.supplier.id,
  };
}

/** A fresh, e-mail-verified buyer Owner with its own fictional company, signed in on the page. */
async function freshBuyer(page: Page, tag: string) {
  const u = await createUser({ tag, name: "Lena Fischer (fictional)", buyerCompany: true });
  await signInFresh(page, u.email);
  const m = await db.membership.findFirstOrThrow({ where: { userId: u.id, companyKind: "buyer" } });
  return { companyId: m.buyerCompanyId! };
}

/** The company's direct-request Draft (cart) for the supplier, with its lines. */
async function cartDraft(companyId: string, supplierDbId: string) {
  return db.order.findFirst({
    where: {
      buyerCompanyId: companyId,
      supplierId: supplierDbId,
      status: "draft",
      deletedAt: null,
      quotationId: null,
      inquiryId: null,
      reorderedFromId: null,
    },
    select: { publicId: true, items: { select: { product: { select: { publicId: true } }, quantity: true } } },
  });
}

/** The visible "Request order" control at this width: the buy box from 768 px, the sticky bar below. */
function requestOrder(page: Page) {
  return isMobile(page)
    ? page.getByTestId("sticky-action-bar").getByRole("button", { name: "Request order" })
    : page.getByTestId("pdp-request-order");
}

test.describe("@WF-006 @WF-007 @WF-020 Request order on the product page (ORD-01, D6)", () => {
  test("@WF-006 @WF-007 @WF-020 a buyer Owner adds the product to the supplier's Draft at its MOQ and lands in the cart", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(120_000);
    const p = await orderableProduct();
    const b = await freshBuyer(page, `reqord-${token().slice(0, 6)}`);
    expect(await cartDraft(b.companyId, p.supplierDbId)).toBeNull();

    await page.goto(`/p/${p.slug}-${p.id}`);
    const btn = requestOrder(page);
    await expect(btn).toBeVisible();
    await expect(btn).not.toHaveAttribute("aria-disabled", "true");
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
    await btn.click();

    await expect(page).toHaveURL(/\/buyer\/orders\/new\?from=cart$/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByText(p.name).filter({ visible: true }).first()).toBeVisible();
    const draft = await cartDraft(b.companyId, p.supplierDbId);
    expect(draft, "the cart Draft for that supplier").not.toBeNull();
    expect(draft!.items).toEqual([{ product: { publicId: p.id }, quantity: Math.max(p.moq ?? 1, 1) }]);
    await expectNoHorizontalOverflow(page);
  });

  test("@WF-006 @WF-007 a buyer Viewer sees Request order disabled with the reason; a visitor is sent to sign in", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const p = await orderableProduct();
    // Visitor: sign in first, then back to this product.
    await page.goto(`/p/${p.slug}-${p.id}`);
    await requestOrder(page).click();
    await expect(page).toHaveURL(
      `/auth/sign-in?next=${encodeURIComponent(`/p/${p.slug}-${p.id}`)}`,
    );

    // Seeded Viewer of BUY-2001 (buyer.orders.view, not buyer.orders.place).
    await signIn(page, "lena.fischer@example.test");
    await page.goto(`/p/${p.slug}-${p.id}`);
    const btn = requestOrder(page);
    await expect(btn).toBeVisible();
    await expect(btn).toHaveAttribute("aria-disabled", "true");
    const reasonId = await btn.getAttribute("aria-describedby");
    expect(reasonId).toBeTruthy();
    await expect(page.locator(`[id="${reasonId}"]`)).toContainText("Your buyer role is Viewer");
    await btn.click({ force: true });
    await expect(page).toHaveURL(new RegExp(`/p/${p.slug}-${p.id}$`));
  });
});

test.describe("@WF-019 @WF-020 Request order on the inquiry thread (ORD-01, D-01)", () => {
  test("@WF-019 @WF-020 an inquiry about a public product offers Request order with the inquiry's quantity", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(120_000);
    const p = await orderableProduct();
    const b = await freshBuyer(page, `reqordi-${token().slice(0, 6)}`);
    const quantity = Math.max(p.moq ?? 1, 1) + 7;
    const res = await page.request.post("/api/v1/buyer/inquiries", {
      headers: {
        origin: new URL(test.info().project.use.baseURL ?? "http://localhost:3100").origin,
        "idempotency-key": randomUUID(),
      },
      data: {
        supplierId: p.supplierId,
        productId: p.id,
        quantity,
        message: `Please confirm lead time for ${token()} (fictional).`,
      },
    });
    expect(res.status(), await res.text()).toBe(201);
    const inquiryId = ((await res.json()) as { id: string }).id;

    await page.goto(`/buyer/inquiries/${inquiryId}`);
    const btn = page.getByTestId("inquiry-request-order").filter({ visible: true });
    await expect(btn).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await btn.click();
    await expect(page).toHaveURL(/\/buyer\/orders\/new\?from=cart$/);
    const draft = await cartDraft(b.companyId, p.supplierDbId);
    expect(draft!.items).toEqual([{ product: { publicId: p.id }, quantity }]);
  });
});
