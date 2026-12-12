// WF-071 clearance boundary and dispute hold (T5-20; CLAUDE.md "An order becomes clearance-eligible 3 days after
// confirmation" and "An open dispute holds clearance"; BR-PAY-03/04/05, ADR-011 items 2–3, CTO D2/D3/D7; PAY-04/05,
// ORD-08, CRON-05, DSP-01, ADSP-03/08).
// 1. The buyer confirms delivery (ORD-08): the payment moves to Pending Clearance with `clearance_eligible_at` exactly
//    72 h after the confirmation; the queue shows it as Upcoming "Eligible on <date>" and PAY-05 refuses it (409
//    not_yet).
// 2. The controllable job clock: CRON-05 (orders-auto-confirm) takes `now` in test, so two deliveries are confirmed at
//    3 days − 10 min ago and 3 days + 10 min ago (job time). Across that boundary one is Eligible and clears through the
//    UI, the other is Upcoming and is refused. The eligibility predicate itself always reads the server clock (CTO D2:
//    a query, not a job). Runs once (chromium-1280): the job confirms every due order of the run's database, so
//    parallel viewport projects would confirm each other's orders at the wrong job time.
// 3. An open dispute (DSP-01 by the buyer) holds an eligible payment: Blocked "Held: dispute", no Clear and no Release
//    offered, PAY-05 409 blockedBy dispute and PAY-07 409 holdSource dispute; a Finance hold placed while the dispute is
//    open moves to the dispute on release; resolving the dispute (ADSP-08) releases the hold and Finance clears it.
import { expect, test, type Page } from "@playwright/test";
import { formatDate } from "@tenzen/shared";
import { DEV_ONLY_CRON_SECRET } from "../../apps/web/src/env";
import { NEEDS_STAFF_FIXTURE, REMOTE } from "../remote";
import {
  DAY,
  api,
  auditActions,
  checkPage,
  db,
  eligible,
  finOrder,
  finPayment,
  finWorld,
  loaded,
  newPage,
  open,
  shown,
  staffPage,
  userPage,
} from "./finance-fixtures";

test.beforeEach(() => {
  test.skip(REMOTE, NEEDS_STAFF_FIXTURE);
});

const HOUR = 3_600_000;
const OPS = "/admin/finance?tab=operations";
const payment = (orderId: string) => db.payment.findFirstOrThrow({ where: { orderId } });
const blockedBy = (r: { body: Record<string, unknown> | null }) =>
  (r.body?.error as { details?: { blockedBy?: string; holdSource?: string } } | undefined)?.details;

async function view(page: Page, v: "all" | "eligible" | "upcoming" | "blocked", q: string) {
  await open(page, v === "all" ? OPS : `${OPS}&view=${v}`);
  await page.getByTestId("clearance-search").fill(q);
  await page.getByTestId("clearance-search-submit").click();
  await loaded(page);
}

const clearance = (page: Page, kind: string) =>
  page
    .getByTestId("clearance-queue")
    .locator(`[data-clearance="${kind}"]`)
    .filter({ visible: true });

