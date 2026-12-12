// MOD-01..07 moderation and FLAG-01..06 rule-based flags (T1-15; WF-063, WF-064, WF-090), plus the PRD-04/05
// revision flow on an Approved product (BR-PRD-03, BR-PRD-20 behind FF_PRODUCT_REVISION_REPLACE).
// Per endpoint: success, 422, 401, 403 (wrong staff role, supplier caller, staff without 2FA), 404, 409.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as createProduct } from "../../apps/web/src/app/api/v1/supplier/products/route";
import { GET as getProduct, PATCH as patchProduct } from "../../apps/web/src/app/api/v1/supplier/products/[productId]/route";
import { POST as submitProduct } from "../../apps/web/src/app/api/v1/supplier/products/[productId]/submit/route";
import { GET as queue } from "../../apps/web/src/app/api/v1/admin/moderation/queue/route";
import { GET as detail } from "../../apps/web/src/app/api/v1/admin/moderation/products/[productId]/route";
import { POST as approve } from "../../apps/web/src/app/api/v1/admin/moderation/products/[productId]/approve/route";
import { POST as reject } from "../../apps/web/src/app/api/v1/admin/moderation/products/[productId]/reject/route";
import { POST as requestChanges } from "../../apps/web/src/app/api/v1/admin/moderation/products/[productId]/request-changes/route";
import { PUT as reassign } from "../../apps/web/src/app/api/v1/admin/moderation/products/[productId]/category/route";
import { PUT as featured } from "../../apps/web/src/app/api/v1/admin/moderation/products/[productId]/featured/route";
import { GET as listRules, POST as createRule } from "../../apps/web/src/app/api/v1/admin/flag-rules/route";
import { DELETE as deleteRule, PATCH as patchRule } from "../../apps/web/src/app/api/v1/admin/flag-rules/[ruleId]/route";
import { POST as dryRun } from "../../apps/web/src/app/api/v1/admin/flag-rules/dry-run/route";
import { POST as resolveHit } from "../../apps/web/src/app/api/v1/admin/flag-hits/[flagHitId]/resolve/route";
import { call, db, json, type Json } from "./_helpers";
import { makeCategory } from "./_supplier";
import { categoryWithAttributes, completeProductBody, staff, staffWithout2fa, verifiedSupplier, withFlag } from "./_products";

afterAll(async () => db.$disconnect());

type Staff = Awaited<ReturnType<typeof staff>>;
let A: Awaited<ReturnType<typeof verifiedSupplier>>;
let moderator: Staff;
let verifier: Staff;
let support: Staff;
let category: Awaited<ReturnType<typeof categoryWithAttributes>>;

const M = "/api/v1/admin/moderation/products";
const mp = (id: string, s = "") => `${M}/${id}${s}`;

beforeAll(async () => {
  A = await verifiedSupplier();
  category = await categoryWithAttributes();
  [moderator, verifier, support] = await Promise.all([staff("moderator"), staff("verification"), staff("support")]);
});

/** A complete product submitted for review (pending_review). */
async function pending(over: Json = {}) {
  const body = await completeProductBody(A.owner.id, A.company.id, category.id, over);
  const created = await json(await call(createProduct, "/api/v1/supplier/products", { jar: A.owner.jar, body }));
  const res = await call(submitProduct, `/api/v1/supplier/products/${created.id}/submit`, { jar: A.owner.jar, params: { productId: created.id } });
  expect(res.status).toBe(200);
  return json(res);
}

async function approved(over: Json = {}) {
  const p = await pending(over);
  const res = await call(approve, mp(p.id, "/approve"), { jar: moderator.jar, params: { productId: p.id }, body: {} });
  expect(res.status).toBe(200);
  return (await json(res)).submitted as Json;
}

