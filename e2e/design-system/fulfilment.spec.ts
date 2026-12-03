import { expect, test, type Page } from "@playwright/test";
import { SG, expectNoAxeViolations, expectNoHorizontalOverflow, isMobile } from "./helpers";

// M4 shipment and document components B (T4-14) on the WF-126 component showcase: /__styleguide/fulfilment. Screens
// (WF-024, WF-026, WF-027, WF-050…052, WF-069, WF-070, WF-095, WF-098) carry their own @WF tags in their journeys;
// these tests cover the shared components.
const URL = `${SG}/fulfilment`;

async function setState(page: Page, section: string, name: string, state: string) {
  await page
    .locator(section)
    .getByRole("radiogroup", { name: `${name} demo state` })
    .getByRole("radio", { name: state, exact: true })
    .click();
}

async function pick(page: Page, scope: ReturnType<Page["locator"]>, field: string, option: string) {
  await scope.getByRole("combobox", { name: field }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

const pdf = (name: string) => ({
  name,
  mimeType: "application/pdf",
  buffer: Buffer.from("%PDF-1.4 demo"),
});
const png = (name: string) => ({
  name,
  mimeType: "image/png",
  buffer: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
    "base64",
  ),
});

test.describe("@WF-126 @T4-14 fulfilment page", () => {
  test("@WF-126 @T4-14 page has no axe violations and no horizontal overflow", async ({ page }) => {
    await page.goto(URL);
    await expect(
      page.getByRole("heading", { level: 1, name: "Shipment & Document Components" }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
    for (const s of [
      "#ds-tracker",
      "#ds-event-form",
      "#ds-documents",
      "#ds-kpi",
      "#ds-order-actions",
    ])
      expect(
        await page.locator(`${s} [data-variant="primary"]:visible`).count(),
        s,
      ).toBeLessThanOrEqual(1);
  });

  test("@WF-126 @T4-14 every state stays accessible and inside the viewport", async ({ page }) => {
    await page.goto(URL);
    for (const s of ["Missing tracking", "Delivered", "No events", "Loading", "Error"]) {
      await setState(page, "#ds-tracker", "Tracker", s);
      await expectNoHorizontalOverflow(page);
      await expectNoAxeViolations(page, "#ds-tracker");
    }
    for (const s of ["Supplier writer", "Loading", "Empty", "Error"]) {
      await setState(page, "#ds-documents", "Documents", s);
      await expectNoHorizontalOverflow(page);
      await expectNoAxeViolations(page, "#ds-documents");
    }
    for (const s of ["Loading", "One failed"]) {
      await setState(page, "#ds-kpi", "KPI", s);
      await expectNoAxeViolations(page, "#ds-kpi");
    }
  });
});

test.describe("@WF-126 @T4-14 shipment tracker", () => {
  test("@WF-126 @T4-14 carrier link, ETA, flags in text, events and a new-event announcement", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-tracker");
    const tracker = s.getByRole("region", { name: "Shipment SHP-7731" });
    await expect(tracker).toContainText("In Transit");
    const link = tracker.getByRole("link", { name: /Track on Maersk site/ });
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
    await expect(link).toContainText("(opens in a new tab)");
    await expect(tracker).toContainText("16 Dec 2026");
    await expect(tracker).toContainText("Was 12 Dec 2026");
    const flags = tracker.getByRole("list", { name: "Shipment flags" });
    await expect(flags).toContainText("Delayed");
    await expect(flags).toContainText("Port congestion");
    await expect(tracker).toContainText("Berth queue at Colombo");
    const events = tracker.getByRole("list", { name: "Tracking events" });
    await expect(events.getByRole("listitem")).toHaveCount(4);
    await expect(events.locator('[aria-current="step"]')).toContainText(
      "In Transit — Colombo (transshipment)",
    );
    await expect(events.getByRole("listitem").first()).toContainText("16 Nov 2026, 09:10");
    await expect(tracker).toContainText("Live carrier feeds are not part of V1.");

    await s.getByRole("button", { name: "Simulate New Event" }).click();
    await expect(events.getByRole("listitem")).toHaveCount(5);
    await expect(events.locator('[aria-current="step"]')).toContainText("Arrived — Hamburg");
    await expect(
      tracker
        .getByRole("status")
        .filter({ hasText: "New tracking event: Arrived, 30 Nov 2026, 09:00" }),
    ).toBeAttached();

    await setState(page, "#ds-tracker", "Tracker", "Missing tracking");
    await expect(tracker.getByRole("list", { name: "Shipment flags" })).toContainText(
      "Missing Tracking",
    );
    await expect(tracker.getByText("Not added yet").first()).toBeVisible();

    await setState(page, "#ds-tracker", "Tracker", "No events");
    await expect(s.getByRole("heading", { name: "No tracking events yet" })).toBeVisible();
  });
});

test.describe("@WF-126 @T4-14 delivery confirmation", () => {
  test("@WF-126 @T4-14 condition required, photo optional, focus trap and restore, failure keeps it open", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-delivery");
    await s.getByRole("switch", { name: "Fail the next confirmation" }).click();
    const trigger = s.getByRole("button", { name: "Confirm Delivery of ORD-23987" });
    await trigger.click();
    const d = page.getByRole("alertdialog", { name: "Confirm delivery of ORD-23987?" });
    await expect(d).toBeVisible();
    await expect(d).toHaveAccessibleDescription(/clearance becomes eligible 3 days/);
    await expect(d.getByRole("radio", { name: "Good" })).toBeFocused();
    await expect(d.locator('[data-variant="primary"]')).toHaveCount(1);

    await d.getByRole("button", { name: "Confirm Delivery" }).click();
    await expect(d.getByText("Choose the condition the goods arrived in.")).toBeVisible();
    await expect(d.getByRole("radio", { name: "Good" })).toBeFocused();
    await page.keyboard.press("ArrowDown"); // roving focus to Damaged, then Space selects it
    await expect(d.getByRole("radio", { name: "Damaged" })).toBeFocused();
    await page.keyboard.press("Space");
    await expect(d.getByRole("radio", { name: "Damaged" })).toBeChecked();
    await expect(d.getByText("Choose the condition the goods arrived in.")).toHaveCount(0);

    await d.locator('input[type="file"]').setInputFiles(png("cartons.png"));
    await expect(d.getByText("cartons.png uploaded.")).toBeAttached();
    await d.getByRole("textbox", { name: /Note/ }).fill("Two cartons crushed at one corner.");
    for (let i = 0; i < 8; i++) await page.keyboard.press("Tab");
    expect(await d.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    await expectNoAxeViolations(page);

    await d.getByRole("button", { name: "Confirm Delivery" }).click();
    await expect(d.getByRole("alert")).toContainText("connection dropped");
    await expect(d).toBeVisible();
    await d.getByRole("button", { name: "Confirm Delivery" }).click();
    await expect(d).toBeHidden();
    await expect(s.getByTestId("delivery-log")).toHaveText(
      'Confirmed: {"condition":"damaged","photoUploadId":"upl-cartons.png","note":"Two cartons crushed at one corner."}',
    );
    await expect(trigger).toBeFocused();

    await trigger.click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("alertdialog")).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test("@WF-126 @T4-14 bottom sheet on mobile, centred dialog on desktop", async ({ page }) => {
    await page.goto(URL);
    await page
      .locator("#ds-order-actions")
      .getByRole("button", { name: "Reject order (supplier)" })
      .click();
    const d = page.getByRole("alertdialog");
    await expect(d).toBeVisible();
    await d.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    const box = (await d.boundingBox())!;
    const vw = page.viewportSize()!;
    if (isMobile(page)) {
      expect(Math.round(box.width)).toBe(vw.width);
      expect(Math.round(box.y + box.height)).toBeGreaterThanOrEqual(vw.height - 1);
    } else {
      expect(box.width).toBeLessThanOrEqual(480);
    }
  });
});

test.describe("@WF-126 @T4-14 order action dialogs", () => {
  test("@WF-126 @T4-14 accept without reason; reject and cancel need one; focus restore", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-order-actions");
    const log = s.getByTestId("order-actions-log");

    await s.getByRole("button", { name: "Accept order (supplier)" }).click();
    let d = page.getByRole("alertdialog", { name: "Accept order ORD-24018?" });
    await expect(d).toContainText("Hamburg Home GmbH");
    await expect(d.getByRole("textbox")).toHaveCount(0);
    await d.getByRole("button", { name: "Accept Order" }).click();
    await expect(log).toHaveText("Accept order (supplier): {}");

    const reject = s.getByRole("button", { name: "Reject order (supplier)" });
    await reject.click();
    d = page.getByRole("alertdialog", { name: "Reject order ORD-24018?" });
    await expect(d).toHaveAccessibleDescription(/see your reason/);
    const reason = d.getByRole("textbox", { name: /Reason/ });
    await expect(reason).toBeFocused();
    await d.getByRole("button", { name: "Reject Order" }).click();
    await expect(d.getByText("Add a reason to continue.")).toBeVisible();
    await reason.fill("Natural jute is out of stock until January.");
    await expect(d.getByText("Add a reason to continue.")).toHaveCount(0);
    await expectNoAxeViolations(page);
    await d.getByRole("button", { name: "Reject Order" }).click();
    await expect(d).toBeHidden();
    await expect(log).toHaveText(
      'Reject order (supplier): {"reason":"Natural jute is out of stock until January."}',
    );
    await expect(reject).toBeFocused();

    await s.getByRole("button", { name: "Put on hold (Ops)" }).click();
    d = page.getByRole("alertdialog", { name: "Put order ORD-24018 on hold?" });
    await d.getByRole("textbox", { name: /Reason/ }).fill("ab");
    await d.getByRole("textbox", { name: /Reason/ }).blur();
    await expect(d.getByText("Add a few more words: at least 3 characters.")).toBeVisible();
    await page.keyboard.press("Escape");

    await s.getByRole("button", { name: "Release hold (Ops)" }).click();
    d = page.getByRole("alertdialog", { name: "Release order ORD-24018 from hold?" });
    await expect(d).toHaveAccessibleDescription(/returns to Processing/);
    await page.keyboard.press("Escape");
  });

  test("@WF-126 @T4-14 force status, extend deadline and mark delivered need their extra field first", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-order-actions");
    const log = s.getByTestId("order-actions-log");

    await s.getByRole("button", { name: "Force status (Ops)" }).click();
    let d = page.getByRole("alertdialog", { name: "Force the status of order ORD-24018?" });
    const status = d.getByRole("combobox", { name: "New status" });
    await expect(status).toBeFocused();
    await d.getByRole("textbox", { name: /Reason/ }).fill("Supplier confirmed dispatch by phone.");
    await d.getByRole("button", { name: "Force Status" }).click();
    await expect(d.getByText("Choose the new status.")).toBeVisible();
    await expect(status).toBeFocused();
    await pick(page, d, "New status", "Shipped");
    await expect(d.getByText("Choose the new status.")).toHaveCount(0);
    await d.getByRole("button", { name: "Force Status" }).click();
    await expect(d).toBeHidden();
    await expect(log).toHaveText(
      'Force status (Ops): {"reason":"Supplier confirmed dispatch by phone.","toStatus":"shipped"}',
    );

    await s.getByRole("button", { name: "Extend deadline (Ops)" }).click();
    d = page.getByRole("alertdialog", {
      name: "Extend the acceptance deadline of order ORD-24018?",
    });
    const date = d.getByLabel(/New acceptance deadline/);
    await expect(date).toBeFocused();
    await expect(d).toContainText("Now 4 Dec 2026");
    await date.fill("2026-12-03");
    await d.getByRole("textbox", { name: /Reason/ }).fill("Supplier asked for two more days.");
    await d.getByRole("button", { name: "Extend Deadline" }).click();
    await expect(d.getByText("Choose a date after 4 Dec 2026.")).toBeVisible();
    await date.fill("2026-12-06");
    await d.getByRole("button", { name: "Extend Deadline" }).click();
    await expect(d).toBeHidden();
    await expect(log).toHaveText(
      'Extend deadline (Ops): {"reason":"Supplier asked for two more days.","newDeadline":"2026-12-06T23:59:59.000Z"}',
    );

    await s.getByRole("switch", { name: "Fail the next order action" }).click();
    await s.getByRole("button", { name: "Mark delivered (Ops)" }).click();
    d = page.getByRole("alertdialog", { name: "Mark order ORD-24018 delivered?" });
    await d.getByRole("textbox", { name: /Reason/ }).fill("Signed POD from the consignee.");
    await d.getByRole("button", { name: "Mark Delivered" }).click();
    await expect(d.getByText("Add at least one evidence file")).toBeVisible();
    await d
      .locator('input[type="file"]')
      .setInputFiles([pdf("pod-signed.pdf"), png("pallets.png")]);
    await expect(d.getByText("pallets.png uploaded.")).toBeAttached();
    await expect(d.getByText("Add at least one evidence file")).toHaveCount(0);
    await d.getByRole("button", { name: "Mark Delivered" }).click();
    await expect(
      d.getByRole("alert").filter({ hasText: "Someone changed this order" }),
    ).toBeVisible();
    await d.getByRole("button", { name: "Mark Delivered" }).click();
    await expect(d).toBeHidden();
    await expect(log).toHaveText(
      'Mark delivered (Ops): {"reason":"Signed POD from the consignee.","evidenceUploadIds":["upl-pod-signed.pdf","upl-pallets.png"]}',
    );
  });
});

test.describe("@WF-126 @T4-14 shipment event and delay fields", () => {
  test("@WF-126 @T4-14 submit focuses the first invalid field; resulting order status; delay note for Other", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-event-form");
    const ev = s.getByRole("form", { name: "Add Event to SHP-7731" });
    await ev.getByRole("button", { name: "Add Event" }).click();
    await expect(ev.getByText("Choose the new shipment status.")).toBeVisible();
    await expect(ev.getByRole("combobox", { name: "New status" })).toBeFocused();
    await pick(page, ev, "New status", "In Transit");
    await expect(ev.getByTestId("resulting-order-status")).toHaveText(
      "The order moves to In Transit.",
    );
    await pick(page, ev, "New status", "Arrived");
    await expect(ev.getByTestId("resulting-order-status")).toHaveText(
      "The order status does not change.",
    );
    await ev.getByLabel(/^Date/).fill("2026-11-30");
    await ev.getByLabel(/Time \(UTC\)/).fill("13:00");
    await ev.getByLabel(/Time \(UTC\)/).blur();
    await ev.getByRole("button", { name: "Add Event" }).click();
    await expect(ev.getByText("The event can't be in the future.")).toBeVisible();
    await ev.getByLabel(/Time \(UTC\)/).fill("09:30");
    await ev.getByRole("textbox", { name: /Location/ }).fill("Hamburg port");
    await ev.getByRole("button", { name: "Add Event" }).click();
    await expect(s.getByTestId("event-form-log")).toHaveText(
      "Event saved: arrived 2026-11-30T09:30Z",
    );

    const delay = s.getByRole("form", { name: "Report Delay" });
    await pick(page, delay, "Reason", "Other");
    await delay.getByLabel(/New estimated arrival/).fill("2026-12-16");
    await delay.getByRole("button", { name: "Report Delay" }).click();
    await expect(delay.getByText("Describe the delay when the reason is Other.")).toBeVisible();
    await expect(delay.getByRole("textbox", { name: /Note/ })).toBeFocused();
    await delay
      .getByRole("textbox", { name: /Note/ })
      .fill("Feeder vessel rolled over at Colombo.");
    await delay.getByRole("button", { name: "Report Delay" }).click();
    await expect(s.getByTestId("event-form-log")).toHaveText(
      "Delay reported: other, new ETA 2026-12-16",
    );
    await expectNoAxeViolations(page, "#ds-event-form");
  });
});