test.describe("@WF-071 clearance eligibility: 3 days after confirmation", () => {
  test("@WF-071 buyer confirms delivery → Pending Clearance, eligible exactly 72 h later: Upcoming and refused until then", async ({
    page,
    browser,
  }) => {
    test.setTimeout(180_000);
    const w = await finWorld();
    const o = await finOrder(w, "delivered", { confirmed: false });
    await finPayment(o.id, "awaiting", { eligibleAt: null });
    const buyer = await newPage(browser);
    await userPage(buyer, w.buyer.members.owner.email);
    const confirm = await api(
      buyer,
      "POST",
      `/api/v1/buyer/orders/${o.publicId}/confirm-delivery`,
      {
        condition: "good",
      },
    );
    expect(confirm.status, JSON.stringify(confirm.body)).toBe(200);
    await buyer.context().close();

    const row = await db.order.findUniqueOrThrow({ where: { id: o.id } });
    expect(row.deliveryConfirmedAt).not.toBeNull();
    // FF_PAYMENT_INSTALMENTS on (B-13 approved D-31, BR-PAY-08): Pending Clearance needs the full amount received AND the
    // delivery confirmed, so the confirmation alone leaves the payment Awaiting with no eligibility date.
    let p = await payment(o.id);
    expect([p.status, p.clearanceEligibleAt]).toEqual(["awaiting", null]);
    // Finance records the full receipt (PAY-03) after the confirmation: the payment moves to Pending Clearance, still
    // eligible exactly 72 h after the confirmation (not after the receipt).
    await staffPage(page, ["finance"]);
    const receipt = await api(page, "POST", `/api/v1/admin/finance/payments/${p.id}/record-received`, {
      receivedAt: new Date(Date.now() - 60_000).toISOString(),
      reference: `E2E-RCPT-${w.tok.slice(0, 6)}`,
    });
    expect(receipt.status, JSON.stringify(receipt.body)).toBe(200);
    p = await payment(o.id);
    expect(p.status).toBe("pending_clearance");
    expect(p.receivedAmountMinor).toBe(p.amountMinor);
    expect(p.clearanceEligibleAt!.getTime() - row.deliveryConfirmedAt!.getTime()).toBe(72 * HOUR);

    await view(page, "upcoming", w.tok);
    await expect(shown(page.getByTestId(`details-${o.publicId}`))).toBeVisible();
    await expect(clearance(page, "not_yet").first()).toContainText(
      `Eligible on ${formatDate(p.clearanceEligibleAt!)}`,
    );
    await expect(page.getByTestId(`clear-${o.publicId}`)).toHaveCount(0);
    await checkPage(page, "upcoming");
    await view(page, "eligible", w.tok);
    await expect(page.getByTestId(`details-${o.publicId}`)).toHaveCount(0);
    const r = await api(page, "POST", `/api/v1/admin/finance/payments/${p.id}/clear`, {});
    expect(r.status).toBe(409);
    expect(blockedBy(r)?.blockedBy).toBe("not_yet");
    expect((await payment(o.id)).status).toBe("pending_clearance");
    expect((await db.order.findUniqueOrThrow({ where: { id: o.id } })).status).toBe("delivered");
  });

  test("@WF-071 job clock: confirmed 3 days + 10 min ago clears through the UI; 3 days − 10 min ago is Upcoming and refused", async ({
    page,
  }, info) => {
    test.skip(
      info.project.name !== "chromium-1280",
      "CRON-05 confirms every due order of the run: once (chromium-1280)",
    );
    test.setTimeout(180_000);
    const w = await finWorld();
    const now = Date.now();
    const auth = { authorization: `Bearer ${process.env.CRON_SECRET || DEV_ONLY_CRON_SECRET}` };
    const runAt = async (at: Date) => {
      const res = await page.request.get(`/api/cron/orders-auto-confirm?now=${at.toISOString()}`, {
        headers: auth,
      });
      expect(res.status(), await res.text()).toBe(200);
    };
    // Early: due (and confirmed by the job) at 3 days + 10 min before now.
    const earlyAt = new Date(now - 3 * DAY - 10 * 60_000);
    const early = await finOrder(w, "delivered", {
      confirmed: false,
      autoConfirmDueAt: new Date(earlyAt.getTime() - 1000),
    });
    // B-13 (FF_PAYMENT_INSTALMENTS): Finance has recorded the full receipt (PAY-03) before the job confirms delivery.
    await finPayment(early.id, "received", { eligibleAt: null, receivedAt: new Date(now - 4 * DAY), reference: `E2E-RCPT-early` });
    await runAt(earlyAt);
    // Late: created after the first run, confirmed at 3 days − 10 min before now.
    const lateAt = new Date(now - 3 * DAY + 10 * 60_000);
    const late = await finOrder(w, "delivered", {
      confirmed: false,
      autoConfirmDueAt: new Date(lateAt.getTime() - 1000),
    });
    // B-13 (FF_PAYMENT_INSTALMENTS): Finance has recorded the full receipt (PAY-03) before the job confirms delivery.
    await finPayment(late.id, "received", { eligibleAt: null, receivedAt: new Date(now - 4 * DAY), reference: `E2E-RCPT-late` });
    await runAt(lateAt);

    const e = await payment(early.id);
    const l = await payment(late.id);
    expect(e.status).toBe("pending_clearance");
    expect(l.status).toBe("pending_clearance");
    expect(e.clearanceEligibleAt!.getTime()).toBe(earlyAt.getTime() + 3 * DAY);
    expect(l.clearanceEligibleAt!.getTime()).toBe(lateAt.getTime() + 3 * DAY);
    expect(
      (
        await db.order.findUniqueOrThrow({ where: { id: early.id } })
      ).deliveryConfirmedAt?.getTime(),
    ).toBe(earlyAt.getTime());

    await staffPage(page, ["finance"]);
    await view(page, "eligible", w.tok);
    await expect(shown(page.getByTestId(`clear-${early.publicId}`))).toBeVisible();
    await expect(page.getByTestId(`details-${late.publicId}`)).toHaveCount(0);
    await view(page, "upcoming", w.tok);
    await expect(shown(page.getByTestId(`details-${late.publicId}`))).toBeVisible();
    await expect(page.getByTestId(`clear-${late.publicId}`)).toHaveCount(0);
    const refused = await api(page, "POST", `/api/v1/admin/finance/payments/${l.id}/clear`, {});
    expect(refused.status).toBe(409);
    expect(blockedBy(refused)?.blockedBy).toBe("not_yet");

    await view(page, "eligible", w.tok);
    await shown(page.getByTestId(`clear-${early.publicId}`)).click();
    await page.getByTestId("clear-dialog-confirm").click();
    await expect(page.getByText("Payment cleared", { exact: true }).first()).toBeVisible();
    expect((await payment(early.id)).status).toBe("cleared");
    // FF_COMPLETE_ON_SETTLEMENT on (B-12 approved D-31, BR-ORD-20): Payment Cleared until the settlement is Paid.
    expect((await db.order.findUniqueOrThrow({ where: { id: early.id } })).status).toBe(
      "payment_cleared",
    );
    expect((await payment(late.id)).status).toBe("pending_clearance");
  });

  test("@WF-071 predicate boundary: eligible from clearance_eligible_at ≤ now (1 min ago clears, in 2 min refused)", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const w = await finWorld();
    const past = await eligible(w, { eligibleAt: new Date(Date.now() - 60_000) });
    const soonOrder = await finOrder(w, "delivered");
    const soon = await finPayment(soonOrder.id, "pending_clearance", {
      eligibleAt: new Date(Date.now() + 2 * 60_000),
    });
    await staffPage(page, ["finance"]);
    const r = await api(page, "POST", `/api/v1/admin/finance/payments/${soon.id}/clear`, {});
    expect(r.status).toBe(409);
    expect(blockedBy(r)?.blockedBy).toBe("not_yet");
    await view(page, "eligible", w.tok);
    await expect(page.getByTestId(`details-${soonOrder.publicId}`)).toHaveCount(0);
    await shown(page.getByTestId(`clear-${past.order.publicId}`)).click();
    await page.getByTestId("clear-dialog-confirm").click();
    await expect(page.getByText("Payment cleared", { exact: true }).first()).toBeVisible();
    expect((await payment(past.order.id)).status).toBe("cleared");
  });
});

