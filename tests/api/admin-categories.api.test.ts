// ACAT-01..08 (T1-16, WF-065): taxonomy editor for Super Admin and Moderator. ADR-005 versions (409 stale_version),
// archive and merge only through the category machine (BR-CAT-02/07 strictest reading: 409 in_use / invalid target),
// attribute replacement keeps stored product values, and ACAT-08 delete exists only while FF_CATEGORY_DELETE is on.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { GET as list, POST as create } from "../../apps/web/src/app/api/v1/admin/categories/route";
import { DELETE as del, PATCH as patch } from "../../apps/web/src/app/api/v1/admin/categories/[categoryId]/route";
import { POST as reorder } from "../../apps/web/src/app/api/v1/admin/categories/reorder/route";
import { POST as merge } from "../../apps/web/src/app/api/v1/admin/categories/[categoryId]/merge/route";
import { POST as archive } from "../../apps/web/src/app/api/v1/admin/categories/[categoryId]/archive/route";
import { PUT as attrs } from "../../apps/web/src/app/api/v1/admin/categories/[categoryId]/attributes/route";
import { GET as publicTree } from "../../apps/web/src/app/api/v1/categories/route";
import { GET as publicFile } from "../../apps/web/src/app/api/v1/files/[uploadId]/route";
import { localDriver } from "../../apps/web/src/server/storage";
import { resetFlagCache } from "../../apps/web/src/server/flags";
import { call, createBuyer, createSupplier, db, json, type Jar } from "./_helpers";
import { makeCategory, makeUpload } from "./_supplier";
import { auditActions, staffWith2fa, staffWithout2fa } from "./_staff";

afterEach(() => resetFlagCache());
afterAll(async () => db.$disconnect());

const cp = (categoryId: string) => ({ params: { categoryId } });
const reason = { reason: "Fictional taxonomy clean-up" };

async function product(categoryId: string, supplierId: string, status: "draft" | "approved" = "approved") {
  return db.product.create({
    data: { id: randomUUID(), supplierId, categoryId, name: `Fictional jute bag ${randomUUID().slice(0, 6)}`, slug: `bag-${randomUUID().slice(0, 8)}`, moq: 100, unit: "pcs", status, attributes: { gsm: 300 } },
  });
}

async function setFlag(key: string, enabled: boolean): Promise<() => Promise<void>> {
  const before = await db.featureFlag.findUnique({ where: { key } });
  await db.featureFlag.upsert({ where: { key }, create: { key, enabled, description: "test" }, update: { enabled } });
  resetFlagCache();
  return async () => {
    if (before) await db.featureFlag.update({ where: { key }, data: { enabled: before.enabled } });
    else await db.featureFlag.delete({ where: { key } });
    resetFlagCache();
  };
}

describe("ACAT access", () => {
  it("Super Admin and Moderator only; 401 anonymous; 403 other roles, buyers, suppliers and staff without 2FA", async () => {
    const mod = await staffWith2fa(["moderator"]);
    const sa = await staffWith2fa(["super_admin"]);
    expect((await call(list, "/api/v1/admin/categories", { jar: mod.jar })).status).toBe(200);
    expect((await call(list, "/api/v1/admin/categories", { jar: sa.jar })).status).toBe(200);
    expect((await call(list, "/api/v1/admin/categories")).status).toBe(401);
    const denied: Jar[] = [
      (await staffWith2fa(["verification"])).jar,
      (await staffWith2fa(["support"])).jar,
      (await staffWith2fa(["finance"])).jar,
      (await createBuyer("acat-b")).jar,
      (await createSupplier("acat-s")).jar,
      (await staffWithout2fa(["moderator"])).jar,
    ];
    for (const jar of denied) {
      expect((await call(list, "/api/v1/admin/categories", { jar })).status).toBe(403);
      expect((await call(create, "/api/v1/admin/categories", { jar, body: { name: "Nope" } })).status).toBe(403);
    }
    expect((await call(list, "/api/v1/admin/categories?status=deleted", { jar: mod.jar })).status).toBe(422);
  });
});

