// WF-049 supplier orders list (`/supplier/orders`; SORD-01; spec 05 §10; T4-28). Covers: the wireframe's status tabs
// with the server's counts, the auto-cancel countdown from `acceptanceDeadline` (BR-ORD-05), the buyer company on each
// row (D5), payment status (D1), no "Ship by" (B-84 off) and no "Book AWB" (D-02): "Create Shipment" at Ready for
// Shipment for roles holding supplier.shipments.write, which opens the WF-050 dialog; search by order id / buyer /
// item; a buyer's cart Draft (D6) never listed (converted Drafts are, D7: WF-045 spec); another company's orders never
// listed; all six supplier roles view, a buyer-only user is denied (page and API); the loading, error (Try Again), empty and no-match states; axe and no
// horizontal overflow at every width. Fixtures are new and fictional in the run's throwaway database. Reached directly:
// FF_RELEASE_M4_ORDERS only hides the nav entry (T4-36), so no switch is turned on here.
import { expect, test, type Page } from "@playwright/test";
import { isolateClient } from "../auth/helpers";
import { NEEDS_DB, REMOTE } from "../remote";
import { BUYER_OWNER, originHeader, signIn, signInFresh } from "./helpers";
import { checkPage, makeOrder, orderWorld, switchTo, token } from "./orders-fixtures";

test.beforeEach(async ({ page }) => {
  test.skip(REMOTE, NEEDS_DB);
  await isolateClient(page);
});

const DAY = 86_400_000;
const HOUR = 3_600_000;

/** The visible row (table) or card of one order. */
const rowOf = (page: Page, id: string) =>
  page
    .locator("tr:visible, li:visible, [role=listitem]:visible")
    .filter({ has: page.locator(`[data-testid="order-actions-${id}"]`) });
const rowActions = (page: Page, id: string) =>
  page.locator(`[data-testid="order-actions-${id}"]:visible`);
const count = (page: Page, tab: string) => page.getByTestId(`order-tab-count-${tab}`);