test.describe("@WF-126 @T4-14 document list", () => {
  test("@WF-126 @T4-14 versions behind a disclosure, named downloads, zip; writer adds a version", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-documents");
    const list = s.getByRole("list", { name: "Documents for ORD-24018" });
    await expect(list.locator(":scope > li")).toHaveCount(3);
    await expect(s.getByRole("link", { name: "Download All (.zip)" })).toBeVisible();
    await expect(
      list.getByRole("link", { name: "Download Bill of lading v2, BL-MSKU7731902.pdf" }),
    ).toHaveAttribute("download", "BL-MSKU7731902.pdf");
    const more = list.getByRole("button", { name: "Earlier versions (1)" });
    await expect(more).toHaveAttribute("aria-expanded", "false");
    await expect(list.getByRole("link", { name: /Bill of lading v1/ })).toBeHidden();
    await more.click();
    await expect(more).toHaveAttribute("aria-expanded", "true");
    await expect(
      list.getByRole("link", { name: "Download Bill of lading v1, BL-draft-MSKU7731902.pdf" }),
    ).toBeVisible();
    await expect(list).toContainText("Phytosanitary certificate");
    await expect(list).toContainText("Shipment SHP-7731");

    await setState(page, "#ds-documents", "Documents", "Supplier writer");
    await expect(s.getByRole("link", { name: "Download All (.zip)" })).toHaveCount(0);
    const form = s.getByRole("form", { name: "Add a document" });
    await expect(form).toContainText("20 MB");
    await form.getByRole("button", { name: "Add Document" }).click();
    await expect(form.getByText("Choose the document type.")).toBeVisible();
    await pick(page, form, "Document type", "Other document");
    await form.getByRole("button", { name: "Add Document" }).click();
    await expect(form.getByRole("textbox", { name: /Document name/ })).toBeFocused();
    await form.getByRole("textbox", { name: /Document name/ }).fill("Phytosanitary certificate");
    await form.getByRole("button", { name: "Add Document" }).click();
    await expect(form.getByText("Choose a PDF file to upload.")).toBeVisible();
    await form.locator('input[type="file"]').setInputFiles(pdf("phyto-24018-v2.pdf"));
    await expect(form.getByText("phyto-24018-v2.pdf uploaded.")).toBeAttached();
    await form.getByRole("button", { name: "Add Document" }).click();
    await expect(
      form.getByRole("status").filter({ hasText: "Phytosanitary certificate added." }),
    ).toBeAttached();
    await expect(list.locator(":scope > li").first()).toContainText("Phytosanitary certificate");
    await expect(list.locator(":scope > li").first()).toContainText("v2");
    await expect(s.getByTestId("documents-log")).toHaveText(
      "Added other (Phytosanitary certificate): phyto-24018-v2.pdf",
    );
    await expectNoAxeViolations(page, "#ds-documents");
  });
});