describe("ACAT-02 / ACAT-03 / ACAT-01 create, edit, tree", () => {
  it("creates (slug from name, appended position, audited), edits with version, rejects stale versions, cycles and duplicate slugs", async () => {
    const mod = await staffWith2fa(["moderator"]);
    const tag = randomUUID().slice(0, 6);
    const r = await call(create, "/x", { jar: mod.jar, body: { name: `Jute & Hessian ${tag}`, description: "Fictional" } });
    expect(r.status).toBe(201);
    const root = await json(r);
    expect(root).toMatchObject({ slug: `jute-and-hessian-${tag}`, version: 1, visibility: "visible", status: "active", parentId: null, attributes: [], children: [], productCount: 0 });
    expect(await auditActions(root.id)).toEqual(["category.created"]);
    const child = await json(await call(create, "/x", { jar: mod.jar, body: { name: `Bags ${tag}`, parentId: root.id, visibility: "hidden" } }));
    expect(child).toMatchObject({ parentId: root.id, position: 0, visibility: "hidden" });

    const dupe = await call(create, "/x", { jar: mod.jar, body: { name: "Again", slug: root.slug } });
    expect(dupe.status).toBe(409);
    expect((await json(dupe)).error.details.reason).toBe("already_exists");
    expect((await call(create, "/x", { jar: mod.jar, body: { name: "" } })).status).toBe(422);
    expect((await call(create, "/x", { jar: mod.jar, body: { name: "X", parentId: randomUUID() } })).status).toBe(422);
    expect((await call(create, "/x", { jar: mod.jar, body: { name: "X", imageUploadId: randomUUID() } })).status).toBe(422);

    const upd = await call(patch, "/x", { method: "PATCH", jar: mod.jar, body: { version: 1, name: `Jute ${tag}`, hsHint: "6305" }, ...cp(root.id) });
    expect(upd.status).toBe(200);
    const u = await json(upd);
    expect(u).toMatchObject({ name: `Jute ${tag}`, hsHint: "6305", version: 2 });
    expect(u.children.map((c: { id: string }) => c.id)).toEqual([child.id]);
    const stale = await call(patch, "/x", { method: "PATCH", jar: mod.jar, body: { version: 1, name: "Late" }, ...cp(root.id) });
    expect(stale.status).toBe(409);
    expect((await json(stale)).error.details).toMatchObject({ reason: "stale_version", currentVersion: 2 });
    const cycle = await call(patch, "/x", { method: "PATCH", jar: mod.jar, body: { version: 2, parentId: child.id }, ...cp(root.id) });
    expect(cycle.status).toBe(409);
    expect((await json(cycle)).error.details.reason).toBe("invalid_state_transition");
    expect((await call(patch, "/x", { method: "PATCH", jar: mod.jar, body: { version: 2 }, ...cp(root.id) })).status).toBe(422);
    expect((await call(patch, "/x", { method: "PATCH", jar: mod.jar, body: { version: 1, name: "x" }, ...cp(randomUUID()) })).status).toBe(404);
    expect(await auditActions(root.id)).toEqual(["category.created", "category.updated"]);

    // ACAT-01 shows hidden categories (the public tree does not).
    const tree = await json(await call(list, "/api/v1/admin/categories", { jar: mod.jar }));
    const node = tree.items.find((n: { id: string }) => n.id === root.id);
    expect(node.children[0]).toMatchObject({ id: child.id, visibility: "hidden" });
    const pub = await json(await call(publicTree, "/api/v1/categories?depth=3"));
    const pubNode = pub.items.find((n: { id: string }) => n.id === root.id);
    expect(pubNode.children.map((c: { id: string }) => c.id)).not.toContain(child.id);
  });

  it("ACAT-04 reorders siblings and moves a category under another parent (versions bumped, audited)", async () => {
    const mod = await staffWith2fa(["moderator"]);
    const parent = await makeCategory();
    const [a, b, c] = [await makeCategory({ parentId: parent.id }), await makeCategory({ parentId: parent.id }), await makeCategory({ parentId: parent.id })];
    await db.category.update({ where: { id: a.id }, data: { position: 0 } });
    await db.category.update({ where: { id: b.id }, data: { position: 1 } });
    await db.category.update({ where: { id: c.id }, data: { position: 2 } });
    const r = await call(reorder, "/x", { jar: mod.jar, body: { parentId: parent.id, orderedIds: [c.id, a.id] } });
    expect(r.status).toBe(200);
    expect((await json(r)).items.map((x: { id: string; position: number }) => [x.id, x.position])).toEqual([
      [c.id, 0],
      [a.id, 1],
      [b.id, 2],
    ]);
    expect((await db.category.findUniqueOrThrow({ where: { id: c.id } })).version).toBe(2);
    const other = await makeCategory();
    const moved = await call(reorder, "/x", { jar: mod.jar, body: { parentId: other.id, orderedIds: [b.id] } });
    expect((await json(moved)).items[0]).toMatchObject({ id: b.id, parentId: other.id, position: 0 });
    expect((await call(reorder, "/x", { jar: mod.jar, body: { parentId: a.id, orderedIds: [parent.id] } })).status).toBe(409);
    expect((await call(reorder, "/x", { jar: mod.jar, body: { parentId: null, orderedIds: [randomUUID()] } })).status).toBe(422);
    expect(await db.auditLog.count({ where: { action: "category.reordered", entityId: parent.id } })).toBe(1);
  });
});

