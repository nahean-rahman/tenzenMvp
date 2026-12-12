// M0 permission boundaries (QA, spec 12 + CLAUDE.md "authorization on the server for every endpoint"):
// - every authenticated M0 endpoint refuses a caller without a session (401) and a staff session that has not
//   passed TOTP in this session (403 two_factor_required, BR-AUTH-01); public endpoints stay public;
// - a staff member half-way through sign-in (password ok, code pending) holds no session at all;
// - buyers and suppliers are refused by staff endpoints (403) and by the /admin and /support page guards;
// - console guard = ME-01 switcher (BR-ACC-12, QA-02): for each of the seven staff roles the /admin and /support
//   guards allow exactly the consoles ME-01 lists, with FF_SUPPORT_NO_ADMIN_CONSOLE off (every role holds both shells,
//   spec 12) and on (a support-only user loses the Admin console, BR-ACC-13); the /admin dashboard needs
//   admin.dashboard.view, which Support lacks; a staff member without 2FA is sent to the 2FA step of the console they
//   asked for;
// - BR-ACC-05 (proposed) only applies while FF_STAFF_NO_COMPANY is on;
// - one user cannot read or change another user's notifications or uploads (404, never 403, so nothing leaks);
// - an upload client token only authorises the upload it was issued for;
// - impersonation (IMP-01..03, shipped in M1): only Super Admin and Support may start it; ME-01 reports it only while
//   a view-as session is active (full behaviour in impersonation.api.test.ts).
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { GET as health } from "../../apps/web/src/app/api/health/route";
import { GET as config } from "../../apps/web/src/app/api/v1/config/route";
import { GET as categories } from "../../apps/web/src/app/api/v1/categories/route";
import { GET as getMe } from "../../apps/web/src/app/api/v1/me/route";
import { PUT as putWorkspace } from "../../apps/web/src/app/api/v1/me/active-workspace/route";
import { POST as onboard } from "../../apps/web/src/app/api/v1/onboarding/buyer/route";
import { POST as createIntent, GET as listUploads } from "../../apps/web/src/app/api/v1/uploads/route";
import { GET as getUpload, DELETE as deleteUpload } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/route";
import { POST as complete } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/complete/route";
import { GET as content } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/content/route";
import { PUT as localPut } from "../../apps/web/src/app/api/v1/uploads/[uploadId]/local-content/route";
import { GET as listNtf } from "../../apps/web/src/app/api/v1/notifications/route";
import { GET as unreadNtf } from "../../apps/web/src/app/api/v1/notifications/unread-count/route";
import { POST as markRead } from "../../apps/web/src/app/api/v1/notifications/[notificationId]/read/route";
import { POST as readAll } from "../../apps/web/src/app/api/v1/notifications/read-all/route";
import { DELETE as impersonationEnd, GET as impersonationGet, POST as impersonation } from "../../apps/web/src/app/api/v1/admin/impersonation/route";
import { decideAccess } from "../../apps/web/src/server/guards";
import { resetFlagCache } from "../../apps/web/src/server/flags";
import { can, consoleAccessFor, type FlagKey } from "@tenzen/shared";
import { route } from "../../apps/web/src/server/http/route";
import { resolveSession } from "../../apps/web/src/server/session";
import {
  Jar,
  authCall,
  call,
  createBuyer,
  createSupplier,
  createUser,
  db,
  json,
  makeRequest,
  signIn,
  totpFromUri,
  uniqueEmail,
  type CallOptions,
} from "./_helpers";

afterAll(async () => db.$disconnect());

type Handler = Parameters<typeof call>[0];
const PDF = Buffer.from("%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n");
const STAFF_ROLES = ["super_admin", "verification", "moderator", "operations", "finance", "disputes", "support"] as const;

// The same wrapper every /api/v1/admin route uses (no real staff endpoint ships in M0).
const staffOnly = route(async () => ({ body: { ok: true } }), { auth: "staff", permission: "console.admin.access" });

