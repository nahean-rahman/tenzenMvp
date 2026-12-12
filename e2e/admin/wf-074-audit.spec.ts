// T5-23 QA: WF-074 Audit Logs `/admin/audit` (06 §13; F-ADM-31; AUD-01…03; M5 scope §9 D11). Search by actor, action,
// entity type / ID (entity timeline) and date range, all in the URL; the detail drawer with the JSON diff; finance
// amounts inside before / after masked ("Hidden") for roles without `admin.finance.amounts.view` (BR-FIN-11), shown for
// Finance; Verification sees its own area only; Support is denied (spec 12); export is Super Admin only, needs a
// bounded range and is itself audited. Each test makes its own audit rows through the real API (a fresh Finance user
// creates a settlement: `settlement.created` carries gross / net amounts), so the actor filter is exact.
import { expect, test, type Page } from "@playwright/test";
import type { StaffRole } from "@tenzen/shared";
import { isolateClient } from "../auth/helpers";
import { enrolledStaffSession } from "../auth/staff-api";
import { NEEDS_STAFF_FIXTURE, REMOTE } from "../remote";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "../shell/helpers";
import { expectSupportConsoleOnly } from "./fixtures";
import {
  A,
  call,
  cleared,
  db,
  disposeContexts,
  staffCtx,
  token,
  world,
} from "../security/m5-fixtures";

const WIDTHS = ["chromium-375", "chromium-768", "chromium-1280"];

test.beforeEach(async ({ page }, info) => {
  test.skip(REMOTE, NEEDS_STAFF_FIXTURE);
  test.skip(!WIDTHS.includes(info.project.name), "WF-074 checks 375 / 768 / 1280");
  await isolateClient(page);
});
test.afterEach(disposeContexts);

/** A fresh Finance user creates a settlement through STL-02: one `settlement.created` row with amounts. */
async function settlementRow() {
  const w = await world();
  const fin = await staffCtx(["finance"], `wf074-fin-${w.t.slice(0, 6)}`);
  const c = await cleared(w.buyer, w.s);
  const r = await call(fin.ctx, "POST", `${A}/finance/settlements`, {
    supplierId: w.s.publicId,
    paymentIds: [c.payment.id],
    note: "WF-074 batch (fictional)",
  });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  const stl = r.body!.id as string;
  const user = await db.user.findUniqueOrThrow({
    where: { id: fin.user.id },
    select: { id: true, name: true, email: true },
  });
  return { stl, actor: user, w };
}

const rows = (page: Page) => page.getByTestId("audit-row-open").filter({ visible: true });
async function listed(page: Page) {
  await expect(page.getByTestId("audit-logs")).toBeVisible();
  await expect(page.getByLabel("Loading the audit log")).toHaveCount(0, { timeout: 15_000 });
}
// The empty state can render in both the table and the card layout (one hidden per width): match the visible one.
const noEntries = (page: Page) =>
  page
    .getByRole("heading", { name: "No entries match these filters" })
    .filter({ visible: true })
    .first();
const staff = (page: Page, role: StaffRole, tag: string) =>
  enrolledStaffSession(page, [role], `wf074-${tag}-${token().slice(0, 4)}`);