describe("MOD-01 queue", () => {
  it("lists pending products by priority (high-severity open flags first, B-53 approved D-31), then oldest first, with age and open flags; filters by kind", async () => {
    const p = await pending();
    const res = await call(queue, "/api/v1/admin/moderation/queue?limit=100", { jar: support.jar });
    expect(res.status).toBe(200);
    const items = (await json(res)).items as Json[];
    const item = items.find((i) => i.productId === p.id);
    expect(item).toMatchObject({ kind: "new", supplier: { id: A.company.publicId, verificationLevel: "verified" }, flags: [], priority: "normal" });
    expect(typeof item!.ageHours).toBe("number");
    const rank = (i: Json) => (i.priority === "high" ? 0 : 1);
    const keys = items.map((i) => [rank(i), Date.parse(i.submittedAt)] as const);
    expect([...keys].sort((a, b) => a[0] - b[0] || a[1] - b[1])).toEqual(keys);
    const edits = await json(await call(queue, "/api/v1/admin/moderation/queue?kind=edit&limit=100", { jar: support.jar }));
    expect(edits.items.find((i: Json) => i.productId === p.id)).toBeUndefined();
    // Off branch, kept for production (approved flags stay off there, D-31): oldest first, no priority field.
    await withFlag("FF_MODERATION_PRIORITY", false, async () => {
      const off = (await json(await call(queue, "/api/v1/admin/moderation/queue?limit=100", { jar: support.jar }))).items as Json[];
      expect(off.find((i) => i.productId === p.id)).not.toHaveProperty("priority");
      const times = off.map((i) => Date.parse(i.submittedAt));
      expect([...times].sort((a, b) => a - b)).toEqual(times);
    });
  });

  it("sort=priority is 422 with FF_MODERATION_PRIORITY off and adds priority when on", async () => {
    // Off branch, kept for production (approved flags stay off there, D-31).
    await withFlag("FF_MODERATION_PRIORITY", false, async () => {
      expect((await call(queue, "/api/v1/admin/moderation/queue?sort=priority", { jar: moderator.jar })).status).toBe(422);
    });
    await withFlag("FF_MODERATION_PRIORITY", true, async () => {
      const res = await call(queue, "/api/v1/admin/moderation/queue?sort=priority&limit=5", { jar: moderator.jar });
      expect(res.status).toBe(200);
      const items = (await json(res)).items as Json[];
      expect(items.every((i) => i.priority === "high" || i.priority === "normal")).toBe(true);
    });
  });

  it("401 without session, 403 for suppliers and for staff without 2FA", async () => {
    expect((await call(queue, "/api/v1/admin/moderation/queue")).status).toBe(401);
    expect((await call(queue, "/api/v1/admin/moderation/queue", { jar: A.owner.jar })).status).toBe(403);
    const half = await staffWithout2fa("moderator");
    const r = await call(queue, "/api/v1/admin/moderation/queue", { jar: half.jar });
    expect(r.status).toBe(403);
    expect((await json(r)).error.details.reason).toBe("two_factor_required");
  });
});

describe("MOD-02 detail", () => {
  it("shows the submitted product, history and decide actions only to decide roles", async () => {
    const p = await pending();
    const res = await call(detail, mp(p.id), { jar: moderator.jar, params: { productId: p.id } });
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(d).toMatchObject({ kind: "new", live: null, diff: [], supplier: { id: A.company.publicId, status: "active" } });
    expect(d.submitted.id).toBe(p.id);
    expect(d.allowedActions).toEqual(expect.arrayContaining(["approve", "reject", "request_changes", "reassign_category"]));
    expect(d.history.map((h: Json) => h.type)).toEqual(["submitted", "created"]);
    const view = await json(await call(detail, mp(p.id), { jar: support.jar, params: { productId: p.id } }));
    expect(view.allowedActions).toEqual([]);
    expect((await call(detail, mp("PRD-99999999"), { jar: moderator.jar, params: { productId: "PRD-99999999" } })).status).toBe(404);
    expect((await call(detail, mp(p.id), { jar: A.owner.jar, params: { productId: p.id } })).status).toBe(403);
  });
});

