import { expect, test, type Page } from "@playwright/test";
import { SG, expectNoAxeViolations, expectNoHorizontalOverflow, isMobile } from "./helpers";

// M3 components B (T3-21) on the WF-126 component showcase: /__styleguide/messaging. Screens (WF-017, WF-019,
// WF-044…046, WF-067) carry their own @WF tags in their journeys; these tests cover the shared components.
const URL = `${SG}/messaging`;

async function setState(page: Page, section: string, name: string, state: string) {
  await page
    .locator(section)
    .getByRole("radiogroup", { name: `${name} demo state` })
    .getByRole("radio", { name: state, exact: true })
    .click();
}

test.describe("@WF-126 @T3-21 messaging page", () => {
  test("@WF-126 @T3-21 page has no axe violations and no horizontal overflow", async ({ page }) => {
    await page.goto(URL);
    await expect(
      page.getByRole("heading", { level: 1, name: "Messaging & Trade Components" }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });

  test("@WF-126 @T3-21 other states stay accessible: buyer view, closed, loading, errors, empties", async ({
    page,
  }) => {
    await page.goto(URL);
    await setState(page, "#ds-thread", "Thread", "Buyer view");
    await setState(page, "#ds-inbox", "Inbox", "Buyer");
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
    for (const s of ["Closed", "Loading", "Empty", "Error"]) {
      await setState(page, "#ds-thread", "Thread", s);
      await expectNoAxeViolations(page, "#ds-thread");
    }
    for (const s of ["Loading", "Empty", "Error"]) {
      await setState(page, "#ds-inbox", "Inbox", s);
      await expectNoAxeViolations(page, "#ds-inbox");
    }
    await setState(page, "#ds-rfq-card", "RFQ cards", "Loading");
    await expectNoAxeViolations(page, "#ds-rfq-card");
  });
});

test.describe("@WF-126 @T3-21 message thread and composer", () => {
  test("@WF-126 @T3-21 internal notes, read state, unread divider and attachments", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-thread");
    const thread = s.getByRole("region", { name: "Conversation with Hamburg Home GmbH, messages" });
    const note = thread.getByRole("article", { name: /^Internal note from You/ });
    await expect(note).toContainText("Internal note — only your team can see this");
    // visibly distinct: dashed caution frame, not the plain message surface
    const style = await note.evaluate((el) => getComputedStyle(el).borderStyle);
    expect(style).toBe("dashed");
    await expect(thread.locator('[data-read-state="read"]')).toHaveText(/Read/);
    await expect(thread.getByText("New messages")).toBeVisible();
    await expect(thread.getByRole("link", { name: /rupsha-print-guide\.pdf/ })).toHaveAttribute(
      "download",
      "rupsha-print-guide.pdf",
    );
    // Buyer view never shows notes.
    await setState(page, "#ds-thread", "Thread", "Buyer view");
    await expect(
      s.getByTestId("message-log").getByText("Internal note — only your team can see this"),
    ).toHaveCount(0);
    await expect(s.getByRole("radiogroup", { name: "Message type" })).toHaveCount(0);
    await expect(s.getByRole("textbox", { name: "Reply to Rupsha Jute Mills" })).toBeVisible();
  });

  test("@WF-126 @T3-21 composer: empty error, attachments via the upload zone, send announces, note mode", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-thread");
    const box = s.getByRole("textbox", { name: "Reply to Hamburg Home GmbH" });
    await s.getByRole("button", { name: "Send Reply" }).click();
    await expect(s.getByRole("alert")).toHaveText("Write a message before sending.");
    await expect(box).toBeFocused();
    await box.fill("10,000 pieces with 2-colour print is $1.52 per piece.");
    await expect(s.getByRole("alert")).toHaveCount(0);

    const attach = s.getByRole("button", { name: "Attach Files" });
    await expect(attach).toHaveAttribute("aria-expanded", "false");
    await attach.click();
    await expect(s.getByRole("button", { name: "Hide Attachments" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await s.locator('input[type="file"]').setInputFiles({
      name: "price-sheet.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4 demo"),
    });
    await expect(s.getByRole("button", { name: "Hide Attachments (1)" })).toBeVisible();

    await box.press("Control+Enter");
    await expect(s.getByTestId("thread-log")).toHaveText(
      "Reply sent: 1 attachment(s), internal=false",
    );
    await expect(s.getByRole("status").filter({ hasText: "Message sent." })).toBeAttached();
    await expect(box).toHaveValue("");
    const sent = s.getByRole("article", { name: /^Message from You/ }).last();
    await expect(sent).toContainText("$1.52 per piece");
    await expect(sent.getByRole("link", { name: /price-sheet\.pdf/ })).toBeVisible();
    await expect(sent.locator('[data-read-state="sent"]')).toHaveText("Sent");

    // Internal note mode: label, frame and button change.
    await s
      .getByRole("radiogroup", { name: "Message type" })
      .getByRole("radio", { name: "Internal Note" })
      .click();
    const noteBox = s.getByRole("textbox", { name: "Internal note — only your team can see this" });
    await noteBox.fill("Quoted 2-colour price; confirm ink with production.");
    await s.getByRole("button", { name: "Add Internal Note" }).click();
    await expect(s.getByTestId("thread-log")).toHaveText(
      "Internal note sent: 0 attachment(s), internal=true",
    );
    await expect(s.getByRole("article", { name: /^Internal note from You/ }).last()).toContainText(
      "confirm ink with production",
    );
  });

  test("@WF-126 @T3-21 a failed send keeps the text and shows an alert; closed shows the reason", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-thread");
    await s.getByRole("switch", { name: "Fail the next send" }).click();
    const box = s.getByRole("textbox", { name: "Reply to Hamburg Home GmbH" });
    await box.fill("Hello again");
    await s.getByRole("button", { name: "Send Reply" }).click();
    await expect(s.getByRole("alert")).toContainText("wasn't sent");
    await expect(box).toHaveValue("Hello again");
    await setState(page, "#ds-thread", "Thread", "Closed");
    await expect(s.getByRole("note")).toHaveText(/This inquiry is closed/);
    await expect(s.getByRole("textbox")).toHaveCount(0);
  });
});

test.describe("@WF-126 @T3-21 inbox list", () => {
  test("@WF-126 @T3-21 rows: unread, 24 h reply indicator, statuses, selection", async ({
    page,
  }) => {
    await page.goto(URL);
    const list = page.locator("#ds-inbox").getByRole("list", { name: "Inquiries" });
    const rows = list.getByRole("link");
    await expect(rows).toHaveCount(5);
    await expect(rows.nth(0)).toHaveAttribute("aria-current", "true");
    await expect(rows.nth(0)).toContainText("2 unread");
    // BR-INQ-11 at 30 Nov 12:00 UTC: due, soon (<4 h), overdue; replied rows have no chip.
    await expect(rows.nth(0).locator("[data-reply-due]")).toHaveText("Reply within 16 h");
    await expect(rows.nth(1).locator("[data-reply-due]")).toHaveText("Reply within 3 h");
    await expect(rows.nth(1).locator("[data-reply-due]")).toHaveAttribute("data-reply-due", "soon");
    await expect(rows.nth(2).locator("[data-reply-due]")).toHaveText("Reply overdue");
    await expect(rows.nth(3).locator("[data-reply-due]")).toHaveCount(0);
    await expect(rows.nth(4)).toContainText("Converted to RFQ");
    await expect(rows.nth(3)).toContainText("You: Print guide attached.");

    await rows.nth(2).focus();
    await page.keyboard.press("Enter");
    await expect(rows.nth(2)).toHaveAttribute("aria-current", "true");
    await expect(rows.nth(0)).not.toHaveAttribute("aria-current", "true");
    await expect(rows.nth(2)).toBeFocused();

    await setState(page, "#ds-inbox", "Inbox", "Buyer");
    await expect(list.getByRole("link").first()).toContainText("Verified Exporter");
    await expect(list.locator("[data-reply-due]")).toHaveCount(0);
    await expect(list).toContainText("Converted to Order");
  });

  test("@WF-126 @T3-21 loading, empty and error states", async ({ page }) => {
    await page.goto(URL);
    const s = page.locator("#ds-inbox");
    await setState(page, "#ds-inbox", "Inbox", "Loading");
    await expect(s.getByRole("status").filter({ hasText: "Loading inquiries" })).toBeAttached();
    await setState(page, "#ds-inbox", "Inbox", "Empty");
    await expect(s.getByRole("heading", { name: "No inquiries yet" })).toBeVisible();
    await setState(page, "#ds-inbox", "Inbox", "Error");
    await expect(s.getByRole("alert")).toContainText("Inquiries didn't load");
    await s.getByRole("button", { name: "Try Again" }).click();
    await expect(s.getByRole("list", { name: "Inquiries" })).toBeVisible();
  });
});

test.describe("@WF-126 @T3-21 RFQ opportunity card", () => {
  test("@WF-126 @T3-21 quote lock with reason (BR-VER-13), buyer summary without name (BR-RFQ-13)", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-rfq-card");
    const open = s.getByRole("article", { name: "Jute Floor Rug 120×180" });
    await expect(open.getByRole("link", { name: "Quote Now on RFQ-8841" })).toBeVisible();
    await expect(open).toContainText("Buyer: Italy · Retailer · Member since 2019");
    await expect(open).toContainText("3 quotes so far");

    const locked = s.getByRole("article", { name: "Jute Gift Pouch 15×20" });
    const btn = locked.getByRole("button", { name: "Quote Now" });
    await expect(btn).toHaveAttribute("aria-disabled", "true");
    await expect(btn).toHaveAccessibleDescription(/Get verified to quote/);
    await expect(locked.getByRole("note")).toContainText("Get verified to quote");
    await expect(locked.getByRole("link", { name: "Go to Verification" })).toBeVisible();
    await btn.focus();
    await expect(btn).toBeFocused();

    const exporters = s.getByRole("article", { name: "Corrugated Carton 5-Ply" });
    await expect(exporters).toContainText("Verified Exporters only");
    await expect(exporters).toContainText("Invited");
    await expect(exporters.getByRole("note")).toContainText("Verified Exporters only");

    const quoted = s.getByRole("article", { name: "Organic Cotton Tote Bag" });
    await expect(quoted).toContainText("Quoted · QT-55102 v2");
    await expect(quoted.getByRole("link", { name: "View Quotation" })).toHaveAttribute(
      "href",
      "#QT-55102",
    );

    // No buyer company name anywhere on the cards (fixtures carry none; the type has no field for it).
    await expect(s).not.toContainText("GmbH");
  });

  test("@WF-126 @T3-21 save toggle and not interested with undo", async ({ page }) => {
    await page.goto(URL);
    const s = page.locator("#ds-rfq-card");
    const save = s.getByRole("button", { name: "Save Jute Floor Rug 120×180 (RFQ-8841)" });
    await expect(save).toHaveAttribute("aria-pressed", "false");
    await save.click();
    await expect(save).toHaveAttribute("aria-pressed", "true");
    await expect(s.getByTestId("rfq-card-log")).toHaveText("Saved RFQ-8841");
    await s
      .getByRole("article", { name: "Jute Floor Rug 120×180" })
      .getByRole("button", { name: "Not Interested" })
      .click();
    await expect(s).toContainText("is hidden as not interested");
    await s.getByRole("button", { name: "Undo" }).click();
    await expect(s.getByRole("article", { name: "Jute Floor Rug 120×180" })).toBeVisible();
  });
});

