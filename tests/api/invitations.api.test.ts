// TEAM-08 lookup, TEAM-09 register from invitation, TEAM-06 accept (supplier team and staff invitations; /auth/invite).
import { afterAll, describe, expect, it } from "vitest";
import { POST as accept } from "../../apps/web/src/app/api/v1/invitations/accept/route";
import { POST as lookup } from "../../apps/web/src/app/api/v1/invitations/lookup/route";
import { POST as register } from "../../apps/web/src/app/api/v1/invitations/register/route";
import { GET as getMe } from "../../apps/web/src/app/api/v1/me/route";
import { Jar, call, createUser, db, freshIp, json, signIn, uniqueEmail } from "./_helpers";
import { makeInvite, makeSupplierCompany, memberOf } from "./_supplier";

afterAll(async () => db.$disconnect());

const pub = () => ({ "x-forwarded-for": freshIp() });
const doLookup = (token: string) => call(lookup, "/api/v1/invitations/lookup", { body: { token }, headers: pub() });
const doRegister = (body: Record<string, unknown>) => call(register, "/api/v1/invitations/register", { body, headers: pub() });
const regBody = (token: string, over: Record<string, unknown> = {}) => ({
  token,
  name: "Invited Person",
  password: "Another-Horse-77!",
  acceptTerms: true,
  ...over,
});

async function companyWithOwner() {
  const { company } = await makeSupplierCompany({ verificationLevel: "verified" });
  const owner = await memberOf(company.id, "owner");
  return { company, owner };
}

describe("TEAM-08 lookup", () => {
  it("previews a pending invitation (company, role, inviter, accountExists) without a session", async () => {
    const { company, owner } = await companyWithOwner();
    const { token, row } = await makeInvite({ supplierCompanyId: company.id, invitedById: owner.id, role: "logistics" });
    const res = await doLookup(token);
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({
      kind: "supplier",
      status: "pending",
      email: row.email,
      company: { id: company.publicId, kind: "supplier" },
      role: "logistics",
      staffRoles: [],
      invitedBy: { name: "Member owner" },
      accountExists: false,
      requiresTwoFactorEnrolment: false,
    });
  });

  it("reports expired / revoked / accepted states, 404 for an unknown token, 422 for a malformed one", async () => {
    const { company, owner } = await companyWithOwner();
    const expired = await makeInvite({ supplierCompanyId: company.id, invitedById: owner.id, expiresAt: new Date(Date.now() - 60_000) });
    expect((await json(await doLookup(expired.token))).status).toBe("expired");
    const revoked = await makeInvite({ supplierCompanyId: company.id, invitedById: owner.id, status: "revoked" });
    expect((await json(await doLookup(revoked.token))).status).toBe("revoked");
    const staff = await makeInvite({ staffRole: "verification", invitedById: owner.id });
    expect(await json(await doLookup(staff.token))).toMatchObject({ kind: "staff", company: null, role: null, staffRoles: ["verification"], requiresTwoFactorEnrolment: true });
    expect((await doLookup(`tok_${"x".repeat(40)}`)).status).toBe(404);
    expect((await doLookup("short")).status).toBe(422);
  });
});

