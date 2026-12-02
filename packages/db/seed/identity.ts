import { hashPassword, verifyPassword } from "better-auth/crypto";
import { BUY2001_TEAM, BUYERS, STAFF, SUP1001_TEAM, SUPPLIERS, buyerContactOf } from "./data/parties";
import { M4_SUSPENDED_SUPPLIER } from "./data/fulfilment";
import { M1_SUPPLIERS, OWNER_DESIGNATION } from "./data/supply";
import { addDays, categoryIdsFor, employeeRangeFor, insertMany, NOW, uid, type Db } from "./helpers";

/** Documented development-only password. Never used on staging (the seed refuses to run there without SEED_USER_PASSWORD). */
export const DEV_ONLY_PASSWORD = "Tenzen-Dev-Only-2026!";

export function resolveSeedPassword(): string {
  const fromEnv = process.env.SEED_USER_PASSWORD;
  if (fromEnv && fromEnv.length >= 10) return fromEnv;
  const appEnv = process.env.APP_ENV ?? "development";
  // On any Vercel build (VERCEL=1) the dev-only password is never allowed, even if APP_ENV is
  // missing: a misconfigured staging must fail instead of seeding a password published in the repo.
  const onVercel = process.env.VERCEL === "1";
  if (!onVercel && (appEnv === "development" || appEnv === "test" || appEnv === "local"))
    return DEV_ONLY_PASSWORD;
  throw new Error(
    `SEED_USER_PASSWORD (min 10 chars) is required when APP_ENV=${appEnv}; the dev-only default is not allowed here.`,
  );
}

export interface SeedUser {
  key: string;
  name: string;
  email: string;
  tz: string;
  phone?: string;
}

export const userId = (email: string): string => uid(`user:${email}`);

