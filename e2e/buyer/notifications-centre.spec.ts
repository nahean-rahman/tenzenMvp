// T5-23 QA: the buyer notification centre `/buyer/notifications` (03 §C, WF-114 as a page; F-NOT-01; NTF-01…04 with
// the `type` filter; M5 scope §9 D10), the buyer notification preferences for the M5 events (NPREF-01/02:
// payment.status, dispute.status, ticket.status) and the ORD-15 supplier filter of `/buyer/orders` (C5-3, perf N15).
// Notifications are written to the run's database for a fresh fictional buyer (the M5 services write the same rows);
// every count and read state is checked against the API and the database. 375 / 768 / 1280.
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { db, isolateClient } from "../auth/helpers";
import { signInOn } from "../journeys/m3-helpers";
import { NEEDS_DB, REMOTE } from "../remote";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "../shell/helpers";
import { buyerCompany, order, supplierCompany, token } from "../security/m5-fixtures";

const WIDTHS = ["chromium-375", "chromium-768", "chromium-1280"];

test.beforeEach(async ({ page }, info) => {
  test.skip(REMOTE, NEEDS_DB);
  test.skip(!WIDTHS.includes(info.project.name), "checks 375 / 768 / 1280");
  await isolateClient(page);
});

const typeFilter = (page: Page) =>
  page.getByRole("radiogroup", { name: "Filter notifications by type" });
const rowsOf = (page: Page) => page.getByTestId("notification-row");
async function loaded(page: Page) {
  await expect(page.getByTestId("notification-centre")).toBeVisible();
  await expect(page.getByTestId("notifications-loading")).toHaveCount(0, { timeout: 15_000 });
}

async function seed(userId: string, orderId: string) {
  const at = (minAgo: number) => new Date(Date.now() - minAgo * 60_000);
  const rows = [
    {
      type: "payment.cleared",
      title: `Payment cleared for ${orderId}`,
      link: `/buyer/orders/${orderId}`,
      createdAt: at(1),
      readAt: null,
    },
    {
      type: "dispute.opened",
      title: `Dispute opened on ${orderId}`,
      link: `/buyer/orders/${orderId}/dispute`,
      createdAt: at(2),
      readAt: null,
    },
    {
      type: "ticket.replied",
      title: "Support replied to your ticket",
      link: "/buyer/support",
      createdAt: at(3),
      readAt: null,
    },
    {
      type: "order.accepted",
      title: `Order ${orderId} accepted`,
      link: `/buyer/orders/${orderId}`,
      createdAt: at(4),
      readAt: at(3),
    },
  ];
  for (const r of rows)
    await db.notification.create({
      data: { id: randomUUID(), userId, body: "Fictional notice.", ...r },
    });
  return rows;
}

