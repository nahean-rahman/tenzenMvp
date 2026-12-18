// One-off production bootstrap (infra review F6): creates the first Super Admin on a fresh, migrated database.
//   BOOTSTRAP_ADMIN_EMAIL=… BOOTSTRAP_ADMIN_NAME=… pnpm --filter @tenzen/db db:bootstrap:admin
// Run by the founder after the first production build has applied the migrations (release step 9). It reads the
// connection from DATABASE_URL_UNPOOLED (else DATABASE_URL) and prints neither.
// - No password: the account has no credential. The admin requests a password reset for the address (AUTH-07; Better
//   Auth creates the credential on reset), signs in and enrols TOTP on first sign-in (staff 2FA is mandatory).
// - Refuses when any staff user already exists, so it can never add a second "first" admin or elevate staging staff.
//   Re-running it after a successful run (the only staff user is this Super Admin) changes nothing and exits 0.
// - Refuses when a non-staff account already uses the address (it never turns a customer account into staff).
// - The user, the super_admin role and one audit row (`staff.roles_changed`, system actor, metadata.bootstrap) are
//   written in one transaction under an advisory lock, so two concurrent runs cannot both create an admin.
// It writes no reference data: the seed's categories, HS codes, carriers, templates and settings are fictional
// (seed/data/*.ts, D-20), so production reference data is a separate owner decision.
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { createDb, writeAudit, type PrismaClient } from "../src/index";

export const BOOTSTRAP_SOURCE = "packages/db/scripts/bootstrap-admin.ts";

export class BootstrapRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BootstrapRefused";
  }
}

export interface BootstrapInput {
  email: string;
  name: string;
}

export type BootstrapResult = { status: "created" | "already_bootstrapped"; userId: string };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Validates the environment by NAME (BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_NAME). The email is stored lower-case. */
export function parseBootstrapEnv(env: Record<string, string | undefined>): BootstrapInput {
  const email = (env.BOOTSTRAP_ADMIN_EMAIL ?? "").trim().toLowerCase();
  const name = (env.BOOTSTRAP_ADMIN_NAME ?? "").trim().replace(/\s+/g, " ");
  if (!email || !EMAIL.test(email) || email.length > 254) throw new BootstrapRefused("BOOTSTRAP_ADMIN_EMAIL must be a valid email address.");
  if (name.length < 2 || name.length > 120) throw new BootstrapRefused("BOOTSTRAP_ADMIN_NAME must be 2-120 characters.");
  return { email, name };
}

export async function bootstrapAdmin(db: PrismaClient, input: BootstrapInput): Promise<BootstrapResult> {
  const email = input.email.trim().toLowerCase();
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('tenzen:bootstrap-admin'))`;
    const staff = await tx.staffRoleAssignment.findMany({ select: { userId: true, role: true, user: { select: { email: true } } } });
    if (staff.length > 0) {
      const onlyThisAdmin = staff.every((s) => s.user.email.toLowerCase() === email) && staff.some((s) => s.role === "super_admin");
      if (onlyThisAdmin) return { status: "already_bootstrapped", userId: staff[0]!.userId };
      const users = new Set(staff.map((s) => s.userId)).size;
      throw new BootstrapRefused(
        `Refusing: ${users} staff user(s) already exist. The bootstrap only runs on a fresh database; invite further staff from the Admin console.`,
      );
    }
    if (await tx.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } }, select: { id: true } })) {
      throw new BootstrapRefused("Refusing: a non-staff account already uses BOOTSTRAP_ADMIN_EMAIL. Use a dedicated staff address.");
    }
    const userId = randomUUID();
    await tx.user.create({
      data: {
        id: userId,
        name: input.name,
        email,
        // The address is proven by the password-reset link the admin must use before the first sign-in.
        emailVerified: true,
        status: "active",
        locale: "en",
        currency: "USD",
        timezone: "UTC",
        twoFactorEnabled: false, // enrolment is enforced on first staff sign-in
      },
    });
    await tx.staffRoleAssignment.create({ data: { id: randomUUID(), userId, role: "super_admin", grantedById: null } });
    await writeAudit(tx, {
      actor: { id: null, role: "system" },
      action: "staff.roles_changed",
      entityType: "User",
      entityId: userId,
      before: { roles: [] },
      after: { roles: ["super_admin"] },
      metadata: { bootstrap: true, source: BOOTSTRAP_SOURCE },
    });
    return { status: "created", userId };
  });
}

async function main(): Promise<number> {
  const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
  if (!url) throw new BootstrapRefused("DATABASE_URL_UNPOOLED or DATABASE_URL must be set.");
  const input = parseBootstrapEnv(process.env);
  const db = createDb(url);
  try {
    const r = await bootstrapAdmin(db, input);
    if (r.status === "already_bootstrapped") {
      console.log(`bootstrap-admin: already done (Super Admin user ${r.userId}); nothing changed.`);
    } else {
      console.log(`bootstrap-admin: created Super Admin user ${r.userId} and its audit row.`);
      console.log("bootstrap-admin: next, request a password reset for that address on /auth/forgot, then sign in and enrol TOTP.");
    }
    return 0;
  } finally {
    await db.$disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(
    (code) => process.exit(code),
    (e: unknown) => {
      const message = e instanceof Error ? e.message : String(e);
      // Never print a connection string, even inside a driver error.
      console.error(`bootstrap-admin: ${message.replace(/postgres(ql)?:\/\/\S+/gi, "<database-url>")}`);
      process.exit(1);
    },
  );
}