test.describe("@WF-126 @T3-21 reason dialog", () => {
  test("@WF-126 @T3-21 reject requires a reason: blur error, clears on fix, focus trap and restore", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-reason");
    const trigger = s.getByRole("button", { name: "Reject quotation", exact: true });
    await trigger.click();
    const dialog = page.getByRole("alertdialog", { name: "Reject quotation QT-55108?" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAccessibleDescription(/can no longer be accepted/);
    const reason = dialog.getByRole("textbox", { name: /Reason/ });
    await expect(reason).toBeFocused();
    await dialog.getByRole("button", { name: "Reject Quotation" }).click();
    await expect(dialog.getByText("Add a reason to continue.")).toBeVisible();
    await expect(reason).toHaveAttribute("aria-invalid", "true");
    await expect(reason).toBeFocused();
    await reason.fill("Price is above our target.");
    await expect(dialog.getByText("Add a reason to continue.")).toHaveCount(0);
    // focus stays inside the dialog
    for (let i = 0; i < 6; i++) await page.keyboard.press("Tab");
    expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    await expectNoAxeViolations(page);
    await dialog.getByRole("button", { name: "Reject Quotation" }).click();
    await expect(dialog).toBeHidden();
    await expect(s.getByTestId("reason-log")).toHaveText(
      'Reject quotation: {"reason":"Price is above our target."}',
    );
    await expect(trigger).toBeFocused();
  });

  test("@WF-126 @T3-21 accept / close / cancel / withdraw / remove follow the contract", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-reason");
    const log = s.getByTestId("reason-log");

    await s.getByRole("button", { name: "Accept quotation", exact: true }).click();
    let d = page.getByRole("alertdialog", { name: "Accept quotation QT-55102?" });
    await expect(d).toContainText("Ananta Apparels");
    await expect(d.getByRole("textbox")).toHaveCount(0);
    await d.getByRole("button", { name: "Accept Quotation" }).click();
    await expect(log).toHaveText("Accept quotation: {}");

    await s.getByRole("button", { name: "Close RFQ", exact: true }).click();
    d = page.getByRole("alertdialog", { name: "Close RFQ RFQ-8821 (Organic Cotton Tote Bag)?" });
    await expect(d.getByRole("button", { name: "Go Back" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(d).toBeHidden();

    await s.getByRole("button", { name: "Cancel RFQ", exact: true }).click();
    d = page.getByRole("alertdialog", { name: "Cancel RFQ RFQ-8841?" });
    await expect(d.getByText("(optional)")).toBeVisible();
    await d.getByRole("button", { name: "Cancel RFQ" }).click();
    await expect(log).toHaveText("Cancel RFQ: {}");

    await s.getByRole("button", { name: "Withdraw quotation" }).click();
    d = page.getByRole("alertdialog", { name: "Withdraw quotation QT-55115?" });
    await d.getByRole("textbox", { name: /Reason/ }).fill("ab");
    await d.getByRole("textbox", { name: /Reason/ }).blur();
    await expect(d.getByText("Add a few more words: at least 3 characters.")).toBeVisible();
    await d.getByRole("textbox", { name: /Reason/ }).fill("Raw material cost changed.");
    await d.getByRole("button", { name: "Withdraw Quotation" }).click();
    await expect(log).toHaveText('Withdraw quotation: {"reason":"Raw material cost changed."}');

    await s.getByRole("button", { name: "Remove RFQ (admin)" }).click();
    d = page.getByRole("alertdialog", { name: "Remove RFQ RFQ-8853?" });
    await expect(d).toHaveAccessibleDescription(/policy violation/);
    await d.getByRole("button", { name: "Remove RFQ" }).click();
    await expect(d.getByText("Add a reason to continue.")).toBeVisible();
    await page.keyboard.press("Escape");

    await s.getByRole("button", { name: "Close inquiry" }).click();
    d = page.getByRole("alertdialog", { name: "Close inquiry INQ-31220?" });
    await d.getByRole("button", { name: "Close Inquiry" }).click();
    await expect(log).toHaveText("Close inquiry: {}");
  });

  test("@WF-126 @T3-21 reason codes (flag on) and a failed action keeps the dialog open", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-reason");
    await s.getByRole("switch", { name: "Fail the next action" }).click();
    await s.getByRole("button", { name: "Reject quotation (reason codes flag on)" }).click();
    const d = page.getByRole("alertdialog", { name: "Reject quotation QT-55111?" });
    await d.getByRole("button", { name: "Reject Quotation" }).click();
    await expect(d.getByText("Choose a reason.")).toBeVisible();
    await d.getByRole("combobox", { name: "Reason" }).click();
    await page.getByRole("option", { name: "Lead time too long" }).click();
    await expect(d.getByText("Choose a reason.")).toHaveCount(0);
    await d.getByRole("button", { name: "Reject Quotation" }).click();
    await expect(d.getByRole("alert")).toContainText("Someone changed this record");
    await expect(d).toBeVisible();
    await d.getByRole("button", { name: "Reject Quotation" }).click();
    await expect(d).toBeHidden();
    await expect(s.getByTestId("reason-log")).toHaveText(
      'Reject quotation (reason codes flag on): {"reasonCode":"lead_time_too_long"}',
    );
  });

  test("@WF-126 @T3-21 bottom sheet on mobile, centred dialog on desktop", async ({ page }) => {
    await page.goto(URL);
    await page.locator("#ds-reason").getByRole("button", { name: "Withdraw quotation" }).click();
    const d = page.getByRole("alertdialog");
    await expect(d).toBeVisible();
    // measure the settled sheet, not the enter animation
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

test.describe("@WF-126 @T3-21 trade status badges", () => {
  test("@WF-126 @T3-21 every inquiry, RFQ and quotation status with exact labels", async ({
    page,
  }) => {
    await page.goto(URL);
    const inquiry = page.getByRole("list", { name: "Inquiry statuses" }).getByRole("listitem");
    await expect(inquiry).toHaveText([
      "Sent",
      "Awaiting Supplier",
      "Replied",
      "Quoted",
      "Closed",
      "Converted to RFQ",
      "Converted to Order",
    ]);
    await expect(page.getByRole("list", { name: "RFQ statuses" }).getByRole("listitem")).toHaveText(
      [
        "Draft",
        "Published",
        "Quotes Received",
        "Shortlisted",
        "Awarded",
        "Closed",
        "Expired",
        "Cancelled",
        "Removed",
      ],
    );
    await expect(
      page.getByRole("list", { name: "Quotation statuses" }).getByRole("listitem"),
    ).toHaveText([
      "Draft",
      "Submitted",
      "Revision Requested",
      "Revised",
      "Accepted",
      "Rejected",
      "Not Selected",
      "Expired",
      "Withdrawn",
    ]);
  });
});
