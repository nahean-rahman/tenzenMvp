// WF-030 Help Center, articles and requester tickets (T2-25): /help (HELP-01), /help/:article (HELP-02, DRAFT),
// /buyer/support list / new / detail (RTKT-01..04) with attachments (UPL-01/02). Guest and buyer journeys, the
// closed-ticket reply that reopens or starts a linked ticket (FF_TICKET_CUSTOMER_REOPEN, B-64), cross-user 404, supplier-only and staff denied,
// axe and overflow. Ticket journeys create their own fictional buyer and skip remotely (NEEDS_DB).
import { expect, test, type Page } from "@playwright/test";
import { createUser, db, isolateClient } from "../auth/helpers";
import { enrolledStaffSession, releaseStaffFixtures } from "../auth/staff-api";
import { NEEDS_DB, NEEDS_STAFF_FIXTURE, REMOTE, STAFF_FIXTURE_AVAILABLE } from "../remote";
import {
  SUPPLIER_OWNER,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  pickOption,
  pngFile,
  signIn,
  signInFresh,
} from "../supplier/helpers";

// T6-17: TSUP-04 removes this worker's staff fixture namespaces (no-op without the test-support API).
test.afterAll(async () => releaseStaffFixtures());

const WIDE = "chromium-1280";

// Own client IP per test: public and account pages share the per-IP rate classes (QA T2-28/T2-29).
test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

async function freshBuyer(page: Page, tag: string) {
  const u = await createUser({ tag, name: "Ola Nordmann (fictional)", buyerCompany: true });
  await signInFresh(page, u.email);
  return u;
}

test.describe("@WF-030 help center", () => {
  test("@WF-030 a guest browses topics, the FAQ block and the contact placeholder (HELP-01)", async ({
    page,
  }) => {
    const api = await page.request.get("/api/v1/help/articles?limit=20");
    expect(api.status()).toBe(200);
    const data = (await api.json()) as { categories: { name: string; articleCount: number }[] };
    await page.goto("/help");
    const help = page.getByTestId("help-center");
    await expect(help.getByRole("heading", { level: 1, name: "Help Center" })).toBeVisible();
    await expect(help.getByTestId("draft-label")).toHaveText("Draft");
    // A11Y-07: each search landmark has its own name (axe landmark-unique).
    await expect(page.getByRole("search", { name: "Search help articles" })).toHaveCount(1);
    if ((page.viewportSize()?.width ?? 1280) >= 768)
      await expect(page.getByRole("search", { name: "Site search" })).toHaveCount(1);
    await expect(help.getByTestId("help-category")).toHaveCount(data.categories.length);
    for (const c of data.categories)
      await expect(help.getByTestId("help-categories")).toContainText(c.name);
    // D-01: the wireframe's "Orders & Buy Now" is not a category.
    await expect(help).not.toContainText("Buy Now");
    await expect(page.getByTestId("help-faq-item").first()).toBeVisible();
    // D-18 / D4: labelled placeholder, no invented phone or email; guests sign in to raise a ticket.
    const contact = page.getByTestId("help-contact");
    await expect(contact).toContainText("Contact details pending confirmation");
    await expect(contact).not.toContainText(/@|\+\d/);
    await expect(contact.getByTestId("help-sign-in")).toHaveAttribute(
      "href",
      "/auth/sign-in?next=%2Fbuyer%2Fsupport%2Fnew",
    );
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });

  test("@WF-030 search, empty search, category browse and an article with its DRAFT label (HELP-02)", async ({
    page,
  }) => {
    await page.goto("/help");
    await page.getByRole("searchbox", { name: "Search help articles" }).fill("confirm delivery");
    await page.getByTestId("help-search").getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/help\?q=confirm\+delivery/);
    const results = page.getByTestId("help-results");
    await expect(results.getByRole("link", { name: "How to confirm delivery" })).toBeVisible();
    await expectNoAxeViolations(page);

    await page.goto("/help?q=zzqqxx-nothing-matches");
    await expect(page.getByTestId("help-empty")).toBeVisible();

    await page.goto("/help");
    await page
      .getByTestId("help-category")
      .filter({ hasText: "Verification & Trust" })
      .getByRole("link")
      .click();
    await expect(page).toHaveURL(/category=Verification/);
    await expect(
      page.getByRole("heading", { level: 2, name: "Verification & Trust" }),
    ).toBeVisible();
    await page.getByTestId("help-article-result").first().getByRole("link").click();
    const article = page.getByTestId("help-article");
    await expect(article.getByTestId("draft-label")).toHaveText("Draft");
    await expect(article.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(article.getByTestId("help-article-body")).not.toBeEmpty();
    await expect(article.locator("[data-testid=help-article-body] script")).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    const missing = await page.goto("/help/no-such-article-zz9");
    expect(missing?.status()).toBe(404);
  });
});