/** Every authenticated M0 operation (docs/API_INVENTORY.md, Roles = authenticated), with a well-formed request. */
function authenticatedEndpoints(uploadId: string, notificationId: string) {
  const onbBody = {
    company: { name: "Boundary Test (fictional)", businessType: "importer", size: "11-50" },
    location: { country: "DE", city: "Hamburg" },
    contact: { contactName: "Test", jobTitle: "Buyer", phone: "+4940123456", email: "b@example.test" },
    sourcing: { annualVolumeRange: "50k-250k", targetMarkets: ["DE"] },
  };
  const list: [string, Handler, string, CallOptions][] = [
    ["ME-01", getMe, "/api/v1/me", {}],
    ["ME-02", putWorkspace, "/api/v1/me/active-workspace", { method: "PUT", body: { workspace: "admin" } }],
    ["ONB-01", onboard, "/api/v1/onboarding/buyer", { body: onbBody }],
    [
      "UPL-01",
      createIntent,
      "/api/v1/uploads",
      { body: { purpose: "ticket_attachment", fileName: "t.pdf", contentType: "application/pdf", sizeBytes: 100 } },
    ],
    ["UPL-02", complete, `/api/v1/uploads/${uploadId}/complete`, { body: {}, params: { uploadId } }],
    ["UPL-03", listUploads, "/api/v1/uploads", {}],
    ["UPL-04", getUpload, `/api/v1/uploads/${uploadId}`, { params: { uploadId } }],
    ["UPL-05", content, `/api/v1/uploads/${uploadId}/content`, { params: { uploadId } }],
    ["UPL-06", deleteUpload, `/api/v1/uploads/${uploadId}`, { method: "DELETE", params: { uploadId } }],
    ["NTF-01", listNtf, "/api/v1/notifications", {}],
    ["NTF-02", unreadNtf, "/api/v1/notifications/unread-count", {}],
    ["NTF-03", markRead, `/api/v1/notifications/${notificationId}/read`, { body: {}, params: { notificationId } }],
    ["NTF-04", readAll, "/api/v1/notifications/read-all", { body: {} }],
  ];
  return list;
}

async function pdfUpload(jar: Jar, purpose = "rfq_attachment") {
  const intent = await call(createIntent, "/api/v1/uploads", {
    jar,
    body: { purpose, fileName: "spec.pdf", contentType: "application/pdf", sizeBytes: PDF.byteLength },
  });
  expect(intent.status).toBe(201);
  return (await json(intent)) as { uploadId: string; clientToken: string; uploadUrl: string };
}

async function putBytes(i: { uploadId: string; uploadUrl: string }, token: string, uploadId = i.uploadId) {
  return call(localPut, i.uploadUrl, {
    method: "PUT",
    params: { uploadId },
    rawBody: Uint8Array.from(PDF).buffer,
    origin: null,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/pdf" },
  });
}

async function notify(userId: string) {
  return db.notification.create({
    data: { id: randomUUID(), userId, type: "order.created", title: "Boundary test", body: "Fictional", link: "/buyer/orders/ORD-1" },
  });
}

describe("public M0 endpoints need no session", () => {
  it("HLTH-01, CFG-01 and CAT-01 answer anonymous callers with 200", async () => {
    expect((await health(makeRequest("/api/health"))).status).toBe(200);
    expect((await call(config, "/api/v1/config", { jar: new Jar() })).status).toBe(200);
    expect((await call(categories, "/api/v1/categories", { jar: new Jar() })).status).toBe(200);
  });
});

