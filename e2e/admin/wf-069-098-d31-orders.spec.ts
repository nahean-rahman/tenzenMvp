// D-31 order and shipment operations (founder approval of B-32, B-84, B-85, B-86, B-87; 12 Dec 2026):
// - WF-069 `/admin/orders/:id`: several shipments listed (FF_MULTI_SHIPMENT, BR-SHP-12), Unlock Documents (AORD-09,
//   FF_ORDER_DOCUMENT_LOCKS, BR-ORD-34) and Reassign Shipment to another order of the same parties (AORD-12,
//   FF_SHIPMENT_REASSIGN, BR-SHP-11), each with a reason and an audit row.
// - WF-098 `/admin/shipments/:id`: Set Exception opens an EXC- incident with type, severity, impact and its timeline
//   (FF_SHIPMENT_INCIDENTS, BR-SHP-09), Add Update, Resolve Exception (ASHP-06/07; BR-ORD-33).
// - WF-026 `/buyer/orders/:id` and WF-050 `/supplier/orders/:id` list every shipment of an order (BR-SHP-12).
// Each journey runs when its flags are on in the run (d31-flags.ts) and skips otherwise. Every fixture is new and
// fictional in the run's throwaway database.
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "../design-system/helpers";
import { NEEDS_DB, NEEDS_STAFF_FIXTURE, REMOTE, STAFF_FIXTURE_AVAILABLE } from "../remote";
import { releaseStaffFixtures } from "../auth/staff-api";
import { createUser } from "../auth/helpers";
import { pickOption, signInFresh } from "../supplier/helpers";
import { auditRows, db, loaded, ready, staffPage } from "./fixtures";
import { makeOrder, makeShipment, parties } from "./order-fixtures";
import { flagsOffNote, flagsOn } from "./d31-flags";

test.afterAll(async () => releaseStaffFixtures());

async function open(page: Page, path: string) {
  await page.goto(path);
  await ready(page);
  await loaded(page);
}

async function checkPage(page: Page) {
  await expectNoHorizontalOverflow(page);
  await expectNoAxeViolations(page);
}

/** A locked PI on the order (BR-ORD-34: an order document locks on upload). */
async function lockedDocument(orderId: string, uploadedById: string) {
  const id = randomUUID();
  const file = await db.fileObject.create({
    data: {
      id,
      storageKey: `private/order_document/${id}.pdf`,
      driver: "local",
      visibility: "private",
      mime: "application/pdf",
      sizeBytes: 4096,
      sha256: id.replace(/-/g, "").padEnd(64, "0"),
      originalName: "proforma-invoice.pdf",
      purpose: "order_document",
      status: "attached",
      ownerId: uploadedById,
    },
  });
  return db.document.create({
    data: {
      ownerType: "order",
      ownerId: orderId,
      kind: "pi",
      fileObjectId: file.id,
      fileName: "proforma-invoice.pdf",
      sizeBytes: 4096,
      status: "approved",
      uploadedById,
      locked: true,
    },
  });
}