describe("ACAT-06 archive and ACAT-05 merge (BR-CAT-02, BR-CAT-07)", () => {
  it("blocks archive while live products or an active child remain; archives otherwise; repeat → 409", async () => {
    const mod = await staffWith2fa(["moderator"]);
    const s = await createSupplier("acat-arch");
    const cat = await makeCategory();
    const kid = await makeCategory({ parentId: cat.id });
    const p = await product(cat.id, s.company.id);
    const blocked = await call(archive, "/x", { jar: mod.jar, body: reason, ...cp(cat.id) });
    expect(blocked.status).toBe(409);
    expect((await json(blocked)).error.details).toMatchObject({ reason: "in_use", liveProducts: 1, activeChildren: 1 });
    expect((await call(archive, "/x", { jar: mod.jar, body: {}, ...cp(cat.id) })).status).toBe(422);

    await db.product.update({ where: { id: p.id }, data: { status: "draft" } });
    expect((await call(archive, "/x", { jar: mod.jar, body: reason, ...cp(kid.id) })).status).toBe(200);
    const ok = await call(archive, "/x", { jar: mod.jar, body: reason, ...cp(cat.id) });
    expect(ok.status).toBe(200);
    expect((await json(ok)).status).toBe("archived");
    const again = await call(archive, "/x", { jar: mod.jar, body: reason, ...cp(cat.id) });
    expect(again.status).toBe(409);
    expect((await json(again)).error.details.reason).toBe("invalid_state_transition");
    expect(await auditActions(cat.id)).toEqual(["category.archived"]);
    expect((await json(await call(list, "/api/v1/admin/categories?status=archived", { jar: mod.jar }))).items.map((x: { id: string }) => x.id)).toContain(cat.id);
  });

  it("merges: moves every product (audited per product), archives the source; refuses self, descendant and archived targets", async () => {
    const sa = await staffWith2fa(["super_admin"]);
    const s = await createSupplier("acat-merge");
    const src = await makeCategory();
    const sub = await makeCategory({ parentId: src.id, status: "archived" });
    const target = await makeCategory();
    const dead = await makeCategory({ status: "archived" });
    const p1 = await product(src.id, s.company.id);
    const p2 = await product(src.id, s.company.id, "draft");
    const body = (targetCategoryId: string) => ({ targetCategoryId, reason: "Fictional merge" });

    expect((await call(merge, "/x", { jar: sa.jar, body: body(src.id), ...cp(src.id) })).status).toBe(409);
    expect((await call(merge, "/x", { jar: sa.jar, body: body(sub.id), ...cp(src.id) })).status).toBe(409);
    expect((await call(merge, "/x", { jar: sa.jar, body: body(dead.id), ...cp(src.id) })).status).toBe(409);
    expect((await call(merge, "/x", { jar: sa.jar, body: body(randomUUID()), ...cp(src.id) })).status).toBe(422);

    const r = await call(merge, "/x", { jar: sa.jar, body: body(target.id), ...cp(src.id) });
    expect(r.status).toBe(200);
    const m = await json(r);
    expect(m.movedProducts).toBe(2);
    expect(m.source).toMatchObject({ id: src.id, status: "archived" });
    expect(m.target).toMatchObject({ id: target.id, productCount: 2, liveProductCount: 1 });
    expect((await db.product.findUniqueOrThrow({ where: { id: p1.id } })).categoryId).toBe(target.id);
    expect(await auditActions(src.id)).toEqual(["category.merged"]);
    expect(await auditActions(p2.id)).toEqual(["product.category_reassigned"]);
    // The source is archived now: merging it again is an illegal transition.
    expect((await call(merge, "/x", { jar: sa.jar, body: body(target.id), ...cp(src.id) })).status).toBe(409);
  });
});

