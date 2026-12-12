// T3-12 buyer RFQs RFQ-01…10 against real handlers and PostgreSQL. Per operation: happy path, permission matrix
// (owner / manager / viewer, supplier, guest), cross-company IDOR → 404, ADR-005 version conflicts, invalid transitions →
// 409 with details, one audit row per state change, and the BR-NOT-03 `rfq.matching` audience (all verified, exporters
// only, invite only, finance members and other categories excluded, held RFQs silent). Every fixture carries a
// 16-letter random token; nothing touches seed rows; flags are restored by withFlag.
import { randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as createRoute, GET as listRoute } from "../../apps/web/src/app/api/v1/buyer/rfqs/route";
import {
  DELETE as deleteRoute,
  GET as getRoute,
  PATCH as patchRoute,
} from "../../apps/web/src/app/api/v1/buyer/rfqs/[rfqId]/route";
import { POST as publishRoute } from "../../apps/web/src/app/api/v1/buyer/rfqs/[rfqId]/publish/route";
import { GET as quotationsRoute } from "../../apps/web/src/app/api/v1/buyer/rfqs/[rfqId]/quotations/route";
import { GET as compareRoute } from "../../apps/web/src/app/api/v1/buyer/rfqs/[rfqId]/compare/route";
import { POST as closeRoute } from "../../apps/web/src/app/api/v1/buyer/rfqs/[rfqId]/close/route";
import { POST as cancelRoute } from "../../apps/web/src/app/api/v1/buyer/rfqs/[rfqId]/cancel/route";
import { buyerTeam, makeBuyerCompany } from "./_buyer";
import { call, createSupplier, createUser, db, json, uniqueEmail, type Jar, type Json } from "./_helpers";
import { withFlag } from "./_products";
import { makeCategory, makeUpload } from "./_supplier";

afterAll(async () => db.$disconnect());

const DAY = 86_400_000;
const letters = () => Array.from({ length: 16 }, () => String.fromCharCode(97 + randomInt(26))).join("");
const P = "/api/v1/buyer/rfqs";

type Team = Awaited<ReturnType<typeof buyerTeam>>;
let team: Team;
let other: Team;
let category: { id: string };
let otherCategory: { id: string };
let supplierJar: Jar;
const sup: Record<string, { id: string; publicId: string; members: Record<string, string> }> = {};

/** A supplier company with members (no sign-in needed for notification tests). */
async function supplierCo(opts: {
  status?: "active" | "suspended" | "pending";
  level?: "unverified" | "verified" | "verified_exporter";
  categories: string[];
  roles?: ("owner" | "sales" | "finance")[];
}) {
  const tag = letters();
  const company = await db.supplierCompany.create({
    data: {
      id: randomUUID(),
      legalName: `Rfq Supplier ${tag} Ltd (fictional)`,
      slug: `rfq-sup-${tag}`,
      companyType: "manufacturer",
      status: opts.status ?? "active",
      verificationLevel: opts.level ?? "verified",
      mainCategories: opts.categories,
    },
  });
  const members: Record<string, string> = {};
  for (const role of opts.roles ?? ["owner"]) {
    const u = await createUser({ email: uniqueEmail(`rfq-sup-${role}`), name: `Supplier ${role} ${tag}` });
    await db.membership.create({ data: { id: randomUUID(), userId: u.id, companyKind: "supplier", supplierCompanyId: company.id, role } });
    members[role] = u.id;
  }
  return { id: company.id, publicId: company.publicId, members };
}

beforeAll(async () => {
  [team, other] = await Promise.all([buyerTeam(), buyerTeam()]);
  category = await makeCategory();
  otherCategory = await makeCategory();
  supplierJar = (await createSupplier("rfq-caller")).jar;
  sup.verified = await supplierCo({ categories: [category.id], roles: ["owner", "sales", "finance"] });
  sup.unverified = await supplierCo({ level: "unverified", categories: [category.id] });
  sup.exporter = await supplierCo({ level: "verified_exporter", categories: [category.id] });
  sup.otherCat = await supplierCo({ categories: [otherCategory.id] });
  sup.suspended = await supplierCo({ status: "suspended", categories: [category.id] });
  sup.invitee = await supplierCo({ categories: [otherCategory.id] });
});

const draftBody = (over: Json = {}) => ({
  title: `Jute tote bags ${letters()}`,
  categoryId: category.id,
  description: "<p>Natural jute, 40 x 35 cm</p>",
  quantity: 1000,
  unit: "pcs",
  ...over,
});

async function create(jar: Jar, body: Json = draftBody()) {
  const res = await call(createRoute, P, { jar, body });
  expect(res.status, JSON.stringify(await res.clone().json())).toBe(201);
  return json(res);
}
const at = (id: string, suffix = "") => `${P}/${id}${suffix}`;
const patch = (jar: Jar, id: string, body: Json) => call(patchRoute, at(id), { method: "PATCH", jar, body, params: { rfqId: id } });
const get = (jar: Jar | undefined, id: string) => call(getRoute, at(id), { jar, params: { rfqId: id } });
const publish = (jar: Jar, id: string) => call(publishRoute, at(id, "/publish"), { method: "POST", jar, params: { rfqId: id } });
const close = (jar: Jar, id: string) => call(closeRoute, at(id, "/close"), { method: "POST", jar, params: { rfqId: id } });
const cancel = (jar: Jar, id: string, body?: Json) =>
  call(cancelRoute, at(id, "/cancel"), { method: "POST", jar, params: { rfqId: id }, ...(body ? { body } : {}) });
const del = (jar: Jar, id: string, version?: number) =>
  call(deleteRoute, at(id, version === undefined ? "" : `?version=${version}`), { method: "DELETE", jar, params: { rfqId: id } });
