// `/support/tickets/new` create a ticket on behalf of a user (spec 07 "Create ticket", F-SUPP-10; TKT-03, TKT-14 user
// lookup; BR-TKT-12 internal channel) and `/support/search` customer and record lookup (F-SUPP-11; TKT-14) — T5-22.
// The tags name the console screens they belong to (WF-078 list → New Ticket, WF-079 detail of the created ticket).
// Runs at 375, 768 and 1280.
import { expect, test, type Page } from "@playwright/test";
import { createUser } from "../auth/helpers";
import { NEEDS_DB, NEEDS_STAFF_FIXTURE, REMOTE, STAFF_FIXTURE_AVAILABLE } from "../remote";
import { releaseStaffFixtures } from "../auth/staff-api";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "../design-system/helpers";
import { db, getTicket, makeBuyer, qaWidthsOnly, staffSession, toast, wideOnly } from "./fixtures";

// T6-17: TSUP-04 removes this worker's staff fixture namespaces (no-op without the test-support API).
test.afterAll(async () => releaseStaffFixtures());

test.beforeEach(() => {
  test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);
});

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function findRequester(page: Page, q: string) {
  await page.getByTestId("ticket-new-requester-search").fill(q);
  await page.getByTestId("ticket-new-requester-find").click();
}

async function choose(page: Page, label: RegExp, option: string | RegExp) {
  await page.getByTestId("ticket-new-form").getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option }).click();
}

test.describe("@WF-078 @WF-079 /support/tickets/new create on behalf", () => {
  test("@WF-078 @WF-079 validation, requester lookup, workspace check, then a phone ticket assigned to me (TKT-03)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    qaWidthsOnly();
    const me = await staffSession(page, ["support"], "new");
    const buyer = await makeBuyer("new");
    await page.goto("/support/tickets");
    await page.getByTestId("tickets-new").click();
    await expect(page).toHaveURL(/\/support\/tickets\/new$/);
    const form = page.getByTestId("ticket-new-form");
    await expect(page.getByRole("heading", { level: 1, name: "New Ticket" })).toBeVisible();
    // `web` is self-service only: the four agent channels.
    for (const c of ["Email", "Phone", "Chat", "Internal"]) await expect(form.getByRole("radio", { name: c })).toBeVisible();
    await expect(form.getByRole("radio", { name: "Help Center" })).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    await page.getByTestId("ticket-new-submit").click();
    await expect(form.getByText("Find and choose the person the ticket is for.")).toBeVisible();
    await expect(form.getByText("Choose how the request came in.")).toBeVisible();
    await expect(form.getByText("Choose a category.")).toBeVisible();
    await expect(form.getByText("Write a subject (at least 3 characters).")).toBeVisible();
    await expect(form.getByText("Describe the request (at least 10 characters).")).toBeVisible();

    await findRequester(page, "a");
    await expect(form.getByText("Type at least 2 characters of the name or e-mail.")).toBeVisible();
    await findRequester(page, "zzqq-nobody-by-this-name");
    await expect(page.getByTestId("ticket-new-requester-empty")).toBeVisible();
    await findRequester(page, buyer.email);
    await page.getByTestId("ticket-new-requester-results").getByRole("button", { name: new RegExp(esc(buyer.name)) }).click();
    await expect(page.getByTestId("ticket-new-requester-chosen")).toContainText(buyer.name);

    // A buyer has no supplier company: the server refuses the workspace (422 on the field).
    await choose(page, /^Company workspace/, "Supplier company");
    await form.getByRole("radio", { name: "Phone" }).click();
    await choose(page, /^Category/, "Order");
    await choose(page, /^Priority/, "High");
    const subject = "Buyer called about a delayed order confirmation";
    await page.getByTestId("ticket-new-subject").fill(subject);
    await page.getByTestId("ticket-new-description").fill("Called in: the supplier has not accepted the order for three days (fictional).");
    await page.getByTestId("ticket-new-submit").click();
    await expect(form.getByText("The requester has no company of this kind.")).toBeVisible();

    // A related record that is not the requester's: refused on the field.
    await choose(page, /^Company workspace/, "Buyer company");
    await choose(page, /^Related record/, "Order");
    await page.getByTestId("ticket-new-related-id").fill("ORD-24018");
    await page.getByTestId("ticket-new-submit").click();
    await expect(form.getByText("Choose an existing record of the requester's company.")).toBeVisible();
    await choose(page, /^Related record/, "None");

    await choose(page, /^Assign to/, new RegExp(`^${esc(me.name)} \\(`));
    await page.getByTestId("ticket-new-submit").click();
    await expect(page).toHaveURL(/\/support\/tickets\/TKT-\d+$/);
    const id = page.url().split("/").pop()!;
    await expect(toast(page, `Ticket ${id} created`)).toBeVisible();
    const detail = page.getByTestId("support-ticket-detail");
    await expect(detail).toHaveAttribute("data-status", "assigned");
    await expect(page.getByText("via Phone")).toBeVisible();
    await expect(page.getByTestId("ticket-assignee")).toHaveText(me.name);
    await expect(page.getByTestId("ticket-thread")).toContainText("has not accepted the order for three days");

    const t = await getTicket(page, id);
    expect(t).toMatchObject({ channel: "phone", priority: "high", category: "order", subject });
    const row = await db.ticket.findUniqueOrThrow({ where: { publicId: id } });
    expect(row.requesterId).toBe(buyer.id);
    expect(row.companyKind).toBe("buyer");
    expect(row.buyerCompanyId).not.toBeNull();
  });

  test("@WF-079 internal channel: a staff member as requester (BR-TKT-12)", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    qaWidthsOnly();
    await staffSession(page, ["support"], "internal");
    const opsName = `Ops Requester ${Date.now().toString(36)} (fictional)`;
    const ops = await createUser({ tag: "qac-ops-req", name: opsName, staffRoles: ["operations"] });
    await page.goto("/support/tickets/new");
    await findRequester(page, ops.email);
    await page.getByTestId("ticket-new-requester-results").getByRole("button", { name: new RegExp(esc(opsName)) }).click();
    const form = page.getByTestId("ticket-new-form");
    await form.getByRole("radio", { name: "Internal" }).click();
    await choose(page, /^Category/, "Technical issue");
    await page.getByTestId("ticket-new-subject").fill("Carrier tracking link opens a blank page");
    await page.getByTestId("ticket-new-description").fill("Two buyers report the ONE tracking link is blank (fictional).");
    await page.getByTestId("ticket-new-submit").click();
    await expect(page).toHaveURL(/\/support\/tickets\/TKT-\d+$/);
    const id = page.url().split("/").pop()!;
    await expect(page.getByText("via Internal")).toBeVisible();
    await expect(page.getByTestId("ticket-requester")).toContainText("Staff");
    await expect(page.getByTestId("support-ticket-detail")).toHaveAttribute("data-status", "open");
    expect((await getTicket(page, id)).channel).toBe("internal");
  });

  test("@WF-079 the requester picker refuses inactive users; the form guards unsaved changes", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    wideOnly("form behaviour, one width");
    await staffSession(page, ["support"], "new-guard");
    const name = `Suspended Buyer ${Date.now().toString(36)} (fictional)`;
    const u = await createUser({ tag: "qac-susp", name, buyerCompany: true });
    await db.user.update({ where: { id: u.id }, data: { status: "suspended" } });
    await page.goto("/support/tickets/new");
    await findRequester(page, u.email);
    const btn = page.getByTestId("ticket-new-requester-results").getByRole("button", { name: new RegExp(esc(name)) });
    await expect(btn).toBeDisabled();
    await expect(btn).toContainText("can't be a requester");

    await page.getByTestId("ticket-new-subject").fill("Half-written ticket");
    await page.getByTestId("ticket-new-form").getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByText("Discard unsaved changes?")).toBeVisible();
  });
});

