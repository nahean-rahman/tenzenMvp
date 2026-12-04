// WF-109 / CRON-08 dispute auto-close with the controllable clock (T5-21; BR-DSP-10, F-DSP-07, scope §9 D7): a dispute
// resolved through the real case actions closes 7 days after `resolved_at` and not before, as the system actor, with no
// notice to the parties; a re-run is a no-op; Open / Investigating disputes are never auto-closed; both the staff case
// (WF-073) and the party case (WF-105) then read Closed and read-only. The cron route answers 401 without the Bearer
// secret, with a wrong one and to a staff session.
//
// Clock: the cron route honours `now` only with APP_ENV development/test (server/http/cron.ts). The job closes every
// due dispute in the shared run database, so this spec never moves the clock past real time: it backdates its own
// dispute's resolution by 8 days and runs the job at resolved_at + 7 d − 1 min (nothing of a parallel test is due then)
// and at real now. For the same reason it runs in ONE project: a second width's run at real now would close this
// width's backdated dispute before its "not yet due" check. The closed case UI is covered at every width by the manual
// close in wf-072-073-106-109-disputes.spec.ts.
import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "../design-system/helpers";
import { NEEDS_TEST_CLOCK } from "../journeys/m3-helpers";
import { REMOTE } from "../remote";
import { loaded, ready, staffPage } from "./fixtures";
import {
  DAY,
  auditOf,
  db,
  disputeOrder,
  disputeRow,
  disputeWorld,
  noticesOf,
  openDisputeApi,
  pagePost,
  partyPage,
  paymentRow,
  runAutoClose,
} from "./dispute-fixtures";

const ONCE = "chromium-1280";

test.beforeEach(() => {
  test.skip(REMOTE, NEEDS_TEST_CLOCK);
  test.skip(
    test.info().project.name !== ONCE,
    "CRON-08 moves shared database state; one width is enough",
  );
});

test.describe("@WF-109 CRON-08 dispute auto-close", () => {
  test("@WF-109 @WF-073 @WF-105 a resolved dispute closes 7 days after resolution, not before; open cases stay open", async ({
    page,
    request,
    browser,
  }) => {
    test.setTimeout(180_000);
    const w = await disputeWorld();
    const { orderId, payment } = await disputeOrder(w, "delivered", {
      payment: "pending_clearance",
    });
    const other = await disputeOrder(w, "delivered", { payment: "pending_clearance" });
    const id = await openDisputeApi(w.buyer.owner, "buyer", orderId, { category: "wrong_item" });
    const stillOpen = await openDisputeApi(w.buyer.owner, "buyer", other.orderId, {
      category: "damaged",
    });

    await staffPage(page, ["disputes"]);
    expect(
      (await pagePost(page, `/api/v1/admin/disputes/${id}/start-investigation`, {})).status,
    ).toBe(200);
    const resolved = await pagePost(page, `/api/v1/admin/disputes/${id}/resolve`, {
      decision: "replacement",
      notes: "Supplier ships 300 replacement bags of the right colour (fictional).",
    });
    expect(resolved.status).toBe(200);
    expect((await paymentRow(payment!.id)).status).toBe("pending_clearance");
    const noticesBefore = (await noticesOf(id)).length;

    // Backdate this dispute only (8 days), and its open sibling's age (30 days: age alone never closes a case).
    const row = await disputeRow(id);
    const resolvedAt = new Date(Date.now() - 8 * DAY);
    await db.dispute.update({
      where: { id: row.id },
      data: {
        createdAt: new Date(resolvedAt.getTime() - 2 * DAY),
        investigationStartedAt: new Date(resolvedAt.getTime() - DAY),
        resolvedAt,
      },
    });
    await db.dispute.update({
      where: { publicId: stillOpen },
      data: { createdAt: new Date(Date.now() - 30 * DAY) },
    });

    // Auth: no secret, a wrong secret, a staff session → 401; nothing changes.
    expect((await request.get("/api/cron/disputes-auto-close")).status()).toBe(401);
    expect(
      (
        await runAutoClose(request, undefined, "wrong-secret-0000000000000000000000000000")
      ).status(),
    ).toBe(401);
    expect((await page.request.get("/api/cron/disputes-auto-close")).status()).toBe(401);
    expect((await disputeRow(id)).status).toBe("resolved");

    // One minute before resolved_at + 7 d: not due.
    const early = await runAutoClose(request, new Date(resolvedAt.getTime() + 7 * DAY - 60_000));
    expect(early.status()).toBe(200);
    expect(((await early.json()) as { affectedIds: string[] }).affectedIds).not.toContain(id);
    expect((await disputeRow(id)).status).toBe("resolved");

    // At real now (resolved_at + 8 d): closed by the system, no notice; the open dispute is untouched.
    const due = await runAutoClose(request, new Date());
    expect(due.status()).toBe(200);
    const body = (await due.json()) as { job: string; affectedIds: string[] };
    expect(body.job).toBe("disputes-auto-close");
    expect(body.affectedIds).toContain(id);
    expect(body.affectedIds).not.toContain(stillOpen);
    const closed = await disputeRow(id);
    expect(closed.status).toBe("closed");
    expect(closed.closedAt).not.toBeNull();
    expect(closed.decision).toBe("replacement");
    const audit = await db.auditLog.findFirstOrThrow({
      where: { entityId: row.id, action: "dispute.closed" },
    });
    expect(audit.actorId).toBeNull();
    expect((await auditOf(row.id)).filter((a) => a === "dispute.closed")).toHaveLength(1);
    expect((await noticesOf(id)).length).toBe(noticesBefore);
    expect((await disputeRow(stillOpen)).status).toBe("open");
    expect((await paymentRow(other.payment!.id)).status).toBe("on_hold");

    // Idempotent.
    const again = await runAutoClose(request, new Date(Date.now() + 60_000));
    expect(((await again.json()) as { affectedIds: string[] }).affectedIds).not.toContain(id);
    expect((await auditOf(row.id)).filter((a) => a === "dispute.closed")).toHaveLength(1);

    // Staff case: Closed, no actions; the timeline shows the close.
    await page.goto(`/admin/disputes/${id}`);
    await ready(page);
    await loaded(page);
    await expect(page.getByTestId("dispute-status")).toContainText("Closed");
    await expect(page.getByTestId("no-actions")).toHaveText("This dispute is closed.");
    await expect(
      page.getByTestId("dispute-stages").locator('[data-stage="closed"]'),
    ).toHaveAttribute("data-state", "done");
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
    // Party case: Closed, read-only conversation, decision kept.
    const buyer = await partyPage(browser, w.buyer.owner);
    await buyer.goto(`/buyer/orders/${orderId}/dispute?case=${id}`);
    await ready(buyer);
    await expect(buyer.getByTestId("dispute-status")).toContainText("Closed");
    await expect(buyer.getByTestId("dispute-decision")).toContainText("Replacement");
    await expect(
      buyer.getByText("This dispute is closed. The conversation is read only."),
    ).toBeVisible();
    await expect(buyer.getByTestId("dispute-composer")).toHaveCount(0);
    await expectNoHorizontalOverflow(buyer);
    await buyer.context().close();
  });
});
