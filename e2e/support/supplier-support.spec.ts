// `/supplier/support` supplier requester tickets (F-SUP-08; RTKT-01…04, UPL `ticket_attachment`; spec 03 §D) — T5-22.
// The supplier side of the support loop: empty list, create with validation, the agent's reply (never the internal
// note), a reply to a Resolved ticket that reopens it to Assigned, a reply to a Closed ticket that reopens it or
// starts a linked ticket (FF_TICKET_CUSTOMER_REOPEN, B-64), another company's ticket answering 404, and the wrong-portal / staff denials. Tagged with the console screen it
// pairs with (WF-079). Runs at 375, 768 and 1280.
import { expect, test } from "@playwright/test";
import { createUser, isolateClient } from "../auth/helpers";
import { NEEDS_DB, REMOTE } from "../remote";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "../design-system/helpers";
import { SUPPLIER_OWNER, pickOption, signIn } from "../supplier/helpers";
import {
  apiWrite,
  assign,
  createMyTicket,
  db,
  getTicket,
  makeSupplierOwner,
  qaWidthsOnly,
  staffSession,
  userApi,
  userPage,
  wideOnly,
} from "./fixtures";

test.beforeEach(() => {
  test.skip(REMOTE, NEEDS_DB);
});

test.describe("@WF-079 /supplier/support requester tickets", () => {
  test("@WF-079 a new supplier: empty list, validation, create, then the list shows it (RTKT-01/02)", async ({ page }) => {
    qaWidthsOnly();
    const s = await makeSupplierOwner("sup-new");
    await userPage(page, s.email);
    await page.goto("/supplier/support");
    await expect(page.getByRole("heading", { level: 1, name: "My Support Tickets" })).toBeVisible();
    await expect(page.getByTestId("tickets-empty")).toContainText("No support tickets yet");
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    await page.getByTestId("ticket-new").click();
    await expect(page).toHaveURL(/\/supplier\/support\/new$/);
    await page.getByTestId("ticket-submit").click();
    await expect(page.getByTestId("error-summary")).toBeVisible();
    await expectNoAxeViolations(page);
    await pickOption(page, /Topic/, "Product listings");
    await page.getByTestId("ticket-subject").fill("Listing images appear cropped");
    await page.getByTestId("ticket-description").fill("The main image of our jute tote is cut off at the top (fictional).");
    await page.getByTestId("ticket-submit").click();
    await expect(page).toHaveURL(/\/supplier\/support\/TKT-\d+$/);
    const id = page.url().split("/").pop()!;
    const detail = page.getByTestId("ticket-detail");
    await expect(detail).toHaveAttribute("data-status", "open");
    await expect(detail.getByRole("heading", { level: 1, name: "Listing images appear cropped" })).toBeVisible();
    await expect(detail.getByTestId("ticket-message")).toHaveCount(1);
    await expectNoHorizontalOverflow(page);

    const row = await db.ticket.findUniqueOrThrow({ where: { publicId: id } });
    expect(row.companyKind).toBe("supplier");
    expect(row.supplierCompanyId).toBe(s.companyId);
    expect(row.channel).toBe("web");

    await page.goto("/supplier/support");
    await expect(page.getByTestId("ticket-link").filter({ visible: true }).filter({ hasText: /Listing images appear cropped|TKT-/ }).first()).toBeVisible();
  });

  test("@WF-079 the supplier sees the agent's reply but not the note; replying to a Resolved ticket reopens it", async ({
    page,
    browser,
  }) => {
    qaWidthsOnly();
    const s = await makeSupplierOwner("sup-loop");
    const api = await userApi(s.email);
    const { id } = await createMyTicket(api, { category: "payment_settlement", subject: "When is my settlement paid?" });
    await api.dispose();

    const staffCtx = await browser.newContext();
    const staff = await staffCtx.newPage();
    const agent = await staffSession(staff, ["support"], "sup-loop-agent");
    await assign(staff, id, agent.id);
    const reply = "Your settlement is scheduled; we will update this ticket when it is paid (fictional).";
    const note = "Internal: finance confirmed the batch, do not share the bank reference (fictional).";
    expect((await apiWrite(staff, "POST", `/api/v1/support/tickets/${id}/messages`, { body: reply, internal: false })).status()).toBe(201);
    expect((await apiWrite(staff, "POST", `/api/v1/support/tickets/${id}/messages`, { body: note, internal: true })).status()).toBe(201);
    const resolved = await apiWrite(staff, "POST", `/api/v1/support/tickets/${id}/status`, {
      to: "resolved",
      resolutionType: "answered",
      resolutionSummary: "Explained the settlement schedule (fictional).",
    });
    expect(resolved.status(), await resolved.text()).toBe(200);

    await userPage(page, s.email);
    await page.goto(`/supplier/support/${id}`);
    const detail = page.getByTestId("ticket-detail");
    await expect(detail).toHaveAttribute("data-status", "resolved");
    await expect(page.getByTestId("ticket-messages")).toContainText(reply);
    await expect(page.getByText(note)).toHaveCount(0);
    await expect(page.getByText(/do not share the bank reference/)).toHaveCount(0);
    await expectNoHorizontalOverflow(page);

    await page.getByTestId("ticket-reply-body").fill("It is still not paid on our side (fictional).");
    await page.getByTestId("ticket-reply-send").click();
    await expect(detail.getByTestId("ticket-message")).toHaveCount(3);
    expect((await getTicket(staff, id)).status).toBe("assigned"); // customer_reply (ticketMachine)
    await staffCtx.close();
  });

  test("@WF-079 a closed ticket takes a reply: within 30 days it reopens, later it starts a linked ticket (RTKT-04)", async ({
    page,
  }) => {
    qaWidthsOnly();
    const s = await makeSupplierOwner("sup-closed");
    const api = await userApi(s.email);
    const DAY = 86_400_000;
    const { id } = await createMyTicket(api);
    const { id: oldId } = await createMyTicket(api);
    await api.dispose();
    await db.ticket.update({
      where: { publicId: id },
      data: { status: "closed", closedAt: new Date(Date.now() - 5 * DAY) },
    });
    await db.ticket.update({
      where: { publicId: oldId },
      data: { status: "closed", closedAt: new Date(Date.now() - 31 * DAY) },
    });
    await userPage(page, s.email);
    // FF_TICKET_CUSTOMER_REOPEN (B-64 (c) approved): Closed is no longer read-only to the customer.
    await page.goto(`/supplier/support/${id}`);
    const detail = page.getByTestId("ticket-detail");
    await expect(detail).toHaveAttribute("data-status", "closed");
    await expect(page.getByTestId("ticket-closed")).toHaveCount(0);
    await page.getByTestId("ticket-reply-body").fill("Hello again (fictional).");
    await page.getByTestId("ticket-reply-send").click();
    // Within 30 days the reply reopens it to Assigned (BR-TKT-18).
    await expect(detail).toHaveAttribute("data-status", "assigned");
    expect((await db.ticket.findUniqueOrThrow({ where: { publicId: id } })).status).toBe("assigned");

    // Later, the reply starts a new ticket linked to the old one (BR-TKT-06) and the page moves to it.
    await page.goto(`/supplier/support/${oldId}`);
    await expect(detail).toHaveAttribute("data-status", "closed");
    await page.getByTestId("ticket-reply-body").fill("Following up (fictional).");
    await page.getByTestId("ticket-reply-send").click();
    await expect(page).not.toHaveURL(new RegExp(`/supplier/support/${oldId}$`));
    const linked = await db.ticket.findFirstOrThrow({
      where: { linkedTicket: { publicId: oldId } },
      select: { publicId: true, status: true },
    });
    expect(linked.status).toBe("open");
    await expect(page).toHaveURL(new RegExp(`/supplier/support/${linked.publicId}$`));
    await expect(detail).toHaveAttribute("data-status", "open");
    expect((await db.ticket.findUniqueOrThrow({ where: { publicId: oldId } })).status).toBe("closed");
  });

  test("@WF-079 another company's ticket is not found; staff and buyers are denied the supplier pages", async ({
    page,
  }) => {
    wideOnly();
    await isolateClient(page);
    await signIn(page, SUPPLIER_OWNER); // SUP-1001; TKT-8823 belongs to SUP-1009
    await page.goto("/supplier/support/TKT-8823");
    await expect(page.getByTestId("ticket-not-found")).toBeVisible();
    await expect(page.getByText("Packing list upload fails on SHP-7740")).toHaveCount(0);
    expect((await page.request.get("/api/v1/me/tickets/TKT-8823")).status()).toBe(404);
    const mine = (await (await page.request.get("/api/v1/me/tickets?workspace=supplier&limit=50")).json()) as {
      items: { id: string }[];
    };
    expect(mine.items.map((t) => t.id)).not.toContain("TKT-8823");
    await page.context().clearCookies();

    // A buyer-only account has no supplier workspace.
    const buyer = await createUser({ tag: "qac-sup-buyer", buyerCompany: true });
    await userPage(page, buyer.email);
    await page.goto("/supplier/support");
    await expect(page.getByRole("heading", { name: "You don't have access" })).toBeVisible();
    await page.context().clearCookies();

    // Staff work tickets in the console, not as requesters.
    await staffSession(page, ["support"], "sup-staff");
    await page.goto("/supplier/support");
    await expect(page.getByRole("heading", { name: "You don't have access" })).toBeVisible();
    expect((await page.request.get("/api/v1/me/tickets")).status()).toBe(403);
  });
});