describe("MOD-03..05 decisions", () => {
  it("approve puts the product live, notifies the supplier (in-app + e-mail outbox) and audits; a repeat is 409", async () => {
    const p = await pending();
    const res = await call(approve, mp(p.id, "/approve"), { jar: moderator.jar, params: { productId: p.id }, body: { note: "Looks good" } });
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(d.submitted.status).toBe("approved");
    expect(d.submitted.publishedAt).not.toBeNull();
    expect(d.allowedActions).toContain("feature");
    const n = await db.notification.findFirst({ where: { userId: A.owner.id, type: "product.approved" }, orderBy: { createdAt: "desc" } });
    expect(n?.link).toBe(`/supplier/products/${p.id}`);
    expect(await db.emailOutbox.count({ where: { toEmail: A.owner.email, subject: { contains: "Product approved" } } })).toBeGreaterThan(0);
    const a = await db.auditLog.findFirst({ where: { action: "product.approved", entityPublicId: p.id } });
    expect(a?.actorRole).toBe("staff:moderator");
    const again = await call(approve, mp(p.id, "/approve"), { jar: moderator.jar, params: { productId: p.id }, body: {} });
    expect(again.status).toBe(409);
  });

  it("reject needs a reason code; the supplier sees the decision and may resubmit (BR-PRD-09/10)", async () => {
    const p = await pending();
    expect((await call(reject, mp(p.id, "/reject"), { jar: moderator.jar, params: { productId: p.id }, body: { note: "No reason code" } })).status).toBe(422);
    const res = await call(reject, mp(p.id, "/reject"), {
      jar: moderator.jar,
      params: { productId: p.id },
      body: { reasonCode: "insufficient_images", note: "Add close-ups of the fabric." },
    });
    expect(res.status).toBe(200);
    const mine = await json(await call(getProduct, `/api/v1/supplier/products/${p.id}`, { jar: A.owner.jar, params: { productId: p.id } }));
    expect(mine.status).toBe("rejected");
    expect(mine.moderation).toMatchObject({ decision: "rejected", reasonCode: "insufficient_images", note: "Add close-ups of the fabric." });
    expect(mine.allowedActions).toEqual(expect.arrayContaining(["edit", "submit", "appeal"]));
    const again = await call(submitProduct, `/api/v1/supplier/products/${p.id}/submit`, { jar: A.owner.jar, params: { productId: p.id } });
    expect(again.status).toBe(200);
    expect((await json(again)).status).toBe("pending_review");
  });

  it("request changes needs field comments and moves to changes_requested", async () => {
    const p = await pending();
    expect((await call(requestChanges, mp(p.id, "/request-changes"), { jar: moderator.jar, params: { productId: p.id }, body: { fieldComments: {} } })).status).toBe(422);
    const res = await call(requestChanges, mp(p.id, "/request-changes"), {
      jar: moderator.jar,
      params: { productId: p.id },
      body: { fieldComments: { description: "Mention the GSM." } },
    });
    expect(res.status).toBe(200);
    expect((await json(res)).submitted.status).toBe("changes_requested");
    expect(await db.notification.count({ where: { userId: A.owner.id, type: "product.changes_requested" } })).toBeGreaterThan(0);
  });

  it("403 for view-only staff and suppliers, 401 without session, 404 unknown product", async () => {
    const p = await pending();
    expect((await call(approve, mp(p.id, "/approve"), { jar: support.jar, params: { productId: p.id }, body: {} })).status).toBe(403);
    expect((await call(approve, mp(p.id, "/approve"), { jar: verifier.jar, params: { productId: p.id }, body: {} })).status).toBe(403);
    expect((await call(reject, mp(p.id, "/reject"), { jar: A.owner.jar, params: { productId: p.id }, body: { reasonCode: "duplicate", note: "dup" } })).status).toBe(403);
    expect((await call(requestChanges, mp(p.id, "/request-changes"), { params: { productId: p.id }, body: { fieldComments: { name: "x" } } })).status).toBe(401);
    expect((await call(approve, mp("PRD-99999998", "/approve"), { jar: moderator.jar, params: { productId: "PRD-99999998" }, body: {} })).status).toBe(404);
  });
});

