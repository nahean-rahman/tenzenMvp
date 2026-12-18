import { expect, test } from "@playwright/test";
import { SG, expectNoAxeViolations } from "./helpers";

const PAGE = `${SG}/components`;

test.describe("@WF-118 universal confirm modal", () => {
  test("@WF-118 opens with the object named, focuses the safe action, closes on Esc and returns focus", async ({
    page,
  }) => {
    await page.goto(PAGE);
    const trigger = page.getByRole("button", { name: "Reject order ORD-24031" });
    await trigger.click();
    const dlg = page.getByRole("alertdialog", { name: "Reject order ORD-24031?" });
    await expect(dlg).toBeVisible();
    await expect(dlg).toContainText("This can't be undone.");
    await expect(dlg.getByRole("button", { name: "Keep Order" })).toBeFocused();
    await expect(dlg.getByRole("button", { name: "Reject Order" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dlg).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test("@WF-118 confirm runs the action, shows a toast and closes", async ({ page }) => {
    await page.goto(PAGE);
    await page.getByRole("button", { name: "Accept order ORD-24031" }).click();
    const dlg = page.getByRole("alertdialog", { name: "Accept order ORD-24031?" });
    await dlg.getByRole("button", { name: "Accept Order" }).click();
    await expect(dlg).toBeHidden();
    await expect(
      page.getByRole("region", { name: "Notifications" }).getByText("Order ORD-24031 accepted."),
    ).toBeVisible();
  });

  test("@WF-118 typed confirmation keeps the destructive action disabled until the id matches", async ({
    page,
  }) => {
    await page.goto(PAGE);
    await page.getByRole("button", { name: "Delete draft PRD-4463" }).click();
    const dlg = page.getByRole("alertdialog", { name: "Delete draft PRD-4463?" });
    const del = dlg.getByRole("button", { name: "Delete Draft" });
    await expect(del).toHaveAttribute("aria-disabled", "true");
    const input = dlg.getByLabel("Type PRD-4463 to confirm");
    await expect(input).toBeFocused();
    await input.fill("PRD-446");
    await expect(del).toHaveAttribute("aria-disabled", "true");
    await input.fill("PRD-4463");
    await expect(del).not.toHaveAttribute("aria-disabled", "true");
    await del.click();
    await expect(dlg).toBeHidden();
  });

  test("@WF-118 traps focus inside the dialog", async ({ page }) => {
    await page.goto(PAGE);
    await page.getByRole("button", { name: "Reject order ORD-24031" }).click();
    const dlg = page.getByRole("alertdialog");
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press("Tab");
      expect(await dlg.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    }
  });

  test("@WF-118 has no axe violations while open", async ({ page }) => {
    await page.goto(PAGE);
    await page.getByRole("button", { name: "Delete draft PRD-4463" }).click();
    await expect(page.getByRole("alertdialog")).toBeVisible();
    await expectNoAxeViolations(page);
  });
});

test.describe("@WF-119 unsaved changes warning", () => {
  test("@WF-119 intercepts leaving a dirty form; Keep Editing and Esc stay on the page", async ({
    page,
  }) => {
    await page.goto(PAGE);
    const form = page.locator("#wf-119");
    await form.getByLabel(/RFQ title/).fill("5,000 jute tote bags");
    await form.getByLabel("Quantity").fill("5000");
    await form.getByRole("link", { name: "Leave to Tokens page" }).click();
    const dlg = page.getByRole("alertdialog", { name: "Discard unsaved changes?" });
    await expect(dlg).toBeVisible();
    await expect(dlg).toContainText("You changed 2 fields on “Create RFQ”.");
    await expect(dlg.getByRole("button", { name: "Keep Editing" })).toBeFocused();
    await dlg.getByRole("button", { name: "Keep Editing" }).click();
    await expect(dlg).toBeHidden();
    expect(new URL(page.url()).pathname).toBe(`${SG}/components`);
    await expect(form.getByLabel(/RFQ title/)).toHaveValue("5,000 jute tote bags");

    await form.getByRole("link", { name: "Leave to Tokens page" }).click();
    await expect(dlg).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dlg).toBeHidden();
    expect(new URL(page.url()).pathname).toBe(`${SG}/components`);
  });

  test("@WF-119 Discard Changes leaves the page", async ({ page }) => {
    await page.goto(PAGE);
    await page
      .locator("#wf-119")
      .getByLabel(/RFQ title/)
      .fill("Draft");
    await page.locator("#wf-119").getByRole("link", { name: "Leave to Tokens page" }).click();
    await page.getByRole("button", { name: "Discard Changes" }).click();
    await page.waitForURL(`**${SG}`);
    await expect(
      page.getByRole("heading", { level: 1, name: "Design Tokens and Style Guide" }),
    ).toBeVisible();
  });

  test("@WF-119 Save as Draft saves, clears the dirty state and toasts", async ({ page }) => {
    await page.goto(PAGE);
    const form = page.locator("#wf-119");
    await form.getByLabel(/RFQ title/).fill("Draft");
    await form.getByRole("link", { name: "Leave to Tokens page" }).click();
    await page.getByRole("button", { name: "Save as Draft" }).click();
    await expect(page.getByRole("alertdialog")).toBeHidden();
    await expect(
      page.getByRole("region", { name: "Notifications" }).getByText("Draft saved."),
    ).toBeVisible();
    await expect(form.getByLabel(/RFQ title/)).toHaveValue("");
    // Form is clean again: the link navigates without a prompt.
    await form.getByRole("link", { name: "Leave to Tokens page" }).click();
    await page.waitForURL(`**${SG}`);
  });

  test("@WF-119 a clean form never prompts", async ({ page }) => {
    await page.goto(PAGE);
    await page.locator("#wf-119").getByRole("link", { name: "Leave to Tokens page" }).click();
    await page.waitForURL(`**${SG}`);
  });

  test("@WF-119 has no axe violations while open", async ({ page }) => {
    await page.goto(PAGE);
    await page
      .locator("#wf-119")
      .getByLabel(/RFQ title/)
      .fill("x");
    await page.locator("#wf-119").getByRole("link", { name: "Leave to Tokens page" }).click();
    await expect(page.getByRole("alertdialog")).toBeVisible();
    await expectNoAxeViolations(page);
  });
});

test.describe("@WF-121 right-side drawer", () => {
  test("@WF-121 opens from the right, traps focus, closes on Esc and returns focus", async ({
    page,
  }) => {
    await page.goto(PAGE);
    const trigger = page.getByRole("button", { name: "Quick reply to INQ-31220" });
    await trigger.click();
    const dlg = page.getByRole("dialog", { name: "Quick Reply" });
    await expect(dlg).toBeVisible();
    await expect(dlg).toContainText("Hamburg Home GmbH");
    await expect(dlg).toContainText("5,000 Pieces");
    const vw = page.viewportSize()!.width;
    // flush with the right edge once the slide-in animation has finished
    await expect
      .poll(async () => Math.round((await dlg.boundingBox())!.x + (await dlg.boundingBox())!.width))
      .toBe(vw);
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press("Tab");
      expect(await dlg.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(dlg).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test("@WF-121 Send Quote closes the drawer and confirms with a toast", async ({ page }) => {
    await page.goto(PAGE);
    await page.getByRole("button", { name: "Quick reply to INQ-31220" }).click();
    await page.getByRole("button", { name: "Send Quote" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(
      page
        .getByRole("region", { name: "Notifications" })
        .getByText("Quotation sent to Hamburg Home GmbH."),
    ).toBeVisible();
  });

  test("@WF-121 close button works and has no axe violations while open", async ({ page }) => {
    await page.goto(PAGE);
    await page.getByRole("button", { name: "Quick reply to INQ-31220" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expectNoAxeViolations(page);
    await page.getByRole("button", { name: "Close drawer" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
  });

  test("@WF-121 the footer actions clear the iPhone home indicator on phones (mobile audit S2)", async ({ page }) => {
    await page.goto(PAGE);
    await page.getByRole("button", { name: "Quick reply to INQ-31220" }).click();
    const dlg = page.getByRole("dialog", { name: "Quick Reply" });
    const footer = dlg.getByRole("button", { name: "Send Quote" }).locator("xpath=..");
    // env(safe-area-inset-bottom) is 0 in an emulated browser, so the padding is 16 px either way; the class proves the
    // safe-area term is applied below md (and replaced by the plain 16 px at md and up).
    expect(await footer.evaluate((el) => el.className)).toContain("pb-[calc(1rem+env(safe-area-inset-bottom))]");
    expect(await footer.evaluate((el) => getComputedStyle(el).paddingBottom)).toBe("16px");
    const box = (await footer.boundingBox())!;
    expect(Math.round(box.y + box.height)).toBeLessThanOrEqual(page.viewportSize()!.height);
  });
});

test.describe("@WF-118 select inside a dialog", () => {
  test("@WF-118 the Select menu opens above the dialog overlay and an option can be chosen with the mouse", async ({
    page,
  }) => {
    await page.goto(PAGE);
    await page.getByRole("button", { name: "Change incoterm for QT-1040" }).click();
    const dlg = page.getByRole("dialog", { name: "Change incoterm for QT-1040" });
    await expect(dlg).toBeVisible();
    await dlg.getByRole("combobox").click();
    const option = page.getByRole("option", { name: "CIF Cost, Insurance and Freight" });
    await expect(option).toBeVisible();
    // The topmost element at the option's centre is the option itself, not the overlay or the dialog panel.
    const onTop = await option.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!hit && el.contains(hit);
    });
    expect(onTop).toBe(true);
    await option.click();
    await expect(dlg.getByRole("combobox")).toHaveText(/CIF Cost, Insurance and Freight/);
    await expect(dlg).toBeVisible();
    await dlg.getByRole("button", { name: "Save Incoterm" }).click();
    await expect(dlg).toBeHidden();
    await expect(page.getByRole("region", { name: "Notifications" }).getByText("Incoterm set to CIF.")).toBeVisible();
  });
});