test.describe("@WF-074 audit logs", () => {
  test("@WF-074 Super Admin searches by entity (timeline), action and date, opens the detail drawer with the JSON diff and filters by its actor", async ({
    page,
  }, info) => {
    test.setTimeout(150_000);
    const { stl, actor } = await settlementRow();
    await staff(page, "super_admin", "sa");

    // Entity timeline: type + ID from the URL.
    await page.goto(`/admin/audit?type=Settlement&entity=${stl}&range=all`);
    await listed(page);
    await expect(page.getByTestId("audit-timeline-heading")).toContainText(`Activity timeline for`);
    await expect(page.getByTestId("audit-timeline-heading")).toContainText(stl);
    await expect(rows(page)).toHaveCount(1);
    await expect(page.getByTestId("audit-chips")).toContainText(`ID: ${stl}`);

    // Detail drawer: raw action, actor, object, before / after diff with the amounts (Super Admin is unmasked).
    await rows(page).first().click();
    const detail = page.getByTestId("audit-detail");
    await expect(detail).toBeVisible();
    await expect(detail).toContainText("settlement.created");
    await expect(detail).toContainText(actor.name!);
    await expect(detail).toContainText(stl);
    // The diff table humanises field names (grossMinor → "Gross minor"); values stay raw minor units.
    await expect(detail).toContainText("Gross minor");
    await expect(detail).toContainText("1050000");
    await expect(page.getByTestId("audit-detail-masked")).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    if (info.project.name === "chromium-1280") await expectNoAxeViolations(page);

    // "All actions by …": the actor filter (URL + chip), exact for this fresh user.
    await page.getByTestId("audit-filter-by-actor").click();
    await expect(page).toHaveURL(new RegExp(`actor=${actor.id}`));
    await expect(page.getByTestId("audit-chips")).toContainText(`Actor: ${actor.name}`);
    await listed(page);
    // This user's rows only: its own sign-in / 2FA enrolment rows and the settlement it created.
    const api = await page.request.get(`/api/v1/admin/audit-logs?actorId=${actor.id}`);
    expect(api.status()).toBe(200);
    const items = ((await api.json()) as { items: { action: string; actor: { id: string } }[] })
      .items;
    expect(items.map((i) => i.action)).toContain("settlement.created");
    expect(items.every((i) => i.actor.id === actor.id)).toBe(true);
    await expect(rows(page)).toHaveCount(items.length);

    // UX-7: action group and entity type are lists, the actor is found by name (AUSR-01), all in the URL.
    await page.goto("/admin/audit");
    await listed(page);
    // A11Y-M6-03: fewer than 2 characters is a field error (aria-invalid, role=alert); the hint stays.
    await page.getByTestId("audit-actor-search").fill("a");
    await page.getByTestId("audit-actor-find").click();
    await expect(page.getByTestId("audit-actor-search")).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByTestId("audit-filters").getByRole("alert")).toHaveText(
      "Type at least 2 characters of the name or e-mail.",
    );
    await expect(page.getByTestId("audit-filters")).toContainText("Search people by name or e-mail.");
    // Seeded staff share display names: find by the unique e-mail, the result shows name and e-mail.
    await page.getByTestId("audit-actor-search").fill(actor.email);
    await page.getByTestId("audit-actor-find").click();
    // A11Y-M6-02: the result count is announced politely.
    await expect(page.getByTestId("audit-actor-status")).toHaveText("1 person found");
    await expect(page.getByTestId("audit-actor-status")).toHaveAttribute("role", "status");
    await expect(page.getByTestId("audit-actor-search")).not.toHaveAttribute("aria-invalid", "true");
    await page
      .getByTestId("audit-actor-results")
      .getByRole("button", { name: new RegExp(actor.email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) })
      .click();
    await expect(page.getByTestId("audit-actor-chosen")).toContainText(actor.name!);
    // UX-M6-2 / A11Y-M6-01: focus moves to "Change Actor", not <body>; the choice is announced.
    await expect(page.getByTestId("audit-actor-change")).toBeFocused();
    await expect(page.getByTestId("audit-actor-status")).toHaveText(`Actor set to ${actor.name}`);
    if (info.project.name === "chromium-1280") await expectNoAxeViolations(page);
    await page.getByTestId("audit-filter-action").getByRole("combobox").click();
    // A11Y-M6-03 follow-up: the page stays clean with a Select open.
    await expect(page.getByRole("option", { name: "Settlements" })).toBeVisible();
    if (info.project.name === "chromium-1280") await expectNoAxeViolations(page);
    await page.getByRole("option", { name: "Settlements" }).click();
    await page.getByTestId("audit-filter-type").getByRole("combobox").click();
    await page.getByRole("option", { name: "Settlement", exact: true }).click();
    await page.getByTestId("audit-filter-entity").fill(stl);
    await page.getByTestId("audit-apply").click();
    await expect(page).toHaveURL(/action=settlement\./);
    await expect(page).toHaveURL(/type=Settlement/);
    await expect(page).toHaveURL(new RegExp(`actor=${actor.id}`));
    await expect(page).toHaveURL(new RegExp(`entity=${stl}`));
    await expect(page.getByTestId("audit-chips")).toContainText("Action: Settlements");
    await listed(page);
    await expect(rows(page)).toHaveCount(1);
    // An exact action from a link shows as its label in the list and the chip.
    await page.goto(`/admin/audit?action=settlement.created&entity=${stl}`);
    await listed(page);
    await expect(page.getByTestId("audit-filter-action")).toContainText("Settlement created");
    await expect(page.getByTestId("audit-chips")).toContainText("Action: Settlement created");
    await expect(rows(page)).toHaveCount(1);
    await page.goto(`/admin/audit?action=order.&entity=${stl}`);
    await listed(page);
    await expect(noEntries(page)).toBeVisible();

    // Date range: a custom range in the past has no rows for this entity; Clear Filters resets.
    await page.goto(`/admin/audit?entity=${stl}&range=custom&from=2025-01-01&to=2025-01-31`);
    await listed(page);
    await expect(noEntries(page)).toBeVisible();
    await page.getByTestId("audit-clear").click();
    await expect(page).toHaveURL(/\/admin\/audit$/);
    await expectNoHorizontalOverflow(page);
  });

  test("@WF-074 finance amounts in the diff are Hidden for Operations (masked notice, null in AUD-02) and shown for Finance", async ({
    page,
  }) => {
    test.setTimeout(150_000);
    const { stl } = await settlementRow();
    await staff(page, "operations", "ops");
    await page.goto(`/admin/audit?type=Settlement&entity=${stl}&range=all`);
    await listed(page);
    await rows(page).first().click();
    await expect(page.getByTestId("audit-detail")).toBeVisible();
    await expect(page.getByTestId("audit-detail-masked")).toContainText(
      "Some amounts are hidden for your role",
    );
    await expect(page.getByTestId("audit-detail")).toContainText("Hidden");
    await expect(page.getByTestId("audit-detail")).not.toContainText("1050000");
    const row = await db.auditLog.findFirstOrThrow({
      where: { entityPublicId: stl, action: "settlement.created" },
    });
    const masked = (await (
      await page.request.get(`/api/v1/admin/audit-logs/${row.id}`)
    ).json()) as {
      masked: boolean;
      after: Record<string, unknown>;
    };
    expect(masked.masked).toBe(true);
    expect(masked.after.grossMinor).toBeNull();
    expect(masked.after.status).toBe("scheduled"); // non-amount fields stay visible
    await expectNoHorizontalOverflow(page);

    await page.context().clearCookies();
    await staff(page, "finance", "fin");
    await page.goto(`/admin/audit?type=Settlement&entity=${stl}&range=all`);
    await listed(page);
    await rows(page).first().click();
    await expect(page.getByTestId("audit-detail")).toContainText("1050000");
    await expect(page.getByTestId("audit-detail-masked")).toHaveCount(0);
  });

  test("@WF-074 Verification sees its own area only; Support is denied; export is Super Admin only, needs a bounded range and is audited", async ({
    page,
  }, info) => {
    test.setTimeout(150_000);
    const { stl } = await settlementRow();
    await staff(page, "verification", "ver");
    await page.goto(`/admin/audit?type=Settlement&entity=${stl}&range=all`);
    await listed(page);
    await expect(noEntries(page)).toBeVisible();
    await expect(page.getByTestId("audit-export")).toHaveCount(0);
    const row = await db.auditLog.findFirstOrThrow({
      where: { entityPublicId: stl, action: "settlement.created" },
    });
    expect((await page.request.get(`/api/v1/admin/audit-logs/${row.id}`)).status()).toBe(404);

    await page.context().clearCookies();
    await staff(page, "support", "sup");
    await page.goto("/admin/audit");
    // B-46 (approved D-31): a support-only user holds no Admin console; the shell denies it before the page.
    await expectSupportConsoleOnly(page);
    expect((await page.request.get("/api/v1/admin/audit-logs")).status()).toBe(403);

    if (info.project.name !== "chromium-1280") return; // export writes an audit row and a file: once
    await page.context().clearCookies();
    const sa = await staff(page, "super_admin", "exp");
    await page.goto(`/admin/audit?entity=${stl}&range=all`);
    await listed(page);
    await page.getByTestId("audit-export").click();
    await expect(page.getByTestId("audit-export-error")).toContainText(
      "Choose a date range of at most 366 days",
    );
    await page.goto(`/admin/audit?entity=${stl}&range=7d`);
    await listed(page);
    const download = page.waitForResponse(
      (r) => new URL(r.url()).pathname === "/api/v1/admin/audit-logs/export",
    );
    await page.getByTestId("audit-export").click();
    expect((await download).status()).toBe(200);
    await expect(page.getByText("Export ready")).toBeVisible();
    await expect
      .poll(async () =>
        db.auditLog.count({ where: { actorId: sa.id, action: "audit_log.exported" } }),
      )
      .toBe(1);
  });
});