describe("Revision flow on an Approved product (PRD-04/05, MOD-02/03)", () => {
  it("edits a working revision while the live version stays; approval applies it", async () => {
    const live = await approved();
    const edit = await call(patchProduct, `/api/v1/supplier/products/${live.id}`, {
      method: "PATCH",
      jar: A.owner.jar,
      params: { productId: live.id },
      body: { version: live.version, name: "Organic Cotton Crew T-Shirt v2" },
    });
    expect(edit.status).toBe(200);
    const after = await json(edit);
    expect(after).toMatchObject({ status: "approved", name: live.name, pendingRevision: { status: "draft" } });
    const sub = await call(submitProduct, `/api/v1/supplier/products/${live.id}/submit`, { jar: A.owner.jar, params: { productId: live.id } });
    expect(sub.status).toBe(200);
    const subBody = await json(sub);
    expect(subBody.pendingRevision.status).toBe("pending_review");
    // BR-PRD-20 off (production keeps approved flags off, D-31): a second edit waits for the decision.
    await withFlag("FF_PRODUCT_REVISION_REPLACE", false, async () => {
      const blocked = await call(patchProduct, `/api/v1/supplier/products/${live.id}`, {
        method: "PATCH",
        jar: A.owner.jar,
        params: { productId: live.id },
        body: { version: subBody.version, name: "Version three" },
      });
      expect(blocked.status).toBe(409);
      expect((await json(blocked)).error.details.reason).toBe("revision_pending");
    });
    // BR-PRD-20 on (B-50 approved, the default outside production): the open revision is updated in place.
    await withFlag("FF_PRODUCT_REVISION_REPLACE", true, async () => {
      const replaced = await call(patchProduct, `/api/v1/supplier/products/${live.id}`, {
        method: "PATCH",
        jar: A.owner.jar,
        params: { productId: live.id },
        body: { version: subBody.version, name: "Organic Cotton Crew T-Shirt v3" },
      });
      expect(replaced.status).toBe(200);
      expect((await json(replaced)).pendingRevision.status).toBe("pending_review");
      // WF-041 "Submit Changes for Review" saves, then submits: the queued revision is already in review (no-op, 200).
      const resub = await call(submitProduct, `/api/v1/supplier/products/${live.id}/submit`, { jar: A.owner.jar, params: { productId: live.id } });
      expect(resub.status).toBe(200);
      expect((await json(resub)).pendingRevision).toMatchObject({ status: "pending_review", snapshot: { name: "Organic Cotton Crew T-Shirt v3" } });
    });
    const q = await json(await call(queue, "/api/v1/admin/moderation/queue?kind=edit&limit=100", { jar: moderator.jar }));
    expect(q.items.find((i: Json) => i.productId === live.id)).toMatchObject({ kind: "edit" });
    const d = await json(await call(detail, mp(live.id), { jar: moderator.jar, params: { productId: live.id } }));
    expect(d.kind).toBe("edit");
    expect(d.live.name).toBe(live.name);
    expect(d.diff).toEqual([{ field: "name", before: live.name, after: "Organic Cotton Crew T-Shirt v3" }]);
    const ok = await call(approve, mp(live.id, "/approve"), { jar: moderator.jar, params: { productId: live.id }, body: {} });
    expect(ok.status).toBe(200);
    const now = await json(await call(getProduct, `/api/v1/supplier/products/${live.id}`, { jar: A.owner.jar, params: { productId: live.id } }));
    expect(now).toMatchObject({ status: "approved", name: "Organic Cotton Crew T-Shirt v3", pendingRevision: null });
    expect(await db.auditLog.count({ where: { entityPublicId: live.id, action: "product_revision.approved" } })).toBe(1);
  });

  it("a rejected revision keeps the live product and can be edited again", async () => {
    const live = await approved();
    const e = await json(
      await call(patchProduct, `/api/v1/supplier/products/${live.id}`, { method: "PATCH", jar: A.owner.jar, params: { productId: live.id }, body: { version: live.version, moq: 10 } }),
    );
    await call(submitProduct, `/api/v1/supplier/products/${live.id}/submit`, { jar: A.owner.jar, params: { productId: live.id } });
    const r = await call(reject, mp(live.id, "/reject"), { jar: moderator.jar, params: { productId: live.id }, body: { reasonCode: "price_unrealistic", note: "MOQ too low" } });
    expect(r.status).toBe(200);
    const mine = await json(await call(getProduct, `/api/v1/supplier/products/${live.id}`, { jar: A.owner.jar, params: { productId: live.id } }));
    expect(mine).toMatchObject({ status: "approved", moq: 500, pendingRevision: { status: "rejected" } });
    const again = await call(patchProduct, `/api/v1/supplier/products/${live.id}`, { method: "PATCH", jar: A.owner.jar, params: { productId: live.id }, body: { version: mine.version, moq: 200 } });
    expect(again.status).toBe(200);
    expect((await json(again)).pendingRevision.status).toBe("draft");
    expect(e.version).toBeGreaterThan(live.version);
  });
});