describe("unauthenticated callers (401 on every authenticated M0 endpoint)", () => {
  it("returns 401 UNAUTHENTICATED with the shared error model and changes nothing", async () => {
    const owner = await createBuyer("anon-owner");
    const up = await pdfUpload(owner.jar);
    const n = await notify(owner.id);
    for (const [id, handler, p, o] of authenticatedEndpoints(up.uploadId, n.id)) {
      const res = await call(handler, p, { ...o, jar: new Jar() });
      expect(res.status, id).toBe(401);
      const body = await json(res);
      expect(body.error.code, id).toBe("UNAUTHENTICATED");
      expect(body.error.requestId, id).toBe(res.headers.get("x-request-id"));
    }
    expect((await db.fileObject.findUniqueOrThrow({ where: { id: up.uploadId } })).deletedAt).toBeNull();
    expect((await db.notification.findUniqueOrThrow({ where: { id: n.id } })).readAt).toBeNull();
  });

  it("a forged or expired session cookie is treated as no session", async () => {
    const jar = new Jar();
    const forged = makeRequest("/api/v1/me", { jar, headers: { cookie: "better-auth.session_token=forged.value" } });
    const res = await getMe(forged, { params: Promise.resolve({}) });
    expect(res.status).toBe(401);
  });
});

describe("staff without TOTP in this session (BR-AUTH-01)", () => {
  it("a not-yet-enrolled staff session gets 403 two_factor_required on every authenticated M0 endpoint", async () => {
    const owner = await createBuyer("2fa-owner");
    const up = await pdfUpload(owner.jar);
    const n = await notify(owner.id);
    for (const role of ["super_admin", "support", "finance"] as const) {
      const u = await createUser({ email: uniqueEmail(`no2fa-${role}`), staffRoles: [role] });
      const { jar, body } = await signIn(u.email);
      expect(body.twoFactorEnrollmentRequired).toBe(true);
      for (const [id, handler, p, o] of authenticatedEndpoints(up.uploadId, n.id)) {
        const res = await call(handler, p, { ...o, jar });
        expect(res.status, `${role} ${id}`).toBe(403);
        expect((await json(res)).error.details.reason, `${role} ${id}`).toBe("two_factor_required");
      }
      const staff = await call(staffOnly, "/api/v1/admin/x", { jar });
      expect(staff.status, `${role} staff endpoint`).toBe(403);
      expect((await json(staff)).error.details.reason).toBe("two_factor_required");
      // Nothing was created for this staff member on the way.
      expect(await db.membership.count({ where: { userId: u.id } })).toBe(0);
      expect(await db.fileObject.count({ where: { ownerId: u.id } })).toBe(0);
    }
  });

  it("an enrolled staff member who has entered only the password holds no session (401 everywhere)", async () => {
    const u = await createUser({ email: uniqueEmail("half-signed"), staffRoles: ["operations"] });
    const first = await signIn(u.email);
    const enable = await authCall("/two-factor/enable", { jar: first.jar, body: { password: u.password } });
    const { totpURI } = await json(enable);
    expect((await authCall("/two-factor/verify-totp", { jar: first.jar, body: { code: totpFromUri(totpURI) } })).status).toBe(200);

    const half = await signIn(u.email);
    expect(half.body.twoFactorRedirect).toBe(true);
    expect(half.jar.has("session_token")).toBe(false);
    for (const [id, handler, p, o] of authenticatedEndpoints(randomUUID(), randomUUID())) {
      expect((await call(handler, p, { ...o, jar: half.jar })).status, id).toBe(401);
    }
    expect((await call(staffOnly, "/api/v1/admin/x", { jar: half.jar })).status).toBe(401);
  });
});

describe("buyers and suppliers are not staff", () => {
  it("staff endpoints refuse buyer owners, supplier owners and supplier sales members (403 staff_only)", async () => {
    const actors = [await createBuyer("nb-buyer"), await createSupplier("nb-sup"), await createSupplier("nb-sales", "sales")];
    for (const a of actors) {
      const res = await call(staffOnly, "/api/v1/admin/x", { jar: a.jar });
      expect(res.status, a.email).toBe(403);
      const err = await json(res);
      expect(err.error.code).toBe("FORBIDDEN");
    }
  });

  it("ME-02 refuses switching a buyer or supplier into a staff console", async () => {
    for (const a of [await createBuyer("sw-buyer"), await createSupplier("sw-sup")]) {
      for (const workspace of ["admin", "support"]) {
        const r = await call(putWorkspace, "/api/v1/me/active-workspace", { method: "PUT", jar: a.jar, body: { workspace } });
        expect(r.status, `${a.email} → ${workspace}`).toBe(403);
      }
      const me = await json(await call(getMe, "/api/v1/me", { jar: a.jar }));
      expect(me.staff).toBeNull();
      expect(me.workspaces.map((w: { kind: string }) => w.kind)).not.toEqual(expect.arrayContaining(["admin"]));
      expect(me.workspaces.map((w: { kind: string }) => w.kind)).not.toEqual(expect.arrayContaining(["support"]));
    }
  });
});

