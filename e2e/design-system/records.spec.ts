import { expect, test, type Page } from "@playwright/test";
import { SG, expectNoAxeViolations, expectNoHorizontalOverflow, isMobile } from "./helpers";

// M1 shared components (T1-06, T1-07) on the WF-126 component showcase: /__styleguide/records.
const URL = `${SG}/records`;

async function setState(page: Page, section: string, name: string, state: string) {
  await page
    .locator(section)
    .getByRole("radiogroup", { name: `${name} demo state` })
    .getByRole("radio", { name: state })
    .click();
}

test.describe("@WF-126 @T1-06 records components", () => {
  test("@WF-126 @T1-06 page has no axe violations and no horizontal overflow", async ({ page }) => {
    await page.goto(URL);
    await expect(
      page.getByRole("heading", { level: 1, name: "Records, Review and Editors" }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });

  test("@WF-126 @T1-06 status timeline is an ordered list with dated entries and states", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-timeline");
    const list = s.getByRole("list", { name: "Status history" });
    await expect(list.getByRole("listitem")).toHaveCount(4);
    await expect(list.locator("time").first()).toHaveText("3 Jan 2026");
    await expect(list.locator('li[aria-current="true"]')).toContainText("Current");
    await expect(list).toContainText("ERC copy is cropped. Please upload all pages.");
    await setState(page, "#ds-timeline", "Status timeline", "Loading");
    await expect(s.getByRole("status").filter({ hasText: "Loading status history" })).toBeVisible();
    await setState(page, "#ds-timeline", "Status timeline", "Empty");
    await expect(s.getByRole("heading", { name: "No history yet" })).toBeVisible();
    await setState(page, "#ds-timeline", "Status timeline", "Error");
    await expect(s.getByRole("alert")).toContainText("We couldn't load the history.");
    await s.getByRole("button", { name: "Try Again" }).click();
    await expect(list.getByRole("listitem")).toHaveCount(4);
  });

  test("@WF-126 @T1-06 conflict banner takes focus, shows changes and reloads", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-conflict");
    await s.getByLabel("Company display name").fill("My local edit");
    await s.getByRole("button", { name: "Save Changes" }).click();
    // A11Y-14: a focused, named region (focus announces it), no longer also role="alert".
    const banner = s.getByRole("region", { name: "Someone else changed this company profile" });
    await expect(banner).toContainText("Someone else changed this company profile");
    await expect(banner).toContainText("by Tanvir Hasan on 24 Nov 2026");
    await expect(banner).toBeFocused();
    await expectNoAxeViolations(page, "#ds-conflict");
    await banner.getByRole("button", { name: "View Changes" }).click();
    const dlg = page.getByRole("dialog", { name: "Changes since you started editing" });
    await expect(dlg.locator("del")).toContainText("My local edit");
    await expect(dlg.locator("ins")).toContainText("Rupali Jute Crafts Ltd");
    await dlg.getByRole("button", { name: "Close" }).first().click();
    await banner.getByRole("button", { name: "Reload Latest Version" }).click();
    await expect(banner).toHaveCount(0);
    await expect(s.getByLabel("Company display name")).toHaveValue("Rupali Jute Crafts Ltd");
  });

  test("@WF-126 @T1-06 document checklist replaces a document through the shared upload", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-checklist");
    const list = s.getByRole("list", { name: "Verification documents" });
    await expect(s).toContainText("3 of 4 required documents approved");
    const erc = list.locator('li[data-doc="erc"]');
    await expect(erc).toContainText("Rejected");
    await expect(erc).toContainText("Reviewer note: ERC copy is cropped.");
    const replace = erc.getByRole("button", {
      name: "Replace Export Registration Certificate (ERC)",
    });
    await expect(replace).toHaveAttribute("aria-expanded", "false");
    await replace.click();
    await expect(erc.getByRole("button", { name: /Hide Upload Export Registration/ })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await erc.locator('input[type="file"]').setInputFiles({
      name: "erc-all-pages.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.alloc(2048),
    });
    await expect(erc).toHaveAttribute("data-status", "pending_review");
    await expect(erc).toContainText("Pending Review");
    await expect(list.locator('li[data-doc="audit"]')).toContainText("Not Uploaded");
    await expectNoAxeViolations(page, "#ds-checklist");
    await setState(page, "#ds-checklist", "Document checklist", "Disabled");
    const upload = s.getByRole("button", { name: "Upload Factory audit report" });
    await expect(upload).toHaveAttribute("aria-disabled", "true");
  });

  test("@WF-126 @T1-06 field diff is labelled in text, not colour only", async ({ page }) => {
    await page.goto(URL);
    const s = page.locator("#ds-field-diff");
    await expect(s).toContainText("3 fields changed");
    await expect(s.locator("del").first()).toContainText("Current: Natural Jute Shopping Bag");
    await expect(s.locator("ins").first()).toContainText("Proposed: Natural Jute Tote Bag");
    await expect(s).toContainText("(No change)");
    await expect(s).toContainText("Not set");
    await expectNoAxeViolations(page, "#ds-field-diff");
  });
});