test.describe("@WF-078 /support/search customer lookup", () => {
  test("@WF-078 search an order: grouped results, quick view with its tickets; empty and too-short searches (TKT-14)", async ({
    page,
  }) => {
    qaWidthsOnly();
    await staffSession(page, ["support"], "search");
    await page.goto("/support/search");
    const screen = page.getByTestId("support-search");
    await expect(screen.getByRole("heading", { level: 1, name: "Customer lookup" })).toBeVisible();
    await expect(page.getByTestId("search-idle")).toBeVisible();
    await expect(page.getByTestId("quick-view-empty")).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    await page.getByTestId("search-input").fill("a");
    await page.getByTestId("search-submit").click();
    await expect(screen.getByText("Type at least 2 characters.")).toBeVisible();

    await page.getByTestId("search-input").fill("zzqq-nothing-matches");
    await page.getByTestId("search-submit").click();
    await expect(page.getByTestId("search-empty")).toContainText('No results for "zzqq-nothing-matches"');

    await page.getByTestId("search-input").fill("ORD-24018");
    await page.getByTestId("search-submit").click();
    await expect(page).toHaveURL(/\/support\/search\?q=ORD-24018/);
    const order = page.getByTestId("search-result-order").filter({ hasText: "ORD-24018" }).first();
    await expect(order).toBeVisible();
    await order.click();
    const qv = page.getByTestId("quick-view");
    await expect(qv).toHaveAttribute("data-type", "order");
    await expect(qv).toHaveAttribute("data-id", "ORD-24018");
    await expect(page).toHaveURL(/type=order&id=ORD-24018/);
    await expect(page.getByTestId("quick-view-tickets")).toContainText("TKT-8822");
    // Support sees labels and statuses only, never amounts (BR-TKT-11).
    await expect(qv).not.toContainText(/\$\s?\d|USD\s?\d/);
    await expectNoHorizontalOverflow(page);
    await page.getByTestId("quick-view-close").click();
    await expect(page.getByTestId("quick-view-empty")).toBeVisible();
  });

  test("@WF-078 find a user and open New Ticket prefilled from the quick view", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    qaWidthsOnly();
    await staffSession(page, ["support"], "search-user");
    const buyer = await makeBuyer("lookup");
    await page.goto(`/support/search?q=${encodeURIComponent(buyer.email)}`);
    const user = page.getByTestId("search-result-user").filter({ hasText: buyer.name });
    await expect(user).toBeVisible();
    await user.click();
    await expect(page.getByTestId("quick-view")).toHaveAttribute("data-type", "user");
    await expect(page.getByTestId("quick-view-no-tickets")).toBeVisible();
    await page.getByTestId("quick-view-new-ticket").click();
    await expect(page).toHaveURL(new RegExp(`/support/tickets/new\\?requester=${buyer.id}`));
    await expect(page.getByTestId("ticket-new-requester-chosen")).toContainText(buyer.name);
  });

  test("@WF-078 a ticket result opens the ticket", async ({ page }) => {
    wideOnly("navigation, one width");
    await staffSession(page, ["support"], "search-tkt");
    await page.goto("/support/search?q=TKT-8823");
    await page.getByTestId("search-result-ticket").filter({ hasText: "TKT-8823" }).first().click();
    await expect(page).toHaveURL(/\/support\/tickets\/TKT-8823$/);
    await expect(page.getByTestId("support-ticket-detail")).toHaveAttribute("data-ticket", "TKT-8823");
  });
});
