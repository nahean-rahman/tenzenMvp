// TEAM-01..05, TEAM-07: supplier team and invitations (WF-037; Owner only).
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { GET as listTeam } from "../../apps/web/src/app/api/v1/supplier/team/route";
import { POST as invite } from "../../apps/web/src/app/api/v1/supplier/team/invitations/route";
import { DELETE as revoke } from "../../apps/web/src/app/api/v1/supplier/team/invitations/[invitationId]/route";
import { POST as resend } from "../../apps/web/src/app/api/v1/supplier/team/invitations/[invitationId]/resend/route";
import { DELETE as removeMember, PATCH as patchMember } from "../../apps/web/src/app/api/v1/supplier/team/members/[membershipId]/route";
import { POST as lookup } from "../../apps/web/src/app/api/v1/invitations/lookup/route";
import { call, db, freshIp, json, uniqueEmail } from "./_helpers";
import { makeInvite, makeSupplierCompany, memberOf, sha256 } from "./_supplier";

afterAll(async () => db.$disconnect());

const T = "/api/v1/supplier/team";
const INV = `${T}/invitations`;
const memberPath = (id: string) => `${T}/members/${id}`;
const invPath = (id: string) => `${INV}/${id}`;

async function team() {
  const { company } = await makeSupplierCompany();
  const owner = await memberOf(company.id, "owner");
  return { company, owner };
}

async function latestInviteEmail(email: string) {
  const row = await db.emailOutbox.findFirstOrThrow({ where: { toEmail: email, template: "invitation" }, orderBy: { createdAt: "desc" } });
  const m = /\/auth\/invite\/([A-Za-z0-9_-]+)/.exec(row.text);
  if (!m) throw new Error("no invite link");
  return { row, token: m[1]! };
}

const lookupStatus = async (token: string) =>
  call(lookup, "/api/v1/invitations/lookup", { body: { token }, headers: { "x-forwarded-for": freshIp() } });

describe("TEAM-01 list team", () => {
  it("the Owner sees members and pending invitations; others 403; no session 401", async () => {
    const { company, owner } = await team();
    const sales = await memberOf(company.id, "sales");
    await makeInvite({ supplierCompanyId: company.id, invitedById: owner.id, role: "viewer" });
    const res = await call(listTeam, T, { jar: owner.jar });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.members.map((m: { role: string }) => m.role).sort()).toEqual(["owner", "sales"]);
    expect(body.invitations).toHaveLength(1);
    expect(body.invitations[0]).toMatchObject({ kind: "supplier", role: "viewer", status: "pending", invitedBy: { id: owner.id } });
    expect(JSON.stringify(body)).not.toContain("tokenHash");
    expect((await call(listTeam, T, { jar: sales.jar })).status).toBe(403);
    expect((await call(listTeam, T)).status).toBe(401);
  });

  it("never lists another company's members", async () => {
    const a = await team();
    const b = await team();
    await memberOf(b.company.id, "manager");
    const body = await json(await call(listTeam, T, { jar: a.owner.jar }));
    expect(body.members.map((m: { userId: string }) => m.userId)).toEqual([a.owner.id]);
  });
});