async function ctxOf(jar: Jar) {
  const r = await resolveSession(makeRequest("/", { jar }).headers);
  return r;
}

async function enrolled(role: (typeof STAFF_ROLES)[number]) {
  const u = await createUser({ email: uniqueEmail(`pg-${role}`), staffRoles: [role] });
  const { jar } = await signIn(u.email);
  const { totpURI } = await json(await authCall("/two-factor/enable", { jar, body: { password: u.password } }));
  expect((await authCall("/two-factor/verify-totp", { jar, body: { code: totpFromUri(totpURI) } })).status).toBe(200);
  return { ...u, jar };
}

/** Turns a registered flag on or off for the duration of `fn` (feature_flags row + flag cache), then restores it. */
async function withFlag(key: FlagKey, enabled: boolean, fn: () => Promise<void>) {
  const before = await db.featureFlag.findUnique({ where: { key } });
  await db.featureFlag.upsert({ where: { key }, create: { id: randomUUID(), key, enabled }, update: { enabled } });
  resetFlagCache();
  try {
    await fn();
  } finally {
    if (before) await db.featureFlag.update({ where: { key }, data: { enabled: before.enabled } });
    else await db.featureFlag.delete({ where: { key } });
    resetFlagCache();
  }
}

function onboardingBody(tag: string) {
  return {
    company: { name: `Staff Onboarding ${tag} (fictional)`, businessType: "importer", size: "11-50" },
    location: { country: "DE", city: "Hamburg" },
    contact: { contactName: "Test", jobTitle: "Buyer", phone: "+4940123456", email: "b@example.test" },
    sourcing: { annualVolumeRange: "50k-250k", targetMarkets: ["DE"] },
  };
}