describe("TEAM-09 register from an invitation", () => {
  it("creates a verified, active account, joins the company and burns the token; the new user can sign in", async () => {
    const { company, owner } = await companyWithOwner();
    const { token, row } = await makeInvite({ supplierCompanyId: company.id, invitedById: owner.id, role: "sales" });
    const res = await doRegister(regBody(token));
    expect(res.status).toBe(201);
    const body = await json(res);
    expect(body).toMatchObject({ email: row.email, kind: "supplier", next: "sign_in", requiresTwoFactorEnrolment: false });
    expect(await db.user.findUniqueOrThrow({ where: { id: body.userId } })).toMatchObject({ emailVerified: true, status: "active", name: "Invited Person" });
    expect(await db.membership.findFirstOrThrow({ where: { userId: body.userId } })).toMatchObject({ role: "sales", supplierCompanyId: company.id });
    expect(await db.teamInvite.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ status: "accepted", acceptedById: body.userId });
    const actions = (await db.auditLog.findMany({ where: { actorId: body.userId } })).map((a) => a.action).sort();
    expect(actions).toEqual(["invitation.accepted", "membership.created", "user.signed_up"]);

    const reuse = await doRegister(regBody(token));
    expect(reuse.status).toBe(409);
    expect((await json(reuse)).error.details.reason).toBe("invitation_accepted");

    const { res: signInRes, jar } = await signIn(row.email, "Another-Horse-77!");
    expect(signInRes.status).toBe(200);
    const me = await json(await call(getMe, "/api/v1/me", { jar }));
    expect(me.memberships[0]).toMatchObject({ companyId: company.publicId, role: "sales" });
  });

  it("grants the staff role for a staff invitation; TOTP enrolment follows (next = staff_sign_in)", async () => {
    const { owner } = await companyWithOwner();
    const { token } = await makeInvite({ staffRole: "support", invitedById: owner.id });
    const res = await doRegister(regBody(token));
    expect(res.status).toBe(201);
    const body = await json(res);
    expect(body).toMatchObject({ kind: "staff", next: "staff_sign_in", requiresTwoFactorEnrolment: true });
    expect((await db.staffRoleAssignment.findMany({ where: { userId: body.userId } })).map((r) => r.role)).toEqual(["support"]);
    expect(await db.auditLog.count({ where: { actorId: body.userId, action: "staff.roles_changed" } })).toBe(1);
  });

  it("409 account_exists / invitation_expired / invitation_revoked; 404 unknown; 422 invalid body", async () => {
    const { company, owner } = await companyWithOwner();
    const existing = await createUser({ email: uniqueEmail("exists") });
    const forExisting = await makeInvite({ supplierCompanyId: company.id, invitedById: owner.id, email: existing.email });
    const r1 = await doRegister(regBody(forExisting.token));
    expect(r1.status).toBe(409);
    expect((await json(r1)).error.details.reason).toBe("account_exists");
    const expired = await makeInvite({ supplierCompanyId: company.id, invitedById: owner.id, expiresAt: new Date(Date.now() - 1) });
    expect((await json(await doRegister(regBody(expired.token)))).error.details.reason).toBe("invitation_expired");
    const revoked = await makeInvite({ supplierCompanyId: company.id, invitedById: owner.id, status: "revoked" });
    expect((await json(await doRegister(regBody(revoked.token)))).error.details.reason).toBe("invitation_revoked");
    expect((await doRegister(regBody(`tok_${"y".repeat(40)}`))).status).toBe(404);
    const fresh = await makeInvite({ supplierCompanyId: company.id, invitedById: owner.id });
    expect((await doRegister(regBody(fresh.token, { acceptTerms: false }))).status).toBe(422);
    expect((await doRegister(regBody(fresh.token, { password: "short" }))).status).toBe(422);
    expect(await db.user.count({ where: { email: fresh.row.email } })).toBe(0);
  });
});

