// packages/db/scripts/bootstrap-admin.ts (infra review F6): the first Super Admin on a fresh production database.
// Runs against an isolated, migrated database (the shared run database already has staff from other test files).
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@tenzen/db";
import { BootstrapRefused, bootstrapAdmin, parseBootstrapEnv } from "../../packages/db/scripts/bootstrap-admin";
import { isolatedDatabase } from "./db/_helpers";

const ROOT = resolve(import.meta.dirname, "..", "..");
let db: PrismaClient;
let url: string;
let drop: () => Promise<void>;

beforeAll(async () => {
  ({ db, url, drop } = await isolatedDatabase("bootadm"));
}, 180_000);

afterAll(async () => {
  await drop();
});

/** Runs the real CLI (`pnpm --filter @tenzen/db db:bootstrap:admin`) against the isolated database. */
function cli(env: Record<string, string>) {
  try {
    const stdout = execFileSync("pnpm", ["--silent", "--filter", "@tenzen/db", "db:bootstrap:admin"], {
      cwd: ROOT,
      env: { ...process.env, DATABASE_URL: url, DATABASE_URL_UNPOOLED: url, BOOTSTRAP_ADMIN_EMAIL: "", BOOTSTRAP_ADMIN_NAME: "", ...env },
      stdio: "pipe",
      encoding: "utf8",
      timeout: 60_000,
    });
    return { status: 0, out: stdout };
  } catch (e) {
    const err = e as { status: number; stdout: string; stderr: string };
    return { status: err.status, out: `${err.stdout}${err.stderr}` };
  }
}

describe("parseBootstrapEnv", () => {
  it("requires a valid email and a name, and lower-cases the email", () => {
    expect(parseBootstrapEnv({ BOOTSTRAP_ADMIN_EMAIL: " Founder@Example.TEST ", BOOTSTRAP_ADMIN_NAME: "  Ayesha   Rahman " })).toEqual({
      email: "founder@example.test",
      name: "Ayesha Rahman",
    });
    for (const env of [{}, { BOOTSTRAP_ADMIN_EMAIL: "not-an-email", BOOTSTRAP_ADMIN_NAME: "Ayesha" }, { BOOTSTRAP_ADMIN_EMAIL: "a@b.test", BOOTSTRAP_ADMIN_NAME: "" }]) {
      expect(() => parseBootstrapEnv(env), JSON.stringify(env)).toThrow(BootstrapRefused);
    }
  });
});

describe("bootstrap-admin on a fresh database", () => {
  it("the CLI refuses without the env names and changes nothing", () => {
    const r = cli({});
    expect(r.status).toBe(1);
    expect(r.out).toMatch(/BOOTSTRAP_ADMIN_EMAIL must be a valid email address/);
    expect(r.out).not.toContain(url);
  }, 60_000);

  it("creates one active Super Admin with no password, an audit row, and is idempotent", async () => {
    expect(await db.staffRoleAssignment.count()).toBe(0);
    const first = cli({ BOOTSTRAP_ADMIN_EMAIL: "Founder.Admin@Example.test", BOOTSTRAP_ADMIN_NAME: "Founder Admin" });
    expect(first.status, first.out).toBe(0);
    expect(first.out).toMatch(/created Super Admin user/);
    expect(first.out).not.toContain(url);

    const user = await db.user.findUniqueOrThrow({ where: { email: "founder.admin@example.test" }, include: { staffRoles: true, accounts: true } });
    expect(user).toMatchObject({ name: "Founder Admin", status: "active", emailVerified: true, twoFactorEnabled: false, deletedAt: null });
    expect(user.staffRoles.map((r) => r.role)).toEqual(["super_admin"]);
    expect(user.staffRoles[0]!.grantedById).toBeNull();
    expect(user.accounts).toEqual([]); // no password: the admin sets one through the reset flow
    const audits = await db.auditLog.findMany({ where: { entityType: "User", entityId: user.id } });
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ actorId: null, actorRole: "system", action: "staff.roles_changed", before: { roles: [] }, after: { roles: ["super_admin"] } });
    expect(audits[0]!.metadata).toMatchObject({ bootstrap: true });

    // Re-running with the same address changes nothing.
    const again = cli({ BOOTSTRAP_ADMIN_EMAIL: "founder.admin@example.test", BOOTSTRAP_ADMIN_NAME: "Founder Admin" });
    expect(again.status, again.out).toBe(0);
    expect(again.out).toMatch(/already done/);
    expect(await bootstrapAdmin(db, { email: "FOUNDER.ADMIN@example.test", name: "Founder Admin" })).toEqual({ status: "already_bootstrapped", userId: user.id });
    expect(await db.user.count()).toBe(1);
    expect(await db.staffRoleAssignment.count()).toBe(1);
    expect(await db.auditLog.count({ where: { entityId: user.id } })).toBe(1);
  }, 120_000);

  it("refuses once any staff user exists, for a different address", async () => {
    const r = cli({ BOOTSTRAP_ADMIN_EMAIL: "second.admin@example.test", BOOTSTRAP_ADMIN_NAME: "Second Admin" });
    expect(r.status).toBe(1);
    expect(r.out).toMatch(/Refusing: 1 staff user\(s\) already exist/);
    await expect(bootstrapAdmin(db, { email: "second.admin@example.test", name: "Second Admin" })).rejects.toThrow(BootstrapRefused);
    expect(await db.user.count({ where: { email: "second.admin@example.test" } })).toBe(0);
  }, 60_000);

  it("refuses when the existing staff are not only this Super Admin (e.g. a seeded or staging database)", async () => {
    const founder = await db.user.findUniqueOrThrow({ where: { email: "founder.admin@example.test" } });
    const other = await db.user.create({ data: { name: "Support Agent", email: "support.agent@example.test", emailVerified: true, status: "active" } });
    await db.staffRoleAssignment.create({ data: { userId: other.id, role: "support", grantedById: founder.id } });
    await expect(bootstrapAdmin(db, { email: "founder.admin@example.test", name: "Founder Admin" })).rejects.toThrow(/2 staff user\(s\) already exist/);
  });
});

describe("bootstrap-admin never elevates an existing customer account", () => {
  let fresh: Awaited<ReturnType<typeof isolatedDatabase>>;
  beforeAll(async () => {
    fresh = await isolatedDatabase("bootadm2");
  }, 180_000);
  afterAll(async () => {
    await fresh.drop();
  });

  it("refuses when a non-staff user already has the address", async () => {
    await fresh.db.user.create({ data: { name: "A Buyer", email: "buyer.owner@example.test", emailVerified: true, status: "active" } });
    await expect(bootstrapAdmin(fresh.db, { email: "Buyer.Owner@example.test", name: "A Buyer" })).rejects.toThrow(/non-staff account already uses/);
    expect(await fresh.db.staffRoleAssignment.count()).toBe(0);
    expect(await fresh.db.auditLog.count()).toBe(0);
  });
});
