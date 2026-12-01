// BTEAM-01..06: buyer team and invitations (WF-029 /buyer/settings/team, CTO decision D5). Every buyer role views;
// only the Owner manages (buyer.team.manage). Same flow and guards as the supplier team (TEAM-*), incl. BTEAM-06 resend.
import { afterAll, describe, expect, it } from "vitest";
import { GET as listTeam } from "../../apps/web/src/app/api/v1/buyer/team/route";
import { POST as invite } from "../../apps/web/src/app/api/v1/buyer/team/invitations/route";
import { DELETE as revoke } from "../../apps/web/src/app/api/v1/buyer/team/invitations/[invitationId]/route";
import { POST as resend } from "../../apps/web/src/app/api/v1/buyer/team/invitations/[invitationId]/resend/route";
import { DELETE as removeMember, PATCH as patchMember } from "../../apps/web/src/app/api/v1/buyer/team/members/[membershipId]/route";
import { POST as accept } from "../../apps/web/src/app/api/v1/invitations/accept/route";
import { POST as lookup } from "../../apps/web/src/app/api/v1/invitations/lookup/route";
import { Jar, call, createSupplier, createUser, db, freshIp, json, signIn, uniqueEmail } from "./_helpers";
import { sha256 } from "./_supplier";
import { staffWith2fa } from "./_staff";
import { buyerMemberOf, buyerTeam, makeBuyerCompany, makeBuyerInvite } from "./_buyer";

afterAll(async () => db.$disconnect());

const T = "/api/v1/buyer/team";
const INV = `${T}/invitations`;
const memberPath = (id: string) => `${T}/members/${id}`;
const invPath = (id: string) => `${INV}/${id}`;

async function latestInviteEmail(email: string) {
  const row = await db.emailOutbox.findFirstOrThrow({ where: { toEmail: email, template: "invitation" }, orderBy: { createdAt: "desc" } });
  const m = /\/auth\/invite\/([A-Za-z0-9_-]+)/.exec(row.text);
  if (!m) throw new Error("no invite link");
  return { row, token: m[1]! };
}

const lookupStatus = async (token: string) =>
  call(lookup, "/api/v1/invitations/lookup", { body: { token }, headers: { "x-forwarded-for": freshIp() } });

describe("BTEAM-01 list team", () => {
  it("every buyer role sees members and pending invitations; canManage only for the Owner", async () => {
    const { company, owner, manager, viewer } = await buyerTeam();
    await makeBuyerInvite({ buyerCompanyId: company.id, invitedById: owner.id, role: "viewer" });
    for (const [m, canManage] of [[owner, true], [manager, false], [viewer, false]] as const) {
      const res = await call(listTeam, T, { jar: m.jar });
      expect(res.status).toBe(200);
      const body = await json(res);
      expect(body.canManage).toBe(canManage);
      expect(body.members.map((x: { role: string }) => x.role).sort()).toEqual(["manager", "owner", "viewer"]);
      expect(body.invitations).toHaveLength(1);
      expect(body.invitations[0]).toMatchObject({ kind: "buyer", role: "viewer", status: "pending", invitedBy: { id: owner.id } });
      expect(JSON.stringify(body)).not.toContain("tokenHash");
    }
  });

  it("401 without a session; 403 for supplier-only and staff accounts; never another company's members", async () => {
    expect((await call(listTeam, T)).status).toBe(401);
    expect((await call(listTeam, T, { jar: (await createSupplier("bteam-sup")).jar })).status).toBe(403);
    expect((await call(listTeam, T, { jar: (await staffWith2fa(["support"], "bteam")).jar })).status).toBe(403);
    const a = await buyerTeam();
    const b = await buyerTeam();
    const body = await json(await call(listTeam, T, { jar: a.viewer.jar }));
    const ids = body.members.map((m: { userId: string }) => m.userId);
    expect(ids).not.toContain(b.owner.id);
    expect(ids.sort()).toEqual([a.owner.id, a.manager.id, a.viewer.id].sort());
  });
});