describe("TEAM-06 accept with an existing account", () => {
  it("joins the company with the invited role and switches to the new workspace", async () => {
    const { company, owner } = await companyWithOwner();
    const u = await createUser({ email: uniqueEmail("joiner") });
    const { jar } = await signIn(u.email);
    const { token, row } = await makeInvite({ supplierCompanyId: company.id, invitedById: owner.id, email: u.email, role: "finance" });
    const res = await call(accept, "/api/v1/invitations/accept", { jar, body: { token } });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.membership).toMatchObject({ companyKind: "supplier", companyId: company.publicId, role: "finance" });
    expect(body.workspace).toMatchObject({ key: `supplier:${company.publicId}`, kind: "supplier" });
    expect(body.staffRoles).toEqual([]);
    expect((await json(await call(getMe, "/api/v1/me", { jar }))).activeWorkspace).toBe(`supplier:${company.publicId}`);
    expect(await db.teamInvite.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ status: "accepted", acceptedById: u.id });
    const again = await call(accept, "/api/v1/invitations/accept", { jar, body: { token } });
    expect(again.status).toBe(409);
    expect((await json(again)).error.details.reason).toBe("invitation_accepted");
  });

  it("403 invitation_email_mismatch for another account (the invitation stays pending); 401 without a session", async () => {
    const { company, owner } = await companyWithOwner();
    const { token, row } = await makeInvite({ supplierCompanyId: company.id, invitedById: owner.id });
    const intruder = await createUser({ email: uniqueEmail("intruder") });
    const { jar } = await signIn(intruder.email);
    const res = await call(accept, "/api/v1/invitations/accept", { jar, body: { token } });
    expect(res.status).toBe(403);
    expect((await json(res)).error.details.reason).toBe("invitation_email_mismatch");
    expect((await db.teamInvite.findUniqueOrThrow({ where: { id: row.id } })).status).toBe("pending");
    expect(await db.membership.count({ where: { userId: intruder.id } })).toBe(0);
    expect((await call(accept, "/api/v1/invitations/accept", { body: { token } })).status).toBe(401);
  });

  it("409 already_exists when the caller already holds a supplier membership (BR-ACC-05); 404 unknown token; 422 bad body", async () => {
    const a = await companyWithOwner();
    const b = await companyWithOwner();
    const member = await memberOf(a.company.id, "sales");
    const { token } = await makeInvite({ supplierCompanyId: b.company.id, invitedById: b.owner.id, email: member.email });
    const res = await call(accept, "/api/v1/invitations/accept", { jar: member.jar, body: { token } });
    expect(res.status).toBe(409);
    expect((await json(res)).error.details.reason).toBe("already_exists");
    expect((await call(accept, "/api/v1/invitations/accept", { jar: member.jar, body: { token: `tok_${"z".repeat(40)}` } })).status).toBe(404);
    expect((await call(accept, "/api/v1/invitations/accept", { jar: member.jar, body: {} })).status).toBe(422);
  });

  it("a staff invitation grants the role; the admin console still needs TOTP (BR-ADM-03)", async () => {
    const { owner } = await companyWithOwner();
    const u = await createUser({ email: uniqueEmail("newstaff") });
    const { jar } = await signIn(u.email, undefined, new Jar(freshIp()));
    const { token } = await makeInvite({ staffRole: "verification", invitedById: owner.id, email: u.email });
    const res = await call(accept, "/api/v1/invitations/accept", { jar, body: { token } });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body).toMatchObject({ membership: null, staffRoles: ["verification"], workspace: { kind: "admin" } });
    // The same session is now a staff session without 2FA: every API call answers 403 two_factor_required.
    const me = await call(getMe, "/api/v1/me", { jar });
    expect(me.status).toBe(403);
    expect((await json(me)).error.details.reason).toBe("two_factor_required");
  });

  it("a multi-role staff invitation previews and grants every role from team_invites.staff_roles (no audit row needed)", async () => {
    const { owner } = await companyWithOwner();
    const u = await createUser({ email: uniqueEmail("multistaff") });
    const { jar } = await signIn(u.email, undefined, new Jar(freshIp()));
    // Written directly (no invitation.created audit row): the roles come from the column alone.
    const { token, row } = await makeInvite({ staffRole: "support", staffRoles: ["support", "finance"], invitedById: owner.id, email: u.email });
    expect(await db.auditLog.count({ where: { entityId: row.id } })).toBe(0);
    expect((await json(await doLookup(token))).staffRoles).toEqual(["support", "finance"]);
    const res = await call(accept, "/api/v1/invitations/accept", { jar, body: { token } });
    expect(res.status).toBe(200);
    expect((await json(res)).staffRoles.sort()).toEqual(["finance", "support"]);
    const granted = await db.staffRoleAssignment.findMany({ where: { userId: u.id }, select: { role: true } });
    expect(granted.map((g) => g.role).sort()).toEqual(["finance", "support"]);
  });

  it("the database keeps staff_role as the first of staff_roles; company invites hold none", async () => {
    const { owner, company } = await companyWithOwner();
    await expect(makeInvite({ staffRole: "support", staffRoles: ["finance", "support"], invitedById: owner.id })).rejects.toThrow(/team_invites_staff_roles_ck/);
    await expect(
      db.teamInvite.create({
        data: { companyKind: "supplier", supplierCompanyId: company.id, role: "sales", staffRoles: ["support"], email: uniqueEmail("ck"), tokenHash: `h${Date.now()}`, invitedById: owner.id, expiresAt: new Date(Date.now() + 86_400_000) },
      }),
    ).rejects.toThrow(/team_invites_staff_roles_ck/);
  });
});