const rowOf = (publicId: string) => db.rfq.findUniqueOrThrow({ where: { publicId } });
const auditActions = async (publicId: string) =>
  (await db.auditLog.findMany({ where: { entityType: "Rfq", entityPublicId: publicId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })).map(
    (a) => a.action,
  );
const notified = async (type: string, rfqPublicId: string) =>
  new Set(
    (await db.notification.findMany({ where: { type, data: { path: ["rfqId"], equals: rfqPublicId } }, select: { userId: true } })).map(
      (n) => n.userId,
    ),
  );
const error = async (res: Response) => (await json(res)).error;

/** An RFQ row in any status for `company` (fixture; real moves are exercised through the endpoints). */
async function rfqRow(companyId: string, createdById: string, over: Record<string, unknown> = {}) {
  return db.rfq.create({
    data: {
      id: randomUUID(),
      buyerCompanyId: companyId,
      createdById,
      title: `Fixture RFQ ${letters()}`,
      description: "<p>Fixture</p>",
      categoryId: category.id,
      quantity: 500,
      unit: "pcs",
      deadline: new Date(Date.now() + 10 * DAY),
      status: "published",
      publishedAt: new Date(),
      ...over,
    } as never,
  });
}

async function quotation(rfq: { id: string; buyerCompanyId: string }, over: Record<string, unknown> = {}) {
  return db.quotation.create({
    data: {
      id: randomUUID(),
      supplierId: sup.verified!.id,
      buyerCompanyId: rfq.buyerCompanyId,
      rfqId: rfq.id,
      quantity: 500,
      unit: "pcs",
      unitPriceMinor: 120n,
      totalMinor: 60_000n,
      currency: "USD",
      validUntil: new Date("2099-12-31"),
      status: "submitted",
      submittedAt: new Date(),
      ...over,
    } as never,
  });
}

// ---- RFQ-01 ------------------------------------------------------------------------------------------------------

describe("RFQ-01 create draft", () => {
  it("owner and manager create a Draft (version 1, audit rfq.created); viewer and supplier 403; guest 401", async () => {
    const a = await create(team.owner.jar);
    expect(a).toMatchObject({ status: "draft", version: 1, quoteCount: 0, visibility: "all_verified", currency: "USD" });
    expect(a.id).toMatch(/^RFQ-\d{4,}$/);
    expect(a.actions).toMatchObject({ edit: true, publish: true, delete: true, cancel: false, close: false, extendDeadline: false });
    expect(a.timeline).toEqual([expect.objectContaining({ status: "draft", actor: expect.objectContaining({ kind: "user", name: "Buyer owner" }) })]);
    expect(await auditActions(a.id)).toEqual(["rfq.created"]);
    const row = await rowOf(a.id);
    expect(row).toMatchObject({ buyerCompanyId: team.company.id, createdById: team.owner.id, status: "draft" });

    expect((await call(createRoute, P, { jar: team.manager.jar, body: { title: `Manager draft ${letters()}` } })).status).toBe(201);
    const viewer = await call(createRoute, P, { jar: team.viewer.jar, body: draftBody() });
    expect(viewer.status).toBe(403);
    expect((await error(viewer)).details.reason).toBe("missing_permission");
    expect((await call(createRoute, P, { jar: supplierJar, body: draftBody() })).status).toBe(403);
    expect((await call(createRoute, P, { body: draftBody() })).status).toBe(401);
  });

  it("only the title is required; no notification and no flag hit for a draft", async () => {
    const title = `Title only ${letters()}`;
    const a = await create(team.owner.jar, { title });
    expect(a).toMatchObject({ title, description: "", category: null, quantity: null, unit: null, deadline: null });
    expect(await db.notification.count({ where: { data: { path: ["rfqId"], equals: a.id } } })).toBe(0);
    expect(await db.flagHit.count({ where: { targetType: "rfq", targetId: (await rowOf(a.id)).id } })).toBe(0);
  });

  it("field rules: archived category, past deadline, invites without `invited`, unlisted invitee, unknown field → 422", async () => {
    const archived = await makeCategory({ status: "archived" });
    const cases: [Json, string, string?][] = [
      [draftBody({ categoryId: archived.id }), "categoryId", "unknown_category"],
      [draftBody({ categoryId: randomUUID() }), "categoryId", "unknown_category"],
      [draftBody({ deadline: new Date(Date.now() - DAY).toISOString() }), "deadline"],
      [draftBody({ invitedSupplierIds: [sup.invitee!.publicId] }), "invitedSupplierIds"],
      [draftBody({ visibility: "invited", invitedSupplierIds: [sup.suspended!.publicId] }), "invitedSupplierIds.0", "unavailable"],
      [draftBody({ visibility: "invited", invitedSupplierIds: [sup.unverified!.publicId] }), "invitedSupplierIds.0", "unavailable"],
      [draftBody({ sneaky: true }), ""],
      [{ description: "no title" }, "title"],
    ];
    for (const [body, path, code] of cases) {
      const res = await call(createRoute, P, { jar: team.owner.jar, body });
      expect(res.status, path).toBe(422);
      const issues = (await error(res)).details.issues as Json[];
      expect(issues.some((i) => i.path === path && (!code || i.code === code)), JSON.stringify(issues)).toBe(true);
    }
  });

  it("description is sanitized; target price sets the currency; invites stored with visibility invited", async () => {
    const a = await create(
      team.owner.jar,
      draftBody({
        description: '<p>Spec <script>alert(1)</script><a href="javascript:x">x</a></p>',
        targetUnitPrice: { amountMinor: 250, currency: "BDT" },
        visibility: "invited",
        invitedSupplierIds: [sup.invitee!.publicId],
      }),
    );
    expect(a.description).not.toMatch(/script|javascript/);
    expect(a.currency).toBe("BDT");
    expect(a.targetUnitPrice).toEqual({ amountMinor: 250, currency: "BDT" });
    expect(a.invitedSuppliers.map((s: Json) => s.id)).toEqual([sup.invitee!.publicId]);
  });

  it("attachments: own ready rfq_attachment attaches; another user's / wrong purpose → 422; already attached → 409", async () => {
    const mine = await makeUpload(team.owner.id, "rfq_attachment");
    const a = await create(team.owner.jar, draftBody({ attachmentUploadIds: [mine.id] }));
    expect(a.attachments).toEqual([expect.objectContaining({ uploadId: mine.id, contentUrl: `/api/v1/uploads/${mine.id}/content` })]);
    expect(await db.fileObject.findUniqueOrThrow({ where: { id: mine.id } })).toMatchObject({
      status: "attached",
      attachedType: "Rfq",
      attachedId: (await rowOf(a.id)).id,
    });
    const theirs = await makeUpload(other.owner.id, "rfq_attachment");
    const wrong = await makeUpload(team.owner.id, "inquiry_attachment");
    for (const id of [theirs.id, wrong.id]) {
      const res = await call(createRoute, P, { jar: team.owner.jar, body: draftBody({ attachmentUploadIds: [id] }) });
      expect(res.status).toBe(422);
      expect((await error(res)).details.issues[0]).toMatchObject({ path: "attachmentUploadIds.0", code: "invalid_upload" });
    }
    const reused = await call(createRoute, P, { jar: team.owner.jar, body: draftBody({ attachmentUploadIds: [mine.id] }) });
    expect(reused.status).toBe(409);
    expect((await error(reused)).details.reason).toBe("upload_in_use");
  });

  it("FF_CATEGORY_HIDDEN_RULES: a Hidden category is accepted while off and refused (422) while on", async () => {
    const hidden = await makeCategory({ visibility: "hidden" });
    // Off branch kept on purpose: production keeps FF_CATEGORY_HIDDEN_RULES off (D-31 approves it outside production only).
    await withFlag("FF_CATEGORY_HIDDEN_RULES", false, async () => {
      expect((await call(createRoute, P, { jar: team.owner.jar, body: draftBody({ categoryId: hidden.id }) })).status).toBe(201);
    });
    await withFlag("FF_CATEGORY_HIDDEN_RULES", true, async () => {
      const res = await call(createRoute, P, { jar: team.owner.jar, body: draftBody({ categoryId: hidden.id }) });
      expect(res.status).toBe(422);
      expect((await error(res)).details.issues[0]).toMatchObject({ path: "categoryId", code: "unknown_category" });
    });
  });
});

// ---- RFQ-02 ------------------------------------------------------------------------------------------------------

describe("RFQ-02 edit / autosave / extend", () => {
  beforeAll(async () => {
    team = await buyerTeam(); // a fresh team per block keeps each user under the 60/min write limit (C11)
  });

  it("draft autosave bumps the version and audits changed fields only; stale version → 409 stale_version", async () => {
    const a = await create(team.owner.jar);
    const res = await patch(team.manager.jar, a.id, { version: 1, quantity: 2500, unit: a.unit, destinationCountry: "DE" });
    expect(res.status).toBe(200);
    const b = await json(res);
    expect(b).toMatchObject({ version: 2, quantity: 2500, destinationCountry: "DE" });
    const row = await db.auditLog.findFirstOrThrow({ where: { entityPublicId: a.id, action: "rfq.updated" } });
    expect(Object.keys(row.after as Json).sort()).toEqual(["destinationCountry", "quantity"]);
    expect(row.before).toMatchObject({ quantity: 1000, destinationCountry: null });

    const stale = await patch(team.owner.jar, a.id, { version: 1, title: `Stale ${letters()}` });
    expect(stale.status).toBe(409);
    expect((await error(stale)).details).toMatchObject({ reason: "stale_version", currentVersion: 2 });
    expect((await rowOf(a.id)).version).toBe(2);
  });

  it("permission matrix and IDOR: viewer 403, supplier 403, guest 401, other company 404, malformed id 404", async () => {
    const a = await create(team.owner.jar);
    expect((await patch(team.viewer.jar, a.id, { version: 1, quantity: 3 })).status).toBe(403);
    expect((await patch(supplierJar, a.id, { version: 1, quantity: 3 })).status).toBe(403);
    expect((await call(patchRoute, at(a.id), { method: "PATCH", body: { version: 1 }, params: { rfqId: a.id } })).status).toBe(401);
    expect((await patch(other.owner.jar, a.id, { version: 1, quantity: 3 })).status).toBe(404);
    expect((await patch(team.owner.jar, "RFQ-x", { version: 1 })).status).toBe(404);
    expect((await rowOf(a.id)).version).toBe(1);
  });

  it("after publish: a later deadline extends (rfq.deadline_extended), an earlier one is 422; published fields stay complete", async () => {
    const a = await create(team.owner.jar, draftBody({ visibility: "invited", invitedSupplierIds: [sup.invitee!.publicId] }));
    const pub = await json(await publish(team.owner.jar, a.id));
    const deadline = new Date(pub.rfq.deadline).getTime();
    const later = new Date(deadline + 5 * DAY).toISOString();
    const ok = await patch(team.owner.jar, a.id, { version: pub.rfq.version, deadline: later });
    expect(ok.status).toBe(200);
    expect((await json(ok)).deadline).toBe(later);
    const ext = await db.auditLog.findFirstOrThrow({ where: { entityPublicId: a.id, action: "rfq.deadline_extended" } });
    expect(ext.after).toMatchObject({ deadline: later });
    expect(await db.auditLog.count({ where: { entityPublicId: a.id, action: "rfq.updated" } })).toBe(0);

    const v = (await rowOf(a.id)).version;
    const earlier = await patch(team.owner.jar, a.id, { version: v, deadline: new Date(deadline + DAY).toISOString() });
    expect(earlier.status).toBe(422);
    expect((await error(earlier)).details.issues[0]).toMatchObject({ path: "deadline", code: "not_extended" });
    const cleared = await patch(team.owner.jar, a.id, { version: v, quantity: null, invitedSupplierIds: [] });
    expect(cleared.status).toBe(422);
    expect(((await error(cleared)).details.issues as Json[]).map((i) => i.path).sort()).toEqual(["invitedSupplierIds", "quantity"]);
    // Changing visibility after publish sends no new rfq.matching (BR-NOT-03 is a publish event).
    const before = (await notified("rfq.matching", a.id)).size;
    expect((await patch(team.owner.jar, a.id, { version: v, visibility: "all_verified" })).status).toBe(200);
    expect((await notified("rfq.matching", a.id)).size).toBe(before);
    expect((await json(await get(team.owner.jar, a.id))).invitedSuppliers).toEqual([]);
  });

  it("a live RFQ past its deadline is effectively expired: 409 with details.effectiveStatus and nothing written", async () => {
    const r = await rfqRow(team.company.id, team.owner.id, { deadline: new Date(Date.now() - 60_000) });
    const res = await patch(team.owner.jar, r.publicId, { version: r.version, title: `Too late ${letters()}` });
    expect(res.status).toBe(409);
    expect((await error(res)).details).toMatchObject({
      reason: "invalid_state_transition",
      entity: "rfq",
      attemptedAction: "edit",
      effectiveStatus: "expired",
    });
    expect(await rowOf(r.publicId)).toMatchObject({ version: r.version, title: r.title });
  });

  it("cancelled / awarded RFQs refuse edits with 409 invalid_state_transition (attemptedAction edit)", async () => {
    for (const status of ["cancelled", "awarded", "closed", "expired"]) {
      const r = await rfqRow(team.company.id, team.owner.id, { status });
      const res = await patch(team.owner.jar, r.publicId, { version: r.version, quantity: 2 });
      expect(res.status, status).toBe(409);
      expect((await error(res)).details).toMatchObject({ reason: "invalid_state_transition", currentStatus: status, attemptedAction: "edit" });
    }
  });

  it("FF_RFQ_LIMITS: off → edits after the first quotation are allowed; on → 409 locked (deadline still extends)", async () => {
    const r = await rfqRow(team.company.id, team.owner.id, { status: "quotes_received" });
    await quotation(r);
    // Off branch kept on purpose: production keeps FF_RFQ_LIMITS off (D-31 approves B-06 outside production only).
    await withFlag("FF_RFQ_LIMITS", false, async () => {
      const off = await patch(team.owner.jar, r.publicId, { version: r.version, quantity: 900 });
      expect(off.status).toBe(200);
      expect((await json(off)).lockedFields).toEqual([]);
    });
    await withFlag("FF_RFQ_LIMITS", true, async () => {
      const v = (await rowOf(r.publicId)).version;
      const locked = await patch(team.owner.jar, r.publicId, { version: v, quantity: 800, unit: "pcs" });
      expect(locked.status).toBe(409);
      expect((await error(locked)).details).toMatchObject({ reason: "locked", fields: ["quantity"] });
      const ext = await patch(team.owner.jar, r.publicId, { version: v, deadline: new Date(Date.now() + 40 * DAY).toISOString() });
      expect(ext.status).toBe(200);
      expect((await json(ext)).lockedFields).toContain("quantity");
    });
  });

  it("attachments: the full list replaces; a dropped file stays attached to the RFQ and can be re-added", async () => {
    const f1 = await makeUpload(team.owner.id, "rfq_attachment");
    const f2 = await makeUpload(team.manager.id, "rfq_attachment");
    const a = await create(team.owner.jar, draftBody({ attachmentUploadIds: [f1.id] }));
    const b = await json(await patch(team.manager.jar, a.id, { version: 1, attachmentUploadIds: [f1.id, f2.id] }));
    expect(b.attachments.map((x: Json) => x.uploadId)).toEqual([f1.id, f2.id]);
    const c = await json(await patch(team.owner.jar, a.id, { version: 2, attachmentUploadIds: [f2.id] }));
    expect(c.attachments.map((x: Json) => x.uploadId)).toEqual([f2.id]);
    expect((await db.fileObject.findUniqueOrThrow({ where: { id: f1.id } })).attachedType).toBe("Rfq");
    expect((await patch(team.owner.jar, a.id, { version: 3, attachmentUploadIds: [f1.id, f2.id] })).status).toBe(200);
  });
});

// ---- RFQ-03 ------------------------------------------------------------------------------------------------------

describe("RFQ-03 publish", () => {
  beforeAll(async () => {
    team = await buyerTeam(); // a fresh team per block keeps each user under the 60/min write limit (C11)
  });

  it("all_verified: Draft → Published, deadline +30 d, one rfq.published row, rfq.matching to eligible active suppliers", async () => {
    const a = await create(team.owner.jar);
    const before = Date.now();
    const res = await publish(team.manager.jar, a.id);
    expect(res.status).toBe(200);
    const out = await json(res);
    expect(out.rfq).toMatchObject({ status: "published", version: 2 });
    const deadline = new Date(out.rfq.deadline).getTime();
    expect(deadline).toBeGreaterThanOrEqual(before + 30 * DAY - 1000);
    expect(deadline).toBeLessThanOrEqual(Date.now() + 30 * DAY + 1000);
    expect(out.rfq.publishedAt).not.toBeNull();
    expect(out.rfq.timeline.map((e: Json) => e.status)).toEqual(["draft", "published"]);
    expect(await auditActions(a.id)).toEqual(["rfq.created", "rfq.published"]);
    const pubRow = await db.auditLog.findFirstOrThrow({ where: { entityPublicId: a.id, action: "rfq.published" } });
    expect(pubRow).toMatchObject({ actorId: team.manager.id, actorRole: "buyer:manager", before: { status: "draft" } });

    // Active suppliers whose main categories contain the RFQ category: verified, unverified (reads only), exporter.
    expect(out.notifiedSupplierCount).toBe(3);
    const users = await notified("rfq.matching", a.id);
    expect(users).toEqual(new Set([sup.verified!.members.owner, sup.verified!.members.sales, sup.unverified!.members.owner, sup.exporter!.members.owner]));
    expect(users.has(sup.verified!.members.finance!)).toBe(false); // Finance has no supplier.rfqs.view
    const n = await db.notification.findFirstOrThrow({ where: { type: "rfq.matching", userId: sup.verified!.members.owner } , orderBy: { createdAt: "desc" } });
    expect(n.link).toBe(`/supplier/rfqs/${a.id}`);
  });

  it("exporters_only notifies Verified Exporters only; invited notifies only the invited suppliers (any category)", async () => {
    const e = await create(team.owner.jar, draftBody({ visibility: "exporters_only" }));
    const eo = await json(await publish(team.owner.jar, e.id));
    expect(eo.notifiedSupplierCount).toBe(1);
    expect(await notified("rfq.matching", e.id)).toEqual(new Set([sup.exporter!.members.owner]));

    const i = await create(team.owner.jar, draftBody({ visibility: "invited", invitedSupplierIds: [sup.invitee!.publicId] }));
    const io = await json(await publish(team.owner.jar, i.id));
    expect(io.notifiedSupplierCount).toBe(1);
    expect(await notified("rfq.matching", i.id)).toEqual(new Set([sup.invitee!.members.owner]));
    const n = await db.notification.findFirstOrThrow({ where: { type: "rfq.matching", userId: sup.invitee!.members.owner, data: { path: ["rfqId"], equals: i.id } } });
    expect(n.title).toContain("invited");
  });

  it("a buyer-set deadline is kept; a repeat publish is 409 with details; nothing else written", async () => {
    const deadline = new Date(Date.now() + 12 * DAY).toISOString();
    const a = await create(team.owner.jar, draftBody({ deadline }));
    const out = await json(await publish(team.owner.jar, a.id));
    expect(out.rfq.deadline).toBe(deadline);
    const again = await publish(team.owner.jar, a.id);
    expect(again.status).toBe(409);
    expect((await error(again)).details).toMatchObject({
      reason: "invalid_state_transition",
      entity: "rfq",
      currentStatus: "published",
      attemptedAction: "publish",
    });
    expect(await auditActions(a.id)).toEqual(["rfq.created", "rfq.published"]);
  });

  it("completeness: missing fields → 422 with every issue; invited without invites → 422", async () => {
    const a = await create(team.owner.jar, { title: `Incomplete ${letters()}` });
    const res = await publish(team.owner.jar, a.id);
    expect(res.status).toBe(422);
    expect(((await error(res)).details.issues as Json[]).map((i) => i.path).sort()).toEqual(["categoryId", "description", "quantity", "unit"]);
    const inv = await create(team.owner.jar, draftBody({ visibility: "invited" }));
    const r2 = await publish(team.owner.jar, inv.id);
    expect(r2.status).toBe(422);
    expect((await error(r2)).details.issues[0].path).toBe("invitedSupplierIds");
    expect((await rowOf(a.id)).status).toBe("draft");
  });

  it("a category archived since the draft is re-checked (422 unknown_category)", async () => {
    const cat = await makeCategory();
    const a = await create(team.owner.jar, draftBody({ categoryId: cat.id }));
    await db.category.update({ where: { id: cat.id }, data: { status: "archived", archivedAt: new Date() } });
    const res = await publish(team.owner.jar, a.id);
    expect(res.status).toBe(422);
    expect((await error(res)).details.issues[0]).toMatchObject({ path: "categoryId", code: "unknown_category" });
  });

  it("permission matrix and IDOR: viewer 403, supplier 403, other company 404, unverified email 403", async () => {
    const a = await create(team.owner.jar);
    expect((await publish(team.viewer.jar, a.id)).status).toBe(403);
    expect((await publish(supplierJar, a.id)).status).toBe(403);
    expect((await publish(other.owner.jar, a.id)).status).toBe(404);
    await db.user.update({ where: { id: team.manager.id }, data: { emailVerified: false } });
    try {
      const res = await publish(team.manager.jar, a.id);
      expect(res.status).toBe(403);
      expect((await error(res)).details.reason).toBe("email_not_verified");
    } finally {
      await db.user.update({ where: { id: team.manager.id }, data: { emailVerified: true } });
    }
    expect((await rowOf(a.id)).status).toBe("draft");
  });

  it("D-09 rfq rules: a match flags; with FF_TRADE_HOLD on a hold match holds the RFQ and nobody is notified", async () => {
    const kw = letters();
    const rule = await db.flagRule.create({
      data: { id: randomUUID(), name: `Rfq rule ${kw}`, target: "rfq", action: "hold", severity: "high", enabled: true, conditions: { matchType: "keyword_any", config: { keywords: [kw] } } } as never,
    });
    try {
      // Off branch kept on purpose: FF_TRADE_HOLD (B-70) is approved but production keeps it off.
      await withFlag("FF_TRADE_HOLD", false, async () => {
        const flagged = await create(team.owner.jar, draftBody({ title: `Bags ${kw}` }));
        const fo = await json(await publish(team.owner.jar, flagged.id));
        const fRow = await rowOf(flagged.id);
        expect(await db.flagHit.findMany({ where: { targetType: "rfq", targetId: fRow.id }, select: { action: true } })).toEqual([{ action: "flag" }]);
        expect(fRow.heldAt).toBeNull();
        expect(fo.notifiedSupplierCount).toBe(3);
      });

      // B-70 approved (FF_TRADE_HOLD on): the RFQ is held and nobody is notified.
      const held = await create(team.owner.jar, draftBody({ title: `Bags ${kw}` }));
      const ho = await json(await publish(team.owner.jar, held.id));
      const hRow = await rowOf(held.id);
      expect(hRow.status).toBe("published");
      expect(hRow.heldAt).not.toBeNull();
      expect((await db.flagHit.findUniqueOrThrow({ where: { id: hRow.holdFlagHitId! } })).action).toBe("hold");
      expect(ho.notifiedSupplierCount).toBe(0);
      expect((await notified("rfq.matching", held.id)).size).toBe(0);
    } finally {
      await db.flagHit.deleteMany({ where: { ruleId: rule.id } });
      await db.flagRule.delete({ where: { id: rule.id } });
    }
  });
});

// ---- RFQ-04 ------------------------------------------------------------------------------------------------------

describe("RFQ-04 list with tabs", () => {
  it("tabs and counts use the effective status; q, sort and cursor; viewer reads; other companies see nothing", async () => {
    const t = await buyerTeam();
    const mk = (over: Record<string, unknown>) => rfqRow(t.company.id, t.owner.id, over);
    const tag = letters();
    const draft = await mk({ status: "draft", title: `Draft ${tag}`, deadline: null, publishedAt: null });
    const open = await mk({ title: `Open ${tag}` });
    const quoting = await mk({ status: "shortlisted", title: `Quoting ${tag}`, deadline: new Date(Date.now() + 2 * DAY) });
    const awarded = await mk({ status: "awarded" });
    const cancelled = await mk({ status: "cancelled" });
    const lapsed = await mk({ deadline: new Date(Date.now() - 1000) });
    const expired = await mk({ status: "expired" });
    await mk({ status: "draft", deletedAt: new Date(), deadline: null, publishedAt: null });
    await quotation(quoting);
    await quotation(quoting, { status: "draft", unitPriceMinor: null, totalMinor: null, submittedAt: null });

    const list = async (qs: string, jar = t.viewer.jar) => {
      const res = await call(listRoute, `${P}${qs}`, { jar });
      expect(res.status, qs).toBe(200);
      return json(res);
    };
    const all = await list("");
    expect(all.counts).toEqual({ draft: 1, open: 1, quoting: 1, awarded: 1, closed: 1, expired: 2 });
    expect(all.items).toHaveLength(7);
    const byTab = async (tab: string) => (await list(`?tab=${tab}`)).items.map((i: Json) => i.id).sort();
    expect(await byTab("draft")).toEqual([draft.publicId]);
    expect(await byTab("open")).toEqual([open.publicId]);
    expect(await byTab("quoting")).toEqual([quoting.publicId]);
    expect(await byTab("awarded")).toEqual([awarded.publicId]);
    expect(await byTab("closed")).toEqual([cancelled.publicId]);
    expect(await byTab("expired")).toEqual([lapsed.publicId, expired.publicId].sort());
    const lapsedItem = all.items.find((i: Json) => i.id === lapsed.publicId);
    expect(lapsedItem.status).toBe("expired");
    expect(all.items.find((i: Json) => i.id === quoting.publicId).quoteCount).toBe(1);
    expect((await list("?status=published")).items.map((i: Json) => i.id)).toEqual([open.publicId]);

    const searched = await list(`?q=${tag}`);
    expect(searched.items.map((i: Json) => i.id).sort()).toEqual([draft.publicId, open.publicId, quoting.publicId].sort());
    expect(searched.counts).toMatchObject({ draft: 1, open: 1, quoting: 1, awarded: 0 });
    expect((await list(`?q=${open.publicId}`)).items.map((i: Json) => i.id)).toEqual([open.publicId]);

    const byDeadline = await list("?sort=deadline_asc&tab=quoting");
    expect(byDeadline.items[0].id).toBe(quoting.publicId);
    const p1 = await list("?limit=4");
    expect(p1.items).toHaveLength(4);
    const p2 = await list(`?limit=4&cursor=${p1.nextCursor}`);
    expect(p2.items).toHaveLength(3);
    expect(p2.nextCursor).toBeNull();
    expect(new Set([...p1.items, ...p2.items].map((i: Json) => i.id)).size).toBe(7);

    expect((await list("", other.owner.jar)).items.some((i: Json) => i.id === open.publicId)).toBe(false);
    expect((await call(listRoute, P, { jar: supplierJar })).status).toBe(403);
    expect((await call(listRoute, P, {})).status).toBe(401);
    expect((await call(listRoute, `${P}?tab=public`, { jar: t.owner.jar })).status).toBe(422);
  });
});

// ---- RFQ-05 ------------------------------------------------------------------------------------------------------

describe("RFQ-05 detail", () => {
  beforeAll(async () => {
    team = await buyerTeam(); // a fresh team per block keeps each user under the 60/min write limit (C11)
  });

  it("viewer reads with every write action false; owner actions follow the status; other company / deleted 404", async () => {
    const a = await create(team.owner.jar);
    const v = await json(await get(team.viewer.jar, a.id));
    expect(v.actions).toEqual({ edit: false, extendDeadline: false, publish: false, delete: false, close: false, cancel: false, compare: false });
    expect(v.lockedFields).toEqual([]);
    expect((await get(other.owner.jar, a.id)).status).toBe(404);
    expect((await get(supplierJar, a.id)).status).toBe(403);
    expect((await get(undefined, a.id)).status).toBe(401);

    const live = await rfqRow(team.company.id, team.owner.id, { status: "quotes_received" });
    await quotation(live);
    await quotation(live, { supplierId: sup.exporter!.id });
    // Approved rule (B-07, FF_RFQ_CLOSE_RULES on): Close before award is offered (it cancels). The off branch stays
    // covered because production keeps the flag off.
    const o = await json(await get(team.owner.jar, live.publicId));
    expect(o.actions).toEqual({ edit: true, extendDeadline: true, publish: false, delete: false, close: true, cancel: true, compare: true });
    await withFlag("FF_RFQ_CLOSE_RULES", false, async () => {
      expect((await json(await get(team.owner.jar, live.publicId))).actions.close).toBe(false);
    });
    const awarded = await rfqRow(team.company.id, team.owner.id, { status: "awarded" });
    expect((await json(await get(team.owner.jar, awarded.publicId))).actions).toMatchObject({ close: true, cancel: false, edit: false });

    const lapsed = await rfqRow(team.company.id, team.owner.id, { deadline: new Date(Date.now() - 1000) });
    const l = await json(await get(team.owner.jar, lapsed.publicId));
    expect(l.status).toBe("expired");
    expect(l.actions).toMatchObject({ edit: false, cancel: false, extendDeadline: false });
    expect(l.timeline.at(-1)).toMatchObject({ status: "expired", actor: { kind: "system" } });

    const gone = await rfqRow(team.company.id, team.owner.id, { status: "draft", deletedAt: new Date(), deadline: null });
    expect((await get(team.owner.jar, gone.publicId)).status).toBe(404);
  });
});

// ---- RFQ-06 / RFQ-07 ---------------------------------------------------------------------------------------------

describe("RFQ-06 responses and RFQ-07 compare", () => {
  let rfq: Awaited<ReturnType<typeof rfqRow>>;
  let q: Record<string, { publicId: string }>;
  beforeAll(async () => {
    rfq = await rfqRow(team.company.id, team.owner.id, { status: "quotes_received" });
    q = {
      a: await quotation(rfq, { unitPriceMinor: 110n, totalMinor: 55_000n, leadTimeDays: 30 }),
      b: await quotation(rfq, { supplierId: sup.exporter!.id, unitPriceMinor: 110n, totalMinor: 55_000n, leadTimeDays: 20, shortlisted: true }),
      c: await quotation(rfq, { supplierId: sup.unverified!.id, unitPriceMinor: 150n, totalMinor: 75_000n, status: "revised", validUntil: new Date("2020-01-01") }),
      draft: await quotation(rfq, { supplierId: sup.otherCat!.id, status: "draft", unitPriceMinor: null, totalMinor: null, submittedAt: null }),
    };
  });

  it("RFQ-06: never drafts, effective statuses, row actions per role, filters and sort; IDOR 404", async () => {
    const owner = await json(await call(quotationsRoute, at(rfq.publicId, "/quotations"), { jar: team.owner.jar, params: { rfqId: rfq.publicId } }));
    const ids = owner.items.map((i: Json) => i.id);
    expect(ids).toHaveLength(3);
    expect(ids).not.toContain(q.draft!.publicId);
    const c = owner.items.find((i: Json) => i.id === q.c!.publicId);
    expect(c.status).toBe("expired");
    expect(c.actions).toEqual({ view: true, shortlist: false, requestRevision: false, reject: false, accept: false });
    const a = owner.items.find((i: Json) => i.id === q.a!.publicId);
    expect(a.actions).toEqual({ view: true, shortlist: true, requestRevision: true, reject: true, accept: true });
    expect(a.supplier).toMatchObject({ id: sup.verified!.publicId, verificationLevel: "verified" });
    expect(a.total).toEqual({ amountMinor: 55_000, currency: "USD" });
    expect(owner.items.find((i: Json) => i.id === q.b!.publicId).actions.shortlist).toBe(false);

    const viewer = await json(await call(quotationsRoute, at(rfq.publicId, "/quotations"), { jar: team.viewer.jar, params: { rfqId: rfq.publicId } }));
    for (const i of viewer.items) expect(i.actions).toEqual({ view: true, shortlist: false, requestRevision: false, reject: false, accept: false });

    const filtered = async (qs: string) =>
      (await json(await call(quotationsRoute, at(rfq.publicId, `/quotations${qs}`), { jar: team.owner.jar, params: { rfqId: rfq.publicId } }))).items.map((i: Json) => i.id);
    expect(await filtered("?status=expired")).toEqual([q.c!.publicId]);
    expect(await filtered("?shortlisted=true")).toEqual([q.b!.publicId]);
    expect((await filtered("?sort=unit_price_asc")).at(-1)).toBe(q.c!.publicId);
    expect((await filtered("?sort=lead_time_asc"))[0]).toBe(q.b!.publicId);

    expect((await call(quotationsRoute, at(rfq.publicId, "/quotations"), { jar: other.owner.jar, params: { rfqId: rfq.publicId } })).status).toBe(404);
    expect((await call(quotationsRoute, at(rfq.publicId, "/quotations"), { jar: supplierJar, params: { rfqId: rfq.publicId } })).status).toBe(403);
  });

  it("RFQ-07: 2–4 ids in order, BR-QT-10 highlights with ties, metrics null while FF_SUPPLIER_METRICS off; 422 / 404 cases", async () => {
    const cmp = (jar: Jar, ids: string[], rfqId = rfq.publicId) =>
      call(compareRoute, `${at(rfqId, "/compare")}?${ids.map((i) => `quotationIds=${i}`).join("&")}`, { jar, params: { rfqId } });
    const res = await cmp(team.viewer.jar, [q.c!.publicId, q.a!.publicId, q.b!.publicId]);
    expect(res.status).toBe(200);
    const out = await json(res);
    expect(out.columns.map((c: Json) => c.quotation.id)).toEqual([q.c!.publicId, q.a!.publicId, q.b!.publicId]);
    expect(out.highlights.unitPrice.sort()).toEqual([q.a!.publicId, q.b!.publicId].sort());
    expect(out.highlights.total.sort()).toEqual([q.a!.publicId, q.b!.publicId].sort());
    expect(out.highlights.leadTime).toEqual([q.b!.publicId]);
    expect(out.columns[0].supplier.metrics).toEqual({ responseRate: null, onTimeRate: null });
    expect(out.columns[0].quotation.status).toBe("expired");
    expect(out.columns[1].actions).toEqual({ accept: false, requestRevision: false, reject: false });
    expect(out.rfq).toMatchObject({ id: rfq.publicId, status: "quotes_received" });
    expect((await json(await cmp(team.owner.jar, [q.a!.publicId, q.b!.publicId]))).columns[0].actions).toEqual({ accept: true, requestRevision: true, reject: true });

    expect((await cmp(team.owner.jar, [q.a!.publicId])).status).toBe(422);
    const bad = await cmp(team.owner.jar, [q.a!.publicId, q.draft!.publicId]);
    expect(bad.status).toBe(422);
    expect((await error(bad)).details.issues[0]).toMatchObject({ path: "quotationIds.1", code: "unavailable" });
    const foreignRfq = await rfqRow(other.company.id, other.owner.id, { status: "quotes_received" });
    const foreignQ = await quotation(foreignRfq);
    const cross = await cmp(team.owner.jar, [q.a!.publicId, foreignQ.publicId]);
    expect(cross.status).toBe(422);
    expect((await cmp(other.owner.jar, [q.a!.publicId, q.b!.publicId])).status).toBe(404);

    const mixed = await rfqRow(team.company.id, team.owner.id, { status: "quotes_received" });
    const m1 = await quotation(mixed, { currency: "BDT", unitPriceMinor: 1n, totalMinor: 500n });
    const m2 = await quotation(mixed, { supplierId: sup.exporter!.id });
    const mo = await json(await cmp(team.owner.jar, [m1.publicId, m2.publicId], mixed.publicId));
    expect(mo.highlights).toMatchObject({ unitPrice: [], total: [] });
  });
});

// ---- RFQ-08 / RFQ-09 ---------------------------------------------------------------------------------------------

describe("RFQ-08 close", () => {
  beforeAll(async () => {
    team = await buyerTeam(); // a fresh team per block keeps each user under the 60/min write limit (C11)
  });

  it("Awarded → Closed (closed_at, audit rfq.closed); a repeat is 409", async () => {
    const r = await rfqRow(team.company.id, team.owner.id, { status: "awarded" });
    const res = await close(team.manager.jar, r.publicId);
    expect(res.status).toBe(200);
    const out = await json(res);
    expect(out.status).toBe("closed");
    expect(out.closedAt).not.toBeNull();
    expect(await auditActions(r.publicId)).toEqual(["rfq.closed"]);
    const again = await close(team.manager.jar, r.publicId);
    expect(again.status).toBe(409);
    expect((await error(again)).details).toMatchObject({ reason: "invalid_state_transition", currentStatus: "closed", attemptedAction: "close" });
  });

  it("before award with FF_RFQ_CLOSE_RULES off: 409 (the buyer cancels), nothing written", async () => {
    const r = await rfqRow(team.company.id, team.owner.id, { status: "quotes_received" });
    await quotation(r);
    // Off branch kept on purpose: production keeps FF_RFQ_CLOSE_RULES off (B-07 is approved outside production only).
    await withFlag("FF_RFQ_CLOSE_RULES", false, async () => {
      const res = await close(team.owner.jar, r.publicId);
      expect(res.status).toBe(409);
      expect((await error(res)).details).toMatchObject({ reason: "invalid_state_transition", entity: "rfq", currentStatus: "quotes_received", attemptedAction: "close" });
    });
    expect(await rowOf(r.publicId)).toMatchObject({ status: "quotes_received", version: r.version });
    expect(await auditActions(r.publicId)).toEqual([]);
  });

  it("before award with FF_RFQ_CLOSE_RULES on: Cancelled and open quotations Not Selected, one audit row each; drafts untouched", async () => {
    const r = await rfqRow(team.company.id, team.owner.id, { status: "quotes_received" });
    const open = await quotation(r);
    const asked = await quotation(r, { supplierId: sup.exporter!.id, status: "revision_requested" });
    const draft = await quotation(r, { supplierId: sup.unverified!.id, status: "draft", unitPriceMinor: null, totalMinor: null, submittedAt: null });
    await withFlag("FF_RFQ_CLOSE_RULES", true, async () => {
      const res = await close(team.owner.jar, r.publicId);
      expect(res.status).toBe(200);
      expect((await json(res)).status).toBe("cancelled");
    });
    expect(await auditActions(r.publicId)).toEqual(["rfq.cancelled"]);
    for (const qt of [open, asked]) {
      expect((await db.quotation.findUniqueOrThrow({ where: { id: qt.id } })).status).toBe("not_selected");
      expect((await db.auditLog.findMany({ where: { entityId: qt.id } })).map((a) => [a.action, a.actorRole])).toEqual([["quotation.not_selected", "system"]]);
    }
    expect((await db.quotation.findUniqueOrThrow({ where: { id: draft.id } })).status).toBe("draft");
  });

  it("permission matrix: viewer 403, supplier 403, other company 404", async () => {
    const r = await rfqRow(team.company.id, team.owner.id, { status: "awarded" });
    expect((await close(team.viewer.jar, r.publicId)).status).toBe(403);
    expect((await close(supplierJar, r.publicId)).status).toBe(403);
    expect((await close(other.owner.jar, r.publicId)).status).toBe(404);
    expect((await rowOf(r.publicId)).status).toBe("awarded");
  });
});

describe("RFQ-09 cancel", () => {
  beforeAll(async () => {
    team = await buyerTeam(); // a fresh team per block keeps each user under the 60/min write limit (C11)
  });

  it("live → Cancelled with the reason (audit rfq.cancelled); open quotations Not Selected (FF_RFQ_CLOSE_RULES, B-07); quoting supplier told (FF_NOTIFY_TRADE_EVENTS, B-68)", async () => {
    const r = await rfqRow(team.company.id, team.owner.id, { status: "quotes_received" });
    const qt = await quotation(r);
    const res = await cancel(team.owner.jar, r.publicId, { reason: "Budget moved to next season" });
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ status: "cancelled", cancelReason: "Budget moved to next season" });
    expect(await auditActions(r.publicId)).toEqual(["rfq.cancelled"]);
    const row = await db.auditLog.findFirstOrThrow({ where: { entityPublicId: r.publicId } });
    expect(row).toMatchObject({ actorId: team.owner.id, before: { status: "quotes_received" }, after: { status: "cancelled", cancelReason: "Budget moved to next season" } });
    expect((await db.quotation.findUniqueOrThrow({ where: { id: qt.id } })).status).toBe("not_selected");
    expect(await notified("rfq.cancelled", r.publicId)).toEqual(new Set([sup.verified!.members.owner, sup.verified!.members.sales]));
  });

  it("with FF_RFQ_CLOSE_RULES and FF_NOTIFY_TRADE_EVENTS off (production): open quotations stay open and nobody is told", async () => {
    // Off branch kept on purpose: production keeps both flags off (D-31 approves them outside production only).
    await withFlag("FF_RFQ_CLOSE_RULES", false, () =>
      withFlag("FF_NOTIFY_TRADE_EVENTS", false, async () => {
        const r = await rfqRow(team.company.id, team.owner.id, { status: "quotes_received" });
        const qt = await quotation(r);
        expect((await cancel(team.owner.jar, r.publicId, { reason: "Budget moved to next season" })).status).toBe(200);
        expect(await auditActions(r.publicId)).toEqual(["rfq.cancelled"]);
        expect((await db.quotation.findUniqueOrThrow({ where: { id: qt.id } })).status).toBe("submitted");
        expect((await notified("rfq.cancelled", r.publicId)).size).toBe(0);
      }),
    );
  });

  it("FF_NOTIFY_TRADE_EVENTS on: quoting suppliers (non-draft quotation) hear rfq.cancelled", async () => {
    const r = await rfqRow(team.company.id, team.owner.id, { status: "published" });
    await quotation(r, { supplierId: sup.exporter!.id });
    await quotation(r, { supplierId: sup.unverified!.id, status: "draft", unitPriceMinor: null, totalMinor: null, submittedAt: null });
    await withFlag("FF_NOTIFY_TRADE_EVENTS", true, async () => {
      expect((await cancel(team.manager.jar, r.publicId)).status).toBe(200);
    });
    expect(await notified("rfq.cancelled", r.publicId)).toEqual(new Set([sup.exporter!.members.owner]));
  });

  it("invalid transitions: draft, repeat, past deadline (effectiveStatus expired) → 409; bad reason 422; matrix", async () => {
    const draft = await create(team.owner.jar);
    const d = await cancel(team.owner.jar, draft.id);
    expect(d.status).toBe(409);
    expect((await error(d)).details).toMatchObject({ reason: "invalid_state_transition", currentStatus: "draft", attemptedAction: "cancel" });

    const r = await rfqRow(team.company.id, team.owner.id);
    expect((await cancel(team.owner.jar, r.publicId)).status).toBe(200);
    const again = await cancel(team.owner.jar, r.publicId);
    expect(again.status).toBe(409);
    expect((await error(again)).details.currentStatus).toBe("cancelled");

    const lapsed = await rfqRow(team.company.id, team.owner.id, { deadline: new Date(Date.now() - 1000) });
    const l = await cancel(team.owner.jar, lapsed.publicId);
    expect(l.status).toBe(409);
    expect((await error(l)).details).toMatchObject({ effectiveStatus: "expired", attemptedAction: "cancel" });
    expect(await auditActions(lapsed.publicId)).toEqual([]);

    const live = await rfqRow(team.company.id, team.owner.id);
    expect((await cancel(team.owner.jar, live.publicId, { reason: "x" })).status).toBe(422);
    expect((await cancel(team.viewer.jar, live.publicId)).status).toBe(403);
    expect((await cancel(supplierJar, live.publicId)).status).toBe(403);
    expect((await cancel(other.owner.jar, live.publicId)).status).toBe(404);
    expect((await rowOf(live.publicId)).status).toBe("published");
  });
});

