// BR-SUP-06 (B-25, approved D-31; FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS): members of a suspended supplier company sign
// in, and only active orders, shipments, disputes, finance and tickets stay writable. Products (new or changed), the
// company profile, the team and verification are refused with 403 `supplier_suspended`; quotations and inquiry
// replies are refused whatever the flag (B-25 off-behaviour, covered in their own suites).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as getMe } from "../../apps/web/src/app/api/v1/me/route";
import { POST as createTicket } from "../../apps/web/src/app/api/v1/me/tickets/route";
import { PATCH as patchCompany } from "../../apps/web/src/app/api/v1/supplier/company/route";
import { PUT as putBank } from "../../apps/web/src/app/api/v1/supplier/company/bank-account/route";
import { POST as createProduct } from "../../apps/web/src/app/api/v1/supplier/products/route";
import { PATCH as updateProduct } from "../../apps/web/src/app/api/v1/supplier/products/[productId]/route";
import { POST as invite } from "../../apps/web/src/app/api/v1/supplier/team/invitations/route";
import { POST as addDoc } from "../../apps/web/src/app/api/v1/supplier/verification/documents/route";
import { supplierOrderWriteAllowed } from "../../apps/web/src/server/services/order-access/order";
import { getFlags } from "../../apps/web/src/server/flags";
import { TEST_PASSWORD, call, db, json, signIn, uniqueEmail } from "./_helpers";
import { categoryWithAttributes, verifiedSupplier, withFlag } from "./_products";
import { pdfUpload } from "./_verification";

afterAll(async () => db.$disconnect());

type Sup = Awaited<ReturnType<typeof verifiedSupplier>>;
let S: Sup;
let category: Awaited<ReturnType<typeof categoryWithAttributes>>;
let draftId: string;

const P = "/api/v1/supplier/products";
const reason = async (res: Response) => (await json(res)).error?.details?.reason;

beforeAll(async () => {
  S = await verifiedSupplier();
  category = await categoryWithAttributes();
  // A draft made before the suspension, to show that existing products can't be changed either.
  const res = await call(createProduct, P, { jar: S.owner.jar, body: { name: "Pre-suspension Tee", categoryId: category.id } });
  expect(res.status).toBe(201);
  draftId = (await json(res)).id;
  await db.supplierCompany.update({ where: { id: S.company.id }, data: { status: "suspended" } });
});

const writes = () => ({
  newProduct: () => call(createProduct, P, { jar: S.owner.jar, body: { name: "New Tee", categoryId: category.id } }),
  editProduct: async () => {
    const p = await db.product.findFirstOrThrow({ where: { publicId: draftId } });
    return call(updateProduct, `${P}/${draftId}`, {
      method: "PATCH",
      jar: S.owner.jar,
      params: { productId: draftId },
      body: { version: p.version, name: "Renamed Tee" },
    });
  },
  profile: async () => {
    const c = await db.supplierCompany.findUniqueOrThrow({ where: { id: S.company.id } });
    return call(patchCompany, "/api/v1/supplier/company", { method: "PATCH", jar: S.owner.jar, body: { version: c.version, about: "Updated while suspended" } });
  },
  team: () => call(invite, "/api/v1/supplier/team/invitations", { jar: S.owner.jar, body: { email: uniqueEmail("susp-inv"), role: "sales" } }),
  verification: async () => {
    const f = await pdfUpload(S.owner.id, S.company.id);
    return call(addDoc, "/api/v1/supplier/verification/documents", { jar: S.owner.jar, body: { kind: "certification", uploadId: f.id } });
  },
});

describe("FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS on (BR-SUP-06)", () => {
  it("members of the suspended company still sign in and read their workspace", async () => {
    await withFlag("FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS", true, async () => {
      const again = await signIn(S.owner.email);
      expect(again.res.status).toBe(200);
      const me = await json(await call(getMe, "/api/v1/me", { jar: again.jar }));
      expect(me.memberships.find((m: { companyKind: string }) => m.companyKind === "supplier")).toMatchObject({ companyStatus: "suspended" });
    });
  });

  it("refuses new and changed products, profile, team and verification writes with 403 supplier_suspended; nothing written", async () => {
    await withFlag("FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS", true, async () => {
      const before = await db.auditLog.count({ where: { actorId: S.owner.id } });
      for (const [name, run] of Object.entries(writes())) {
        const res = await run();
        expect(res.status, name).toBe(403);
        expect(await reason(res), name).toBe("supplier_suspended");
      }
      expect(await db.auditLog.count({ where: { actorId: S.owner.id } })).toBe(before);
      expect(await db.product.count({ where: { supplierId: S.company.id, name: "New Tee" } })).toBe(0);
      expect((await db.product.findFirstOrThrow({ where: { publicId: draftId } })).name).toBe("Pre-suspension Tee");
    });
  });

  it("keeps finance (bank account) and tickets writable; orders only from Accepted onward", async () => {
    await withFlag("FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS", true, async () => {
      const bank = await call(putBank, "/api/v1/supplier/company/bank-account", {
        method: "PUT",
        jar: S.owner.jar,
        body: { accountName: "Suspended Test Ltd", accountNumber: "1234567890", bankName: "Fictional Bank", branchName: "Motijheel", currentPassword: TEST_PASSWORD },
      });
      expect(bank.status).toBe(200);
      const ticket = await call(createTicket, "/api/v1/me/tickets", {
        jar: S.owner.jar,
        body: { category: "account_login", subject: "Suspension question", description: `What do we need to do to be reinstated? ${randomUUID()}` },
      });
      expect(ticket.status).toBe(201);
      const flags = await getFlags();
      const ctx = { impersonation: null };
      expect(supplierOrderWriteAllowed(ctx, { status: "pending_supplier_acceptance", supplierStatus: "suspended" }, flags, "accept")).toBe(false);
      expect(supplierOrderWriteAllowed(ctx, { status: "processing", supplierStatus: "suspended" }, flags)).toBe(true);
      expect(supplierOrderWriteAllowed(ctx, { status: "shipped", supplierStatus: "suspended" }, flags)).toBe(true);
    });
  });
});

describe("FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS off (B-25 off-behaviour unchanged)", () => {
  it("product drafts, the profile and the team stay writable as before", async () => {
    await withFlag("FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS", false, async () => {
      const w = writes();
      expect((await w.newProduct()).status).toBe(201);
      expect((await w.profile()).status).toBe(200);
      expect((await w.team()).status).toBe(201);
    });
  });
});
