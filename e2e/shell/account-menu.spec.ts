import { expect, test } from "@playwright/test";
import {
  BUYER_OWNER,
  SUPPLIER_OWNER,
  expectNoAxeViolations,
  getMe,
  hydrated,
  signIn,
} from "./helpers";

test.describe("@WF-115 account menu and workspace switcher", () => {
  test("@WF-115 lists exactly the caller's ME-01 workspaces and opens the chosen one", async ({
    page,
  }) => {
    await signIn(page, BUYER_OWNER);
    const me = await getMe(page);
    expect(me.workspaces.length).toBeGreaterThan(0);
    await page.goto("/");
    await hydrated(page);
    await page.getByTestId("account-menu-trigger").click();
    const menu = page.getByRole("menu");
    await expect(menu).toContainText(me.user.name);
    await expect(menu).toContainText(me.user.email);
    const options = page.getByTestId("workspace-option");
    await expect(options).toHaveCount(me.workspaces.length);
    for (const [i, w] of me.workspaces.entries()) {
      await expect(options.nth(i)).toHaveAttribute("data-workspace", w.key);
      await expect(options.nth(i)).toContainText(w.label);
      await expect(options.nth(i)).toContainText(w.roleLabel);
    }
    // D-13: staff consoles never appear for a buyer.
    await expect(menu.getByText(/Admin Console|Support Console/)).toHaveCount(0);
    await expectNoAxeViolations(page);

    const target = me.workspaces[0]!;
    await options.first().click();
    await expect(page).toHaveURL(new RegExp(`${target.homePath}$`));
    await expect(page.getByTestId("app-chip")).toBeVisible();
  });

  test("@WF-115 Sign Out ends the session", async ({ page }, info) => {
    // Viewport-independent and it signs in separately (rate-limited endpoint), so it runs once.
    test.skip(info.project.name !== "chromium-1280", "Runs once (chromium-1280)");
    await signIn(page, BUYER_OWNER, { fresh: true });
    await page.goto("/");
    await hydrated(page);
    await page.getByTestId("account-menu-trigger").click();
    await page.getByTestId("sign-out").click();
    await expect(page.getByTestId("account-menu-trigger")).toHaveCount(0);
    const me = await page.request.get("/api/v1/me");
    expect(me.status()).toBe(401);
  });

  test("@WF-115 workspace guard: visitors go to sign-in, the wrong role sees Permission Denied", async ({
    page,
  }) => {
    await page.goto("/buyer");
    await expect(page).toHaveURL(/\/auth\/sign-in\?next=%2Fbuyer$/);
    await page.goto("/supplier/products");
    await expect(page).toHaveURL(/\/auth\/sign-in\?next=%2Fsupplier%2Fproducts$/);

    await signIn(page, SUPPLIER_OWNER);
    for (const path of ["/buyer", "/admin", "/support"]) {
      await page.goto(path);
      const denied = page.getByTestId("permission-denied");
      await expect(denied).toBeVisible();
      await expect(denied.getByRole("heading", { name: "You don't have access" })).toBeVisible();
      await expect(page.getByTestId("portal-sidebar")).toHaveCount(0);
      await expect(denied.getByRole("link", { name: /^(Go to |Set Up a )/ })).toBeVisible();
    }
  });
});
