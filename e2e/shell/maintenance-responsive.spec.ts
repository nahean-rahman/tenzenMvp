// WF-124 at every viewport (QA). system-pages.spec.ts toggles the maintenance setting and therefore runs at 1280
// only; this check does not mutate anything, so it accepts whichever state the setting is in at that moment and
// asserts that state's content, layout and accessibility.
import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "./helpers";
import { isolateClient } from "../auth/helpers";

// Each test gets its own client IP: the M2 public pages (home, mega menu) use the public-read rate class, and
// parallel tests from one IP hit 429.
test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

test.describe("@WF-124 maintenance page responsive", () => {
  test("@WF-124 /maintenance renders its current state without horizontal scroll and with no axe violations", async ({
    page,
  }) => {
    const res = await page.goto("/maintenance");
    expect(res?.status()).toBe(200);
    const state = page.getByTestId("maintenance-state");
    await expect(state).toHaveAttribute("data-state", /^(on|off)$/);
    if ((await state.getAttribute("data-state")) === "off") {
      await expect(state).toHaveText("Tenzen.shop is running normally");
      await expect(page.getByRole("link", { name: "Go to Homepage" })).toHaveAttribute("href", "/");
    } else {
      await expect(state).toHaveText("Scheduled maintenance");
      await expect(page.getByRole("link", { name: "Check Again" })).toHaveAttribute(
        "href",
        "/maintenance",
      );
    }
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });
});