test.describe("@WF-126 @T4-14 exception chips and KPI tiles", () => {
  test("@WF-126 @T4-14 chips are words; tiles are links with value and delta in text", async ({
    page,
  }) => {
    await page.goto(URL);
    const chips = page.getByRole("list", { name: "Exception signals" });
    for (const l of ["Delayed", "Missing Tracking", "Exception", "Disputed", "On Hold", "Flagged"])
      await expect(chips.getByText(l, { exact: true }).first()).toBeVisible();

    const s = page.locator("#ds-kpi");
    const grid = s.getByRole("list", { name: "Your activity" });
    await expect(grid.getByRole("listitem")).toHaveCount(5);
    const quotes = grid.getByRole("link", { name: /Quotations received/ });
    await expect(quotes).toHaveAttribute("href", "#quotations");
    await expect(quotes).toContainText("7");
    await expect(quotes).toContainText("Up: 3 new this week");
    // 2 per row on mobile (container query), more on wider widths
    const tops = await grid
      .getByRole("listitem")
      .evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
    const firstRow = tops.filter((t) => t === tops[0]).length;
    expect(firstRow).toBe(isMobile(page) ? 2 : firstRow);
    expect(firstRow).toBeGreaterThanOrEqual(2);

    await setState(page, "#ds-kpi", "KPI", "One failed");
    await expect(grid.getByText("Couldn't load. Refresh to try again.")).toBeVisible();
    await expect(grid.getByRole("link", { name: /Active orders/ })).toHaveCount(0);
    await expect(grid.getByRole("link")).toHaveCount(4);
    await expectNoHorizontalOverflow(page);
  });
});