describe("TEAM-02 invite", () => {
  it("creates a hashed, single-use 7-day invitation and e-mails the link (outbox)", async () => {
    const { owner } = await team();
    const email = uniqueEmail("newsales");
    const res = await call(invite, INV, { jar: owner.jar, body: { email: email.toUpperCase().replace("@EXAMPLE.TEST", "@example.test"), role: "sales" } });
    expect(res.status).toBe(201);
    const body = await json(res);
    expect(body).toMatchObject({ email, kind: "supplier", role: "sales", status: "pending", staffRoles: [] });
    const days = (new Date(body.expiresAt).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThan(7.1);
    const { token } = await latestInviteEmail(email);
    expect(token.length).toBeGreaterThanOrEqual(43);
    const row = await db.teamInvite.findUniqueOrThrow({ where: { id: body.id } });
    expect(row.tokenHash).toBe(sha256(token));
    expect(row.tokenHash).not.toContain(token);
    expect(await db.auditLog.count({ where: { entityId: body.id, action: "invitation.created" } })).toBe(1);
    const auditRow = await db.auditLog.findFirstOrThrow({ where: { entityId: body.id } });
    expect(JSON.stringify(auditRow)).not.toContain(token);
  });

  it("409 for an existing member or a pending invitation; 422 for the owner role or a bad email; 403 for non-owners", async () => {
    const { company, owner } = await team();
    const manager = await memberOf(company.id, "manager");
    const dupMember = await call(invite, INV, { jar: owner.jar, body: { email: manager.email, role: "sales" } });
    expect(dupMember.status).toBe(409);
    expect((await json(dupMember)).error.details.reason).toBe("already_exists");
    const email = uniqueEmail("twice");
    expect((await call(invite, INV, { jar: owner.jar, body: { email, role: "viewer" } })).status).toBe(201);
    expect((await call(invite, INV, { jar: owner.jar, body: { email, role: "viewer" } })).status).toBe(409);
    expect((await call(invite, INV, { jar: owner.jar, body: { email: uniqueEmail("own"), role: "owner" } })).status).toBe(422);
    expect((await call(invite, INV, { jar: owner.jar, body: { email: "nope", role: "sales" } })).status).toBe(422);
    expect((await call(invite, INV, { jar: manager.jar, body: { email: uniqueEmail("m"), role: "sales" } })).status).toBe(403);
    expect((await call(invite, INV, { body: { email: uniqueEmail("anon"), role: "sales" } })).status).toBe(401);
  });
});

describe("TEAM-03 / TEAM-04 members", () => {
  it("changes a role with an audit row; the last Owner can't be demoted or removed (409 last_owner)", async () => {
    const { company, owner } = await team();
    const sales = await memberOf(company.id, "sales");
    const res = await call(patchMember, memberPath(sales.membership.id), {
      method: "PATCH",
      jar: owner.jar,
      params: { membershipId: sales.membership.id },
      body: { role: "manager" },
    });
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ membershipId: sales.membership.id, role: "manager", email: sales.email });
    const a = await db.auditLog.findFirstOrThrow({ where: { entityId: sales.membership.id, action: "membership.role_changed" } });
    expect(a.before).toMatchObject({ role: "sales" });
    expect(a.after).toMatchObject({ role: "manager" });

    const demote = await call(patchMember, memberPath(owner.membership.id), {
      method: "PATCH",
      jar: owner.jar,
      params: { membershipId: owner.membership.id },
      body: { role: "manager" },
    });
    expect(demote.status).toBe(409);
    expect((await json(demote)).error.details.reason).toBe("last_owner");
    const remove = await call(removeMember, memberPath(owner.membership.id), {
      method: "DELETE",
      jar: owner.jar,
      params: { membershipId: owner.membership.id },
    });
    expect(remove.status).toBe(409);
    expect((await json(remove)).error.details.reason).toBe("last_owner");
  });

  it("removes a member (204, audit) and lets an Owner step down once another Owner exists", async () => {
    const { company, owner } = await team();
    const viewer = await memberOf(company.id, "viewer");
    const del = await call(removeMember, memberPath(viewer.membership.id), { method: "DELETE", jar: owner.jar, params: { membershipId: viewer.membership.id } });
    expect(del.status).toBe(204);
    expect(await db.membership.count({ where: { id: viewer.membership.id } })).toBe(0);
    expect(await db.auditLog.count({ where: { entityId: viewer.membership.id, action: "membership.removed" } })).toBe(1);
    const second = await memberOf(company.id, "owner", "owner2");
    const stepDown = await call(patchMember, memberPath(owner.membership.id), {
      method: "PATCH",
      jar: second.jar,
      params: { membershipId: owner.membership.id },
      body: { role: "viewer" },
    });
    expect(stepDown.status).toBe(200);
  });

  it("404 for another company's member or a malformed id; 422 for an unknown role; 403 for non-owners", async () => {
    const a = await team();
    const b = await team();
    const otherMember = await memberOf(b.company.id, "sales");
    for (const fn of [
      () => call(patchMember, memberPath(otherMember.membership.id), { method: "PATCH", jar: a.owner.jar, params: { membershipId: otherMember.membership.id }, body: { role: "viewer" } }),
      () => call(removeMember, memberPath(otherMember.membership.id), { method: "DELETE", jar: a.owner.jar, params: { membershipId: otherMember.membership.id } }),
      () => call(removeMember, memberPath("x"), { method: "DELETE", jar: a.owner.jar, params: { membershipId: "not-a-uuid" } }),
      () => call(patchMember, memberPath(randomUUID()), { method: "PATCH", jar: a.owner.jar, params: { membershipId: randomUUID() }, body: { role: "viewer" } }),
    ]) {
      expect((await fn()).status).toBe(404);
    }
    expect((await db.membership.findUniqueOrThrow({ where: { id: otherMember.membership.id } })).role).toBe("sales");
    const bad = await call(patchMember, memberPath(a.owner.membership.id), { method: "PATCH", jar: a.owner.jar, params: { membershipId: a.owner.membership.id }, body: { role: "boss" } });
    expect(bad.status).toBe(422);
    const mgr = await memberOf(a.company.id, "manager");
    expect((await call(removeMember, memberPath(a.owner.membership.id), { method: "DELETE", jar: mgr.jar, params: { membershipId: a.owner.membership.id } })).status).toBe(403);
    expect((await call(removeMember, memberPath(a.owner.membership.id), { method: "DELETE", params: { membershipId: a.owner.membership.id } })).status).toBe(401);
  });
});

