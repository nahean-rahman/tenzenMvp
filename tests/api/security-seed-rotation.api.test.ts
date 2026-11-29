// Security regression for seed password rotation (M0 review: security M-8).
// When SEED_USER_PASSWORD changes, every rotated seed account loses its sessions and its sign-in lock state, so a
// session opened with the old shared password does not survive the rotation.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@tenzen/db";
import { verifyPassword } from "../../apps/web/src/server/password";
import { seedIdentity, userId } from "../../packages/db/seed/identity";
import { isolatedDatabase } from "./db/_helpers";

let db: PrismaClient;
let drop: () => Promise<void>;
const saved = process.env.SEED_USER_PASSWORD;

beforeAll(async () => {
  ({ db, drop } = await isolatedDatabase("seedrot"));
}, 180_000);

afterAll(async () => {
  if (saved === undefined) delete process.env.SEED_USER_PASSWORD;
  else process.env.SEED_USER_PASSWORD = saved;
  await db.$disconnect();
  await drop();
});

describe("seed password rotation (M-8)", () => {
  it("revokes sessions and clears the lock state of rotated accounts only", async () => {
    process.env.SEED_USER_PASSWORD = "First-Seed-Secret-0001";
    await seedIdentity(db);
    const staff = userId("super.admin@example.test");
    const other = randomUUID();
    await db.user.create({ data: { id: other, email: `not-seed.${other.slice(0, 8)}@example.test`, name: "Not Seed", emailVerified: true, status: "active" } });
    for (const uid of [staff, other]) {
      await db.session.create({
        data: { id: randomUUID(), token: randomUUID(), userId: uid, expiresAt: new Date(Date.now() + 86_400_000) },
      });
    }
    await db.user.update({ where: { id: staff }, data: { failedLoginCount: 3, lockedUntil: new Date("9999-12-31T00:00:00Z") } });

    // Same secret again: nothing rotates, nothing is revoked.
    await seedIdentity(db);
    expect(await db.session.count({ where: { userId: staff } })).toBe(1);

    process.env.SEED_USER_PASSWORD = "Second-Seed-Secret-0002";
    await seedIdentity(db);
    const acct = await db.account.findFirstOrThrow({ where: { userId: staff, providerId: "credential" } });
    expect(await verifyPassword({ hash: acct.password!, password: "Second-Seed-Secret-0002" })).toBe(true);
    expect(await db.session.count({ where: { userId: staff } })).toBe(0);
    const row = await db.user.findUniqueOrThrow({ where: { id: staff } });
    expect(row.failedLoginCount).toBe(0);
    expect(row.lockedUntil).toBeNull();
    // Accounts outside the seed are untouched.
    expect(await db.session.count({ where: { userId: other } })).toBe(1);
  }, 180_000);
});