describe("BTEAM-02 invite", () => {
  it("creates a hashed, single-use 7-day invitation, e-mails the link and writes invitation.created", async () => {
    const { company, owner } = await buyerTeam();
    const email = uniqueEmail("newmanager");
    const res = await call(invite, INV, { jar: owner.jar, body: { email, role: "manager" } });
    expect(res.status).toBe(201);
    const body = await json(res);
    expect(body).toMatchObject({ email, kind: "buyer", role: "manager", status: "pending", staffRoles: [] });
    const days = (new Date(body.expiresAt).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThan(7.1);
    const { token, row: mail } = await latestInviteEmail(email);
    expect(mail.subject).toContain(company.name);
    const row = await db.teamInvite.findUniqueOrThrow({ where: { id: body.id } });
    expect(row).toMatchObject({ companyKind: "buyer", buyerCompanyId: company.id, tokenHash: sha256(token) });
    const a = await db.auditLog.findFirstOrThrow({ where: { entityId: body.id, action: "invitation.created" } });
    expect(a.actorRole).toBe("buyer:owner");
    expect(JSON.stringify(a)).not.toContain(token);
  });

  it("409 already_exists for a member or a pending invitation; 422 owner role / bad email; 403 Manager and Viewer; 401", async () => {
    const { owner, manager, viewer } = await buyerTeam();
    const dup = await call(invite, INV, { jar: owner.jar, body: { email: manager.email, role: "viewer" } });
    expect(dup.status).toBe(409);
    expect((await json(dup)).error.details.reason).toBe("already_exists");
    const email = uniqueEmail("twice");
    expect((await call(invite, INV, { jar: owner.jar, body: { email, role: "viewer" } })).status).toBe(201);
    expect((await call(invite, INV, { jar: owner.jar, body: { email, role: "viewer" } })).status).toBe(409);
    expect((await call(invite, INV, { jar: owner.jar, body: { email: uniqueEmail("own"), role: "owner" } })).status).toBe(422);
    expect((await call(invite, INV, { jar: owner.jar, body: { email: uniqueEmail("sales"), role: "sales" } })).status).toBe(422);
    expect((await call(invite, INV, { jar: owner.jar, body: { email: "nope", role: "viewer" } })).status).toBe(422);
    for (const m of [manager, viewer]) {
      const r = await call(invite, INV, { jar: m.jar, body: { email: uniqueEmail("x"), role: "viewer" } });
      expect(r.status).toBe(403);
      expect((await json(r)).error.details.reason).toBe("missing_permission");
    }
    expect((await call(invite, INV, { body: { email: uniqueEmail("anon"), role: "viewer" } })).status).toBe(401);
  });

  it("the invited user accepts through TEAM-06 and joins the buyer company with the invited role", async () => {
    const { company, owner } = await buyerTeam();
    const invitee = await createUser({ email: uniqueEmail("joiner") });
    await call(invite, INV, { jar: owner.jar, body: { email: invitee.email, role: "viewer" } });
    const { token } = await latestInviteEmail(invitee.email);
    const { jar } = await signIn(invitee.email, undefined, new Jar(freshIp()));
    const res = await call(accept, "/api/v1/invitations/accept", { jar, body: { token } });
    expect(res.status).toBe(200);
    expect(await db.membership.count({ where: { userId: invitee.id, buyerCompanyId: company.id, role: "viewer" } })).toBe(1);
    const team = await json(await call(listTeam, T, { jar: owner.jar }));
    expect(team.invitations).toHaveLength(0);
    expect(team.members.map((m: { userId: string }) => m.userId)).toContain(invitee.id);
  });
});

describe("BTEAM-03 / BTEAM-04 members", () => {
  it("changes a role with an audit row; the last Owner can't be demoted or removed (409 last_owner)", async () => {
    const { owner, viewer } = await buyerTeam();
    const p = (id: string, body: unknown) => call(patchMember, memberPath(id), { method: "PATCH", jar: owner.jar, params: { membershipId: id }, body });
    const res = await p(viewer.membership.id, { role: "manager" });
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ membershipId: viewer.membership.id, role: "manager", email: viewer.email });
    const a = await db.auditLog.findFirstOrThrow({ where: { entityId: viewer.membership.id, action: "membership.role_changed" } });
    expect(a.before).toMatchObject({ role: "viewer" });
    expect(a.after).toMatchObject({ role: "manager" });

    const demote = await p(owner.membership.id, { role: "manager" });
    expect(demote.status).toBe(409);
    expect((await json(demote)).error.details.reason).toBe("last_owner");
    const remove = await call(removeMember, memberPath(owner.membership.id), { method: "DELETE", jar: owner.jar, params: { membershipId: owner.membership.id } });
    expect(remove.status).toBe(409);
    expect((await json(remove)).error.details.reason).toBe("last_owner");
  });

  it("removes a member (204, membership.removed); an Owner may step down once another Owner exists", async () => {
    const { company, owner, viewer } = await buyerTeam();
    const del = await call(removeMember, memberPath(viewer.membership.id), { method: "DELETE", jar: owner.jar, params: { membershipId: viewer.membership.id } });
    expect(del.status).toBe(204);
    expect(await db.membership.count({ where: { id: viewer.membership.id } })).toBe(0);
    expect(await db.auditLog.count({ where: { entityId: viewer.membership.id, action: "membership.removed" } })).toBe(1);
    await buyerMemberOf(company.id, "owner", "owner2");
    const stepDown = await call(patchMember, memberPath(owner.membership.id), {
      method: "PATCH",
      jar: owner.jar,
      params: { membershipId: owner.membership.id },
      body: { role: "viewer" },
    });
    expect(stepDown.status).toBe(200);
  });

  it("404 for another company's member or a malformed id; 422 for an unknown role; 403 Manager/Viewer; 401", async () => {
    const { owner, manager, viewer } = await buyerTeam();
    const other = await buyerTeam();
    const foreign = other.viewer.membership.id;
    expect((await call(patchMember, memberPath(foreign), { method: "PATCH", jar: owner.jar, params: { membershipId: foreign }, body: { role: "manager" } })).status).toBe(404);
    expect((await call(removeMember, memberPath(foreign), { method: "DELETE", jar: owner.jar, params: { membershipId: foreign } })).status).toBe(404);
    expect(await db.membership.count({ where: { id: foreign, role: "viewer" } })).toBe(1);
    expect((await call(patchMember, memberPath("x"), { method: "PATCH", jar: owner.jar, params: { membershipId: "x" }, body: { role: "manager" } })).status).toBe(404);
    expect((await call(patchMember, memberPath(viewer.membership.id), { method: "PATCH", jar: owner.jar, params: { membershipId: viewer.membership.id }, body: { role: "sales" } })).status).toBe(422);
    for (const m of [manager, viewer]) {
      expect((await call(patchMember, memberPath(viewer.membership.id), { method: "PATCH", jar: m.jar, params: { membershipId: viewer.membership.id }, body: { role: "manager" } })).status).toBe(403);
      expect((await call(removeMember, memberPath(viewer.membership.id), { method: "DELETE", jar: m.jar, params: { membershipId: viewer.membership.id } })).status).toBe(403);
    }
    expect((await call(removeMember, memberPath(viewer.membership.id), { method: "DELETE", params: { membershipId: viewer.membership.id } })).status).toBe(401);
  });

  it("a supplier Owner can't reach buyer members through the buyer team (and vice versa)", async () => {
    const supplier = await createSupplier("bteam-x");
    const { viewer } = await buyerTeam();
    expect((await call(removeMember, memberPath(viewer.membership.id), { method: "DELETE", jar: supplier.jar, params: { membershipId: viewer.membership.id } })).status).toBe(403);
  });
});

