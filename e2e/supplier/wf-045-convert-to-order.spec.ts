// WF-045 Convert to order (`/supplier/inquiries/:id`, SINQ-08; BR-INQ-07; CTO D7; T4-32) and the T4-F3 frontend part
// (the WF-044 assignee filter and the WF-045 assignee picker read SINQ-13). Covers: the drawer prefilled from the
// inquiry's latest submitted quotation (product, quantity, unit, unit price, currency, incoterm, payment terms),
// blur / submit validation with focus on the first invalid field, adding and removing a line, the unsaved-changes guard
// (closing the drawer and browser Back: Keep Editing stays with the edits, Discard leaves; T4-15), success → the
// Draft order (WF-050) and the inquiry Converted to Order, a second conversion refused (409), roles (Viewer and
// Logistics get no button; SINQ-08 refuses them with 403); the entry point follows FF_RELEASE_M4_ORDERS (ships in
// T4-36): while it is off the button is absent and the drawer tests skip with that reason (re-checked in T4-39).
import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { defaultFlagValue } from "../../packages/shared/src/feature-flags";
import { isolateClient } from "../auth/helpers";
import { NEEDS_DB, REMOTE } from "../remote";
import { originHeader, pickOption, signInFresh } from "./helpers";
import {
  apiSession,
  checkPage,
  db,
  orderWorld,
  switchTo,
  token,
  type OrderWorld,
} from "./orders-fixtures";

/** Release switches are code-only (ADR-007 §8): the app under test serves the same default. */
const ORDERS_LIVE = defaultFlagValue("FF_RELEASE_M4_ORDERS", "test");
const NOT_RELEASED =
  "FF_RELEASE_M4_ORDERS is off until T4-36 adds it to SHIPPED_RELEASES; the Convert to order entry point is hidden until then (T4-32 AC: green once T4-36 lands, re-checked in T4-39)";

test.beforeEach(async ({ page }) => {
  test.skip(REMOTE, NEEDS_DB);
  await isolateClient(page);
});

/** INQ-01 through the buyer API, with quantity and unit. */
async function sendInquiry(w: OrderWorld, message: string) {
  const api = await apiSession(w.buyer.email);
  const res = await api.post("/api/v1/buyer/inquiries", {
    data: { supplierId: w.supplier.publicId, message, quantity: 5000, unit: "pcs" },
  });
  expect(res.status(), await res.text()).toBe(201);
  const id = ((await res.json()) as { id: string }).id;
  await api.dispose();
  return id;
}