test.describe("@WF-071 an open dispute holds clearance", () => {
  test("@WF-071 buyer opens a dispute on an eligible payment: held (no Clear, no Release, 409); resolved → released → cleared", async ({
    page,
    browser,
  }) => {
    test.setTimeout(300_000);
    const w = await finWorld();
    const e = await eligible(w);
    const fin = await staffPage(page, ["finance"]);
    await view(page, "eligible", w.tok);
    await expect(shown(page.getByTestId(`clear-${e.order.publicId}`))).toBeVisible();

    // DSP-01: the buyer Owner reports damaged goods.
    const buyer = await newPage(browser);
    await userPage(buyer, w.buyer.members.owner.email);
    const opened = await api(buyer, "POST", `/api/v1/buyer/orders/${e.order.publicId}/disputes`, {
      category: "damaged",
      description: "Twelve cartons crushed on arrival in Hamburg (fictional).",
    });
    expect(opened.status, JSON.stringify(opened.body)).toBe(201);
    const dispute = await db.dispute.findFirstOrThrow({ where: { orderId: e.order.id } });
    await buyer.context().close();
    let p = await payment(e.order.id);
    expect(p.status).toBe("on_hold");
    expect(p.holdSource).toBe("dispute");
    expect(p.onHoldFromStatus).toBe("pending_clearance");
    expect((await db.order.findUniqueOrThrow({ where: { id: e.order.id } })).hasOpenDispute).toBe(
      true,
    );

    // The queue: gone from Eligible, Blocked with "Held: dispute", nothing offered.
    await view(page, "eligible", w.tok);
    await expect(page.getByTestId(`details-${e.order.publicId}`)).toHaveCount(0);
    await view(page, "blocked", w.tok);
    await expect(shown(page.getByTestId(`details-${e.order.publicId}`))).toBeVisible();
    await expect(clearance(page, "dispute")).toHaveCount(1);
    for (const a of ["clear", "hold", "release", "receipt"])
      await expect(page.getByTestId(`${a}-${e.order.publicId}`)).toHaveCount(0);
    await checkPage(page, "blocked by dispute");
    const clear = await api(page, "POST", `/api/v1/admin/finance/payments/${p.id}/clear`, {});
    expect(clear.status).toBe(409);
    expect(blockedBy(clear)?.blockedBy).toBe("dispute");
    const release = await api(page, "POST", `/api/v1/admin/finance/payments/${p.id}/release`, {});
    expect(release.status).toBe(409);
    expect(blockedBy(release)?.holdSource).toBe("dispute");
    // The drawer says why.
    await shown(page.getByTestId(`details-${e.order.publicId}`)).click();
    await expect(page.getByTestId("drawer-hold-info")).toBeVisible();
    await expect(page.getByTestId("drawer-clear")).toHaveCount(0);
    await expect(page.getByTestId("drawer-release")).toHaveCount(0);
    await page.keyboard.press("Escape");

    // Disputes staff: start the investigation and resolve it (claim rejected) → the hold is released.
    const dsp = await newPage(browser);
    await staffPage(dsp, ["disputes"]);
    const inv = await api(
      dsp,
      "POST",
      `/api/v1/admin/disputes/${dispute.publicId}/start-investigation`,
      {},
    );
    expect(inv.status, JSON.stringify(inv.body)).toBe(200);
    const res = await api(dsp, "POST", `/api/v1/admin/disputes/${dispute.publicId}/resolve`, {
      decision: "claim_rejected",
      notes: "Photos show intact cartons at unloading (fictional).",
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    await dsp.context().close();
    p = await payment(e.order.id);
    expect(p.status).toBe("pending_clearance");
    expect(p.holdSource).toBeNull();
    expect((await db.order.findUniqueOrThrow({ where: { id: e.order.id } })).hasOpenDispute).toBe(
      false,
    );
    const pa = await auditActions({ entityId: p.id });
    expect(pa.filter((a) => /on_hold|hold/.test(a)).length, pa.join()).toBeGreaterThanOrEqual(1);
    expect(
      pa.some((a) => /release|pending_clearance/.test(a)),
      pa.join(),
    ).toBe(true);

    // Eligible again: Finance clears it.
    await view(page, "eligible", w.tok);
    await shown(page.getByTestId(`clear-${e.order.publicId}`)).click();
    await page.getByTestId("clear-dialog-confirm").click();
    await expect(page.getByText("Payment cleared", { exact: true }).first()).toBeVisible();
    p = await payment(e.order.id);
    expect(p.status).toBe("cleared");
    expect(p.clearedById).toBe(fin.id);
  });

  test("@WF-071 a Finance hold placed while a dispute is open moves to the dispute on release (stays held)", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const w = await finWorld();
    const o = await finOrder(w, "delivered", { hasOpenDispute: true });
    const p = await finPayment(o.id, "on_hold", {
      hold: { source: "finance", from: "pending_clearance" },
    });
    await staffPage(page, ["finance"]);
    await view(page, "blocked", w.tok);
    await shown(page.getByTestId(`release-${o.publicId}`)).click();
    await expect(
      page.getByRole("dialog", { name: `Release the hold on ${o.publicId}?` }),
    ).toContainText("If the order has an open dispute, the dispute keeps holding it.");
    await page.getByTestId("release-dialog-confirm").click();
    await expect(
      page.getByText("Finance hold released; dispute hold remains", { exact: true }).first(),
    ).toBeVisible();
    const row = await db.payment.findUniqueOrThrow({ where: { id: p.id } });
    expect(row.status).toBe("on_hold");
    expect(row.holdSource).toBe("dispute");
    expect(await auditActions({ entityId: p.id })).toContain("payment.hold_source_changed");
    await expect(page.getByTestId(`release-${o.publicId}`)).toHaveCount(0);
    await expect(clearance(page, "dispute")).toHaveCount(1);
  });
});