describe("ACAT-07 attributes", () => {
  it("replaces definitions in order, keeps stored product values, rejects duplicate keys and stale versions", async () => {
    const mod = await staffWith2fa(["moderator"]);
    const s = await createSupplier("acat-attr");
    const cat = await makeCategory();
    const p = await product(cat.id, s.company.id);
    const set = (version: number, attributes: unknown[]) => call(attrs, "/x", { method: "PUT", jar: mod.jar, body: { version, attributes }, ...cp(cat.id) });
    const r1 = await set(1, [
      { key: "gsm", name: "GSM", type: "number", required: true, filterable: true },
      { key: "colour", name: "Colour", type: "select", options: ["Natural", "Black"], showOnCard: true },
    ]);
    expect(r1.status).toBe(200);
    const c1 = await json(r1);
    expect(c1.version).toBe(2);
    expect(c1.attributes.map((a: { key: string; position: number }) => [a.key, a.position])).toEqual([["gsm", 0], ["colour", 1]]);
    const r2 = await set(2, [{ key: "colour", name: "Colour", type: "select", options: ["Natural"] }]);
    expect((await json(r2)).attributes.map((a: { key: string }) => a.key)).toEqual(["colour"]);
    expect((await db.product.findUniqueOrThrow({ where: { id: p.id } })).attributes).toEqual({ gsm: 300 });
    expect((await set(2, [])).status).toBe(409);
    expect((await set(3, [{ key: "a", name: "A", type: "text" }, { key: "a", name: "B", type: "text" }])).status).toBe(422);
    expect((await set(3, [{ key: "Bad Key", name: "A", type: "text" }])).status).toBe(422);
    expect(await auditActions(cat.id)).toEqual(["category.attributes_set", "category.attributes_set"]);
  });
});

describe("ACAT-08 delete (FF_CATEGORY_DELETE, BR-CAT-05 proposed)", () => {
  it("is 404 while the flag is off, even without a version", async () => {
    const mod = await staffWith2fa(["moderator"]);
    const cat = await makeCategory();
    const restore = await setFlag("FF_CATEGORY_DELETE", false);
    try {
      expect((await call(del, "/x", { method: "DELETE", jar: mod.jar, ...cp(cat.id) })).status).toBe(404);
      expect((await call(del, "/x?version=1", { method: "DELETE", jar: mod.jar, ...cp(cat.id) })).status).toBe(404);
      expect(await db.category.count({ where: { id: cat.id } })).toBe(1);
    } finally {
      await restore();
    }
  });

  it("with the flag on: deletes an unused category (audited); in_use with products or children; stale version 409", async () => {
    const mod = await staffWith2fa(["moderator"]);
    const s = await createSupplier("acat-del");
    const restore = await setFlag("FF_CATEGORY_DELETE", true);
    try {
      const used = await makeCategory();
      await product(used.id, s.company.id, "draft");
      const parent = await makeCategory();
      await makeCategory({ parentId: parent.id });
      const free = await makeCategory();
      const inUse = await call(del, "/x?version=1", { method: "DELETE", jar: mod.jar, ...cp(used.id) });
      expect(inUse.status).toBe(409);
      expect((await json(inUse)).error.details).toMatchObject({ reason: "in_use", products: 1, children: 0 });
      expect((await json(await call(del, "/x?version=1", { method: "DELETE", jar: mod.jar, ...cp(parent.id) }))).error.details).toMatchObject({ children: 1 });
      expect((await call(del, "/x", { method: "DELETE", jar: mod.jar, ...cp(free.id) })).status).toBe(422);
      const stale = await call(del, "/x?version=7", { method: "DELETE", jar: mod.jar, ...cp(free.id) });
      expect(stale.status).toBe(409);
      expect((await json(stale)).error.details.reason).toBe("stale_version");
      expect((await call(del, "/x?version=1", { method: "DELETE", jar: (await staffWith2fa(["support"])).jar, ...cp(free.id) })).status).toBe(403);
      expect((await call(del, "/x?version=1", { method: "DELETE", jar: mod.jar, ...cp(free.id) })).status).toBe(204);
      expect(await db.category.count({ where: { id: free.id } })).toBe(0);
      expect(await auditActions(free.id)).toEqual(["category.deleted"]);
      expect((await call(del, "/x?version=1", { method: "DELETE", jar: mod.jar, ...cp(free.id) })).status).toBe(404);
    } finally {
      await restore();
    }
  });
});