describe("BTEAM-05 revoke / BTEAM-06 resend", () => {
  it("revokes a pending invitation (204, audit); revoking again or resending is 409 invalid_state_transition", async () => {
    const { company, owner } = await buyerTeam();
    const { row, token } = await makeBuyerInvite({ buyerCompanyId: company.id, invitedById: owner.id });
    const res = await call(revoke, invPath(row.id), { method: "DELETE", jar: owner.jar, params: { invitationId: row.id } });
    expect(res.status).toBe(204);
    expect((await db.teamInvite.findUniqueOrThrow({ where: { id: row.id } })).status).toBe("revoked");
    expect(await db.auditLog.count({ where: { entityId: row.id, action: "invitation.revoked" } })).toBe(1);
    expect((await json(await lookupStatus(token))).status).toBe("revoked");
    const again = await call(revoke, invPath(row.id), { method: "DELETE", jar: owner.jar, params: { invitationId: row.id } });
    expect(again.status).toBe(409);
    expect((await json(again)).error.details).toMatchObject({ reason: "invalid_state_transition", currentStatus: "revoked" });
    const rs = await call(resend, `${invPath(row.id)}/resend`, { method: "POST", jar: owner.jar, params: { invitationId: row.id } });
    expect(rs.status).toBe(409);
    expect((await json(rs)).error.details).toMatchObject({ reason: "invalid_state_transition", currentStatus: "revoked" });
  });

  it("an expired invitation can't be revoked (409) but resend renews it for 7 days with a new token", async () => {
    const { company, owner } = await buyerTeam();
    const { row, token } = await makeBuyerInvite({ buyerCompanyId: company.id, invitedById: owner.id, expiresAt: new Date(Date.now() - 1000) });
    const rv = await call(revoke, invPath(row.id), { method: "DELETE", jar: owner.jar, params: { invitationId: row.id } });
    expect(rv.status).toBe(409);
    expect((await json(rv)).error.details.currentStatus).toBe("expired");
    const res = await call(resend, `${invPath(row.id)}/resend`, { method: "POST", jar: owner.jar, params: { invitationId: row.id } });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.status).toBe("pending");
    expect(new Date(body.expiresAt).getTime()).toBeGreaterThan(Date.now() + 6.9 * 86_400_000);
    const { token: fresh } = await latestInviteEmail(row.email);
    expect(fresh).not.toBe(token);
    expect((await lookupStatus(token)).status).toBe(404);
    expect((await json(await lookupStatus(fresh))).status).toBe("pending");
    const stored = await db.teamInvite.findUniqueOrThrow({ where: { id: row.id } });
    expect(stored.sendCount).toBe(2);
    expect(await db.auditLog.count({ where: { entityId: row.id, action: "invitation.resent" } })).toBe(1);
  });

  it("resending a pending invitation sends a new e-mail every time (not idempotent)", async () => {
    const { owner } = await buyerTeam();
    const email = uniqueEmail("resend");
    const created = await json(await call(invite, INV, { jar: owner.jar, body: { email, role: "viewer" } }));
    for (let i = 0; i < 2; i += 1) {
      expect((await call(resend, `${invPath(created.id)}/resend`, { method: "POST", jar: owner.jar, params: { invitationId: created.id } })).status).toBe(200);
    }
    expect(await db.emailOutbox.count({ where: { toEmail: email, template: "invitation" } })).toBe(3);
    expect(await db.auditLog.count({ where: { entityId: created.id, action: "invitation.resent" } })).toBe(2);
  });

  it("404 for another company's invitation; 403 Manager/Viewer; 401 without a session", async () => {
    const { owner, manager, viewer } = await buyerTeam();
    const otherCompany = await makeBuyerCompany();
    const otherOwner = await buyerMemberOf(otherCompany.id, "owner");
    const { row } = await makeBuyerInvite({ buyerCompanyId: otherCompany.id, invitedById: otherOwner.id });
    expect((await call(revoke, invPath(row.id), { method: "DELETE", jar: owner.jar, params: { invitationId: row.id } })).status).toBe(404);
    expect((await call(resend, `${invPath(row.id)}/resend`, { method: "POST", jar: owner.jar, params: { invitationId: row.id } })).status).toBe(404);
    expect((await db.teamInvite.findUniqueOrThrow({ where: { id: row.id } })).status).toBe("pending");
    for (const m of [manager, viewer]) {
      expect((await call(revoke, invPath(row.id), { method: "DELETE", jar: m.jar, params: { invitationId: row.id } })).status).toBe(403);
      expect((await call(resend, `${invPath(row.id)}/resend`, { method: "POST", jar: m.jar, params: { invitationId: row.id } })).status).toBe(403);
    }
    expect((await call(resend, `${invPath(row.id)}/resend`, { method: "POST", params: { invitationId: row.id } })).status).toBe(401);
  });
});