test.describe("@WF-114 @WF-055 buyer notification centre", () => {
  test("@WF-114 empty state, then the caller's notifications with the type filter, unread switch, mark one / all as read and the deep link", async ({
    page,
  }, info) => {
    test.setTimeout(150_000);
    const t = token();
    const b = await buyerCompany(t, ["owner"]);
    const s = await supplierCompany(t);
    const o = await order(b, s, "delivered");
    await signInOn(page, b.owner.email);

    await page.goto("/buyer/notifications");
    await expect(page).toHaveTitle("Notifications | Tenzen.shop");
    await loaded(page);
    await expect(page.getByTestId("notifications-empty")).toContainText("No notifications yet");
    await expect(page.getByTestId("notifications-mark-all")).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await expect(page.getByTestId("notifications-settings-link")).toHaveAttribute(
      "href",
      "/buyer/settings/notifications",
    );

    await seed(b.owner.id, o.publicId);
    // Someone else's notification never shows (NTF ownership).
    const other = await buyerCompany(token(), ["owner"]);
    await db.notification.create({
      data: {
        id: randomUUID(),
        userId: other.owner.id,
        type: "payment.cleared",
        title: "Not yours (fictional)",
        link: "/buyer/orders",
      },
    });

    await page.reload();
    await loaded(page);
    await expect(rowsOf(page)).toHaveCount(4);
    await expect(page.getByText("Not yours (fictional)")).toHaveCount(0);
    await expect(rowsOf(page).first()).toContainText(`Payment cleared for ${o.publicId}`); // newest first
    await expect(page.locator('[data-testid=notification-row][data-unread="true"]')).toHaveCount(3);
    await expect(typeFilter(page).getByRole("radio", { name: /^All/ })).toContainText("(3)");
    // The buyer types (no supplier-only Verification / Products).
    for (const label of [
      "Inquiries",
      "RFQs",
      "Quotations",
      "Orders",
      "Shipments",
      "Payments",
      "Disputes",
      "Support",
    ])
      await expect(
        typeFilter(page).getByRole("radio", { name: new RegExp(`^${label}`) }),
        label,
      ).toBeVisible();
    await expect(typeFilter(page).getByRole("radio", { name: /^Verification/ })).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    if (info.project.name === "chromium-1280") await expectNoAxeViolations(page);

    // Type filter → NTF-01 `type`.
    const req = page.waitForRequest(
      (r) =>
        new URL(r.url()).pathname === "/api/v1/notifications" &&
        new URL(r.url()).searchParams.get("type") === "payments",
    );
    await typeFilter(page)
      .getByRole("radio", { name: /^Payments/ })
      .click();
    await req;
    await expect(rowsOf(page)).toHaveCount(1);
    await expect(rowsOf(page).first()).toHaveAttribute("data-category", "payments");
    await typeFilter(page)
      .getByRole("radio", { name: /^Disputes/ })
      .click();
    await expect(rowsOf(page)).toHaveCount(1);
    await expect(rowsOf(page).first()).toHaveAttribute("data-category", "disputes");
    await typeFilter(page)
      .getByRole("radio", { name: /^Quotations/ })
      .click();
    await expect(page.getByTestId("notifications-filtered-empty")).toContainText(
      "No notifications match",
    );
    await page.getByRole("button", { name: "Show All Notifications" }).click();
    await expect(rowsOf(page)).toHaveCount(4);

    // Unread only, then mark one read (NTF-03) and all read (NTF-04).
    await page
      .getByRole("radiogroup", { name: "Show" })
      .getByRole("radio", { name: "Unread only" })
      .click();
    await expect(rowsOf(page)).toHaveCount(3);
    await page
      .getByRole("radiogroup", { name: "Show" })
      .getByRole("radio", { name: "All" })
      .click();
    await expect(rowsOf(page)).toHaveCount(4);
    await page
      .getByRole("button", { name: `Mark as read: Dispute opened on ${o.publicId}` })
      .click();
    await expect
      .poll(
        async () =>
          (
            await db.notification.findFirstOrThrow({
              where: { userId: b.owner.id, type: "dispute.opened" },
            })
          ).readAt,
      )
      .not.toBeNull();
    await expect(page.locator('[data-testid=notification-row][data-unread="true"]')).toHaveCount(2);
    await page.getByTestId("notifications-mark-all").click();
    await expect(page.locator('[data-testid=notification-row][data-unread="true"]')).toHaveCount(0);
    expect(await db.notification.count({ where: { userId: b.owner.id, readAt: null } })).toBe(0);
    expect(await db.notification.count({ where: { userId: other.owner.id, readAt: null } })).toBe(
      1,
    );
    await expect(page.getByTestId("notifications-mark-all")).toHaveAttribute(
      "aria-disabled",
      "true",
    );

    // Opening a row follows its deep link (BR-GEN-15).
    await rowsOf(page).filter({ hasText: "Payment cleared" }).getByRole("button").first().click();
    await expect(page).toHaveURL(new RegExp(`/buyer/orders/${o.publicId}$`));
  });

  test("@WF-114 a load error shows a reference and Try Again recovers; a supplier-only user is kept out of the buyer centre", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const b = await buyerCompany(token(), ["owner"]);
    await signInOn(page, b.owner.email);
    let fail = true;
    await page.route("**/api/v1/notifications?*", async (route) => {
      if (fail) {
        fail = false;
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({
            error: { code: "INTERNAL", message: "x", requestId: "req_ntf_test" },
          }),
        });
      } else await route.continue();
    });
    await page.goto("/buyer/notifications");
    await expect(page.getByTestId("notifications-error")).toContainText("req_ntf_test");
    await page
      .getByTestId("notifications-error")
      .getByRole("button", { name: "Try Again" })
      .click();
    await expect(page.getByTestId("notifications-empty")).toBeVisible();
    await page.unroute("**/api/v1/notifications?*");

    await page.context().clearCookies();
    const s = await supplierCompany(token());
    await signInOn(page, s.members.owner.email);
    await page.goto("/buyer/notifications");
    await expect(page.getByTestId("notification-centre")).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
  });

  test("@WF-029 notification preferences list the M5 events (payment, dispute, support ticket) and save their e-mail switch (NPREF-02)", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const b = await buyerCompany(token(), ["owner"]);
    await signInOn(page, b.owner.email);
    await page.goto("/buyer/settings/notifications");
    for (const [event, label] of [
      ["payment.status", "Payment updates"],
      ["dispute.status", "Dispute updates"],
      ["ticket.status", "Support ticket updates"],
    ] as const)
      await expect(
        page.locator(`[data-testid="npref-row"][data-event="${event}"]`),
        event,
      ).toContainText(label);
    const row = page.locator('[data-testid="npref-row"][data-event="dispute.status"]');
    await row.getByRole("checkbox").nth(1).click();
    await page.getByTestId("npref-save").click();
    await expect(page.getByText("Notification settings saved")).toBeVisible();
    expect(
      (
        await db.notificationPreference.findFirstOrThrow({
          where: { userId: b.owner.id, eventKey: "dispute.status" },
        })
      ).emailEnabled,
    ).toBe(false);
    await page.reload();
    await expect(
      page
        .locator('[data-testid="npref-row"][data-event="dispute.status"]')
        .getByRole("checkbox")
        .nth(1),
    ).not.toBeChecked();
    await expectNoHorizontalOverflow(page);
  });
});