test.describe("@WF-049 supplier orders list (T4-28)", () => {
  test("@WF-049 tabs with counts, auto-cancel countdown, buyer company, Create Shipment, search", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const w = await orderWorld(token(), ["viewer"]);
    const now = Date.now();
    const pending = await makeOrder(w, "pending_supplier_acceptance", {
      deadline: new Date(now + 4 * DAY - HOUR),
      item: `Jute tote bags ${w.tok} (fictional)`,
    });
    const processing = await makeOrder(w, "processing", { createdAt: new Date(now - 2 * DAY) });
    const ready = await makeOrder(w, "ready_for_shipment", { createdAt: new Date(now - 3 * DAY) });
    const shipped = await makeOrder(w, "in_transit", { createdAt: new Date(now - 4 * DAY) });
    const delivered = await makeOrder(w, "delivered", {
      createdAt: new Date(now - 9 * DAY),
      deliveredAt: new Date(now - 2 * DAY),
    });
    const completed = await makeOrder(w, "completed", { createdAt: new Date(now - 30 * DAY) });
    const cancelled = await makeOrder(w, "cancelled", { createdAt: new Date(now - 40 * DAY) });
    // UX-5 (T4-43, D12): past its deadline before CRON-04 runs, a Pending order counts and lists as cancelled.
    const late = await makeOrder(w, "pending_supplier_acceptance", {
      deadline: new Date(now - HOUR),
      createdAt: new Date(now - 6 * DAY),
    });
    // A buyer's cart Draft (D6) is private to the buyer: never listed for the supplier.
    const cart = await makeOrder(w, "draft", { createdAt: new Date(now - 1 * DAY) });
    // Another supplier's order for the same buyer is never listed.
    const other = await orderWorld(token());
    const foreign = await makeOrder({ ...other, buyer: w.buyer }, "pending_supplier_acceptance");

    await signInFresh(page, w.supplier.owner.email);
    await page.goto("/supplier/orders");
    await expect(page).toHaveTitle(/^Orders/);
    await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
    await expect(page.getByText("Accept new orders within 5 days")).toBeVisible();
    await expect(count(page, "all")).toContainText("8");
    await expect(count(page, "to_accept")).toContainText("1");
    await expect(count(page, "in_production")).toContainText("1");
    await expect(count(page, "to_ship")).toContainText("1");
    await expect(count(page, "shipped")).toContainText("2");
    await expect(count(page, "completed")).toContainText("1");
    await expect(count(page, "closed")).toContainText("2");
    for (const o of [pending, processing, ready, shipped, delivered, completed, cancelled, late])
      await expect(rowActions(page, o.publicId)).toBeVisible();
    await expect(rowActions(page, foreign.publicId)).toHaveCount(0);
    await expect(rowActions(page, cart.publicId)).toHaveCount(0);

    // Pending: countdown, buyer company (D5), Review; no Ship by, no AWB anywhere.
    const p = rowOf(page, pending.publicId);
    await expect(p.getByTestId("order-row-due")).toContainText("Auto-cancel in 4 days");
    await expect(p.getByTestId("order-row-buyer")).toContainText(w.buyer.companyName);
    await expect(p.getByTestId("order-row-status")).toContainText("Pending Supplier Acceptance");
    await expect(rowOf(page, late.publicId).getByTestId("order-row-status")).toContainText("Cancelled — not accepted in time");
    // UX-4 (T4-43): on cards the status sits under the title, so the title keeps the card's width.
    if (page.viewportSize()!.width < 1280) {
      const title = (await p.getByText(pending.publicId).first().boundingBox())!;
      const status = (await p.getByTestId("order-row-status").boundingBox())!;
      expect(status.y).toBeGreaterThanOrEqual(title.y + title.height - 1);
    }
    await expect(
      rowActions(page, pending.publicId).getByRole("link", { name: "Review" }),
    ).toBeVisible();
    await expect(page.getByTestId("order-list")).not.toContainText(/ship by|AWB/i);
    // Delivered, unconfirmed: the buyer's auto-confirm date.
    await expect(rowOf(page, delivered.publicId).getByTestId("order-row-due")).toContainText(
      "Auto-confirms in 5 days",
    );
    await checkPage(page);

    // To Accept tab.
    await page.getByTestId("order-tab-to_accept").click();
    await expect(page).toHaveURL(/tab=to_accept/);
    await expect(page.getByTestId("order-tab-to_accept")).toHaveAttribute("aria-current", "page");
    await expect(rowActions(page, pending.publicId)).toBeVisible();
    await expect(rowActions(page, processing.publicId)).toHaveCount(0);
    await expect(rowActions(page, late.publicId)).toHaveCount(0);

    // To Ship: Create Shipment → WF-050 with the dialog open (SSHP-02 form).
    await page.getByTestId("order-tab-to_ship").click();
    await expect(rowActions(page, ready.publicId)).toBeVisible();
    await expect(rowActions(page, pending.publicId)).toHaveCount(0);
    await checkPage(page);
    await rowActions(page, ready.publicId).getByRole("link", { name: "Create Shipment" }).click();
    await page.waitForURL(`**/supplier/orders/${ready.publicId}?ship=1`);
    const dlg = page.getByRole("dialog", { name: `Create shipment for ${ready.publicId}` });
    await expect(dlg).toBeVisible();
    await dlg.getByRole("button", { name: "Go Back" }).click();
    await expect(dlg).toBeHidden();

    // Search by item text, then a search that matches nothing.
    await page.goto("/supplier/orders");
    await page.getByTestId("order-search").fill(`tote bags ${w.tok}`);
    await page
      .getByTestId("order-list")
      .getByRole("button", { name: "Search", exact: true })
      .click();
    await expect(page).toHaveURL(/q=tote/);
    await expect(rowActions(page, pending.publicId)).toBeVisible();
    await expect(rowActions(page, processing.publicId)).toHaveCount(0);
    await page.getByTestId("order-search").fill(`nothing ${token()}`);
    await page
      .getByTestId("order-list")
      .getByRole("button", { name: "Search", exact: true })
      .click();
    await expect(page.getByTestId("order-empty")).toContainText("No orders match your search");
    await checkPage(page);
    await page.getByRole("link", { name: "Show All Orders" }).click();
    await expect(rowActions(page, pending.publicId)).toBeVisible();

    // Viewer: reads the same list, no Create Shipment (no supplier.shipments.write).
    await switchTo(page, w.supplier.members.viewer!.email);
    await page.goto("/supplier/orders?tab=to_ship");
    await expect(rowActions(page, ready.publicId)).toBeVisible();
    await expect(
      rowActions(page, ready.publicId).getByRole("link", { name: "Create Shipment" }),
    ).toHaveCount(0);
    await expect(
      rowActions(page, ready.publicId).getByRole("link", { name: "Open" }),
    ).toBeVisible();
  });

  test("@WF-049 all six supplier roles view the list; a buyer-only user is denied", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const w = await orderWorld(token(), ["manager", "sales", "logistics", "finance", "viewer"]);
    const o = await makeOrder(w, "pending_supplier_acceptance");
    const emails = [
      w.supplier.owner.email,
      ...(["manager", "sales", "logistics", "finance", "viewer"] as const).map(
        (r) => w.supplier.members[r]!.email,
      ),
    ];
    for (const email of emails) {
      await switchTo(page, email);
      await page.goto("/supplier/orders");
      await expect(rowActions(page, o.publicId)).toBeVisible();
      await expect(page.getByTestId("permission-denied")).toHaveCount(0);
    }
    await checkPage(page);

    await page.context().clearCookies();
    await signIn(page, BUYER_OWNER);
    await page.goto("/supplier/orders");
    await expect(page.getByTestId("permission-denied")).toBeVisible();
    await expect(page.getByTestId("order-list")).toHaveCount(0);
    await checkPage(page);
    expect(
      (await page.request.get("/api/v1/supplier/orders", { headers: originHeader(page) })).status(),
    ).toBe(403);
  });

  test("@WF-049 loading, error with Try Again, and the empty state", async ({ page }) => {
    const w = await orderWorld(token());
    await signInFresh(page, w.supplier.owner.email);
    let mode: "slow" | "fail" | "pass" = "slow";
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const body = JSON.stringify({
      error: { code: "INTERNAL_ERROR", message: "x", requestId: "req_wf049" },
    });
    await page.route("**/api/v1/supplier/orders?*", async (route) => {
      if (mode === "slow") {
        await gate;
        return route.continue();
      }
      if (mode === "fail")
        return route.fulfill({ status: 500, contentType: "application/json", body });
      return route.continue();
    });
    await page.goto("/supplier/orders");
    await expect(
      page.getByRole("status").filter({ hasText: "Loading your orders" }),
    ).toBeAttached();
    mode = "fail";
    release();
    await page.reload();
    const err = page.getByTestId("order-list-error");
    await expect(err).toContainText("req_wf049");
    await checkPage(page);
    mode = "pass";
    await err.getByRole("button", { name: /Try Again/ }).click();
    await expect(page.getByTestId("order-empty")).toContainText("No orders yet");
    await expect(
      page.getByTestId("order-empty").getByRole("link", { name: "Go to Inquiries" }),
    ).toBeVisible();
    await checkPage(page);
    await page.getByTestId("order-tab-closed").click();
    await expect(page.getByTestId("order-empty")).toContainText(
      "No orders in Cancelled / Rejected",
    );
  });
});