export async function seedIdentity(db: Db): Promise<void> {
  const users: SeedUser[] = [];
  for (const b of BUYERS) users.push({ key: b.id, ...b.owner, tz: b.tz });
  for (const t of BUY2001_TEAM)
    users.push({ key: t.role, name: t.name, email: t.email, tz: "Europe/Berlin" });
  for (const s of SUPPLIERS) users.push({ key: s.id, ...s.owner, tz: "Asia/Dhaka" });
  for (const t of SUP1001_TEAM)
    users.push({ key: t.role, name: t.name, email: t.email, tz: "Asia/Dhaka" });
  for (const s of STAFF) users.push({ key: s.key, name: s.name, email: s.email, tz: "Asia/Dhaka" });
  // M1: owners of the suppliers in every verification state (SUP-1015..1021). They are seed accounts like the rest,
  // so the credential and SEED_USER_PASSWORD rotation below cover them too.
  for (const s of M1_SUPPLIERS)
    users.push({ key: s.id, name: s.owner.name, email: s.owner.email, tz: "Asia/Dhaka" });
  // M4 (T4-05): owner of the suspended supplier SUP-1022 whose order continues (BR-SUP-04, B-90 off).
  users.push({ key: M4_SUSPENDED_SUPPLIER.id, ...M4_SUSPENDED_SUPPLIER.owner, tz: "Asia/Dhaka" });

  const created = addDays(NOW, -120);
  await insertMany("users", users, (rows) =>
    db.user.createMany({
      skipDuplicates: true,
      data: rows.map((u) => ({
        id: userId(u.email),
        name: u.name,
        email: u.email,
        emailVerified: true,
        status: "active" as const,
        locale: "en",
        currency: "USD",
        timezone: u.tz,
        phone: null,
        twoFactorEnabled: false, // staff enrol on first sign-in (see docs/DATABASE_SCHEMA.md)
        createdAt: created,
        updatedAt: created,
      })),
    }),
  );

  // Credential accounts in Better Auth's format. Hash only users that do not have one yet.
  const have = new Set(
    (
      await db.account.findMany({ where: { providerId: "credential" }, select: { userId: true } })
    ).map((a) => a.userId),
  );
  const missing = users.filter((u) => !have.has(userId(u.email)));
  const password = resolveSeedPassword();
  const accounts = [];
  for (const u of missing) {
    accounts.push({
      id: uid(`account:${u.email}`),
      accountId: userId(u.email),
      providerId: "credential",
      userId: userId(u.email),
      password: await hashPassword(password),
      createdAt: created,
      updatedAt: created,
    });
  }
  await insertMany("accounts (credential)", accounts, (rows) =>
    db.account.createMany({ skipDuplicates: true, data: rows }),
  );

  // Rotation: when SEED_USER_PASSWORD is provided, existing seed accounts whose hash does not match
  // it (e.g. seeded earlier with another value) are re-hashed, so a changed secret takes effect. A rotation also
  // ends every session of that account and clears its sign-in lock state (security review M-8), so nobody stays
  // signed in with the old shared password.
  if (process.env.SEED_USER_PASSWORD) {
    const existing = await db.account.findMany({
      where: { providerId: "credential", userId: { in: users.map((u) => userId(u.email)) } },
      select: { id: true, userId: true, password: true },
    });
    let rotated = 0;
    for (const a of existing) {
      if (a.password && (await verifyPassword({ hash: a.password, password }))) continue;
      const hash = await hashPassword(password);
      await db.$transaction([
        db.account.update({ where: { id: a.id }, data: { password: hash } }),
        db.session.deleteMany({ where: { userId: a.userId } }),
        db.user.update({
          where: { id: a.userId },
          data: { failedLoginCount: 0, lockedUntil: null },
        }),
      ]);
      rotated++;
    }
    if (rotated)
      console.log(`seed: rotated ${rotated} seed account password(s) to SEED_USER_PASSWORD`);
  }

  await insertMany("staff role assignments", STAFF, (rows) =>
    db.staffRoleAssignment.createMany({
      skipDuplicates: true,
      data: rows.map((s) => ({
        id: uid(`staffrole:${s.email}:${s.role}`),
        userId: userId(s.email),
        role: s.role,
        grantedById: s.key === "super" ? null : userId("super.admin@example.test"),
        createdAt: created,
        updatedAt: created,
      })),
    }),
  );

  // Buyer companies
  await insertMany("buyer companies", BUYERS, (rows) =>
    db.buyerCompany.createMany({
      skipDuplicates: true,
      data: rows.map((b) => ({
        id: uid(b.id),
        publicId: b.id,
        name: b.company,
        businessType: b.type,
        industry: b.industry,
        country: b.country,
        city: b.city,
        region: b.region ?? null,
        website: null,
        size: b.type === "sourcing_agent" ? "11-50" : "51-200",
        contactUserId: userId(b.owner.email),
        ...buyerContactOf(b),
        annualVolumeRange: b.country === "BD" ? "USD 100k-500k" : "USD 500k-2M",
        sourcingCategories: [],
        createdAt: created,
        updatedAt: created,
      })),
    }),
  );

  // Supplier companies
  await insertMany("supplier companies", SUPPLIERS, (rows) =>
    db.supplierCompany.createMany({
      skipDuplicates: true,
      data: rows.map((s) => ({
        id: uid(s.id),
        publicId: s.id,
        legalName: s.legalName,
        brandName: s.brandName ?? null,
        slug: s.slug,
        companyType: s.type,
        establishedYear: s.since,
        employeeCount: s.staff,
        employeeRange: employeeRangeFor(s.staff),
        country: "BD",
        division: s.division,
        district: s.district,
        address: s.area ? `${s.area}, ${s.district}` : s.district,
        mainCategories: categoryIdsFor(s.topCategories),
        exportMarkets: s.markets,
        certifications: s.certs,
        about: `${s.legalName} (fictional sample company) produces ${s.products.join(", ").toLowerCase()} in ${s.district}, Bangladesh.`,
        logoUrl: null,
        coverUrl: null,
        photoUrls: [],
        verificationLevel: s.level,
        status: s.level === "unverified" ? ("pending" as const) : ("active" as const),
        responseRate: s.respRate,
        avgResponseHours: s.respHours,
        contactVisibility: "buyers_only" as const,
        // M1 columns (05 §1, §3). Rows seeded before M1 get the same values from the guarded backfill in supply.ts.
        area: s.area ?? null,
        mainProducts: s.products,
        contactName: s.owner.name,
        contactDesignation: OWNER_DESIGNATION,
        contactEmail: s.owner.email,
        onboardingStep: 8,
        onboardingCompletedAt: created,
        createdAt: created,
        updatedAt: created,
      })),
    }),
  );

  // Memberships (<= 1 buyer and <= 1 supplier membership per user, B-29)
  type M = {
    id: string;
    userId: string;
    companyKind: "buyer" | "supplier";
    buyerCompanyId?: string;
    supplierCompanyId?: string;
    role: "owner" | "manager" | "sales" | "logistics" | "finance" | "viewer";
    createdAt: Date;
    updatedAt: Date;
  };
  const memberships: M[] = [];
  for (const b of BUYERS)
    memberships.push({
      id: uid(`mem:${b.owner.email}`),
      userId: userId(b.owner.email),
      companyKind: "buyer",
      buyerCompanyId: uid(b.id),
      role: "owner",
      createdAt: created,
      updatedAt: created,
    });
  for (const t of BUY2001_TEAM)
    memberships.push({
      id: uid(`mem:${t.email}`),
      userId: userId(t.email),
      companyKind: "buyer",
      buyerCompanyId: uid("BUY-2001"),
      role: t.role,
      createdAt: created,
      updatedAt: created,
    });
  for (const s of SUPPLIERS)
    memberships.push({
      id: uid(`mem:${s.owner.email}`),
      userId: userId(s.owner.email),
      companyKind: "supplier",
      supplierCompanyId: uid(s.id),
      role: "owner",
      createdAt: created,
      updatedAt: created,
    });
  for (const t of SUP1001_TEAM)
    memberships.push({
      id: uid(`mem:${t.email}`),
      userId: userId(t.email),
      companyKind: "supplier",
      supplierCompanyId: uid("SUP-1001"),
      role: t.role,
      createdAt: created,
      updatedAt: created,
    });
  await insertMany("memberships", memberships, (rows) =>
    db.membership.createMany({ skipDuplicates: true, data: rows }),
  );

  await db.teamInvite.createMany({
    skipDuplicates: true,
    data: [
      {
        id: uid("invite:hamburg-viewer"),
        companyKind: "buyer",
        buyerCompanyId: uid("BUY-2001"),
        email: "accounts.hamburg@example.test",
        role: "viewer",
        // sha256 of a throwaway string; the raw token was never stored anywhere.
        tokenHash: "9f2a4c3b8d1e6f70a5b4c3d2e1f0a9b8c7d6e5f4a3b2c1d0e9f8a7b6c5d4e3f2",
        status: "pending",
        invitedById: userId("emma.schneider@example.test"),
        expiresAt: addDays(NOW, 5),
      },
    ],
  });
}