describe("MOD-06 reassign category / MOD-07 featured", () => {
  it("reassigns with the product version; stale → 409 stale_version; archived target → 409; unknown → 422", async () => {
    const p = await pending();
    const target = await makeCategory();
    const cur = (await db.product.findFirstOrThrow({ where: { publicId: p.id } })).version;
    const stale = await call(reassign, mp(p.id, "/category"), { method: "PUT", jar: moderator.jar, params: { productId: p.id }, body: { categoryId: target.id, version: cur + 5 } });
    expect(stale.status).toBe(409);
    expect((await json(stale)).error.details).toMatchObject({ reason: "stale_version", currentVersion: cur });
    const archived = await makeCategory({ status: "archived" });
    expect((await call(reassign, mp(p.id, "/category"), { method: "PUT", jar: moderator.jar, params: { productId: p.id }, body: { categoryId: archived.id, version: cur } })).status).toBe(409);
    expect(
      (await call(reassign, mp(p.id, "/category"), { method: "PUT", jar: moderator.jar, params: { productId: p.id }, body: { categoryId: "0193f0a0-0000-7000-8000-000000000000", version: cur } })).status,
    ).toBe(422);
    const ok = await call(reassign, mp(p.id, "/category"), { method: "PUT", jar: moderator.jar, params: { productId: p.id }, body: { categoryId: target.id, version: cur, note: "Better fit" } });
    expect(ok.status).toBe(200);
    expect((await json(ok)).submitted.category.id).toBe(target.id);
    expect(await db.auditLog.count({ where: { action: "product.category_reassigned", entityPublicId: p.id } })).toBe(1);
    expect((await call(reassign, mp(p.id, "/category"), { method: "PUT", jar: support.jar, params: { productId: p.id }, body: { categoryId: target.id, version: cur + 1 } })).status).toBe(403);
    expect((await call(reassign, mp(p.id, "/category"), { method: "PUT", jar: moderator.jar, params: { productId: p.id }, body: { categoryId: target.id } })).status).toBe(422);
  });

  it("features only approved products (409 otherwise) and audits the change", async () => {
    const p = await pending();
    expect((await call(featured, mp(p.id, "/featured"), { method: "PUT", jar: moderator.jar, params: { productId: p.id }, body: { featured: true } })).status).toBe(409);
    const live = await approved();
    const ok = await call(featured, mp(live.id, "/featured"), { method: "PUT", jar: moderator.jar, params: { productId: live.id }, body: { featured: true } });
    expect(ok.status).toBe(200);
    expect((await json(ok)).submitted.featured).toBe(true);
    expect(await db.auditLog.count({ where: { action: "product.featured_changed", entityPublicId: live.id } })).toBe(1);
    expect((await call(featured, mp(live.id, "/featured"), { method: "PUT", jar: moderator.jar, params: { productId: live.id }, body: { featured: "yes" } })).status).toBe(422);
    expect((await call(featured, mp(live.id, "/featured"), { method: "PUT", jar: A.owner.jar, params: { productId: live.id }, body: { featured: false } })).status).toBe(403);
    expect((await call(featured, mp(live.id, "/featured"), { method: "PUT", params: { productId: live.id }, body: { featured: false } })).status).toBe(401);
  });
});