describe("console page guards (/admin, /support)", () => {
  it("buyers and suppliers are denied both consoles; visitors are sent to the console's own sign-in", async () => {
    expect(decideAccess({ ctx: null }, { workspace: "support" }, "/support/tickets")).toEqual({
      type: "redirect",
      to: "/support/sign-in?next=%2Fsupport%2Ftickets",
    });
    expect(decideAccess({ ctx: null }, { workspace: "admin" }, "/admin/users")).toEqual({
      type: "redirect",
      to: "/admin/sign-in?next=%2Fadmin%2Fusers",
    });
    for (const a of [await createBuyer("pg-buyer"), await createSupplier("pg-sup")]) {
      const r = await ctxOf(a.jar);
      for (const kind of ["admin", "support"] as const) {
        expect(decideAccess(r, { workspace: kind }, `/${kind}`), `${a.email} ${kind}`).toMatchObject({
          type: "denied",
          reason: "forbidden",
        });
      }
    }
  });

  it("for all 7 staff roles the console guards allow exactly the consoles ME-01 lists (flag off: both, spec 12)", async () => {
    // Off branch kept on purpose: production keeps FF_SUPPORT_NO_ADMIN_CONSOLE off (D-31 approves it outside
    // production only); the approved (on) behaviour is the next test.
    await withFlag("FF_SUPPORT_NO_ADMIN_CONSOLE", false, async () => {
      for (const role of STAFF_ROLES) {
        const s = await enrolled(role);
        const r = await ctxOf(s.jar);
        expect(r.ctx?.twoFactorSatisfied, role).toBe(true);
        const me = await json(await call(getMe, "/api/v1/me", { jar: s.jar }));
        const listed = me.workspaces.map((w: { kind: string }) => w.kind);
        expect(listed, role).toEqual(["admin", "support"]);
        for (const kind of ["admin", "support"] as const) {
          const d = decideAccess(r, { workspace: kind }, `/${kind}`);
          expect(d.type === "ok", `${role} ${kind}: guard vs switcher`).toBe(listed.includes(kind));
        }
        // The /admin page (dashboard) needs admin.dashboard.view: every role but Support (spec 12 "Dashboard: V (support)").
        expect(can(r.ctx!.principal, "admin.dashboard.view"), `${role} admin.dashboard.view`).toBe(role !== "support");
      }
    });
  });

  it("with FF_SUPPORT_NO_ADMIN_CONSOLE on, a support-only user loses the Admin console in both guard and switcher (BR-ACC-13)", async () => {
    const staff = await Promise.all(STAFF_ROLES.map(async (role) => ({ role, s: await enrolled(role) })));
    await withFlag("FF_SUPPORT_NO_ADMIN_CONSOLE", true, async () => {
      for (const { role, s } of staff) {
        const r = await ctxOf(s.jar);
        const me = await json(await call(getMe, "/api/v1/me", { jar: s.jar }));
        const listed: string[] = me.workspaces.map((w: { kind: string }) => w.kind);
        const expected = consoleAccessFor([role], { supportNoAdminConsole: true });
        expect(listed.includes("admin"), `${role} switcher admin`).toBe(expected.admin);
        expect(listed.includes("support"), `${role} switcher support`).toBe(expected.support);
        expect(listed.includes("admin"), `${role}`).toBe(role !== "support");
        for (const kind of ["admin", "support"] as const) {
          const d = decideAccess(r, { workspace: kind }, `/${kind}`);
          expect(d.type === "ok", `${role} ${kind}: guard vs switcher`).toBe(listed.includes(kind));
          if (d.type !== "ok") expect(d).toMatchObject({ type: "denied", reason: "forbidden" });
        }
        // ME-02 agrees as well: a console that is not listed cannot be selected.
        const sw = await call(putWorkspace, "/api/v1/me/active-workspace", {
          method: "PUT",
          jar: s.jar,
          body: { workspace: "admin" },
        });
        expect(sw.status, `${role} ME-02 admin`).toBe(role === "support" ? 403 : 200);
      }
    });
  });

  it("BR-ACC-05 is not enforced while FF_STAFF_NO_COMPANY is off: staff are offered onboarding and may create a buyer company", async () => {
    // Off branch kept on purpose: production keeps FF_STAFF_NO_COMPANY off (D-31 approves BR-ACC-05 outside
    // production only); the approved (on) behaviour is the next test.
    await withFlag("FF_STAFF_NO_COMPANY", false, async () => {
      const s = await enrolled("operations");
      const r = await ctxOf(s.jar);
      for (const kind of ["buyer", "supplier"] as const) {
        expect(decideAccess(r, { workspace: kind }, `/${kind}`), kind).toMatchObject({
          type: "denied",
          reason: "onboarding_required",
          onboardingPath: `/onboarding/${kind}`,
        });
      }
      const res = await call(onboard, "/api/v1/onboarding/buyer", { jar: s.jar, body: onboardingBody("staff-off") });
      expect(res.status).toBe(201);
      expect(await db.membership.count({ where: { userId: s.id, companyKind: "buyer" } })).toBe(1);
      expect(decideAccess(await ctxOf(s.jar), { workspace: "buyer" }, "/buyer").type).toBe("ok");
    });
  });

  it("BR-ACC-05 is enforced while FF_STAFF_NO_COMPANY is on: customer portals deny staff and ONB-01 refuses them", async () => {
    const all = await Promise.all(STAFF_ROLES.map(async (role) => ({ role, s: await enrolled(role) })));
    await withFlag("FF_STAFF_NO_COMPANY", true, async () => {
      for (const { role, s } of all) {
        const r = await ctxOf(s.jar);
        for (const kind of ["buyer", "supplier"] as const) {
          expect(decideAccess(r, { workspace: kind }, `/${kind}`), `${role} ${kind}`).toMatchObject({
            type: "denied",
            reason: "forbidden",
          });
        }
      }
      const { s } = all[0]!;
      const res = await call(onboard, "/api/v1/onboarding/buyer", { jar: s.jar, body: onboardingBody("staff-on") });
      expect(res.status).toBe(403);
      expect((await json(res)).error.details.reason).toBe("staff_account");
      expect(await db.membership.count({ where: { userId: s.id } })).toBe(0);
    });
  });

  it("staff without 2FA are sent to the 2FA step of the console they asked for", async () => {
    const u = await createUser({ email: uniqueEmail("pg-no2fa"), staffRoles: ["support"] });
    const { jar } = await signIn(u.email);
    const r = await ctxOf(jar);
    expect(decideAccess(r, { workspace: "support" }, "/support/tickets")).toEqual({
      type: "redirect",
      to: "/support/sign-in?step=two-factor&next=%2Fsupport%2Ftickets",
    });
    expect(decideAccess(r, { workspace: "admin" }, "/admin")).toEqual({
      type: "redirect",
      to: "/admin/sign-in?step=two-factor&next=%2Fadmin",
    });
    // Customer portals do not let an unverified staff session through either.
    expect(decideAccess(r, { workspace: "buyer" }, "/buyer").type).toBe("redirect");
  });

  it("an off-site next is never echoed into the redirect", () => {
    for (const next of ["//evil.example/x", "https://evil.example/"]) {
      const d = decideAccess({ ctx: null }, { workspace: "admin" }, next);
      expect(d).toEqual({ type: "redirect", to: "/admin/sign-in" });
    }
  });
});