test.describe("@WF-025 ORD-15 supplier filter", () => {
  test("@WF-025 the supplier options come from ORD-15 (every supplier with an order, even one not on the first page), the list loads with one ORD-05 call, and filtering by a supplier narrows the list", async ({
    page,
  }) => {
    test.setTimeout(150_000);
    const t = token();
    const b = await buyerCompany(t, ["owner"]);
    const busy = await supplierCompany(token());
    const rare = await supplierCompany(token());
    // The rare supplier's only order is the oldest: past the first ORD-05 page of 20.
    const old = await order(b, rare, "accepted");
    await db.order.update({
      where: { id: old.id },
      data: {
        createdAt: new Date(Date.now() - 90 * 86_400_000),
        submittedAt: new Date(Date.now() - 90 * 86_400_000),
      },
    });
    for (let i = 0; i < 22; i++) await order(b, busy, "processing");
    // Another buyer's supplier never shows.
    const stranger = await supplierCompany(token());
    await order(await buyerCompany(token(), ["owner"]), stranger, "processing");

    await signInOn(page, b.owner.email);
    const listCalls: string[] = [];
    page.on("request", (r) => {
      if (new URL(r.url()).pathname === "/api/v1/buyer/orders") listCalls.push(r.url());
    });
    const facets = page.waitForResponse(
      (r) => new URL(r.url()).pathname === "/api/v1/buyer/orders/facets",
    );
    await page.goto("/buyer/orders");
    const f = (await (await facets).json()) as {
      suppliers: { id: string; name: string; orders: number }[];
    };
    expect(f.suppliers.map((x) => x.id).sort()).toEqual([busy.publicId, rare.publicId].sort());
    expect(f.suppliers.find((x) => x.id === busy.publicId)!.orders).toBe(22);
    expect(f.suppliers.find((x) => x.id === rare.publicId)!.orders).toBe(1);
    await expect(page.getByTestId("order-link").filter({ visible: true }).first()).toBeVisible();
    expect(listCalls, "one ORD-05 call on load (perf N15)").toHaveLength(1);

    await page.getByRole("combobox", { name: "Supplier" }).click();
    await expect(page.getByRole("option", { name: new RegExp(stranger.name) })).toHaveCount(0);
    await page.getByRole("option", { name: new RegExp(rare.name) }).click();
    await page.getByTestId("order-filter-apply").click();
    await expect(page).toHaveURL(new RegExp(`supplier=${rare.publicId}`));
    await expect(page.getByTestId("order-link").filter({ visible: true })).toHaveCount(1);
    await expect(page.getByTestId("order-link").filter({ visible: true }).first()).toContainText(
      old.publicId,
    );
    await expectNoHorizontalOverflow(page);
  });
});