describe("TEAM-05 revoke / TEAM-07 resend", () => {
  it("revokes a pending invitation (204, audit); revoking again or resending is 409", async () => {
    const { company, owner } = await team();
    const { row, token } = await makeInvite({ supplierCompanyId: company.id, invitedById: owner.id });
    const res = await call(revoke, invPath(row.id), { method: "DELETE", jar: owner.jar, params: { invitationId: row.id } });
    expect(res.status).toBe(204);
    expect(await db.teamInvite.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ status: "revoked" });
    expect(await db.auditLog.count({ where: { entityId: row.id, action: "invitation.revoked" } })).toBe(1);
    expect((await json(await lookupStatus(token))).status).toBe("revoked");
    const again = await call(revoke, invPath(row.id), { method: "DELETE", jar: owner.jar, params: { invitationId: row.id } });
    expect(again.status).toBe(409);
    expect((await json(again)).error.details).toMatchObject({ reason: "invalid_state_transition", currentStatus: "revoked" });
    const rs = await call(resend, `${invPath(row.id)}/resend`, { jar: owner.jar, params: { invitationId: row.id } });
    expect(rs.status).toBe(409);
    expect((await json(rs)).error.details.currentStatus).toBe("revoked");
  });

  it("resend rotates the token (old link dead) and renews an expired invitation for 7 days", async () => {
    const { company, owner } = await team();
    const { row, token } = await makeInvite({ supplierCompanyId: company.id, invitedById: owner.id, expiresAt: new Date(Date.now() - 1000) });
    expect((await json(await lookupStatus(token))).status).toBe("expired");
    const res = await call(resend, `${invPath(row.id)}/resend`, { jar: owner.jar, params: { invitationId: row.id } });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.status).toBe("pending");
    expect(new Date(body.expiresAt).getTime()).toBeGreaterThan(Date.now() + 6.9 * 86_400_000);
    expect((await lookupStatus(token)).status).toBe(404);
    const { token: fresh } = await latestInviteEmail(row.email);
    expect((await json(await lookupStatus(fresh))).status).toBe("pending");
    const after = await db.teamInvite.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.sendCount).toBe(2);
    expect(await db.auditLog.count({ where: { entityId: row.id, action: "invitation.resent" } })).toBe(1);
    // A pending one can be resent too (each call sends a new email).
    expect((await call(resend, `${invPath(row.id)}/resend`, { jar: owner.jar, params: { invitationId: row.id } })).status).toBe(200);
    expect((await db.teamInvite.findUniqueOrThrow({ where: { id: row.id } })).sendCount).toBe(3);
  });

  it("404 for another company's invitation; 403 for non-owners; 401 without a session", async () => {
    const a = await team();
    const b = await team();
    const { row } = await makeInvite({ supplierCompanyId: b.company.id, invitedById: b.owner.id });
    expect((await call(revoke, invPath(row.id), { method: "DELETE", jar: a.owner.jar, params: { invitationId: row.id } })).status).toBe(404);
    expect((await call(resend, `${invPath(row.id)}/resend`, { jar: a.owner.jar, params: { invitationId: row.id } })).status).toBe(404);
    expect((await db.teamInvite.findUniqueOrThrow({ where: { id: row.id } })).status).toBe("pending");
    const sales = await memberOf(b.company.id, "sales");
    expect((await call(revoke, invPath(row.id), { method: "DELETE", jar: sales.jar, params: { invitationId: row.id } })).status).toBe(403);
    expect((await call(resend, `${invPath(row.id)}/resend`, { params: { invitationId: row.id } })).status).toBe(401);
  });
});