describe("cross-user isolation (IDOR)", () => {
  it("notifications: another user cannot list, count, mark or bulk-mark them, whatever workspace filter is used", async () => {
    const owner = await createBuyer("idor-ntf-owner");
    const n = await notify(owner.id);
    const before = (await json(await call(unreadNtf, "/api/v1/notifications/unread-count", { jar: owner.jar }))).unreadCount;
    expect(before).toBeGreaterThan(0);
    const attackers = [await createBuyer("idor-ntf-b"), await createSupplier("idor-ntf-s"), await enrolled("super_admin")];
    for (const a of attackers) {
      for (const ws of ["", "?workspace=buyer", "?workspace=supplier"]) {
        const l = await json(await call(listNtf, `/api/v1/notifications${ws}`, { jar: a.jar }));
        expect(l.items.map((x: { id: string }) => x.id), a.email).not.toContain(n.id);
        const c = await json(await call(unreadNtf, `/api/v1/notifications/unread-count${ws}`, { jar: a.jar }));
        expect(c.unreadCount, `${a.email}${ws}`).toBe(0);
      }
      const r = await call(markRead, "/x", { jar: a.jar, body: {}, params: { notificationId: n.id } });
      expect(r.status, a.email).toBe(404);
      await call(readAll, "/api/v1/notifications/read-all", { jar: a.jar, body: {} });
    }
    expect((await db.notification.findUniqueOrThrow({ where: { id: n.id } })).readAt).toBeNull();
    expect((await json(await call(unreadNtf, "/api/v1/notifications/unread-count", { jar: owner.jar }))).unreadCount).toBe(before);
  });

  it("uploads: a buyer cannot touch another buyer's or a supplier's private file (404), staff included in M0", async () => {
    const owner = await createBuyer("idor-up-owner");
    const i = await pdfUpload(owner.jar);
    expect((await putBytes(i, i.clientToken)).status).toBe(200);
    expect((await call(complete, "/x", { jar: owner.jar, body: {}, params: { uploadId: i.uploadId } })).status).toBe(200);

    const attackers = [await createBuyer("idor-up-b"), await createSupplier("idor-up-s"), await enrolled("support")];
    for (const a of attackers) {
      const p = { jar: a.jar, params: { uploadId: i.uploadId } };
      expect((await call(getUpload, "/x", p)).status, a.email).toBe(404);
      expect((await call(content, "/x", p)).status, a.email).toBe(404);
      expect((await call(complete, "/x", { ...p, body: {} })).status, a.email).toBe(404);
      expect((await call(deleteUpload, "/x", { ...p, method: "DELETE" })).status, a.email).toBe(404);
      const l = await json(await call(listUploads, "/api/v1/uploads", { jar: a.jar }));
      expect(l.items.map((x: { id: string }) => x.id), a.email).not.toContain(i.uploadId);
    }
    const row = await db.fileObject.findUniqueOrThrow({ where: { id: i.uploadId } });
    expect(row.deletedAt).toBeNull();
    expect(await db.auditLog.count({ where: { entityId: i.uploadId, action: "upload.accessed" } })).toBe(0);
  });

  it("an upload client token only authorises its own upload", async () => {
    const a = await createBuyer("tok-a");
    const b = await createBuyer("tok-b");
    const ia = await pdfUpload(a.jar);
    const ib = await pdfUpload(b.jar);
    // A's token against B's upload id: refused, and B's upload stays empty.
    const cross = await putBytes(ib, ia.clientToken, ib.uploadId);
    expect([401, 403, 404]).toContain(cross.status);
    // No token at all: refused.
    const none = await call(localPut, ib.uploadUrl, {
      method: "PUT",
      params: { uploadId: ib.uploadId },
      rawBody: Uint8Array.from(PDF).buffer,
      origin: null,
      headers: { "content-type": "application/pdf" },
    });
    expect([401, 403]).toContain(none.status);
    // B cannot complete: no bytes were stored by A's token.
    const done = await call(complete, "/x", { jar: b.jar, body: {}, params: { uploadId: ib.uploadId } });
    expect(done.status).not.toBe(200);
  });
});