test.describe("@WF-030 my support tickets", () => {
  test("@WF-030 guests are sent to sign in; supplier-only users are denied (RTKT-01)", async ({
    page,
  }) => {
    await page.goto("/buyer/support");
    await expect(page).toHaveURL(/\/auth\/sign-in\?next=%2Fbuyer%2Fsupport/);
    await signIn(page, SUPPLIER_OWNER);
    await page.goto("/buyer/support/new");
    await expect(page.getByTestId("permission-denied")).toBeVisible();
    await expect(page.getByTestId("ticket-form")).toHaveCount(0);
    await expectNoAxeViolations(page);
  });

  test("@WF-030 staff-only users are denied the requester screens and API (RTKT-01, 403)", async ({
    page,
  }) => {
    test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);
    test.skip(test.info().project.name !== WIDE, "role boundary, one width is enough");
    await isolateClient(page);
    await enrolledStaffSession(page, ["support"], "wf030-staff");
    await page.goto("/buyer/support");
    await expect(page.getByTestId("permission-denied")).toBeVisible();
    expect((await page.request.get("/api/v1/me/tickets")).status()).toBe(403);
  });

  test("@WF-030 journey: empty list, validation, create with an attachment, reply, list and help rail", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    await freshBuyer(page, "wf030-tkt");
    await page.goto("/buyer/support");
    await expect(page.getByRole("heading", { level: 1, name: "My Support Tickets" })).toBeVisible();
    await expect(page.getByTestId("tickets-empty")).toBeVisible();
    await expectNoAxeViolations(page);
    await expectNoHorizontalOverflow(page);

    await page.getByTestId("ticket-new").click();
    await expect(page).toHaveURL(/\/buyer\/support\/new$/);
    await page.getByTestId("ticket-submit").click();
    await expect(page.getByTestId("error-summary")).toBeVisible();
    await expect(page.getByRole("combobox", { name: /Topic/ })).toBeFocused();
    await expectNoAxeViolations(page);

    await pickOption(page, /Topic/, "Technical problem");
    await page.getByTestId("ticket-subject").fill("Saved search alert not arriving");
    await page
      .getByTestId("ticket-description")
      .fill("I saved a search two days ago and have not had an alert (fictional).");
    await page.locator('input[type="file"]').setInputFiles(pngFile("screenshot.png"));
    await expect(page.getByTestId("ticket-attachment-list")).toContainText("screenshot.png");
    await expect(
      page.getByTestId("ticket-attachment-list").getByText(/Uploaded|Done|Complete/i),
    ).toBeVisible({
      timeout: 15_000,
    });
    await page.getByTestId("ticket-submit").click();
    await expect(page).toHaveURL(/\/buyer\/support\/TKT-\d+$/);
    const id = page.url().split("/").pop()!;
    const detail = page.getByTestId("ticket-detail");
    await expect(detail).toHaveAttribute("data-status", "open");
    await expect(
      detail.getByRole("heading", { level: 1, name: "Saved search alert not arriving" }),
    ).toBeVisible();
    // The description is the first message and carries the attachment: shown once.
    await expect(detail.getByTestId("ticket-message")).toHaveCount(1);
    await expect(detail.getByText(/I saved a search two days ago/)).toHaveCount(1);
    await expect(detail.getByTestId("ticket-attachment")).toContainText("screenshot.png");
    const row = await db.ticket.findUniqueOrThrow({ where: { publicId: id } });
    expect(row.status).toBe("open");

    await page.getByTestId("ticket-reply-send").click();
    await expect(page.getByText("Write a message before sending.")).toBeVisible();
    await page.getByTestId("ticket-reply-body").fill("It is the jute bag search (fictional).");
    await page.getByTestId("ticket-reply-send").click();
    await expect(detail.getByTestId("ticket-message")).toHaveCount(2);
    await expect(detail.getByTestId("ticket-message").last()).toBeFocused();
    await expectNoAxeViolations(page);
    await expectNoHorizontalOverflow(page);

    await page.goto("/buyer/support");
    await expect(
      page
        .getByTestId("tickets-list")
        .getByText("Saved search alert not arriving")
        .filter({ visible: true })
        .first(),
    ).toBeVisible();
    await page.goto("/help");
    await expect(page.getByTestId("help-my-tickets")).toContainText(id);
    await expect(page.getByTestId("help-create-ticket")).toHaveAttribute(
      "href",
      "/buyer/support/new",
    );
  });

  test("@WF-030 a closed ticket takes a reply: within 30 days it reopens, later the reply starts a linked ticket (RTKT-04, BR-TKT-18)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    await freshBuyer(page, "wf030-closed");
    const origin = new URL(test.info().project.use.baseURL!).origin;
    const open = async (subject: string) => {
      const created = await page.request.post("/api/v1/me/tickets", {
        headers: { origin },
        data: { category: "other", subject, description: "An old question that was answered (fictional)." },
      });
      expect(created.status(), await created.text()).toBe(201);
      return ((await created.json()) as { id: string }).id;
    };
    const DAY = 86_400_000;
    const recent = await open("Recent question");
    const old = await open("Old question");
    await db.ticket.update({
      where: { publicId: recent },
      data: { status: "closed", closedAt: new Date(Date.now() - 5 * DAY) },
    });
    await db.ticket.update({
      where: { publicId: old },
      data: { status: "closed", closedAt: new Date(Date.now() - 31 * DAY) },
    });

    // FF_TICKET_CUSTOMER_REOPEN (B-64 (c) approved): a Closed ticket is no longer read-only to the customer.
    await page.goto(`/buyer/support/${recent}`);
    const detail = page.getByTestId("ticket-detail");
    await expect(detail).toHaveAttribute("data-status", "closed");
    await expect(page.getByTestId("ticket-closed")).toHaveCount(0);
    await expect(page.getByTestId("ticket-reply-form")).toBeVisible();
    await expectNoAxeViolations(page);
    // Within 30 days of closing, the reply reopens the ticket to Assigned (BR-TKT-18).
    await page.getByTestId("ticket-reply-body").fill("Still there? (fictional)");
    await page.getByTestId("ticket-reply-send").click();
    await expect(detail).toHaveAttribute("data-status", "assigned");
    await expect(page.getByTestId("ticket-messages")).toContainText("Still there? (fictional)");
    expect(
      await db.ticket.findUniqueOrThrow({
        where: { publicId: recent },
        select: { status: true, closedAt: true },
      }),
    ).toEqual({ status: "assigned", closedAt: null });

    // After 30 days the reply starts a new ticket linked to the old one, which stays Closed (BR-TKT-06); the page
    // moves to the new ticket.
    await page.goto(`/buyer/support/${old}`);
    await expect(detail).toHaveAttribute("data-status", "closed");
    await page.getByTestId("ticket-reply-body").fill("Following up on the old question (fictional).");
    await page.getByTestId("ticket-reply-send").click();
    await expect(page).not.toHaveURL(new RegExp(`/buyer/support/${old}$`));
    const linked = await db.ticket.findFirstOrThrow({
      where: { linkedTicket: { publicId: old } },
      select: { publicId: true, status: true, subject: true },
    });
    expect(linked).toMatchObject({ status: "open", subject: "Old question" });
    await expect(page).toHaveURL(new RegExp(`/buyer/support/${linked.publicId}$`));
    await expect(detail).toHaveAttribute("data-status", "open");
    await expect(page.getByTestId("ticket-messages")).toContainText(
      "Following up on the old question (fictional).",
    );
    expect((await db.ticket.findUniqueOrThrow({ where: { publicId: old } })).status).toBe("closed");
    await page.reload();
    await expect(page.getByTestId("ticket-messages")).toContainText(
      "Following up on the old question (fictional).",
    );
  });

  test("@WF-030 another buyer's ticket is not found (RTKT-03 404, nothing leaks)", async ({
    page,
    browser,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.skip(test.info().project.name !== WIDE, "ownership boundary, one width is enough");
    const other = await browser.newPage();
    await freshBuyer(other, "wf030-owner");
    const origin = new URL(test.info().project.use.baseURL!).origin;
    const created = await other.request.post("/api/v1/me/tickets", {
      headers: { origin },
      data: {
        category: "other",
        subject: "Private matter",
        description: "Something only I should see (fictional).",
      },
    });
    const { id } = (await created.json()) as { id: string };
    await other.close();

    await freshBuyer(page, "wf030-intruder");
    await page.goto(`/buyer/support/${id}`);
    await expect(page.getByTestId("ticket-not-found")).toBeVisible();
    await expect(page.getByText("Private matter")).toHaveCount(0);
    expect((await page.request.get(`/api/v1/me/tickets/${id}`)).status()).toBe(404);
  });
});