/** SQT-02 + SQT-05: a submitted quotation on the inquiry (USD 1.45, FOB, 30/70 T/T). */
async function submitQuotation(owner: APIRequestContext, inquiryId: string) {
  const created = await owner.post("/api/v1/supplier/quotations", {
    headers: { "idempotency-key": randomUUID() },
    data: {
      inquiryId,
      quantity: 5000,
      unit: "pcs",
      unitPrice: { amountMinor: 145, currency: "USD" },
      incoterm: "FOB",
      paymentTerms: "30/70 T/T",
      leadTimeDays: 30,
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const qt = ((await created.json()) as { id: string }).id;
  const sub = await owner.post(`/api/v1/supplier/quotations/${qt}/submit`, {
    headers: { "idempotency-key": randomUUID() },
    data: {},
  });
  expect(sub.status(), await sub.text()).toBe(200);
  return qt;
}

const inquiryStatus = (publicId: string) =>
  db.inquiry.findFirstOrThrow({ where: { publicId }, select: { status: true } });

const drawerOf = (page: Page, id: string) =>
  page.getByRole("dialog", { name: `Convert ${id} to an order` });

test.describe("@WF-045 convert to order (T4-32) and assignees from SINQ-13 (T4-F3)", () => {
  test("@WF-044 @WF-045 the assignee filter and picker list the team from SINQ-13", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const w = await orderWorld(token(), ["sales", "viewer"]);
    const id = await sendInquiry(w, `Assignee check ${w.tok} for jute totes (fictional).`);
    await signInFresh(page, w.supplier.owner.email);
    const sinq13 = page.waitForResponse(
      (r) => r.url().includes("/api/v1/supplier/inquiries/assignees") && r.status() === 200,
    );
    await page.goto(`/supplier/inquiries/${id}`);
    await sinq13;
    await pickOption(page, "Assigned to", "sales member (fictional)");
    await expect(page.getByTestId("inquiry-notice")).toContainText(
      "Assigned to sales member (fictional)",
    );
    await expect
      .poll(
        async () =>
          (
            await db.inquiry.findFirstOrThrow({
              where: { publicId: id },
              select: { assignedToId: true },
            })
          ).assignedToId,
      )
      .toBe(w.supplier.members.sales!.id);
    await checkPage(page);

    // WF-044: the same members in the assignee filter (the caller is "Assigned to me", not listed twice).
    await page.goto("/supplier/inquiries");
    await page.getByRole("combobox", { name: /Assignee/ }).click();
    await expect(page.getByRole("option", { name: "sales member (fictional)" })).toBeVisible();
    await expect(page.getByRole("option", { name: "viewer member (fictional)" })).toBeVisible();
    await expect(page.getByRole("option", { name: "Rahim Uddin (fictional)" })).toHaveCount(0);
    await page.getByRole("option", { name: "sales member (fictional)" }).click();
    await expect(page).toHaveURL(new RegExp(`assignee=${w.supplier.members.sales!.id}`));
    await expect(page.getByTestId("inquiry-inbox")).toContainText(id);
  });

  test("@WF-045 the Convert to order entry point follows FF_RELEASE_M4_ORDERS; viewer and logistics never see it", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const w = await orderWorld(token(), ["viewer", "logistics"]);
    const id = await sendInquiry(w, `Entry point check ${w.tok} (fictional).`);
    await signInFresh(page, w.supplier.owner.email);
    await page.goto(`/supplier/inquiries/${id}`);
    await expect(page.getByTestId("inquiry-detail")).toBeVisible();
    await expect(page.getByTestId("inquiry-convert-order")).toHaveCount(ORDERS_LIVE ? 1 : 0);
    for (const role of ["viewer", "logistics"] as const) {
      await switchTo(page, w.supplier.members[role]!.email);
      await page.goto(`/supplier/inquiries/${id}`);
      await expect(page.getByTestId("inquiry-detail")).toBeVisible();
      await expect(page.getByTestId("inquiry-convert-order")).toHaveCount(0);
      const res = await page.request.post(`/api/v1/supplier/inquiries/${id}/convert-to-order`, {
        headers: { ...originHeader(page), "idempotency-key": randomUUID() },
        data: {
          currency: "USD",
          lines: [
            {
              name: "Jute bags (fictional)",
              quantity: 10,
              unit: "pcs",
              unitPrice: { amountMinor: 100, currency: "USD" },
            },
          ],
        },
      });
      expect(res.status()).toBe(403);
    }
    expect((await inquiryStatus(id)).status).not.toBe("converted_order");
  });

  test("@WF-045 prefill from the latest quotation, validation, unsaved-changes guard with browser Back, Draft order created", async ({
    page,
  }) => {
    test.skip(!ORDERS_LIVE, NOT_RELEASED);
    test.setTimeout(150_000);
    const w = await orderWorld(token());
    const id = await sendInquiry(w, `Please quote ${w.tok} jute shopping bags (fictional).`);
    const owner = await apiSession(w.supplier.owner.email);
    const qt = await submitQuotation(owner, id);
    await signInFresh(page, w.supplier.owner.email);
    // In-app navigation from the inbox, so browser Back below stays inside the app (popstate, T4-15).
    await page.goto("/supplier/inquiries");
    await page.getByTestId("inquiry-inbox").getByRole("link").filter({ hasText: id }).click();
    await page.waitForURL(`**/supplier/inquiries/${id}`);

    // Prefill (D7) from the submitted quotation.
    await page.getByTestId("inquiry-convert-order").click();
    const drawer = drawerOf(page, id);
    await expect(drawer).toBeVisible();
    await expect(drawer.getByTestId("convert-prefill-source")).toContainText(
      `Prefilled from quotation ${qt}`,
    );
    // A11Y-07 (T4-43): the drawer lands on its first field, not on Close.
    await expect(drawer.locator("form :focus")).toHaveCount(1);
    await expect(drawer.getByRole("button", { name: "Close drawer" })).not.toBeFocused();
    await expect(drawer.getByTestId("convert-line-0-quantity")).toHaveValue("5000");
    await expect(drawer.getByTestId("convert-line-0-price")).toHaveValue("1.45");
    await expect(drawer.getByTestId("convert-total")).toContainText("$7,250.00");
    await expect(drawer.getByRole("combobox", { name: /Incoterm/ })).toContainText("FOB");
    await expect(drawer.getByRole("combobox", { name: /Payment terms/ })).toContainText(
      "30/70 T/T",
    );
    await checkPage(page);

    // A clean drawer closes without asking.
    await drawer.getByRole("button", { name: "Go Back" }).click();
    await expect(drawer).toBeHidden();

    // Validation: the inquiry names no catalogue product, so the item name is empty; with an added empty line the
    // submit is blocked and focus goes to the first invalid field.
    await page.getByTestId("inquiry-convert-order").click();
    await expect(drawer.getByTestId("convert-line-0-name")).toHaveValue("");
    await drawer.getByTestId("convert-add-line").click();
    await drawer.getByTestId("convert-submit").click();
    await expect(drawer.getByTestId("convert-line-0-name")).toBeFocused();
    await drawer.getByTestId("convert-line-0-name").fill(`Jute shopping bags ${w.tok} (fictional)`);
    await drawer.getByTestId("convert-submit").click();
    await expect(drawer.getByTestId("convert-line-1-name")).toBeFocused();
    await expect(drawer.getByText("Enter the item name.")).toBeVisible();
    await expect(drawer.getByText("Enter a unit price above 0.")).toBeVisible();
    await checkPage(page);

    // Unsaved changes: Esc asks; Keep Editing stays with the edits.
    const guard = page.getByRole("alertdialog", { name: "Discard unsaved changes?" });
    await page.keyboard.press("Escape");
    await expect(guard).toBeVisible();
    await guard.getByRole("button", { name: "Keep Editing" }).click();
    await expect(guard).toBeHidden();
    await expect(drawer.getByTestId("convert-line-1")).toBeVisible();
    // Browser Back asks too (T4-15); Keep Editing keeps the URL and the edits, Discard leaves.
    await page.goBack();
    await expect(guard).toBeVisible();
    await expect(guard.getByRole("button", { name: "Keep Editing" })).toBeFocused();
    expect(new URL(page.url()).pathname).toBe(`/supplier/inquiries/${id}`);
    await guard.getByRole("button", { name: "Keep Editing" }).click();
    await expect(drawer.getByTestId("convert-line-1")).toBeVisible();
    await page.goBack();
    await expect(guard).toBeVisible();
    await guard.getByRole("button", { name: "Discard Changes" }).click();
    await page.waitForURL((u) => u.pathname === "/supplier/inquiries");
    expect((await inquiryStatus(id)).status).not.toBe("converted_order");

    // Convert: remove the extra line, change the quantity, add a message.
    await page.goto(`/supplier/inquiries/${id}`);
    await page.getByTestId("inquiry-convert-order").click();
    await drawer.getByTestId("convert-add-line").click();
    await drawer.getByRole("button", { name: "Remove item 2" }).click();
    await drawer.getByTestId("convert-line-0-name").fill(`Jute shopping bags ${w.tok} (fictional)`);
    await drawer.getByTestId("convert-line-0-quantity").fill("6000");
    await expect(drawer.getByTestId("convert-total")).toContainText("$8,700.00");
    await drawer.getByTestId("convert-message").fill(`Draft for your review ${w.tok} (fictional).`);
    await drawer.getByTestId("convert-submit").click();
    await expect(drawer).toBeHidden();
    const done = page.getByTestId("inquiry-converted");
    await expect(done).toContainText(/Draft order ORD-\d+ created/);
    await expect(page.getByTestId("inquiry-status")).toContainText("Converted to Order");
    await expect(page.getByTestId("inquiry-convert-order")).toHaveCount(0);
    await checkPage(page);
    const order = await db.order.findFirstOrThrow({
      where: { inquiry: { publicId: id } },
      select: {
        publicId: true,
        status: true,
        totalMinor: true,
        incoterm: true,
        paymentTerms: true,
      },
    });
    expect(order.status).toBe("draft");
    expect(order.totalMinor).toBe(870_000n);
    expect(order.incoterm).toBe("FOB");
    expect(order.paymentTerms).toBe("tt_30_70");
    expect((await inquiryStatus(id)).status).toBe("converted_order");

    // The link opens the Draft order (WF-050) with the first message.
    await done.getByTestId("inquiry-converted-link").click();
    await page.waitForURL(`**/supplier/orders/${order.publicId}`);
    await expect(page.getByTestId("order-status")).toContainText("Draft");
    await expect(page.getByTestId("order-messages")).toContainText(
      `Draft for your review ${w.tok}`,
    );
    await expect(page.getByTestId("order-buyer-company")).toContainText(w.buyer.companyName);
    // Converted Drafts are listed for the supplier (D7), unlike the buyer's cart Drafts (D6).
    await page.goto("/supplier/orders");
    await expect(
      page.locator(`[data-testid="order-actions-${order.publicId}"]:visible`),
    ).toBeVisible();

    // A second conversion of the same inquiry is refused (409).
    const again = await owner.post(`/api/v1/supplier/inquiries/${id}/convert-to-order`, {
      headers: { "idempotency-key": randomUUID() },
      data: {
        currency: "USD",
        lines: [
          {
            name: "Jute bags (fictional)",
            quantity: 10,
            unit: "pcs",
            unitPrice: { amountMinor: 100, currency: "USD" },
          },
        ],
      },
    });
    expect(again.status()).toBe(409);
    await owner.dispose();
  });

  test("@WF-045 convert without a quotation: the inquiry prefill, a price is required, a 409 keeps the drawer with the reason", async ({
    page,
  }) => {
    test.skip(!ORDERS_LIVE, NOT_RELEASED);
    test.setTimeout(90_000);
    const w = await orderWorld(token(), ["sales"]);
    const id = await sendInquiry(w, `No quotation yet ${w.tok} (fictional).`);
    await signInFresh(page, w.supplier.members.sales!.email);
    await page.goto(`/supplier/inquiries/${id}`);
    await page.getByTestId("inquiry-convert-order").click();
    const drawer = drawerOf(page, id);
    await expect(drawer.getByTestId("convert-prefill-source")).toContainText(
      "Prefilled from the inquiry",
    );
    await expect(drawer.getByTestId("convert-line-0-quantity")).toHaveValue("5000");
    await drawer.getByTestId("convert-line-0-name").fill(`Jute shopping bags ${w.tok} (fictional)`);
    await drawer.getByTestId("convert-submit").click();
    await expect(drawer.getByTestId("convert-line-0-price")).toBeFocused();
    await expect(drawer.getByText("Enter a unit price above 0.")).toBeVisible();
    await drawer.getByTestId("convert-line-0-price").fill("1.20");

    // The inquiry is closed meanwhile: SINQ-08 answers 409 and the drawer explains it.
    await db.inquiry.update({
      where: { publicId: id },
      data: { status: "closed", closedAt: new Date() },
    });
    await drawer.getByTestId("convert-submit").click();
    await expect(drawer.getByTestId("convert-error")).toContainText(
      "already converted to an order or closed",
    );
    await checkPage(page);
  });
});
