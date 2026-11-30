// BR-NOT-17: the NPREF matrix (NPREF-01/02) controls the notifications the senders actually deliver. Notification types
// map to NPREF event keys through one table (notify/registry.ts NOTIFICATION_TYPE_EVENTS); the M1 senders (product
// moderation, verification) and the M2 registry templates all deliver through dispatchRendered, which honours the
// recipient's in-app and email switches. Account notices are not in the matrix and are always delivered.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NOTIFICATION_EVENT_KEYS } from "@tenzen/shared";
import { POST as createProduct } from "../../apps/web/src/app/api/v1/supplier/products/route";
import { POST as submitProduct } from "../../apps/web/src/app/api/v1/supplier/products/[productId]/submit/route";
import { POST as approve } from "../../apps/web/src/app/api/v1/admin/moderation/products/[productId]/approve/route";
import { PUT as putPrefs } from "../../apps/web/src/app/api/v1/me/notification-preferences/route";
import { NOTIFICATION_TEMPLATES, NOTIFICATION_TYPE_EVENTS, eventKeyFor } from "../../apps/web/src/server/notify/registry";
import { AUDIENCE_EVENTS } from "../../apps/web/src/server/services/account";
import { notifyStaff, notifySupplierMembers } from "../../apps/web/src/server/services/verification-notify";
import { type Jar, call, db, json } from "./_helpers";
import { categoryWithAttributes, completeProductBody, staff, verifiedSupplier } from "./_products";
import { staffWith2fa } from "./_staff";

afterAll(async () => db.$disconnect());

let A: Awaited<ReturnType<typeof verifiedSupplier>>;
let moderator: Awaited<ReturnType<typeof staff>>;
let category: Awaited<ReturnType<typeof categoryWithAttributes>>;

beforeAll(async () => {
  A = await verifiedSupplier();
  category = await categoryWithAttributes();
  moderator = await staff("moderator");
});

const setPrefs = async (jar: Jar, items: { event: string; inApp: boolean; email: boolean }[]) => {
  const res = await call(putPrefs, "/api/v1/me/notification-preferences", { method: "PUT", jar, body: { items } });
  expect(res.status).toBe(200);
};

async function approvedProduct(): Promise<string> {
  const body = await completeProductBody(A.owner.id, A.company.id, category.id);
  const created = await json(await call(createProduct, "/api/v1/supplier/products", { jar: A.owner.jar, body }));
  expect((await call(submitProduct, `/api/v1/supplier/products/${created.id}/submit`, { jar: A.owner.jar, params: { productId: created.id } })).status).toBe(200);
  const res = await call(approve, `/api/v1/admin/moderation/products/${created.id}/approve`, { jar: moderator.jar, params: { productId: created.id }, body: {} });
  expect(res.status).toBe(200);
  return created.id as string;
}

const approvalEmails = (productId: string) =>
  db.emailOutbox.count({ where: { toEmail: A.owner.email, text: { contains: `/supplier/products/${productId}` } } });
const approvalInApp = (productId: string) =>
  db.notification.count({ where: { userId: A.owner.id, type: "product.approved", link: `/supplier/products/${productId}` } });

describe("type → NPREF event table", () => {
  it("maps every type to a contract event key the matrix lists (or null for account notices); registry templates included", () => {
    for (const [type, event] of Object.entries(NOTIFICATION_TYPE_EVENTS)) {
      if (event === null) {
        expect(type.startsWith("account."), type).toBe(true);
        continue;
      }
      expect(NOTIFICATION_EVENT_KEYS as readonly string[], type).toContain(event);
      const listed = Object.values(AUDIENCE_EVENTS).some((events) => events.includes(event));
      expect(listed, `${type} → ${event} is not in any NPREF audience`).toBe(true);
    }
    for (const [type, def] of Object.entries(NOTIFICATION_TEMPLATES)) expect(eventKeyFor(type)).toBe(def.event);
    expect(eventKeyFor("product.approved")).toBe("product.moderation");
    expect(eventKeyFor("verification.approved")).toBe("verification.status");
    expect(() => eventKeyFor("made.up_type")).toThrow(/no NPREF event mapping/);
  });
});

describe("NPREF controls M1 product-moderation notifications (BR-NOT-11 via product.moderation)", () => {
  it("defaults: in-app and e-mail", async () => {
    const id = await approvedProduct();
    expect(await approvalInApp(id)).toBe(1);
    expect(await approvalEmails(id)).toBe(1);
  });

  it("e-mail off: the in-app notice is written, no e-mail is sent", async () => {
    await setPrefs(A.owner.jar, [{ event: "product.moderation", inApp: true, email: false }]);
    const id = await approvedProduct();
    expect(await approvalInApp(id)).toBe(1);
    expect(await approvalEmails(id)).toBe(0);
  });

  it("in-app off: no in-app notice, the e-mail is sent", async () => {
    await setPrefs(A.owner.jar, [{ event: "product.moderation", inApp: false, email: true }]);
    const id = await approvedProduct();
    expect(await approvalInApp(id)).toBe(0);
    expect(await approvalEmails(id)).toBe(1);
    await setPrefs(A.owner.jar, [{ event: "product.moderation", inApp: true, email: true }]);
  });
});

describe("NPREF controls verification notifications (verification.status)", () => {
  it("supplier members: switches apply to verification notices; account notices are always delivered", async () => {
    await setPrefs(A.owner.jar, [{ event: "verification.status", inApp: false, email: false }]);
    const link = `/supplier/verification?t=${Date.now()}`;
    const emails = await db.$transaction((tx) =>
      notifySupplierMembers(tx, A.company.id, { type: "verification.info_requested", title: "More information needed", link }, ["owner"]),
    );
    expect(emails).toEqual([]);
    expect(await db.notification.count({ where: { userId: A.owner.id, link } })).toBe(0);

    const accountLink = `/supplier?t=${Date.now()}`;
    const accountEmails = await db.$transaction((tx) =>
      notifySupplierMembers(tx, A.company.id, { type: "account.supplier_suspended", title: "Your supplier account was suspended", link: accountLink, data: { category: "account" } }, ["owner"]),
    );
    expect(accountEmails.map((e) => e.to)).toEqual([A.owner.email]);
    const n = await db.notification.findFirstOrThrow({ where: { userId: A.owner.id, link: accountLink } });
    expect(n.data).toMatchObject({ workspace: "supplier", category: "account" });
    await setPrefs(A.owner.jar, [{ event: "verification.status", inApp: true, email: true }]);
  });

  it("staff: the in-app switch applies to console notices", async () => {
    const on = await staffWith2fa(["verification"], "nkey-on");
    const off = await staffWith2fa(["verification"], "nkey-off");
    await setPrefs(off.jar, [{ event: "verification.status", inApp: false, email: true }]);
    const link = `/admin/verification/case-${Date.now()}`;
    await db.$transaction((tx) => notifyStaff(tx, { userIds: [on.id, off.id] }, { type: "verification.case_assigned", title: "Case assigned to you", link }));
    expect(await db.notification.count({ where: { userId: on.id, link } })).toBe(1);
    expect(await db.notification.count({ where: { userId: off.id, link } })).toBe(0);
    const row = await db.notification.findFirstOrThrow({ where: { userId: on.id, link } });
    expect(row.data).toMatchObject({ workspace: "admin", category: "verification", event: "verification.status" });
  });
});
