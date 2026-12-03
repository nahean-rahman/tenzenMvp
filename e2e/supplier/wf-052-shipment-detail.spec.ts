// WF-052 shipping detail `/supplier/shipments/:id` (SSHP-03…07, CARR-01; spec 05 §11; D-02 manual tracking; T4-31).
// Covers: the happy path from a shipment at Ready (CTO D4) → Mark shipped records Picked Up and moves the order to
// Shipped (D4) → shipment details: carrier from CARR-01 with its tracking link, tracking number (clears Missing
// Tracking, BR-SHP-05), ETA (SSHP-04, ADR-005 version) → Add event In Transit showing the resulting order status
// (BR-ORD-13) → Report delay with a BR-SHP-03 reason and new ETA (SSHP-06) → a shipping document (SSHP-07, PDF ≤ 20 MB)
// → Delivered by the supplier (CTO D2) leaves the form read-only; free-text carrier; validation; the browser Back
// check of the unsaved-changes guard (T4-15: Keep Editing stays, Discard leaves, saved leaves quietly); the stale
// version conflict (409) with Reload; Logistics writes (D2) while Sales, Viewer and Finance read and the API refuses
// them; no "Certificate of Origin — Required" (B-84) and no AWB / labels (D-02); not found, loading, error and
// permission-denied states; axe and no horizontal overflow. Fixtures are new and fictional (NEEDS_DB).
import { expect, test, type Page } from "@playwright/test";
import { isolateClient } from "../auth/helpers";
import { NEEDS_DB, REMOTE } from "../remote";
import {
  db,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  originHeader,
  pdfFile,
  signInFresh,
} from "./helpers";
import {
  apiSession,
  choose,
  isoDay,
  makeOrder,
  makeShipment,
  orderRow,
  shipmentRow,
  shippingFixture,
  token,
} from "./shipments-fixtures";

test.beforeEach(async ({ page }) => {
  test.skip(REMOTE, NEEDS_DB);
  await isolateClient(page);
});

async function checkPage(page: Page) {
  await expectNoHorizontalOverflow(page);
  await expectNoAxeViolations(page);
}

const detailsForm = (page: Page) => page.getByTestId("shipment-details-form");
const eventForm = (page: Page) => page.getByTestId("add-event-form");
const notice = (page: Page) => page.getByTestId("shipment-notice");
const tracker = (page: Page) => page.getByTestId("shipment-tracker");