// ---- RFQ-10 ------------------------------------------------------------------------------------------------------

describe("RFQ-10 delete draft", () => {
  beforeAll(async () => {
    team = await buyerTeam(); // a fresh team per block keeps each user under the 60/min write limit (C11)
  });

  it("soft-deletes a draft (audit rfq.deleted); then 404 and not listed; stale version 409; missing version 422", async () => {
    const a = await create(team.owner.jar);
    expect((await del(team.owner.jar, a.id)).status).toBe(422);
    const stale = await del(team.owner.jar, a.id, 7);
    expect(stale.status).toBe(409);
    expect((await error(stale)).details).toMatchObject({ reason: "stale_version", currentVersion: 1 });
    expect((await del(team.manager.jar, a.id, 1)).status).toBe(204);
    expect((await rowOf(a.id)).deletedAt).not.toBeNull();
    expect(await auditActions(a.id)).toEqual(["rfq.created", "rfq.deleted"]);
    expect((await get(team.owner.jar, a.id)).status).toBe(404);
    expect((await del(team.owner.jar, a.id, 2)).status).toBe(404);
    const list = await json(await call(listRoute, `${P}?q=${encodeURIComponent(a.title)}`, { jar: team.owner.jar }));
    expect(list.items).toEqual([]);
  });

  it("non-draft → 409 invalid_state_transition (attemptedAction delete); viewer 403; other company 404", async () => {
    const r = await rfqRow(team.company.id, team.owner.id);
    const res = await del(team.owner.jar, r.publicId, r.version);
    expect(res.status).toBe(409);
    expect((await error(res)).details).toMatchObject({ reason: "invalid_state_transition", currentStatus: "published", attemptedAction: "delete" });
    const d = await create(team.owner.jar);
    expect((await del(team.viewer.jar, d.id, 1)).status).toBe(403);
    expect((await del(supplierJar, d.id, 1)).status).toBe(403);
    expect((await del(other.owner.jar, d.id, 1)).status).toBe(404);
    expect((await rowOf(d.id)).deletedAt).toBeNull();
  });
});

