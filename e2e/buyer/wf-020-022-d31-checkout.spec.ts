// D-31 direct order request extras (B-40, BR-ORD-27, FF_DIRECT_ORDER_MOQ_CHECK; founder approval 12 Dec 2026):
// WF-020 a quantity below the product's MOQ blocks that supplier's checkout and offers "Move to RFQ"; WF-021 the
// shipping option is an incoterm choice from the products' incoterms (ORD-06 `shippingOptions`), with the optional
// buyer PO number and forwarder; WF-022 shows them before Place order and ORD-03 places the order with them; WF-050
// shows them to the supplier. Runs when the flag is on in the run (../admin/d31-flags.ts) and skips otherwise. Every
// fixture is new and fictional; seed products are only read.
import { randomInt, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { createUser, db, isolateClient } from "../auth/helpers";
import { NEEDS_DB, REMOTE } from "../remote";
import { expectNoAxeViolations, expectNoHorizontalOverflow, signInFresh } from "../supplier/helpers";
import { flagsOffNote, flagsOn } from "../admin/d31-flags";

const token = () => Array.from({ length: 8 }, () => String.fromCharCode(97 + randomInt(26))).join("");
const origin = () => ({ origin: new URL(test.info().project.use.baseURL ?? "http://localhost:3100").origin });

test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

/** A seeded, orderable USD product with an MOQ above 1 (read only). */
async function productWithMoq() {
  const rows = await db.product.findMany({
    where: {
      status: "approved",
      archivedAt: null,
      deletedAt: null,
      currency: "USD",
      moq: { gt: 1 },
      supplier: { status: "active", deletedAt: null, verificationLevel: { not: "unverified" } },
      OR: [{ priceType: "tiered" }, { priceMinMinor: { not: null } }],
    },
    select: { publicId: true, moq: true, incoterms: true, supplier: { select: { publicId: true } } },
    orderBy: { publicId: "asc" },
    take: 40,
  });
  return rows;
}

async function freshBuyerWithAddress(page: Page) {
  const u = await createUser({ tag: `d31co-${token()}`, name: "Lena Fischer (fictional)", buyerCompany: true });
  await signInFresh(page, u.email);
  const res = await page.request.post("/api/v1/buyer/addresses", {
    headers: { ...origin(), "idempotency-key": randomUUID() },
    data: {
      type: "ship_to",
      label: "Hamburg warehouse",
      contactName: "Lena Fischer (fictional)",
      line1: "Am Sandtorkai 41",
      city: "Hamburg",
      postcode: "20457",
      country: "DE",
      isDefault: true,
    },
  });
  expect(res.status(), await res.text()).toBe(201);
}

test.describe("@WF-020 @WF-021 @WF-022 D-31 direct order extras (B-40)", () => {
  test("@WF-020 @WF-021 @WF-022 below MOQ blocks checkout; shipping option from the product incoterms; PO number and forwarder", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    const keys = ["FF_DIRECT_ORDER_MOQ_CHECK"] as const;
    test.skip(!(await flagsOn(keys)), flagsOffNote(keys));
    test.setTimeout(150_000);
    await freshBuyerWithAddress(page);

    // A Draft below the MOQ (ORD-01 accepts it; checkout is what is blocked).
    let draft: { id: string } | null = null;
    let moq = 0;
    for (const p of await productWithMoq()) {
      const res = await page.request.post("/api/v1/buyer/orders", {
        headers: { ...origin(), "idempotency-key": randomUUID() },
        data: { supplierId: p.supplier.publicId, lines: [{ productId: p.publicId, quantity: 1 }] },
      });
      if (res.status() === 422) continue;
      expect([200, 201], await res.text()).toContain(res.status());
      draft = ((await res.json()) as { order: { id: string } }).order;
      moq = p.moq!;
      break;
    }
    expect(draft, "a seeded product with an MOQ above 1").not.toBeNull();

    await page.goto("/buyer/orders/new?from=cart");
    const card = page.getByTestId(`draft-${draft!.id}`);
    const notice = card.getByTestId("draft-moq-notice");
    await expect(notice).toContainText("Increase the quantity to check out this supplier");
    await expect(notice.getByRole("link", { name: "Move to RFQ" })).toHaveAttribute("href", /\/buyer\/rfqs\/new/);
    await expect(card.getByTestId("checkout-supplier")).toHaveAttribute("aria-disabled", "true");
    // ORD-03 refuses it too (server rule, not just the UI).
    const order0 = (await (await page.request.get(`/api/v1/buyer/orders/${draft!.id}`)).json()) as { version: number };
    const refused = await page.request.post(`/api/v1/buyer/orders/${draft!.id}/submit`, {
      headers: { ...origin(), "idempotency-key": randomUUID() },
      data: { version: order0.version },
    });
    expect(refused.status()).toBe(422);
    await expectNoAxeViolations(page);

    // Raise the quantity to the MOQ: checkout opens.
    const qty = card.locator('[data-testid="line-quantity"]:visible').first();
    await qty.fill(String(moq));
    await card.getByTestId("save-quantities").click();
    await expect(notice).toHaveCount(0);
    await card.getByTestId("checkout-supplier").click();
    await page.waitForURL((u) => u.searchParams.get("step") === "review");

    // WF-021: the shipping options are the product's incoterms (ORD-06 shippingOptions), as radios.
    const view = (await (await page.request.get(`/api/v1/buyer/orders/${draft!.id}`)).json()) as {
      shippingOptions: string[] | null;
    };
    expect(view.shippingOptions?.length).toBeGreaterThan(0);
    const group = page.getByRole("radiogroup", { name: /Shipping option/ });
    await expect(group.getByRole("radio")).toHaveCount(view.shippingOptions!.length);
    await page.getByTestId("continue-to-payment").click();
    await expect(page.getByText("Choose a shipping option.")).toBeVisible();
    const pick = view.shippingOptions![0]!;
    await group.getByRole("radio", { name: new RegExp(`^${pick}`) }).click();
    await page.getByTestId("checkout-po-number").fill("PO-HH-2026-118");
    await page.getByTestId("checkout-forwarder").fill("Kühne Spedition Hamburg, Jan Peters (fictional)");
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
    await page.getByTestId("continue-to-payment").click();
    await page.waitForURL((u) => u.searchParams.get("step") === "confirm");

    // WF-022: the review shows them; Place order keeps them on the order.
    await expect(page.getByTestId("order-review-po")).toContainText("PO-HH-2026-118");
    await expect(page.getByTestId("order-review-forwarder")).toContainText("Kühne Spedition Hamburg");
    await expect(page.getByTestId("order-review")).toContainText(pick);
    await page.getByRole("radio", { name: "T/T", exact: true }).click();
    await page.getByTestId("place-order").click();
    await page.waitForURL(`**/buyer/orders/${draft!.id}/confirmation`);
    const row = await db.order.findFirstOrThrow({ where: { publicId: draft!.id } });
    expect(row).toMatchObject({
      status: "pending_supplier_acceptance",
      incoterm: pick,
      buyerPoNumber: "PO-HH-2026-118",
      forwarderNote: "Kühne Spedition Hamburg, Jan Peters (fictional)",
    });
  });
});