test.describe("@WF-052 supplier shipment detail (T4-31)", () => {
  test("@WF-052 happy path: Mark shipped → tracking details → In Transit → delay → document → Delivered", async ({
    page,
  }) => {
    test.setTimeout(150_000);
    const tok = token();
    const f = await shippingFixture(tok);
    const order = await makeOrder(f, "ready_for_shipment");
    const shp = await makeShipment(order.id, "ready", { tracking: null });
    await signInFresh(page, f.supplier.owner.email);

    await page.goto(`/supplier/shipments/${shp.publicId}`);
    await expect(page).toHaveTitle(new RegExp(`^${shp.publicId} · Shipment \\|`));
    await expect(
      page.getByRole("heading", { level: 1, name: `Shipment ${shp.publicId}` }),
    ).toBeVisible();
    await expect(page.getByTestId("shipment-status")).toHaveText("Ready");
    await expect(page.getByTestId("order-status")).toHaveText("Ready for Shipment");
    await expect(page.getByTestId("shipment-detail")).toContainText(f.buyer.companyName);
    await expect(tracker(page)).toContainText("Live carrier feeds are not part of V1");
    // B-84 / D-02: no required Certificate of Origin, no AWB creation or labels.
    await expect(page.getByTestId("shipment-detail")).not.toContainText("Required for EU");
    await expect(page.getByTestId("shipment-detail")).not.toContainText(/Create AWB|Print label/i);
    await checkPage(page);

    // UX-9 (T4-43): while Mark Shipped is offered it is the one orange button; Add Event is secondary.
    await expect(page.getByTestId("add-event-submit")).toHaveAttribute("data-variant", "secondary");

    // 1) Mark shipped = Picked Up (CTO D4); no document required (B-32).
    await page
      .getByTestId("shipment-header-actions")
      .getByRole("button", { name: "Mark Shipped" })
      .click();
    const ship = page.getByRole("dialog", { name: `Mark ${shp.publicId} shipped?` });
    // A11Y-07 (T4-43): the form dialog opens on its first field, not on Close.
    await expect(ship.locator("form :focus")).toHaveCount(1);
    await expect(ship).toContainText(/20 MB/);
    await ship.getByTestId("mark-shipped-submit").click();
    await expect(ship).toBeHidden();
    await expect(notice(page)).toContainText(`Order ${order.publicId} is now Shipped`);
    await expect(page.getByTestId("shipment-status")).toHaveText("Picked Up");
    await expect(page.getByTestId("order-status")).toHaveText("Shipped");
    await expect(tracker(page)).toContainText("Missing Tracking");
    expect((await orderRow(order.id)).status).toBe("shipped");
    await expect(
      page.getByTestId("shipment-header-actions").getByRole("button", { name: "Mark Shipped" }),
    ).toHaveCount(0);
    await expect(page.getByTestId("add-event-submit")).toHaveAttribute("data-variant", "primary");

    // 2) Shipment details (SSHP-04): carrier from the list, tracking number, ETA → saved; Missing Tracking clears.
    const form = detailsForm(page);
    const v0 = (await shipmentRow(shp.publicId)).version;
    await form.getByTestId("tracking-number").fill("ab");
    await form.getByTestId("shipment-details-save").click();
    await expect(form).toContainText("Enter at least 3 characters of the tracking number.");
    await expect(form.getByTestId("tracking-number")).toBeFocused();
    await form.getByTestId("tracking-number").fill(`MAEU${tok.slice(0, 6).toUpperCase()}`);
    await form.getByTestId("eta").fill(isoDay(14));
    await expect(form.getByTestId("shipment-details-unsaved")).toBeVisible();
    await expectNoAxeViolations(page);
    await form.getByTestId("shipment-details-save").click();
    await expect(notice(page)).toContainText("Shipment details saved.");
    const saved = await shipmentRow(shp.publicId);
    expect(saved.trackingNumber).toBe(`MAEU${tok.slice(0, 6).toUpperCase()}`);
    expect(saved.missingTracking).toBe(false);
    expect(saved.version).toBeGreaterThan(v0);
    await expect(tracker(page)).not.toContainText("Missing Tracking");
    const link = tracker(page).getByRole("link", { name: /Track on Maersk site/ });
    await expect(link).toHaveAttribute(
      "href",
      `https://www.maersk.com/tracking/MAEU${tok.slice(0, 6).toUpperCase()}`,
    );

    // 3) Add event In Transit (SSHP-05): the resulting order status shows before saving (BR-ORD-13).
    const ev = eventForm(page);
    await ev.getByTestId("add-event-submit").click();
    await expect(ev).toContainText("Choose the new shipment status.");
    // Picked Up → Departed keeps the order at Shipped; Departed → In Transit moves it (shipmentMachine rows).
    await choose(page, ev, /New status/, "Departed");
    await expect(ev.getByTestId("resulting-order-status")).toContainText(
      "The order status does not change.",
    );
    await ev.getByTestId("add-event-submit").click();
    await expect(page.getByTestId("shipment-status")).toHaveText("Departed");
    await expect(page.getByTestId("order-status")).toHaveText("Shipped");
    await choose(page, ev, /New status/, "In Transit");
    await expect(ev.getByTestId("resulting-order-status")).toContainText(
      "The order moves to In Transit.",
    );
    await ev.getByLabel(/Location/).fill("Colombo transshipment");
    await ev.getByLabel(/Note/).fill("Loaded on the feeder vessel (fictional).");
    await ev.getByTestId("add-event-submit").click();
    await expect(notice(page)).toContainText(`Order ${order.publicId} is In Transit`);
    await expect(page.getByTestId("order-status")).toHaveText("In Transit");
    await expect(tracker(page)).toContainText("Colombo transshipment");
    await expect.poll(async () => (await orderRow(order.id)).status).toBe("in_transit");

    // 4) Report delay (SSHP-06): Other needs a note; then a BR-SHP-03 reason and new ETA.
    await page.getByRole("button", { name: "Report Delay" }).click();
    const delay = page.getByRole("dialog", { name: `Report a delay on ${shp.publicId}` });
    await expect(delay.locator("form :focus")).toHaveCount(1);
    await choose(page, delay, /Reason/, "Other");
    await delay.getByTestId("report-delay-submit").click();
    await expect(delay).toContainText("Describe the delay when the reason is Other.");
    await expect(delay).toContainText("Add the new estimated arrival date.");
    await choose(page, delay, /Reason/, "Port congestion");
    await delay.getByLabel(/New estimated arrival/).fill(isoDay(21));
    await expectNoAxeViolations(page);
    await delay.getByTestId("report-delay-submit").click();
    await expect(delay).toBeHidden();
    await expect(notice(page)).toContainText("Delay reported");
    await expect(tracker(page)).toContainText("Delayed");
    await expect(tracker(page)).toContainText("Port congestion");
    const d = await shipmentRow(shp.publicId);
    expect(d.delayed).toBe(true);

    // 5) A shipping document (SSHP-07): Packing list, PDF up to 20 MB.
    const docs = page.locator("section", {
      has: page.getByRole("heading", { name: "Shipping documents" }),
    });
    await expect(docs).toContainText("No shipping documents yet");
    await choose(page, docs, /Document type/, "Packing list");
    await docs.locator('input[type="file"]').setInputFiles(pdfFile("packing-list.pdf"));
    await expect(docs.getByText("Uploaded", { exact: true })).toBeVisible({ timeout: 15_000 });
    await docs.getByRole("button", { name: "Add Document" }).click();
    await expect(docs.getByRole("list", { name: "Shipping documents" })).toContainText(
      "packing-list.pdf",
    );

    // 6) Delivered by the supplier (CTO D2): the order is Delivered, awaiting buyer confirmation; details read-only.
    await choose(page, ev, /New status/, "Delivered");
    await expect(ev.getByTestId("resulting-order-status")).toContainText(
      "The order moves to Delivered.",
    );
    await ev.getByTestId("add-event-submit").click();
    await expect(page.getByTestId("order-status")).toHaveText("Delivered");
    await expect(page.getByTestId("shipment-status")).toHaveText("Delivered");
    await expect(detailsForm(page)).toHaveCount(0);
    await expect(eventForm(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Report Delay" })).toHaveCount(0);
    await expect(page.getByTestId("shipment-delivery")).toContainText("confirms automatically");
    expect((await orderRow(order.id)).status).toBe("delivered");
    await checkPage(page);
  });

  test("@WF-052 free-text carrier (no tracking link) and the stale version conflict (409) with Reload", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const f = await shippingFixture(token());
    const order = await makeOrder(f, "shipped");
    const shp = await makeShipment(order.id, "picked_up", { tracking: "OLD123" });
    await signInFresh(page, f.supplier.owner.email);
    await page.goto(`/supplier/shipments/${shp.publicId}`);
    const form = detailsForm(page);
    await expect(form.getByTestId("tracking-number")).toHaveValue("OLD123");

    // Free text carrier: the buyer gets no carrier link.
    await choose(page, form, /^Carrier/, /Other carrier/);
    await form.getByTestId("shipment-details-save").click();
    await expect(form).toContainText("Type the carrier's name.");
    await form.getByTestId("carrier-other-name").fill("Karnaphuli Feeder Lines (fictional)");
    await form.getByTestId("shipment-details-save").click();
    await expect(notice(page)).toContainText("Shipment details saved.");
    await expect(tracker(page)).toContainText("Karnaphuli Feeder Lines (fictional)");
    await expect(tracker(page).getByRole("link", { name: /Track on/ })).toHaveCount(0);

    // Another session saves first; this page's save answers 409 stale_version → ConflictBanner → Reload.
    const other = await apiSession(f.supplier.owner.email);
    const cur = (await (await other.get(`/api/v1/supplier/shipments/${shp.publicId}`)).json()) as {
      version: number;
    };
    const res = await other.patch(`/api/v1/supplier/shipments/${shp.publicId}`, {
      data: { version: cur.version, trackingNumber: "NEWER999" },
    });
    expect(res.status(), await res.text()).toBe(200);
    await form.getByTestId("tracking-number").fill("MINE555");
    await form.getByTestId("shipment-details-save").click();
    const banner = page.getByRole("region", { name: /Someone else changed this shipment/ });
    await expect(banner).toBeVisible();
    await expect(banner).toBeFocused();
    await expectNoAxeViolations(page);
    await banner.getByRole("button", { name: "Reload Latest Version" }).click();
    await expect(form.getByTestId("tracking-number")).toHaveValue("NEWER999");
    expect((await shipmentRow(shp.publicId)).trackingNumber).toBe("NEWER999");
    await other.dispose();
  });

  test("@WF-052 browser Back with unsaved shipment edits asks first; Keep Editing stays, Discard leaves; saved leaves quietly (T4-15)", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const f = await shippingFixture(token());
    const order = await makeOrder(f, "shipped");
    const shp = await makeShipment(order.id, "picked_up", { tracking: "BACK1234" });
    await signInFresh(page, f.supplier.owner.email);
    const dlg = page.getByRole("alertdialog", { name: "Discard unsaved changes?" });
    const path = () => new URL(page.url()).pathname;
    const native: string[] = [];
    page.on("dialog", (d) => {
      native.push(d.type());
      void d.dismiss();
    });
    const detailPath = `/supplier/shipments/${shp.publicId}`;
    const open = async () => {
      await page.locator(`a[href="${detailPath}"]:visible`).first().click();
      await page.waitForURL((u) => u.pathname === detailPath);
      await expect(detailsForm(page).getByTestId("tracking-number")).toHaveValue(/BACK|SAVED/);
    };
    await page.goto("/supplier/shipments?tab=shipped");
    await expect(page.getByTestId("shipment-dashboard")).toBeVisible();

    // 1) Nothing changed: Back leaves with no prompt.
    await open();
    await page.goBack();
    await page.waitForURL((u) => u.pathname === "/supplier/shipments");
    await expect(dlg).toHaveCount(0);

    // 2) Unsaved edit: Back asks; Keep Editing keeps the edit and the URL.
    await open();
    await detailsForm(page).getByTestId("tracking-number").fill("EDITED777");
    await page.goBack();
    await expect(dlg).toBeVisible();
    await expect(dlg.getByRole("button", { name: "Keep Editing" })).toBeFocused();
    await expect(dlg).toContainText("Shipment update");
    await expect.poll(path).toBe(detailPath);
    await expectNoAxeViolations(page);
    await dlg.getByRole("button", { name: "Keep Editing" }).click();
    await expect(dlg).toBeHidden();
    await expect(detailsForm(page).getByTestId("tracking-number")).toHaveValue("EDITED777");
    expect(path()).toBe(detailPath);

    // An unsaved tracking event also counts; Back again asks, Discard Changes goes back to the list.
    await choose(page, eventForm(page), /New status/, "At Origin Port");
    await page.goBack();
    await expect(dlg).toBeVisible();
    await dlg.getByRole("button", { name: "Discard Changes" }).click();
    await page.waitForURL((u) => u.pathname === "/supplier/shipments");
    await expect(dlg).toHaveCount(0);
    expect((await shipmentRow(shp.publicId)).trackingNumber).toBe("BACK1234");

    // 3) After saving, Back leaves quietly.
    await open();
    await detailsForm(page).getByTestId("tracking-number").fill("SAVED888");
    await detailsForm(page).getByTestId("shipment-details-save").click();
    await expect(notice(page)).toContainText("Shipment details saved.");
    await page.goBack();
    await page.waitForURL((u) => u.pathname === "/supplier/shipments");
    await expect(dlg).toHaveCount(0);
    expect(native).toEqual([]);
    expect((await shipmentRow(shp.publicId)).trackingNumber).toBe("SAVED888");
  });

  test("@WF-052 roles: Logistics records events (D2); Sales, Viewer and Finance read only and the API refuses them", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const f = await shippingFixture(token(), ["logistics", "sales", "viewer", "finance"]);
    const order = await makeOrder(f, "shipped");
    const shp = await makeShipment(order.id, "picked_up");

    for (const role of ["sales", "viewer", "finance"] as const) {
      await page.context().clearCookies();
      await signInFresh(page, f.supplier.members[role]!.email);
      await page.goto(`/supplier/shipments/${shp.publicId}`);
      await expect(
        page.getByRole("heading", { level: 1, name: `Shipment ${shp.publicId}` }),
      ).toBeVisible();
      await expect(page.getByText("View only")).toBeVisible();
      await expect(detailsForm(page)).toHaveCount(0);
      await expect(eventForm(page)).toHaveCount(0);
      await expect(page.getByTestId("shipment-header-actions")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Add Document" })).toHaveCount(0);
      const patch = await page.request.patch(`/api/v1/supplier/shipments/${shp.publicId}`, {
        headers: originHeader(page),
        data: { version: 1, trackingNumber: "NOPE123" },
      });
      expect(patch.status(), role).toBe(403);
      const delay = await page.request.post(`/api/v1/supplier/shipments/${shp.publicId}/delay`, {
        headers: originHeader(page),
        data: { reason: "weather", newEta: isoDay(10) },
      });
      expect(delay.status(), role).toBe(403);
    }
    await checkPage(page);

    // Logistics (supplier.shipments.write) records the next event (CTO D2).
    await page.context().clearCookies();
    await signInFresh(page, f.supplier.members.logistics!.email);
    await page.goto(`/supplier/shipments/${shp.publicId}`);
    await expect(page.getByText("View only")).toHaveCount(0);
    await choose(page, eventForm(page), /New status/, "Departed");
    await expect(eventForm(page).getByTestId("resulting-order-status")).toContainText(
      "The order status does not change.",
    );
    await eventForm(page).getByTestId("add-event-submit").click();
    await expect(page.getByTestId("shipment-status")).toHaveText("Departed");
    expect((await shipmentRow(shp.publicId)).status).toBe("departed");
    expect((await orderRow(order.id)).status).toBe("shipped");
    await checkPage(page);
  });

  test("@WF-052 not found, loading, error with Try Again and permission denied from the API", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const f = await shippingFixture(token());
    const other = await shippingFixture(token());
    const otherOrder = await makeOrder(other, "shipped");
    const otherShp = await makeShipment(otherOrder.id, "picked_up");
    const order = await makeOrder(f, "shipped");
    const shp = await makeShipment(order.id, "picked_up");
    await signInFresh(page, f.supplier.owner.email);

    // Another company's shipment and a malformed id: not found (the API answers 404 / 422).
    await page.goto(`/supplier/shipments/${otherShp.publicId}`);
    await expect(page.getByTestId("shipment-not-found")).toContainText("Shipment not found");
    expect(
      (await page.request.get(`/api/v1/supplier/shipments/${otherShp.publicId}`)).status(),
    ).toBe(404);
    await checkPage(page);
    await page.goto("/supplier/shipments/not-an-id");
    await expect(page.getByTestId("shipment-not-found")).toBeVisible();

    let mode: "slow" | "fail" | "deny" | "pass" = "slow";
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    await page.route(`**/api/v1/supplier/shipments/${shp.publicId}`, async (route) => {
      if (mode === "slow") {
        await gate;
        return route.continue();
      }
      if (mode === "pass") return route.continue();
      return route.fulfill({
        status: mode === "fail" ? 500 : 403,
        contentType: "application/json",
        body: JSON.stringify({
          error: {
            code: mode === "fail" ? "INTERNAL_ERROR" : "FORBIDDEN",
            message: "x",
            requestId: "req_wf052",
            details: mode === "deny" ? { reason: "missing_permission" } : {},
          },
        }),
      });
    });
    await page.goto(`/supplier/shipments/${shp.publicId}`);
    await expect(
      page.getByRole("status").filter({ hasText: "Loading the shipment" }),
    ).toBeVisible();
    mode = "fail";
    release();
    await expect(
      page.getByRole("heading", { level: 1, name: `Shipment ${shp.publicId}` }),
    ).toBeVisible();

    await page.reload();
    const err = page.getByTestId("load-error");
    await expect(err).toContainText("We couldn't load this shipment");
    await expect(err).toContainText("req_wf052");
    await checkPage(page);
    mode = "pass";
    await err.getByRole("button", { name: /Try Again/ }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: `Shipment ${shp.publicId}` }),
    ).toBeVisible();

    mode = "deny";
    await page.reload();
    await expect(page.getByTestId("permission-denied")).toBeVisible();
    await checkPage(page);
    expect(await db.shipment.count({ where: { id: shp.id } })).toBe(1);
  });
});