describe("impersonation boundaries (IMP-01..03, M1)", () => {
  it("only Super Admin and Support may start it; ME-01 reports none until a session is active, then the overlay", async () => {
    const buyer = await createBuyer("pg-imp-target");
    for (const role of ["verification", "moderator", "operations", "finance", "disputes"] as const) {
      const s = await enrolled(role);
      const r = await call(impersonation, "/api/v1/admin/impersonation", { jar: s.jar, body: { targetUserId: buyer.id, reason: "Fictional case" } });
      expect(r.status, role).toBe(403);
      expect((await call(impersonationGet, "/api/v1/admin/impersonation", { jar: s.jar })).status, role).toBe(403);
    }
    const asBuyer = await call(impersonation, "/api/v1/admin/impersonation", { jar: buyer.jar, body: { targetUserId: buyer.id, reason: "Fictional case" } });
    expect(asBuyer.status).toBe(403);
    expect((await call(impersonation, "/api/v1/admin/impersonation", { body: { targetUserId: buyer.id, reason: "Fictional case" } })).status).toBe(401);

    const s = await enrolled("super_admin");
    expect((await json(await call(getMe, "/api/v1/me", { jar: s.jar }))).impersonation).toBeNull();
    expect((await json(await call(getMe, "/api/v1/me", { jar: buyer.jar }))).impersonation).toBeNull();
    const started = await call(impersonation, "/api/v1/admin/impersonation", { jar: s.jar, body: { targetUserId: buyer.id, reason: "Fictional case" } });
    expect(started.status).toBe(201);
    const me = await json(await call(getMe, "/api/v1/me", { jar: s.jar }));
    expect(me.impersonation).toMatchObject({ active: true, targetUserId: buyer.id, readOnly: true });
    // The target's own session is unaffected.
    expect((await json(await call(getMe, "/api/v1/me", { jar: buyer.jar }))).impersonation).toBeNull();
    expect((await call(impersonationEnd, "/api/v1/admin/impersonation", { method: "DELETE", jar: s.jar })).status).toBe(204);
    expect((await json(await call(getMe, "/api/v1/me", { jar: s.jar }))).impersonation).toBeNull();
  });
});
