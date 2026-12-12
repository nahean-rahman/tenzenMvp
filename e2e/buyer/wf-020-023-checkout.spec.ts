// WF-020 cart, WF-021 review & shipping, WF-022 payment & confirm (`/buyer/orders/new`, one step shell) and WF-023
// order confirmation (`/buyer/orders/:id/confirmation`) — direct order request, tracking only (D-01, CTO D6; T4-23).
// Drafts are created through ORD-01 on the page's session (the "Request order" entry points stay hidden until
// the M4 switch flips in T4-36), then every step runs in the UI against the real API and database: quantity
// edits (ORD-02, 409 → ConflictBanner), remove line, delete Draft (ORD-04), the MOQ warning with "Move to RFQ" (B-40
// off), ship-to from BUY-03 and the incoterm (shipping 0 per agreed incoterm), BR-PAY-10 payment terms, Place order
// (ORD-03 → Pending Supplier Acceptance, deadline + 5 days) and the confirmation (no receipt, B-19). Unsaved choices
// are guarded, including the browser Back button (T4-15). Viewers see the cart read-only and are denied the later
// steps; supplier-only users are denied the route. Every fixture is new and fictional; seed products are only read.
import { randomInt, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { createUser, db, isolateClient } from "../auth/helpers";
import { NEEDS_DB, REMOTE } from "../remote";
import { flagsOn } from "../admin/d31-flags";
import {
  SUPPLIER_OWNER,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  pickOption,
  signIn,
  signInFresh,
} from "../supplier/helpers";

const token = () =>
  Array.from({ length: 10 }, () => String.fromCharCode(97 + randomInt(26))).join("");

test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

/** The app's own origin (CSRF check on writes), also when the suite runs on another port. */
function origin() {
  const base = test.info().project.use.baseURL ?? "http://localhost:3100";
  return { origin: new URL(base).origin };
}

type Buyer = { id: string; email: string; companyId: string };

/** A fresh, e-mail-verified buyer owner with its own fictional company, signed in on the page. */
async function freshBuyer(page: Page, tag: string): Promise<Buyer> {
  const u = await createUser({ tag, name: "Lena Fischer (fictional)", buyerCompany: true });
  await signInFresh(page, u.email);
  const m = await db.membership.findFirstOrThrow({ where: { userId: u.id, companyKind: "buyer" } });
  return { id: u.id, email: u.email, companyId: m.buyerCompanyId! };
}

/** BUY-04 a default ship-to address (fictional). */
async function addShipTo(page: Page, label = "Hamburg warehouse") {
  const res = await page.request.post("/api/v1/buyer/addresses", {
    headers: { ...origin(), "idempotency-key": randomUUID() },
    data: {
      type: "ship_to",
      label,
      contactName: "Lena Fischer (fictional)",
      line1: "Am Sandtorkai 41",
      city: "Hamburg",
      postcode: "20457",
      country: "DE",
      isDefault: true,
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()) as { id: string; label: string };
}

type Candidate = { id: string; moq: number | null; supplierId: string };

/** Seeded USD products that a direct order can name (approved, listable supplier, priced). Read only. */
async function candidates(): Promise<Candidate[]> {
  const rows = await db.product.findMany({
    where: {
      status: "approved",
      archivedAt: null,
      deletedAt: null,
      currency: "USD",
      supplier: { status: "active", deletedAt: null, verificationLevel: { not: "unverified" } },
      OR: [{ priceType: "tiered" }, { priceMinMinor: { not: null } }],
    },
    select: { publicId: true, moq: true, supplier: { select: { publicId: true } } },
    orderBy: { publicId: "asc" },
    take: 80,
  });
  return rows.map((r) => ({ id: r.publicId, moq: r.moq, supplierId: r.supplier.publicId }));
}

type Draft = { id: string; version: number; supplier: { id: string; name: string } };

/** ORD-01: adds lines to the company's Draft for that supplier (D6). */
async function addToDraft(
  page: Page,
  supplierId: string,
  lines: { productId: string; quantity: number }[],
) {
  return page.request.post("/api/v1/buyer/orders", {
    headers: { ...origin(), "idempotency-key": randomUUID() },
    data: { supplierId, lines },
  });
}

/**
 * Drafts from `suppliers` different suppliers; the first line of the first one is below its MOQ when it has one.
 * Products the API refuses (e.g. a non-public category) are skipped.
 */
async function draftsFrom(page: Page, suppliers: number, linesPerDraft = 1): Promise<Draft[]> {
  const bySupplier = new Map<string, Candidate[]>();
  for (const c of await candidates())
    bySupplier.set(c.supplierId, [...(bySupplier.get(c.supplierId) ?? []), c]);
  const out: Draft[] = [];
  for (const [supplierId, products] of bySupplier) {
    if (out.length === suppliers) break;
    const ok: Draft[] = [];
    for (const p of products) {
      if (ok.length === linesPerDraft) break;
      // A below-MOQ first line only while it is a warning (FF_DIRECT_ORDER_MOQ_CHECK off); with the flag on it would
      // block the checkout these journeys walk through (that block is wf-020-022-d31-checkout).
      const below = !(await moqBlocks()) && out.length === 0 && ok.length === 0 && (p.moq ?? 1) > 1;
      const res = await addToDraft(page, supplierId, [
        { productId: p.id, quantity: below ? 1 : Math.max(p.moq ?? 1, 1) },
      ]);
      if (res.status() === 422) continue;
      expect([200, 201], await res.text()).toContain(res.status());
      const body = (await res.json()) as { order: Draft };
      ok.push(body.order);
    }
    if (ok.length === linesPerDraft) out.push(ok[ok.length - 1]!);
    else if (ok.length) {
      const d = ok[ok.length - 1]!;
      await page.request.delete(`/api/v1/buyer/orders/${d.id}`, { headers: origin() });
    }
  }
  expect(out.length, "enough orderable seed products").toBe(suppliers);
  return out;
}

let moqFlag: Promise<boolean> | null = null;
/** FF_DIRECT_ORDER_MOQ_CHECK (B-40, D-31) for this run. */
const moqBlocks = () => (moqFlag ??= flagsOn(["FF_DIRECT_ORDER_MOQ_CHECK"]));

/**
 * WF-021: picks `prefer` as the incoterm: the Incoterm select while FF_DIRECT_ORDER_MOQ_CHECK is off; with it on the
 * Shipping option radio (`prefer` when the products offer it, else their first option). Returns the code chosen.
 */
async function chooseIncoterm(page: Page, orderId: string, prefer: string, avoid?: string): Promise<string> {
  if (!(await moqBlocks())) {
    await pickOption(page, /Incoterm/, prefer);
    return prefer;
  }
  const res = await page.request.get(`/api/v1/buyer/orders/${orderId}`);
  const options = ((await res.json()) as { shippingOptions: string[] }).shippingOptions;
  const pick = options.includes(prefer) ? prefer : (options.find((o) => o !== avoid) ?? options[0]!);
  await page.getByRole("radiogroup", { name: /Shipping option/ }).getByRole("radio", { name: new RegExp(`^${pick}`) }).click();
  return pick;
}

const getOrder = async (page: Page, id: string) => {
  const res = await page.request.get(`/api/v1/buyer/orders/${id}`);
  expect(res.status()).toBe(200);
  return (await res.json()) as {
    id: string;
    version: number;
    status: string;
    incoterm: string | null;
    paymentTermsCode: string | null;
    acceptanceDeadline: string | null;
    submittedAt: string | null;
    shipTo: { addressId: string | null } | null;
    lines: { id: string; quantity: number; belowMoq: boolean; moq: number | null; name: string }[];
    supplier: { id: string; name: string };
  };
};

const card = (page: Page, id: string) => page.getByTestId(`draft-${id}`);
const loading = (page: Page, label: string) => page.getByRole("status").filter({ hasText: label });

async function toReview(page: Page, d: Draft) {
  await card(page, d.id).getByTestId("checkout-supplier").click();
  await page.waitForURL(
    (u) => u.searchParams.get("step") === "review" && u.searchParams.get("order") === d.id,
  );
  await expect(page.getByTestId("review-step")).toBeVisible();
}

// ---------------------------------------------------------------------------------------------------------------------
test.describe("@WF-020 @WF-021 @WF-022 @WF-023 direct order checkout", () => {
  test("@WF-020 @WF-021 @WF-022 @WF-023 happy path: cart per supplier → review & shipping → payment terms → order placed", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(120_000);
    await freshBuyer(page, `wf020-${token().slice(0, 6)}`);
    const address = await addShipTo(page);

    // Empty cart (spec 10 empty state with one next step).
    await page.goto("/buyer/orders/new?from=cart");
    await expect(page).toHaveTitle("Cart | Tenzen.shop");
    await expect(page.getByRole("heading", { level: 1, name: "Cart" })).toBeVisible();
    const empty = page.getByTestId("cart-empty");
    await expect(empty).toContainText("Your cart is empty");
    await expect(empty.getByRole("link", { name: "Browse Products" })).toHaveAttribute(
      "href",
      "/search",
    );
    await expectNoAxeViolations(page);

    // Two suppliers → two Draft orders, one card each (D6).
    const [a, b] = await draftsFrom(page, 2);
    await page.reload();
    await expect(page.getByTestId("supplier-draft-card")).toHaveCount(2);
    for (const d of [a!, b!]) {
      await expect(card(page, d.id).getByRole("heading", { name: d.supplier.name })).toBeVisible();
    }
    // No platform fee line (B-17) and no "Buy Now" (BR-ORD-29 rejected).
    await expect(page.getByText(/platform fee/i)).toHaveCount(0);
    await expect(page.getByText(/buy now/i)).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    // MOQ is a warning only while FF_DIRECT_ORDER_MOQ_CHECK is off (B-40); with it on (D-31) it blocks that supplier's
    // checkout (wf-020-022-d31-checkout.spec.ts). "Move to RFQ" prefills the RFQ form either way.
    const moqOn = await moqBlocks();
    const aOrder = await getOrder(page, a!.id);
    if (aOrder.lines.some((l) => l.belowMoq)) {
      const notice = card(page, a!.id).getByTestId("draft-moq-notice");
      await expect(notice).toContainText(
        moqOn ? "Increase the quantity to check out this supplier" : "You can still check out; the supplier decides",
      );
      const rfq = notice.getByRole("link", { name: "Move to RFQ" });
      const href = new URL((await rfq.getAttribute("href"))!, "https://x.test");
      expect(href.pathname).toBe("/buyer/rfqs/new");
      expect(href.searchParams.get("supplier")).toBe(a!.supplier.id);
      if (!moqOn) await expect(card(page, a!.id).getByTestId("checkout-supplier")).toBeEnabled();
    }

    // Quantity edit (ORD-02): Update Quantities appears once a value changes.
    const bOrder = await getOrder(page, b!.id);
    const newQty = bOrder.lines[0]!.quantity + 5;
    const qty = card(page, b!.id).locator('[data-testid="line-quantity"]:visible').first();
    await qty.fill(String(newQty));
    await card(page, b!.id).getByTestId("save-quantities").click();
    await expect(card(page, b!.id).getByTestId("save-quantities")).toHaveCount(0);
    await expect.poll(async () => (await getOrder(page, b!.id)).lines[0]!.quantity).toBe(newQty);
    await expect(qty).toHaveValue(String(newQty));

    // Delete a Draft (ORD-04) after a confirm naming it.
    await card(page, a!.id).getByRole("button", { name: "Delete Draft" }).click();
    const dlg = page.getByRole("alertdialog", { name: `Delete Draft ${a!.id}?` });
    await expect(dlg).toBeVisible();
    await expect(dlg.getByRole("button", { name: "Cancel" })).toBeFocused();
    await expectNoAxeViolations(page);
    await dlg.getByRole("button", { name: "Delete Draft" }).click();
    await expect(card(page, a!.id)).toHaveCount(0);
    expect((await page.request.get(`/api/v1/buyer/orders/${a!.id}`)).status()).toBe(404);

    // WF-021: ship-to from the company's addresses (default preselected), incoterm, shipping 0 per agreed incoterm.
    await toReview(page, b!);
    await expect(page).toHaveTitle("Review & Shipping · Checkout | Tenzen.shop");
    // A11Y-02 (T4-43): each step moves focus to its heading, which names the step.
    const stepHeading = page.getByTestId("checkout-heading");
    await expect(stepHeading).toBeFocused();
    await expect(page.getByRole("heading", { level: 1, name: /^Checkout\s*:\s*Review & Shipping$/ })).toBeVisible();
    await expect(page.getByRole("radio", { name: `${address.label} (default)` })).toBeChecked();
    await expect(page.getByTestId("review-step")).toContainText("per agreed incoterm");
    await expect(page.getByText(/quoted later/i)).toHaveCount(0);
    // Continue without an incoterm → the field error, nothing saved.
    await page.getByTestId("continue-to-payment").click();
    let chosen = "FOB";
    if (!moqOn) {
      await expect(page.getByText("Choose an incoterm.")).toBeVisible();
      // A11Y-M6-04: focus moves to the first invalid control (the incoterm Select), not left on Continue.
      const incotermTrigger = page.getByRole("combobox", { name: /Incoterm/ });
      await expect(incotermTrigger).toHaveAttribute("aria-invalid", "true");
      await expect(incotermTrigger).toBeFocused();
      await expectNoHorizontalOverflow(page);
      await expectNoAxeViolations(page);
      await pickOption(page, /Incoterm/, "FOB");
    } else {
      // FF_DIRECT_ORDER_MOQ_CHECK on (B-40): the incoterm is a shipping option from the products' incoterms.
      await expect(page.getByText("Choose a shipping option.")).toBeVisible();
      const group = page.getByRole("radiogroup", { name: /Shipping option/ });
      const first = group.getByRole("radio").first();
      chosen = ((await first.getAttribute("value")) ?? "FOB") as string;
      await first.click();
    }
    await page.getByTestId("continue-to-payment").click();
    await page.waitForURL((u) => u.searchParams.get("step") === "confirm");
    const saved = await getOrder(page, b!.id);
    expect(saved.incoterm).toBe(chosen);
    expect(saved.shipTo?.addressId).toBe(address.id);

    // WF-022: payment terms (BR-PAY-10), instructions only; no bank-details line (BR-FIN-21 rejected).
    const confirm = page.getByTestId("confirm-step");
    await expect(confirm).toBeVisible();
    await expect(page).toHaveTitle("Payment & Confirm · Checkout | Tenzen.shop");
    await expect(stepHeading).toBeFocused();
    await expect(page.getByRole("heading", { level: 1, name: /^Checkout\s*:\s*Payment & Confirm$/ })).toBeVisible();
    await expect(confirm).toContainText("Tenzen does not take payment");
    await expect(page.getByText(/bank details/i)).toHaveCount(0);
    for (const t of ["T/T", "30/70 T/T", "L/C at sight", "D/P"]) {
      await expect(page.getByRole("radio", { name: t, exact: true })).toBeVisible();
    }
    await expect(page.getByTestId("order-review")).toContainText(chosen);
    await page.getByTestId("place-order").click();
    await expect(
      page.getByText("Choose the payment terms you agreed with the supplier."),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
    await page.getByRole("radio", { name: "L/C at sight" }).click();
    await page.getByTestId("place-order").click();

    // WF-023: the placed order and its next steps; no receipt (B-19); Continue Shopping → /search.
    await page.waitForURL(`**/buyer/orders/${b!.id}/confirmation`);
    const conf = page.getByTestId("order-confirmation");
    await expect(conf.getByRole("heading", { level: 1, name: "Order placed" })).toBeVisible();
    await expect(conf.getByRole("heading", { level: 1, name: "Order placed" })).toBeFocused();
    await expect(page).toHaveTitle(`${b!.id} · Order placed | Tenzen.shop`);
    await expect(conf).toContainText(`${b!.id} was sent to ${b!.supplier.name}`);
    await expect(page.getByTestId("confirmation-status").locator("[data-status]")).toHaveAttribute(
      "data-status",
      "pending_supplier_acceptance",
    );
    await expect(page.getByTestId("next-steps").getByRole("listitem")).toHaveCount(5);
    await expect(page.getByTestId("next-steps")).toContainText("L/C at sight");
    await expect(page.getByTestId("view-order")).toHaveAttribute("href", `/buyer/orders/${b!.id}`);
    await expect(page.getByTestId("continue-shopping")).toHaveAttribute("href", "/search");
    await expect(page.getByText(/download receipt/i)).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    const placed = await getOrder(page, b!.id);
    expect(placed.status).toBe("pending_supplier_acceptance");
    expect(placed.paymentTermsCode).toBe("lc_at_sight");
    const days =
      (Date.parse(placed.acceptanceDeadline!) - Date.parse(placed.submittedAt!)) / 86_400_000;
    expect(days).toBeCloseTo(5, 3);

    // The placed order left the cart; its checkout steps now say it was placed.
    await page.goto("/buyer/orders/new?from=cart");
    await expect(page.getByTestId("cart-empty")).toBeVisible();
    await page.goto(`/buyer/orders/new?step=review&order=${b!.id}`);
    await expect(page.getByTestId("not-a-draft")).toContainText(`${b!.id} was already placed`);
    await page.getByRole("link", { name: "View Confirmation" }).click();
    await page.waitForURL(`**/buyer/orders/${b!.id}/confirmation`);
    await page.getByTestId("continue-shopping").click();
    await page.waitForURL((u) => u.pathname === "/search");
  });

  test("@WF-020 remove a line; removing the last line asks to delete the Draft", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(90_000);
    await freshBuyer(page, `wf020r-${token().slice(0, 6)}`);
    const [d] = await draftsFrom(page, 1, 2);
    await page.goto("/buyer/orders/new?from=cart");
    const c = card(page, d!.id);
    await expect(c.locator('[data-testid="line-quantity"]:visible')).toHaveCount(2);
    const before = await getOrder(page, d!.id);
    const first = before.lines[0]!;
    await c
      .getByRole("button", { name: `Remove ${first.name}` })
      .first()
      .click();
    await expect(c.locator('[data-testid="line-quantity"]:visible')).toHaveCount(1);
    await expect.poll(async () => (await getOrder(page, d!.id)).lines.length).toBe(1);

    const last = (await getOrder(page, d!.id)).lines[0]!;
    await c
      .getByRole("button", { name: `Remove ${last.name}` })
      .first()
      .click();
    const dlg = page.getByRole("alertdialog", { name: `Delete Draft ${d!.id}?` });
    await expect(dlg).toBeVisible();
    await dlg.getByRole("button", { name: "Cancel" }).click();
    await expect(c).toBeVisible();
    await c
      .getByRole("button", { name: `Remove ${last.name}` })
      .first()
      .click();
    await dlg.getByRole("button", { name: "Delete Draft" }).click();
    await expect(page.getByTestId("cart-empty")).toBeVisible();
  });

  test("@WF-020 someone else changed the Draft: 409 → ConflictBanner, Reload shows the latest", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    await freshBuyer(page, `wf020c-${token().slice(0, 6)}`);
    const [d] = await draftsFrom(page, 1);
    await page.goto("/buyer/orders/new?from=cart");
    await expect(card(page, d!.id)).toBeVisible();
    // Another tab of the same company saves first (ORD-02 bumps the version).
    const o = await getOrder(page, d!.id);
    const res = await page.request.patch(`/api/v1/buyer/orders/${d!.id}`, {
      headers: origin(),
      data: { version: o.version, incoterm: "CIF" },
    });
    expect(res.status(), await res.text()).toBe(200);

    await card(page, d!.id)
      .locator('[data-testid="line-quantity"]:visible')
      .first()
      .fill(String(o.lines[0]!.quantity + 1));
    await card(page, d!.id).getByTestId("save-quantities").click();
    const banner = page.locator("[data-conflict]");
    await expect(banner).toContainText(`Someone else changed the Draft for ${d!.supplier.name}`);
    await expect(banner).toBeFocused();
    await expectNoAxeViolations(page);
    await banner.getByRole("button", { name: /Reload/ }).click();
    await expect(banner).toHaveCount(0);
    await expect(
      card(page, d!.id).locator('[data-testid="line-quantity"]:visible').first(),
    ).toHaveValue(String(o.lines[0]!.quantity));
  });

  test("@WF-021 @WF-022 browser Back with unsaved choices asks first; Keep Editing stays, Discard leaves (T4-15)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(90_000);
    await freshBuyer(page, `wf021b-${token().slice(0, 6)}`);
    await addShipTo(page);
    const [d] = await draftsFrom(page, 1);
    const native: string[] = [];
    page.on("dialog", (x) => {
      native.push(x.type());
      void x.dismiss();
    });
    const dlg = page.getByRole("alertdialog", { name: "Discard unsaved changes?" });
    await page.goto("/buyer/orders/new?from=cart");

    // Nothing changed yet: Back returns to the cart quietly.
    await toReview(page, d!);
    await page.goBack();
    await page.waitForURL((u) => u.searchParams.get("from") === "cart");
    await expect(page.getByTestId("cart-step")).toBeVisible();
    await expect(dlg).toHaveCount(0);

    // An unsaved incoterm: Back asks; Keep Editing keeps the choice and the URL.
    await toReview(page, d!);
    const unsaved = await chooseIncoterm(page, d!.id, "CIF");
    await page.goBack();
    await expect(dlg).toBeVisible();
    await expect(dlg.getByRole("button", { name: "Keep Editing" })).toBeFocused();
    await expect.poll(() => new URL(page.url()).searchParams.get("step")).toBe("review");
    await expectNoAxeViolations(page);
    await dlg.getByRole("button", { name: "Keep Editing" }).click();
    await expect(dlg).toBeHidden();
    if (await moqBlocks())
      await expect(page.getByRole("radio", { name: new RegExp(`^${unsaved}`) })).toBeChecked();
    else await expect(page.getByRole("combobox", { name: /Incoterm/ })).toContainText("CIF");
    // The in-page "Back to Cart" asks too.
    await page.getByRole("button", { name: "Back to Cart" }).click();
    await expect(dlg).toBeVisible();
    await dlg.getByRole("button", { name: "Keep Editing" }).click();

    // Back again: Discard Changes completes it; nothing was saved.
    await page.goBack();
    await expect(dlg).toBeVisible();
    await dlg.getByRole("button", { name: "Discard Changes" }).click();
    await page.waitForURL((u) => u.searchParams.get("from") === "cart");
    await expect(page.getByTestId("cart-step")).toBeVisible();
    // A11Y-02: after Discard, focus is on the step heading, not <body>.
    await expect(page.getByTestId("checkout-heading")).toBeFocused();
    expect((await getOrder(page, d!.id)).incoterm).toBeNull();

    // Saved choices leave quietly: Continue saves, Back from the confirm step goes to review with no prompt.
    await toReview(page, d!);
    await chooseIncoterm(page, d!.id, "FOB");
    await page.getByTestId("continue-to-payment").click();
    await page.waitForURL((u) => u.searchParams.get("step") === "confirm");
    await expect(page.getByTestId("confirm-step")).toBeVisible();
    // An unsaved payment term on the confirm step is guarded as well.
    await page.getByRole("radio", { name: "D/P" }).click();
    await page.goBack();
    await expect(dlg).toBeVisible();
    await dlg.getByRole("button", { name: "Discard Changes" }).click();
    await page.waitForURL((u) => u.searchParams.get("step") === "review");
    await expect(page.getByTestId("review-step")).toBeVisible();
    await expect(dlg).toHaveCount(0);
    expect((await getOrder(page, d!.id)).paymentTermsCode).toBeNull();
    expect(native).toEqual([]);
  });

  test("@WF-021 @WF-022 missing ship-to address and missing shipping choices block the next step", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    await freshBuyer(page, `wf021n-${token().slice(0, 6)}`);
    const [d] = await draftsFrom(page, 1);
    await page.goto(`/buyer/orders/new?step=review&order=${d!.id}`);
    const none = page.getByTestId("no-ship-to");
    await expect(none).toContainText("Add a ship-to address first");
    await expect(none.getByRole("link", { name: "Add Ship-to Address" })).toHaveAttribute(
      "href",
      "/buyer/settings/addresses",
    );
    await expectNoAxeViolations(page);
    // The confirm step without ship-to / incoterm points back to the review step and cannot place.
    await page.goto(`/buyer/orders/new?step=confirm&order=${d!.id}`);
    await expect(page.getByTestId("missing-shipping")).toContainText(
      "Choose ship-to and incoterm first",
    );
    await expect(page.getByTestId("place-order")).toHaveAttribute("aria-disabled", "true");
    expect((await getOrder(page, d!.id)).status).toBe("draft");
    await page
      .getByTestId("missing-shipping")
      .getByRole("link", { name: "Review & Shipping" })
      .click();
    await page.waitForURL((u) => u.searchParams.get("step") === "review");
  });

  test("@WF-020 @WF-023 loading and error states (Try Again recovers)", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    await freshBuyer(page, `wf020e-${token().slice(0, 6)}`);
    let mode: "slow" | "fail" | "pass" = "slow";
    await page.route("**/api/v1/buyer/orders?*", async (route) => {
      if (mode === "slow") {
        await new Promise((r) => setTimeout(r, 1500));
        return route.continue();
      }
      if (mode === "fail")
        return route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({
            error: { code: "INTERNAL_ERROR", message: "x", requestId: "req_wf020" },
          }),
        });
      return route.continue();
    });
    await page.goto("/buyer/orders/new?from=cart");
    await expect(loading(page, "Loading your cart")).toBeVisible();
    await expect(page.getByTestId("cart-empty")).toBeVisible();

    mode = "fail";
    await page.reload();
    const err = page.getByTestId("load-error");
    await expect(err).toContainText("We couldn't load your cart");
    await expect(err).toContainText("req_wf020");
    await expectNoAxeViolations(page);
    mode = "pass";
    await err.getByRole("button", { name: /Try Again/ }).click();
    await expect(page.getByTestId("cart-empty")).toBeVisible();

    // WF-023 for an order that is not the company's (or does not exist) is the not-found error.
    await page.goto("/buyer/orders/ORD-99999999/confirmation");
    await expect(page.getByTestId("load-error")).toContainText(
      "We couldn't load order ORD-99999999",
    );
  });

  test("@WF-020 @WF-021 @WF-022 @WF-023 a Viewer sees the cart read-only and is denied the checkout steps", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(90_000);
    const owner = await freshBuyer(page, `wf020v-${token().slice(0, 6)}`);
    const address = await addShipTo(page);
    const [d] = await draftsFrom(page, 1);
    // Place one order as the owner (API) so the viewer can read its confirmation.
    const o = await getOrder(page, d!.id);
    // With FF_DIRECT_ORDER_MOQ_CHECK on the incoterm must be one the products offer (ORD-06 shippingOptions).
    const offered = ((await (await page.request.get(`/api/v1/buyer/orders/${d!.id}`)).json()) as { shippingOptions: string[] | null }).shippingOptions;
    const p = await page.request.patch(`/api/v1/buyer/orders/${d!.id}`, {
      headers: origin(),
      data: {
        version: o.version,
        shipToAddressId: address.id,
        incoterm: offered?.includes("FOB") === false ? offered[0] : "FOB",
        paymentTerms: "tt",
      },
    });
    expect(p.status(), await p.text()).toBe(200);
    const s = await page.request.post(`/api/v1/buyer/orders/${d!.id}/submit`, {
      headers: { ...origin(), "idempotency-key": randomUUID() },
      data: { version: ((await p.json()) as { version: number }).version },
    });
    expect(s.status(), await s.text()).toBe(200);
    const [d2] = await draftsFrom(page, 1);

    const v = await createUser({
      tag: `wf020v-viewer-${token().slice(0, 6)}`,
      name: "Jonas Weber (fictional)",
    });
    await db.membership.create({
      data: {
        id: randomUUID(),
        userId: v.id,
        companyKind: "buyer",
        buyerCompanyId: owner.companyId,
        role: "viewer",
      },
    });
    // A new session for the viewer (signing in on top of the owner's session is refused).
    await page.context().clearCookies();
    await signInFresh(page, v.email);

    await page.goto("/buyer/orders/new?from=cart");
    await expect(page.getByTestId("cart-read-only")).toContainText(
      "Placing orders needs the Owner or Manager role",
    );
    await expect(card(page, d2!.id)).toBeVisible();
    await expect(page.locator('[data-testid="line-quantity"]:visible')).toHaveCount(0);
    await expect(page.getByTestId("checkout-supplier")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Delete Draft" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Remove / })).toHaveCount(0);
    await expectNoAxeViolations(page);

    for (const step of ["review", "confirm"]) {
      await page.goto(`/buyer/orders/new?step=${step}&order=${d2!.id}`);
      await expect(page.getByTestId("permission-denied")).toBeVisible();
      await expect(page.getByTestId("checkout")).toHaveCount(0);
    }
    // The server refuses the same writes (ORD-02 / ORD-03 need buyer.orders.place).
    const w = await page.request.patch(`/api/v1/buyer/orders/${d2!.id}`, {
      headers: origin(),
      data: { version: 1, incoterm: "FOB" },
    });
    expect(w.status()).toBe(403);

    await page.goto(`/buyer/orders/${d!.id}/confirmation`);
    await expect(page.getByRole("heading", { level: 1, name: "Order placed" })).toBeVisible();

    // UX-8 (T4-43): past its acceptance deadline (CRON-04 not run yet) the confirmation says the order was cancelled.
    await db.order.update({ where: { publicId: d!.id }, data: { acceptanceDeadline: new Date(Date.now() - 60_000) } });
    await page.reload();
    const conf = page.getByTestId("order-confirmation");
    await expect(conf.getByRole("heading", { level: 1, name: "Order cancelled" })).toBeVisible();
    await expect(conf.getByTestId("confirmation-lead")).toContainText("didn't accept it in time");
    await expect(conf).not.toContainText("You'll be notified when they accept it");
    await expect(page.getByTestId("next-steps")).toHaveCount(0);
  });
});

test.describe("@WF-020 @WF-023 access", () => {
  test("@WF-020 @WF-021 @WF-022 @WF-023 guests sign in; supplier-only users are denied", async ({
    page,
  }) => {
    await page.goto("/buyer/orders/new?from=cart");
    await expect(page).toHaveURL(/\/auth\/sign-in\?next=%2Fbuyer%2Forders%2Fnew/);
    await signIn(page, SUPPLIER_OWNER);
    for (const path of [
      "/buyer/orders/new?from=cart",
      "/buyer/orders/new?step=review&order=ORD-24031",
      "/buyer/orders/ORD-24031/confirmation",
    ]) {
      await page.goto(path);
      await expect(page.getByTestId("permission-denied")).toBeVisible();
      await expect(page.getByTestId("checkout")).toHaveCount(0);
      await expect(page.getByTestId("order-confirmation")).toHaveCount(0);
    }
    await expectNoAxeViolations(page);
  });
});