describe("ACAT-02 / ACAT-03 category image (categories.image_upload_id)", () => {
  const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  async function image(ownerId: string) {
    const f = await makeUpload(ownerId, "category_image");
    await localDriver.write({ id: f.id, storageKey: f.storageKey, access: "public" }, PNG);
    return f;
  }
  const served = async (id: string) => (await call(publicFile, `/api/v1/files/${id}`, { params: { uploadId: id } })).status;

  it("create with an image attaches it; the public file route serves it only while the category is public; replace and clear detach", async () => {
    const mod = await staffWith2fa(["moderator"]);
    const img = await image(mod.id);
    const r = await call(create, "/x", { jar: mod.jar, body: { name: `Image cat ${randomUUID().slice(0, 6)}`, imageUploadId: img.id } });
    expect(r.status).toBe(201);
    const cat = await json(r);
    expect(cat.imageUploadId).toBe(img.id);
    expect(await db.fileObject.findUniqueOrThrow({ where: { id: img.id } })).toMatchObject({ attachedType: "Category", attachedId: cat.id, status: "attached" });
    expect((await db.auditLog.findFirstOrThrow({ where: { entityId: cat.id, action: "category.created" } })).after).toMatchObject({ imageUploadId: img.id });
    expect(await served(img.id)).toBe(200);
    const tree = await json(await call(publicTree, "/api/v1/categories?depth=1"));
    expect(tree.items.find((n: { id: string }) => n.id === cat.id)?.imageUrl).toBe(`/api/v1/files/${img.id}`);

    // Hidden category: its image is no longer public.
    const hidden = await json(await call(patch, "/x", { method: "PATCH", jar: mod.jar, body: { version: 1, visibility: "hidden" }, ...cp(cat.id) }));
    expect(await served(img.id)).toBe(404);
    const shown = await json(await call(patch, "/x", { method: "PATCH", jar: mod.jar, body: { version: hidden.version, visibility: "visible" }, ...cp(cat.id) }));
    expect(await served(img.id)).toBe(200);

    // Replace: the new image is attached, the old one detached (and no longer served); audited before/after.
    const next = await image(mod.id);
    const rep = await call(patch, "/x", { method: "PATCH", jar: mod.jar, body: { version: shown.version, imageUploadId: next.id }, ...cp(cat.id) });
    expect(rep.status).toBe(200);
    const replaced = await json(rep);
    expect(replaced.imageUploadId).toBe(next.id);
    expect(await db.fileObject.findUniqueOrThrow({ where: { id: img.id } })).toMatchObject({ attachedId: null, status: "ready" });
    expect(await served(img.id)).toBe(404);
    expect(await served(next.id)).toBe(200);
    const upd = await db.auditLog.findFirstOrThrow({ where: { entityId: cat.id, action: "category.updated" }, orderBy: { createdAt: "desc" } });
    expect(upd.before).toMatchObject({ imageUploadId: img.id });
    expect(upd.after).toMatchObject({ imageUploadId: next.id });

    // Clear.
    const cleared = await json(await call(patch, "/x", { method: "PATCH", jar: mod.jar, body: { version: replaced.version, imageUploadId: null }, ...cp(cat.id) }));
    expect(cleared.imageUploadId).toBeNull();
    expect(await served(next.id)).toBe(404);
  });

  it("422 invalid_upload for another user's upload, a file attached elsewhere, a wrong purpose or an unknown id (no borrowing)", async () => {
    const mod = await staffWith2fa(["moderator"]);
    const other = await staffWith2fa(["super_admin"]);
    const theirs = await image(other.id);
    const bad = async (imageUploadId: string) => {
      const res = await call(create, "/x", { jar: mod.jar, body: { name: `Bad ${randomUUID().slice(0, 6)}`, imageUploadId } });
      expect(res.status).toBe(422);
      expect((await json(res)).error.details.issues[0]).toMatchObject({ path: "imageUploadId", code: "invalid_upload" });
    };
    await bad(theirs.id);
    await bad(randomUUID());
    await bad((await makeUpload(mod.id, "product_image")).id);
    const used = await image(mod.id);
    const owner = await json(await call(create, "/x", { jar: mod.jar, body: { name: `Owner ${randomUUID().slice(0, 6)}`, imageUploadId: used.id } }));
    await bad(used.id);
    // ...while re-sending a category's own image on that category is fine.
    const again = await call(patch, "/x", { method: "PATCH", jar: mod.jar, body: { version: owner.version, imageUploadId: used.id }, ...cp(owner.id) });
    expect(again.status).toBe(200);
    expect(await db.category.count({ where: { name: { startsWith: "Bad " }, imageUploadId: { not: null } } })).toBe(0);
  });
});