describe("FLAG-01..06 rule-based flags (D-09)", () => {
  const R = "/api/v1/admin/flag-rules";
  const rule = (over: Json = {}) => ({
    name: `Replica ban ${Math.random().toString(36).slice(2, 7)}`,
    target: "product",
    matchType: "keyword_any",
    config: { keywords: ["replica"] },
    severity: "high",
    ...over,
  });

  it("FLAG-02 creates a rule (editor roles only); warn is 422 unless FF_FLAG_RULE_EXTRAS is on; config must fit", async () => {
    const res = await call(createRule, R, { jar: verifier.jar, body: rule() });
    expect(res.status).toBe(201);
    expect(await json(res)).toMatchObject({ action: "flag", enabled: true, hitCount30d: 0, openHitCount: 0, matchType: "keyword_any" });
    expect((await call(createRule, R, { jar: moderator.jar, body: rule() })).status).toBe(403);
    expect((await call(createRule, R, { body: rule() })).status).toBe(401);
    // Off branch, kept for production (approved flags stay off there, D-31): Flag and Hold only (B-51).
    await withFlag("FF_FLAG_RULE_EXTRAS", false, async () => {
      expect((await call(createRule, R, { jar: verifier.jar, body: rule({ action: "warn" }) })).status).toBe(422);
    });
    expect((await call(createRule, R, { jar: verifier.jar, body: rule({ config: {} }) })).status).toBe(422);
    expect((await call(createRule, R, { jar: verifier.jar, body: rule({ matchType: "numeric_range", config: { field: "colour", min: 1 } }) })).status).toBe(422);
    await withFlag("FF_FLAG_RULE_EXTRAS", true, async () => {
      const w = await call(createRule, R, { jar: verifier.jar, body: rule({ action: "warn", severity: "low", enabled: false }) });
      expect(w.status).toBe(201);
    });
  });

  it("hold is 422 for inquiry rules until M3 on create and update; flag and product holds still work (reviewer R-4)", async () => {
    // FF_TRADE_HOLD off branch (B-70), kept on purpose: production keeps the flag off.
    const inq = await withFlag("FF_TRADE_HOLD", false, async () => {
      const refused = await call(createRule, R, { jar: verifier.jar, body: rule({ target: "inquiry", action: "hold" }) });
      expect(refused.status).toBe(422);
      const err = (await json(refused)).error;
      expect(err.details.issues).toEqual(
        expect.arrayContaining([expect.objectContaining({ path: "action", code: "not_available" })]),
      );
      expect((await call(createRule, R, { jar: verifier.jar, body: rule({ target: "product", action: "hold" }) })).status).toBe(201);
      const created = await json(await call(createRule, R, { jar: verifier.jar, body: rule({ target: "inquiry" }) }));
      const P = `${R}/${created.id}`;
      expect((await call(patchRule, P, { method: "PATCH", jar: verifier.jar, params: { ruleId: created.id }, body: { action: "hold" } })).status).toBe(422);
      expect((await db.flagRule.findUniqueOrThrow({ where: { id: created.id } })).action).toBe("flag");
      const renamed = await call(patchRule, P, { method: "PATCH", jar: verifier.jar, params: { ruleId: created.id }, body: { name: "Renamed inquiry rule" } });
      expect(renamed.status).toBe(200);
      return created;
    });
    // B-70 approved (FF_TRADE_HOLD on): the inquiry rule may be switched to hold.
    const P = `${R}/${inq.id}`;
    expect((await call(patchRule, P, { method: "PATCH", jar: verifier.jar, params: { ruleId: inq.id }, body: { action: "hold", enabled: false } })).status).toBe(200);
    expect((await db.flagRule.findUniqueOrThrow({ where: { id: inq.id } })).action).toBe("hold");
  });

  it("CTO D3 (ADR-008 item 8): hold is 422 for rfq and message rules while FF_TRADE_HOLD is off; on, they accept hold", async () => {
    // Off branch kept on purpose: FF_TRADE_HOLD (B-70) is approved but production keeps it off.
    await withFlag("FF_TRADE_HOLD", false, async () => {
      for (const target of ["rfq", "message"]) {
        const refused = await call(createRule, R, { jar: verifier.jar, body: rule({ target, action: "hold", enabled: false }) });
        expect(refused.status, target).toBe(422);
        expect((await json(refused)).error.details.issues).toEqual(
          expect.arrayContaining([expect.objectContaining({ path: "action", code: "not_available" })]),
        );
        const flagRule = await json(await call(createRule, R, { jar: verifier.jar, body: rule({ target, enabled: false }) }));
        const P = `${R}/${flagRule.id}`;
        expect((await call(patchRule, P, { method: "PATCH", jar: verifier.jar, params: { ruleId: flagRule.id }, body: { action: "hold" } })).status).toBe(422);
      }
    });
    // B-70 approved (FF_TRADE_HOLD on, the default outside production).
    for (const target of ["rfq", "message", "inquiry"]) {
      const ok = await call(createRule, R, { jar: verifier.jar, body: rule({ target, action: "hold", enabled: false }) });
      expect(ok.status, target).toBe(201);
      expect((await json(ok)).action).toBe("hold");
    }
  });

  it("an inquiry rule is stored on the inquiry flag_target value and the target filter finds it", async () => {
    const created = await json(await call(createRule, R, { jar: verifier.jar, body: rule({ target: "inquiry" }) }));
    expect(created.target).toBe("inquiry");
    const row = await db.flagRule.findUniqueOrThrow({ where: { id: created.id } });
    expect(row.target).toBe("inquiry");
    const inq = await json(await call(listRules, `${R}?target=inquiry&limit=100`, { jar: verifier.jar }));
    expect(inq.items.map((r: Json) => r.id)).toContain(created.id);
    const msg = await json(await call(listRules, `${R}?target=message&limit=100`, { jar: verifier.jar }));
    expect(msg.items.map((r: Json) => r.id)).not.toContain(created.id);
  });

  it("a matching submission records an open hit shown in the queue (flagged filter) and the rule counts it", async () => {
    const r = await json(await call(createRule, R, { jar: verifier.jar, body: rule({ config: { keywords: ["counterfeit"] } }) }));
    const p = await pending({ name: "Counterfeit-free Polo Shirt" });
    const q = await json(await call(queue, "/api/v1/admin/moderation/queue?flagged=true&limit=100", { jar: moderator.jar }));
    const item = q.items.find((i: Json) => i.productId === p.id);
    expect(item.flags[0]).toMatchObject({ ruleId: r.id, label: r.name, severity: "high", status: "open", targetType: "product", targetId: p.id, matchedText: "counterfeit" });
    const list = await json(await call(listRules, `${R}?target=product&limit=100`, { jar: verifier.jar }));
    expect(list.items.find((x: Json) => x.id === r.id)).toMatchObject({ hitCount30d: 1, openHitCount: 1 });
    await withFlag("FF_MODERATION_PRIORITY", true, async () => {
      const pq = await json(await call(queue, "/api/v1/admin/moderation/queue?limit=100", { jar: moderator.jar }));
      expect(pq.items[0].priority).toBe("high");
      expect(pq.items.find((i: Json) => i.productId === p.id).priority).toBe("high");
    });
    // FLAG-06: product hits need admin.moderation.decide
    const hitId = item.flags[0].id as string;
    const H = `/api/v1/admin/flag-hits/${hitId}/resolve`;
    expect((await call(resolveHit, H, { jar: verifier.jar, params: { flagHitId: hitId }, body: { resolution: "dismissed", note: "False positive" } })).status).toBe(403);
    expect((await call(resolveHit, H, { jar: moderator.jar, params: { flagHitId: hitId }, body: { resolution: "dismissed", note: "x" } })).status).toBe(422);
    const ok = await call(resolveHit, H, { jar: moderator.jar, params: { flagHitId: hitId }, body: { resolution: "dismissed", note: "Says counterfeit-free" } });
    expect(ok.status).toBe(200);
    expect(await json(ok)).toMatchObject({ status: "dismissed", resolutionNote: "Says counterfeit-free", resolvedBy: { id: moderator.id } });
    expect(await db.auditLog.count({ where: { action: "flag_hit.dismissed", entityId: hitId } })).toBe(1);
    const again = await call(resolveHit, H, { jar: moderator.jar, params: { flagHitId: hitId }, body: { resolution: "actioned", note: "Too late" } });
    expect(again.status).toBe(409);
    expect((await json(again)).error.details.reason).toBe("invalid_state_transition");
    expect((await call(resolveHit, H, { params: { flagHitId: hitId }, body: { resolution: "dismissed", note: "anon" } })).status).toBe(401);
    expect((await call(resolveHit, H, { jar: A.owner.jar, params: { flagHitId: hitId }, body: { resolution: "dismissed", note: "supplier" } })).status).toBe(403);
    const unknown = "0193f0a0-0000-7000-8000-000000000001";
    expect((await call(resolveHit, `/api/v1/admin/flag-hits/${unknown}/resolve`, { jar: moderator.jar, params: { flagHitId: unknown }, body: { resolution: "dismissed", note: "none" } })).status).toBe(404);
  });

  it("FLAG-01 filters; FLAG-03 updates and disables; FLAG-04 deletes and keeps hits", async () => {
    const r = await json(await call(createRule, R, { jar: verifier.jar, body: rule({ config: { keywords: ["knockoff"] } }) }));
    await pending({ name: "Knockoff Sneakers" });
    expect((await call(listRules, `${R}?target=planet`, { jar: verifier.jar })).status).toBe(422);
    expect((await call(listRules, R, { jar: moderator.jar })).status).toBe(403);
    const upd = await call(patchRule, `${R}/${r.id}`, { method: "PATCH", jar: verifier.jar, params: { ruleId: r.id }, body: { enabled: false, severity: "medium" } });
    expect(upd.status).toBe(200);
    expect(await json(upd)).toMatchObject({ enabled: false, severity: "medium" });
    const disabled = await json(await call(listRules, `${R}?enabled=false&limit=100`, { jar: verifier.jar }));
    expect(disabled.items.some((x: Json) => x.id === r.id)).toBe(true);
    expect((await call(patchRule, `${R}/${r.id}`, { method: "PATCH", jar: verifier.jar, params: { ruleId: r.id }, body: {} })).status).toBe(422);
    // Off branch, kept for production (approved flags stay off there, D-31): warn is refused on update too (B-51).
    await withFlag("FF_FLAG_RULE_EXTRAS", false, async () => {
      expect((await call(patchRule, `${R}/${r.id}`, { method: "PATCH", jar: verifier.jar, params: { ruleId: r.id }, body: { action: "warn" } })).status).toBe(422);
    });
    const unknown = "0193f0a0-0000-7000-8000-000000000002";
    expect((await call(patchRule, `${R}/${unknown}`, { method: "PATCH", jar: verifier.jar, params: { ruleId: unknown }, body: { enabled: true } })).status).toBe(404);
    expect((await call(deleteRule, `${R}/${r.id}`, { method: "DELETE", jar: moderator.jar, params: { ruleId: r.id } })).status).toBe(403);
    expect((await call(deleteRule, `${R}/${r.id}`, { method: "DELETE", jar: verifier.jar, params: { ruleId: r.id } })).status).toBe(204);
    expect((await call(deleteRule, `${R}/${r.id}`, { method: "DELETE", jar: verifier.jar, params: { ruleId: r.id } })).status).toBe(404);
    const kept = await db.flagHit.findMany({ where: { reason: r.name } });
    expect(kept.length).toBe(1);
    expect(kept[0]!.ruleId).toBeNull();
    expect(await db.auditLog.count({ where: { entityId: r.id, action: { in: ["flag_rule.created", "flag_rule.updated", "flag_rule.deleted"] } } })).toBe(3);
  });

  it("FLAG-05 dry run is 404 with FF_FLAG_RULE_EXTRAS off and read-only when on", async () => {
    const body = { target: "product", matchType: "keyword_any", config: { keywords: ["organic"] } };
    // Off branch, kept for production (approved flags stay off there, D-31): no dry run (B-51).
    await withFlag("FF_FLAG_RULE_EXTRAS", false, async () => {
      expect((await call(dryRun, `${R}/dry-run`, { jar: verifier.jar, body })).status).toBe(404);
    });
    await withFlag("FF_FLAG_RULE_EXTRAS", true, async () => {
      const hitsBefore = await db.flagHit.count();
      const res = await call(dryRun, `${R}/dry-run`, { jar: verifier.jar, body });
      expect(res.status).toBe(200);
      const out = await json(res);
      expect(out.windowDays).toBe(30);
      expect(out.matchCount).toBeGreaterThan(0);
      expect(out.samples.length).toBeLessThanOrEqual(20);
      expect(await db.flagHit.count()).toBe(hitsBefore);
      expect((await call(dryRun, `${R}/dry-run`, { jar: verifier.jar, body: { ...body, target: "rfq" } })).status).toBe(200);
      expect((await call(dryRun, `${R}/dry-run`, { jar: verifier.jar, body: { ...body, config: {} } })).status).toBe(422);
      expect((await call(dryRun, `${R}/dry-run`, { jar: moderator.jar, body })).status).toBe(403);
      expect((await call(dryRun, `${R}/dry-run`, { body })).status).toBe(401);
    });
  });
});