it("C11: RFQ-01 and RFQ-03 share the per-user write limit (60/min) → 429 with Retry-After", async () => {
  const t = await buyerTeam();
  const a = await create(t.owner.jar);
  await db.rateLimit.update({ where: { key: `v1:write:u:${t.owner.id}` }, data: { count: 60 } });
  const res = await call(createRoute, P, { jar: t.owner.jar, body: draftBody() });
  expect(res.status).toBe(429);
  expect(res.headers.get("Retry-After")).not.toBeNull();
  expect((await publish(t.owner.jar, a.id)).status).toBe(429);
  expect((await rowOf(a.id)).status).toBe("draft");
});

it("an RFQ of a company the caller has no membership in is 404 on every read and write", async () => {
  team = await buyerTeam();
  const company = await makeBuyerCompany(letters());
  const r = await rfqRow(company.id, team.owner.id);
  expect((await get(team.owner.jar, r.publicId)).status).toBe(404);
  expect((await patch(team.owner.jar, r.publicId, { version: 1, quantity: 2 })).status).toBe(404);
  expect((await cancel(team.owner.jar, r.publicId)).status).toBe(404);
  expect((await call(quotationsRoute, at(r.publicId, "/quotations"), { jar: team.owner.jar, params: { rfqId: r.publicId } })).status).toBe(404);
});
