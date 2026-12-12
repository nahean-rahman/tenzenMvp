// B-23 / BR-ORD-26 (approved D-31; FF_SUPPLIER_REVIEWS): the buyer rates the supplier on a Completed order (WF-026,
// ORD-14) and the rating shows on the supplier's public profile (WF-009, CATL-06 + JSON-LD aggregateRating) and its
// directory card (WF-008, CATL-05). A viewer sees no form. Fictional companies in the run's throwaway database.
// The flag is switched on for this spec through its feature_flags row (the registry default is off until the
// founder's release flip) and restored afterwards; the server's flag cache is 10 s, so the spec polls CFG-01.
import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { db, isolateClient } from "../auth/helpers";
import { apiSession, signInOn } from "../journeys/m3-helpers";
import { NEEDS_DB, REMOTE } from "../remote";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "../supplier/helpers";
import {
  buyerCompany,
  markCompleted,
  placeOrder,
  supplierWithProduct,
  token,
} from "./m4-order-fixtures";

const FLAG = "FF_SUPPLIER_REVIEWS";
let before: { enabled: boolean } | null = null;

async function flagIs(request: APIRequestContext, on: boolean) {
  await expect
    .poll(
      async () => {
        const res = await request.get("/api/v1/config");
        return ((await res.json()) as { features: Record<string, boolean> }).features[FLAG];
      },
      { timeout: 20_000, intervals: [1_000] },
    )
    .toBe(on);
}

test.describe.configure({ mode: "serial" });

// The flag row is global to the app under test, so the spec runs in one width project only (375 px, the tightest
// layout); five projects toggling and restoring the same row in parallel would race each other.
const ONLY_PROJECT = "chromium-375";

test.beforeAll(async ({ browserName: _b }, info) => {
  if (REMOTE || info.project.name !== ONLY_PROJECT) return;
  before = await db.featureFlag.findUnique({ where: { key: FLAG }, select: { enabled: true } });
  await db.featureFlag.upsert({
    where: { key: FLAG },
    create: { id: randomUUID(), key: FLAG, enabled: true },
    update: { enabled: true },
  });
});

test.afterAll(async ({ browserName: _b }, info) => {
  if (REMOTE || info.project.name !== ONLY_PROJECT) return;
  if (before)
    await db.featureFlag.update({ where: { key: FLAG }, data: { enabled: before.enabled } });
  else await db.featureFlag.deleteMany({ where: { key: FLAG } });
});

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== ONLY_PROJECT, "flag-toggling spec runs in one width project");
  await isolateClient(page);
});