test.describe("@WF-069 D-31 order interventions", () => {
  test("@WF-069 several shipments, Unlock a Document and Reassign Shipment (reason, audit, no status change)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);
    const keys = ["FF_MULTI_SHIPMENT", "FF_ORDER_DOCUMENT_LOCKS", "FF_SHIPMENT_REASSIGN"] as const;
    test.skip(!(await flagsOn(keys)), flagsOffNote(keys));
    test.setTimeout(180_000);
    const p = await parties();
    const a = await makeOrder(p, "shipped");
    const b = await makeOrder(p, "shipped");
    const s1 = await makeShipment(a.id, "departed");
    const s2 = await makeShipment(a.id, "picked_up");
    const doc = await lockedDocument(a.id, p.buyerUserId);

    await staffPage(page, ["operations"]);
    await open(page, `/admin/orders/${a.publicId}`);
    const ships = page.getByTestId("order-shipments");
    await expect(ships.getByRole("heading", { name: "Shipments (2)" })).toBeVisible();
    await expect(ships.getByTestId("order-shipments-rule")).toContainText("least advanced shipment");
    await expect(ships).toContainText(s1.publicId);
    await expect(ships).toContainText(s2.publicId);
    await expect(page.getByTestId("locked-documents")).toContainText("1 document is locked.");
    await checkPage(page);

    // Unlock a Document (AORD-09, B-85: one document): a reason is required.
    await expect(page.getByTestId("action-unlock_documents")).toHaveText("Unlock a Document");
    await page.getByTestId("action-unlock_documents").click();
    const unlock = page.getByRole("alertdialog", { name: `Unlock a document of ${a.publicId}?` });
    await expect(unlock).toBeVisible();
    await expect(unlock.getByTestId("unlock-document-name")).toHaveText(doc.fileName ?? "proforma-invoice.pdf");
    await expectNoAxeViolations(page);
    await unlock.getByTestId("unlock-dialog-confirm").click();
    await expect(unlock.getByText(/at least 3 characters/)).toBeVisible();
    await unlock.getByTestId("unlock-dialog-reason").fill("Supplier uploaded the PI of another order (fictional)");
    await unlock.getByTestId("unlock-dialog-confirm").click();
    await expect(unlock).toHaveCount(0);
    await expect.poll(async () => (await db.document.findUniqueOrThrow({ where: { id: doc.id } })).locked).toBe(false);
    expect(await auditRows("order.documents_unlocked", { entityId: a.id })).toHaveLength(1);
    await expect(page.getByTestId("action-unlock_documents")).toHaveCount(0);

    // Reassign Shipment (AORD-12): to another order of the same buyer and supplier.
    await page.getByTestId(`reassign-${s2.publicId}`).click();
    const move = page.getByRole("alertdialog", { name: `Reassign shipment ${s2.publicId}?` });
    await expect(move).toBeVisible();
    await move.getByTestId("reassign-target").fill("not-an-order");
    await move.getByTestId("reassign-dialog-reason").fill("Booked under the wrong order (fictional)");
    await move.getByTestId("reassign-dialog-confirm").click();
    await expect(move.getByText("Enter the order ID, for example ORD-24031.")).toBeVisible();
    await expectNoAxeViolations(page);
    await move.getByTestId("reassign-target").fill(b.publicId);
    await move.getByTestId("reassign-dialog-confirm").click();
    await expect(move).toHaveCount(0);
    await expect(ships).not.toContainText(s2.publicId);
    await expect(ships.getByRole("heading", { name: "Shipments", exact: true })).toBeVisible();
    expect((await db.shipment.findUniqueOrThrow({ where: { id: s2.id } })).orderId).toBe(b.id);
    for (const o of [a, b]) expect((await db.order.findUniqueOrThrow({ where: { id: o.id } })).status).toBe("shipped");
    expect(await auditRows("shipment.reassigned", { entityId: s2.id })).toHaveLength(2);
    await checkPage(page);
  });
});