test.describe("@WF-126 @T1-07 editor components", () => {
  test("@WF-126 @T1-07 rich text formats with shortcuts and toolbar, and rejects unsafe links", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-rich-text");
    const editor = s.getByRole("textbox", { name: "Product description" });
    const out = s.getByTestId("rich-text-output");
    await editor.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.keyboard.press("ControlOrMeta+b");
    await page.keyboard.type("Bulk orders welcome");
    await expect(s.getByRole("button", { name: "Bold" })).toHaveAttribute("aria-pressed", "true");
    await expect(out).toContainText("<b>Bulk orders welcome</b>");
    await page.keyboard.press("ControlOrMeta+b");

    // Link: select the bold words, Ctrl+K, a javascript: URL is refused, a bare domain becomes https.
    await editor.evaluate((el) => {
      const b = Array.from(el.querySelectorAll("b")).find(
        (n) => n.textContent === "Bulk orders welcome",
      )!;
      const r = document.createRange();
      r.selectNodeContents(b);
      const sel = getSelection()!;
      sel.removeAllRanges();
      sel.addRange(r);
    });
    await page.keyboard.press("ControlOrMeta+k");
    const link = s.getByRole("dialog", { name: "Insert link" });
    const address = link.getByLabel("Link address");
    await expect(address).toBeFocused();
    await address.fill("javascript:alert(1)");
    await address.press("Enter");
    await expect(link.getByRole("alert")).toContainText("Enter a web address");
    await address.fill("example.com/wholesale");
    await address.press("Enter");
    await expect(link).toHaveCount(0);
    await expect(out).toContainText('href="https://example.com/wholesale"');
    await expect(out).not.toContainText("javascript:");

    // Toolbar: one tab stop, arrow keys move, list button applies a list.
    const bold = s.getByRole("button", { name: "Bold" });
    await bold.focus();
    await page.keyboard.press("ArrowRight");
    await expect(s.getByRole("button", { name: "Italic" })).toBeFocused();
    await page.keyboard.press("End");
    await expect(s.getByRole("button", { name: "Link" })).toBeFocused();
    await expect(
      s.getByRole("toolbar", { name: "Text formatting" }).locator('button[tabindex="0"]'),
    ).toHaveCount(1);
    await expectNoAxeViolations(page, "#ds-rich-text");
  });

  test("@WF-126 @T1-07 rich text pastes plain text only and has loading/disabled states", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-rich-text");
    const editor = s.getByRole("textbox", { name: "Product description" });
    await editor.click();
    await page.keyboard.press("ControlOrMeta+End");
    await editor.evaluate((el) => {
      const dt = new DataTransfer();
      dt.setData("text/html", '<img src=x onerror="alert(1)"><b>Styled</b>');
      dt.setData("text/plain", "Plain pasted words");
      el.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }),
      );
    });
    const out = s.getByTestId("rich-text-output");
    await expect(out).toContainText("Plain pasted words");
    await expect(out).not.toContainText("onerror");
    await expect(out).not.toContainText("<img");
    await setState(page, "#ds-rich-text", "Rich text editor", "Disabled");
    await expect(s.getByRole("textbox", { name: "Product description" })).toHaveAttribute(
      "contenteditable",
      "false",
    );
    await expect(s.getByRole("button", { name: "Bold" })).toBeDisabled();
    await setState(page, "#ds-rich-text", "Rich text editor", "Loading");
    await expect(s.getByRole("status").filter({ hasText: "Loading editor" })).toBeVisible();
  });

  test("@WF-126 @T1-07 media gallery reorders by keyboard, sets primary and removes with a named confirm", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-media");
    const cards = s.getByRole("list", { name: "Product images" }).getByRole("listitem");
    await expect(cards).toHaveCount(3);
    await expect(cards.first()).toContainText("jute-bag-front.jpg");

    const later = s.getByRole("button", { name: "Move jute-bag-front.jpg later" });
    await later.focus();
    await page.keyboard.press("Enter");
    await expect(cards.nth(1)).toContainText("jute-bag-front.jpg");
    await expect(
      s.getByRole("status").filter({ hasText: "Moved jute-bag-front.jpg to position 2 of 3." }),
    ).toBeAttached();
    await expect(s.getByRole("button", { name: "Move jute-bag-front.jpg later" })).toBeFocused();

    await s.getByRole("button", { name: "Set as Primary for jute-bag-side.jpg" }).click();
    await expect(cards.first()).toContainText("Primary");
    await expect(
      s.getByRole("button", { name: "Set as Primary for jute-bag-front.jpg" }),
    ).toBeVisible();

    // Alt text is required: blurring an empty field shows the error.
    const alt = cards.first().getByRole("textbox", { name: /Alt text for jute-bag-side.jpg/ });
    await alt.focus();
    await alt.blur();
    await expect(cards.first()).toContainText("Add alt text for this image.");
    await alt.fill("Jute tote bag, side view");
    await expect(cards.first().locator("img")).toHaveAttribute("alt", "Jute tote bag, side view");

    await s.getByRole("button", { name: "Remove jute-bag-detail.jpg" }).click();
    const dlg = page.getByRole("alertdialog", { name: "Remove jute-bag-detail.jpg?" });
    await expect(dlg.getByRole("button", { name: "Cancel" })).toBeFocused();
    await dlg.getByRole("button", { name: "Remove Image" }).click();
    await expect(dlg).toBeHidden();
    await expect(cards).toHaveCount(2);
    await expectNoAxeViolations(page, "#ds-media");
  });

  test("@WF-126 @T1-07 media gallery reorders by pointer drag", async ({ page }) => {
    await page.goto(URL);
    const s = page.locator("#ds-media");
    const cards = s.getByRole("list", { name: "Product images" }).getByRole("listitem");
    if (isMobile(page)) {
      // Below 768px the drag handle is hidden; the Move buttons (44px) are the touch and keyboard path.
      await expect(cards.nth(2).locator("[data-drag-handle]")).toBeHidden();
      await expect(
        s.getByRole("button", { name: "Move jute-bag-detail.jpg earlier" }),
      ).toBeVisible();
      return;
    }
    // Neighbours in the same row, so the drag never needs to scroll mid-gesture.
    await cards.nth(1).locator("[data-drag-handle]").dragTo(cards.nth(0));
    await expect(cards.first()).toContainText("jute-bag-side.jpg");
    await expect(cards.nth(1)).toContainText("jute-bag-front.jpg");
  });

  test("@WF-126 @T1-07 media gallery empty, loading, error and disabled states", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-media");
    await setState(page, "#ds-media", "Media gallery editor", "Empty");
    await expect(s.getByRole("heading", { name: "No images yet" })).toBeVisible();
    await setState(page, "#ds-media", "Media gallery editor", "Loading");
    await expect(s.getByRole("status").filter({ hasText: "Loading product images" })).toBeVisible();
    await setState(page, "#ds-media", "Media gallery editor", "Error");
    await expect(s.getByRole("alert")).toContainText("We couldn't load the images.");
    await setState(page, "#ds-media", "Media gallery editor", "Disabled");
    await expect(s.getByRole("button", { name: "Remove jute-bag-front.jpg" })).toBeDisabled();
  });

  test("@WF-126 @T1-07 category tree follows the ARIA tree keyboard model", async ({ page }) => {
    await page.goto(URL);
    const s = page.locator("#ds-tree");
    const tree = s.getByRole("tree", { name: "Category tree" });
    const jute = tree.getByRole("treeitem", { name: "Jute HS 53" });
    await expect(jute).toHaveAttribute("aria-expanded", "true");
    await expect(tree.locator('[role="treeitem"][tabindex="0"]')).toHaveCount(1);
    await jute.focus();
    await page.keyboard.press("ArrowDown");
    const bags = tree.getByRole("treeitem", { name: "Bags HS 6305.10" });
    await expect(bags).toBeFocused();
    await expect(bags).toHaveAttribute("aria-selected", "true");
    await expect(bags).toHaveAttribute("aria-level", "2");
    await page.keyboard.press("ArrowRight");
    await expect(bags).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("ArrowRight");
    await expect(tree.getByRole("treeitem", { name: "Tote bags" })).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(bags).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(bags).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("End");
    await expect(tree.getByRole("treeitem", { name: "Leather goods HS 42" })).toBeFocused();
    await page.keyboard.press("Home");
    await expect(jute).toBeFocused();
    await page.keyboard.press("a");
    await expect(tree.getByRole("treeitem", { name: "Apparel HS 61" })).toBeFocused();
    await expectNoAxeViolations(page, "#ds-tree");
  });

  test("@WF-126 @T1-07 category tree edits: move, rename, add child and archive", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-tree");
    const tree = s.getByRole("tree", { name: "Category tree" });
    const rugs = tree.getByRole("treeitem", { name: "Rugs and carpets HS 5702" });
    await rugs.click();
    await expect(s.getByRole("group", { name: "Actions for Rugs and carpets" })).toBeVisible();

    // Alt+ArrowUp moves within the parent and keeps focus on the moved node.
    await page.keyboard.press("Alt+ArrowUp");
    await expect(rugs).toHaveAttribute("aria-posinset", "1");
    await expect(rugs).toBeFocused();
    await expect(
      s.getByRole("status").filter({ hasText: "Rugs and carpets moved up." }),
    ).toBeAttached();

    // F2 renames.
    await page.keyboard.press("F2");
    const name = s.getByLabel("New name for Rugs and carpets");
    await expect(name).toBeFocused();
    await name.fill("Floor coverings");
    await name.press("Enter");
    const renamed = tree.getByRole("treeitem", { name: "Floor coverings HS 5702" });
    await expect(renamed).toBeFocused();

    // A failing save keeps the form open with the server message.
    const actions = s.getByRole("group", { name: "Actions for Floor coverings" });
    await actions.getByRole("button", { name: "Add Child" }).click();
    const child = s.getByLabel("New category under Floor coverings");
    await child.fill("fail test");
    await child.press("Enter");
    await expect(s.getByRole("alert")).toContainText("The server could not save this change.");
    await child.fill("Door mats");
    await child.press("Enter");
    await expect(renamed).toHaveAttribute("aria-expanded", "true");
    await expect(tree.getByRole("treeitem", { name: "Door mats" })).toBeVisible();

    // Archive asks for a named confirmation.
    await renamed.click();
    await actions.getByRole("button", { name: "Archive", exact: true }).click();
    const dlg = page.getByRole("alertdialog", { name: "Archive Floor coverings?" });
    await dlg.getByRole("button", { name: "Archive Category" }).click();
    await expect(dlg).toBeHidden();
    await expect(
      tree.getByRole("treeitem", { name: "Floor coverings HS 5702 Archived" }),
    ).toBeVisible();
    await expect(actions.getByRole("button", { name: "Archive", exact: true })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  test("@WF-126 @T1-07 category tree empty, loading, error and read-only states", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#ds-tree");
    await setState(page, "#ds-tree", "Category tree editor", "Empty");
    await expect(s.getByRole("heading", { name: "No categories yet" })).toBeVisible();
    await setState(page, "#ds-tree", "Category tree editor", "Loading");
    await expect(s.getByRole("status").filter({ hasText: "Loading category tree" })).toBeVisible();
    await setState(page, "#ds-tree", "Category tree editor", "Error");
    await expect(s.getByRole("alert")).toContainText("We couldn't load the categories.");
    await setState(page, "#ds-tree", "Category tree editor", "Disabled");
    await expect(s.getByRole("button", { name: "Add Top-level Category" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await s.getByRole("treeitem", { name: "Jute HS 53" }).focus();
    await page.keyboard.press("ArrowDown");
    await expect(s.getByRole("treeitem", { name: "Bags HS 6305.10" })).toBeFocused();
  });
});