test("@WF-026 @WF-009 @WF-008 the owner rates the supplier on a Completed order; the profile and card show the rating", async ({
  page,
  request,
}) => {
  test.skip(REMOTE, NEEDS_DB);
  test.setTimeout(180_000);
  await flagIs(request, true);
  const tok = token();
  const b = await buyerCompany(`wf026v-${tok.slice(0, 6)}`);
  const s = await supplierWithProduct(`wf026v-${tok.slice(6, 12)}`);
  const { orderId } = await placeOrder(b, s, "in_transit", { quantity: 700 });
  const buyer = await apiSession(b.owner.email);
  const conf = await buyer.post(`/api/v1/buyer/orders/${orderId}/confirm-delivery`, {
    headers: { "idempotency-key": randomUUID() },
    data: { condition: "good" },
  });
  expect(conf.status(), await conf.text()).toBe(200);
  await buyer.dispose();
  await markCompleted(orderId);
  const company = await db.supplierCompany.findUniqueOrThrow({
    where: { publicId: s.publicId },
    select: { slug: true },
  });
  const profilePath = `/s/${company.slug}-${s.publicId}`;

  // No reviews yet: no rating on the profile, no aggregateRating.
  await page.goto(profilePath);
  await expect(page.getByTestId("supplier-profile")).toBeVisible();
  await expect(page.getByTestId("profile-rating")).toHaveCount(0);
  expect(await page.getByTestId("jsonld-organization").textContent()).not.toContain(
    "aggregateRating",
  );

  // A viewer reads the Completed order but gets no review form.
  await signInOn(page, b.viewer.email);
  await page.goto(`/buyer/orders/${orderId}`);
  await expect(page.getByTestId("order-status")).toContainText("Completed");
  await expect(page.getByTestId("order-review-form")).toHaveCount(0);

  // The owner: the form validates the rating, then stores 4 stars with a comment.
  await signInOn(page, b.owner.email);
  await page.goto(`/buyer/orders/${orderId}`);
  const form = page.getByTestId("order-review-form");
  await expect(form).toBeVisible();
  await expect(form.getByRole("heading", { name: "Rate this supplier" })).toBeVisible();
  await expectNoAxeViolations(page);
  await form.getByTestId("order-review-submit").click();
  await expect(form).toContainText("Choose a rating from 1 to 5 stars.");
  await form.getByRole("radio", { name: /4 stars/ }).click();
  await form
    .getByTestId("order-review-comment-input")
    .fill("Packed well and shipped on time (fictional).");
  await form.getByTestId("order-review-submit").click();
  const stored = page.getByTestId("order-review");
  await expect(stored).toBeVisible();
  await expect(stored.getByRole("img", { name: "4 out of 5 stars" })).toBeVisible();
  await expect(stored.getByTestId("order-review-comment")).toHaveText(
    "Packed well and shipped on time (fictional).",
  );
  await expect(page.getByTestId("order-review-form")).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  const order = await db.order.findUniqueOrThrow({
    where: { publicId: orderId },
    select: { id: true },
  });
  expect(await db.supplierReview.findUniqueOrThrow({ where: { orderId: order.id } })).toMatchObject(
    { rating: 4, authorUserId: b.owner.id },
  );

  // Reload: the stored review stays read-only.
  await page.reload();
  await expect(page.getByTestId("order-review")).toBeVisible();
  await expect(page.getByTestId("order-review-form")).toHaveCount(0);

  // WF-009 profile: rating in the header and the Organization aggregateRating.
  await page.goto(profilePath);
  await expect(page.getByTestId("profile-rating")).toContainText("4.0");
  await expect(page.getByTestId("profile-rating")).toContainText("1 review");
  const ld = JSON.parse((await page.getByTestId("jsonld-organization").textContent())!) as Record<
    string,
    unknown
  >;
  expect(ld.aggregateRating).toEqual({
    "@type": "AggregateRating",
    ratingValue: "4.0",
    reviewCount: 1,
    bestRating: "5",
    worstRating: "1",
  });
  await expectNoAxeViolations(page);

  // WF-008 directory card (CATL-05): the same rating.
  await page.goto(`/suppliers?q=${encodeURIComponent(s.companyName)}`);
  const card = page.getByRole("article").filter({ hasText: s.companyName }).first();
  await expect(card.getByTestId("supplier-card-rating")).toContainText("4.0");
});

test("@WF-026 @WF-009 flag off: no review form and no rating anywhere", async ({
  page,
  request,
}) => {
  test.skip(REMOTE, NEEDS_DB);
  test.setTimeout(150_000);
  await db.featureFlag.update({ where: { key: FLAG }, data: { enabled: false } });
  await flagIs(request, false);
  const tok = token();
  const b = await buyerCompany(`wf026w-${tok.slice(0, 6)}`);
  const s = await supplierWithProduct(`wf026w-${tok.slice(6, 12)}`);
  const { orderId } = await placeOrder(b, s, "in_transit", { quantity: 700 });
  await markCompleted(orderId);
  await signInOn(page, b.owner.email);
  await page.goto(`/buyer/orders/${orderId}`);
  await expect(page.getByTestId("order-status")).toContainText("Completed");
  await expect(page.getByTestId("order-review-form")).toHaveCount(0);
  await expect(page.getByTestId("order-review")).toHaveCount(0);
});