test.describe("@WF-098 D-31 shipment incidents", () => {
  test("@WF-098 Set Exception opens an EXC- incident (type, severity, impact, timeline); Add Update; Resolve", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);
    const keys = ["FF_SHIPMENT_INCIDENTS"] as const;
    test.skip(!(await flagsOn(keys)), flagsOffNote(keys));
    test.setTimeout(180_000);
    const p = await parties();
    const o = await makeOrder(p, "in_transit");
    const s = await makeShipment(o.id, "in_transit");

    await staffPage(page, ["operations"]);
    await open(page, `/admin/shipments/${s.publicId}`);
    await expect(page.getByTestId("incidents-empty")).toBeVisible();
    await expect(page.getByTestId("action-resolve_exception")).toHaveCount(0);
    await page.getByTestId("action-open_exception").click();
    const dlg = page.getByRole("alertdialog", { name: `Set an exception on ${s.publicId}?` });
    await expect(dlg).toBeVisible();
    await expectNoAxeViolations(page);
    await dlg.getByTestId("exception-dialog-reason").fill("Container held for inspection at Hamburg (fictional)");
    await dlg.getByTestId("exception-dialog-confirm").click();
    await expect(dlg.getByText("Choose the exception type.")).toBeVisible();
    await pickOption(page, /^Type/, "Customs hold");
    await pickOption(page, /^Severity/, "High");
    await dlg.getByTestId("exception-impact").fill("ETA 03 → 06 Dec (+3 days)");
    await dlg.getByTestId("exception-dialog-confirm").click();
    await expect(dlg).toHaveCount(0);

    const incident = page.getByTestId("incident").first();
    await expect(incident).toHaveAttribute("data-incident-status", "open");
    await expect(incident).toContainText(/EXC-\d+/);
    await expect(incident).toContainText("Customs hold");
    await expect(incident.getByTestId("incident-severity")).toHaveText("High");
    await expect(incident.getByTestId("incident-impact-value")).toContainText("ETA 03 → 06 Dec (+3 days)");
    await expect(incident.getByRole("list", { name: /Incident timeline/ })).toContainText("Exception opened");
    await expect(page.locator('[data-signal="shipment_exception"]').first()).toBeVisible();
    await checkPage(page);

    // Add Update: a timeline entry with a new severity.
    await incident.getByTestId("incident-add-update").click();
    const upd = page.getByRole("alertdialog", { name: /Add an update to EXC-/ });
    await upd.getByTestId("incident-update-dialog-reason").fill("Carrier notice received (fictional)");
    await pickOption(page, /^Severity/, "Medium");
    await upd.getByTestId("incident-update-dialog-confirm").click();
    await expect(upd).toHaveCount(0);
    await expect(incident.getByTestId("incident-severity")).toHaveText("Medium");
    const timeline = incident.getByRole("list", { name: /Incident timeline/ });
    await expect(timeline).toContainText("Update added");
    await expect(timeline).toContainText("Carrier notice received (fictional)");
    await expect(timeline).toContainText("Changed severity.");

    // Resolve Exception: the flag clears, the incident is kept as resolved.
    await page.getByTestId("action-resolve_exception").click();
    const res = page.getByRole("alertdialog", { name: `Resolve the customs hold on ${s.publicId}?` });
    await res.getByTestId("resolve-dialog-reason").fill("Released by customs (fictional)");
    await res.getByTestId("resolve-dialog-confirm").click();
    await expect(res).toHaveCount(0);
    await expect(incident).toHaveAttribute("data-incident-status", "resolved");
    await expect(timeline).toContainText("Exception resolved");
    await expect(page.getByTestId("action-open_exception")).toBeVisible();
    expect((await db.shipment.findUniqueOrThrow({ where: { id: s.id } })).exceptionType).toBeNull();
    expect((await auditRows("shipment.exception_opened", { entityId: s.id })).length).toBe(1);
    await checkPage(page);
  });
});

test.describe("@WF-026 @WF-050 D-31 several shipments on the party order pages", () => {
  test("@WF-026 @WF-050 the buyer and the supplier see every shipment of the order", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    const keys = ["FF_MULTI_SHIPMENT"] as const;
    test.skip(!(await flagsOn(keys)), flagsOffNote(keys));
    test.setTimeout(120_000);
    const p = await parties();
    const o = await makeOrder(p, "shipped");
    const s1 = await makeShipment(o.id, "departed");
    const s2 = await makeShipment(o.id, "picked_up");
    const buyer = await db.user.findUniqueOrThrow({ where: { id: p.buyerUserId }, select: { email: true } });

    await signInFresh(page, buyer.email);
    await open(page, `/buyer/orders/${o.publicId}`);
    const card = page.getByTestId("order-shipment");
    await expect(card.getByRole("heading", { name: "Shipping (2 shipments)" })).toBeVisible();
    await expect(card.getByTestId("order-shipments-rule")).toContainText("You confirm the delivery once");
    await expect(card.getByTestId("order-shipment-item")).toHaveCount(2);
    await expect(card).toContainText(s1.publicId);
    await expect(card).toContainText(s2.publicId);
    await expect(card.getByRole("link", { name: `View tracking for ${s2.publicId}` })).toHaveAttribute(
      "href",
      `/buyer/shipments/${s2.publicId}`,
    );
    await checkPage(page);

    const sup = await createUser({ tag: `d31-sup-${o.publicId.slice(4)}`, name: "Rahim Uddin (fictional)" });
    await db.membership.create({
      data: { id: randomUUID(), userId: sup.id, companyKind: "supplier", supplierCompanyId: p.supplierId, role: "owner" },
    });
    // The supplier signs in on a clean session (the buyer's session cookie would refuse a second sign-in).
    await page.context().clearCookies();
    await signInFresh(page, sup.email);
    await open(page, `/supplier/orders/${o.publicId}`);
    const section = page.getByTestId("order-shipment");
    await expect(section.getByRole("heading", { name: "Shipments (2)" })).toBeVisible();
    await expect(section.getByTestId("order-shipments-rule")).toContainText("least advanced shipment");
    await expect(section.getByTestId("order-shipment-link")).toHaveCount(2);
    await checkPage(page);
  });
});
