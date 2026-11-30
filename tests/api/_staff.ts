// Staff fixtures for the M1 admin API tests. TOTP enrolment itself is covered by staff-2fa.api.test.ts; here a staff
// session is marked 2FA-verified directly (the same flag AUTH-10 sets), so each test starts with a full console session.
import type { StaffRole } from "@tenzen/shared";
import { Jar, createUser, db, freshIp, signIn, uniqueEmail } from "./_helpers";

export async function staffWith2fa(roles: StaffRole[], tag: string = roles.join("-")) {
  const u = await createUser({ email: uniqueEmail(`staff-${tag}`), name: `Staff ${tag}`, staffRoles: roles });
  const { jar } = await signIn(u.email, undefined, new Jar(freshIp()));
  await db.user.update({ where: { id: u.id }, data: { twoFactorEnabled: true } });
  await db.session.updateMany({ where: { userId: u.id }, data: { twoFactorVerified: true } });
  return { ...u, jar };
}

/** A staff session that has NOT passed TOTP (restricted session). */
export async function staffWithout2fa(roles: StaffRole[], tag: string = roles.join("-")) {
  const u = await createUser({ email: uniqueEmail(`staff-no2fa-${tag}`), staffRoles: roles });
  const { jar } = await signIn(u.email, undefined, new Jar(freshIp()));
  return { ...u, jar };
}

export async function auditActions(entityId: string): Promise<string[]> {
  return (await db.auditLog.findMany({ where: { entityId }, orderBy: { createdAt: "asc" } })).map((a) => a.action);
}
