import { expect, test } from "@playwright/test";
import { REMOTE, NEEDS_FIXTURE_RESET } from "../remote";
import { BUYER_OWNER, SUPPLIER_OWNER, expectNoAxeViolations, hydrated, signIn } from "./helpers";

test.describe("@WF-114 notifications panel", () => {
  test("@WF-114 bell opens the panel with the caller's NTF-01 feed and no link to the unbuilt notification centre", async ({
    page,
  }) => {
    await signIn(page, BUYER_OWNER);
    const api = await page.request.get("/api/v1/notifications?limit=10");
    expect(api.status()).toBe(200);
    const feed = (await api.json()) as { items: { title: string }[]; unreadCount: number };

    await page.goto("/");
    await hydrated(page);
    const bell = page.getByTestId("notifications-open");
    if (feed.unreadCount > 0) {
      await expect(page.getByTestId("notifications-badge")).toHaveText(
        feed.unreadCount > 99 ? "99+" : String(feed.unreadCount),
      );
    } else {
      await expect(page.getByTestId("notifications-badge")).toHaveCount(0);
    }
    await bell.click();
    const panel = page.getByRole("dialog", { name: "Notifications" });
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId("notifications-loading")).toHaveCount(0);
    await expect(panel.getByTestId("notifications-error")).toHaveCount(0);
    if (feed.items.length === 0) {
      await expect(panel.getByTestId("notifications-empty").first()).toBeVisible();
    } else {
      const rows = panel.getByTestId("notifications-list").first().getByRole("listitem");
      await expect(rows).toHaveCount(feed.items.length);
      for (const n of feed.items) await expect(panel.getByText(n.title).first()).toBeVisible();
    }
    // The notification centre (/buyer/notifications) ships with M5. M5 D1 (T5-19): the M5 release switch ships on
    // (removed in T6-00), so the panel links "View all" to it (before T5-19 this asserted the link absent; the expected behaviour
    // changed by D1). e2e/shell/nav-no-404.spec.ts loads the target.
    await expect(panel.getByRole("link", { name: "View All Notifications" })).toHaveAttribute(
      "href",
      "/buyer/notifications",
    );
    await expectNoAxeViolations(page);
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(bell).toBeFocused();
  });

  test("@WF-114 Mark All as Read clears the unread badge (NTF-04) in the supplier portal", async ({
    page,
  }, info) => {
    test.skip(REMOTE, NEEDS_FIXTURE_RESET);
    // Mutates shared seed data, so it runs in one viewport project only.
    test.skip(info.project.name !== "chromium-1280", "Runs once (chromium-1280)");
    await signIn(page, SUPPLIER_OWNER);
    const count = async () =>
      (
        (await (
          await page.request.get("/api/v1/notifications/unread-count?workspace=supplier")
        ).json()) as { unreadCount: number }
      ).unreadCount;
    expect(await count()).toBeGreaterThan(0); // seed: SUP-1001 owner has an unread order update
    await page.goto("/supplier");
    await hydrated(page);
    await expect(page.getByTestId("notifications-badge")).toBeVisible();
    await page.getByTestId("notifications-open").click();
    const panel = page.getByRole("dialog", { name: "Notifications" });
    await panel.getByRole("button", { name: "Mark All as Read" }).click();
    await expect(page.getByText("All notifications marked as read")).toBeVisible();
    await expect(page.getByTestId("notifications-badge")).toHaveCount(0);
    expect(await count()).toBe(0);
    await panel.getByRole("tab", { name: "Unread" }).click();
    await expect(panel.getByText("You're all caught up")).toBeVisible();
  });

  test("@WF-114 shows the session-expired state when the session is gone", async ({
    page,
    context,
  }) => {
    await signIn(page, BUYER_OWNER);
    await page.goto("/");
    await hydrated(page);
    await context.clearCookies();
    await page.getByTestId("notifications-open").click();
    const panel = page.getByRole("dialog", { name: "Notifications" });
    await expect(panel.getByTestId("notifications-expired").first()).toBeVisible();
    await expect(panel.getByRole("link", { name: "Sign In Again" }).first()).toHaveAttribute(
      "href",
      /^\/auth\/sign-in\?next=/,
    );
  });
});
