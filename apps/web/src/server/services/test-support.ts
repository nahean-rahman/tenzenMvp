// TSUP-01..05 (T1-01): NON-PRODUCTION harness for remote Playwright runs against staging. Not a product feature.
// Guard (testSupportAllowed): APP_ENV test or staging, never a Vercel production deployment, TEST_SUPPORT_SECRET set
// (32+ characters) and the X-Test-Support-Secret header equal to it (constant-time compare). Anything else, including
// a wrong secret, answers 404 so the surface cannot be discovered. Only `@example.test` addresses (the reserved
// fixture domain, RFC 2606) are ever read or written; every call writes an audit row.
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { symmetricEncrypt } from "better-auth/crypto";
import { Prisma } from "@tenzen/db";
import {
  STAFF_ROLES,
  TEST_FIXTURE_EMAIL_DOMAIN,
  TEST_FIXTURE_NAMESPACE_RE,
  TEST_SUPPORT_SECRET_HEADER,
  inTestFixtureNamespace,
  isTestFixtureEmail,
  type StaffRole,
} from "@tenzen/shared";
import { getEnv } from "@/env";
import { audit, type RequestMeta } from "../audit";
import { getAuth } from "../auth";
import { now } from "../clock";
import { db } from "../db";
import { conflict, notFound } from "../http/errors";
import { hashPassword } from "../password";
import { driverByName, type DriverName } from "../storage";

const TEST_ACTOR = { id: null, role: "test-support" } as const;
export const MIN_TEST_SUPPORT_SECRET_LENGTH = 32;

/** The whole guard; false → the route answers 404 NOT_FOUND. */
export function testSupportAllowed(
  headers: Headers,
  env: { APP_ENV: string; TEST_SUPPORT_SECRET?: string | undefined } = getEnv(),
  vercelEnv: string | undefined = process.env.VERCEL_ENV,
): boolean {
  if (env.APP_ENV !== "test" && env.APP_ENV !== "staging") return false;
  if (vercelEnv === "production") return false;
  const secret = env.TEST_SUPPORT_SECRET;
  if (!secret || secret.length < MIN_TEST_SUPPORT_SECRET_LENGTH) return false;
  const given = headers.get(TEST_SUPPORT_SECRET_HEADER) ?? "";
  // Compare fixed-length digests so neither the length nor the content of the secret leaks through timing.
  const a = createHash("sha256").update(given, "utf8").digest();
  const b = createHash("sha256").update(secret, "utf8").digest();
  return given.length > 0 && timingSafeEqual(a, b);
}

/** Security M-4: only fixture-shaped addresses (`<role>.ns-…@example.test`), never a seed account. */
const isFixtureEmail = (email: string) => isTestFixtureEmail(email);



// ---- TSUP-01 / TSUP-02 -------------------------------------------------------------------------------------------

/** Contract examples use dashed names; the outbox stores the template ids of server/email/templates.ts. */
const TEMPLATE_ALIASES: Record<string, string> = {
  "email-otp": "verification_otp",
  "team-invitation": "invitation",
  "staff-invitation": "invitation",
  "password-reset": "password_reset",
  "account-locked": "account_locked",
};

/** On staging the Resend driver may redirect mail to the sandbox inbox; the original recipient is in the banner. */
function outboxFor(email: string): Prisma.EmailOutboxWhereInput {
  return { OR: [{ toEmail: email }, { text: { startsWith: `[Staging sandbox] Original recipient: ${email}\n` } }] };
}

const LINK_RE = /https?:\/\/[^\s"'<>]+/g;

export async function latestEmail(q: { email: string; template?: string; since?: string }, meta: RequestMeta) {
  const email = q.email.toLowerCase();
  if (!isFixtureEmail(email)) throw notFound("Email");
  const template = q.template ? (TEMPLATE_ALIASES[q.template] ?? q.template) : undefined;
  const row = await db().emailOutbox.findFirst({
    where: {
      AND: [outboxFor(email), ...(template ? [{ template }] : []), ...(q.since ? [{ createdAt: { gt: new Date(q.since) } }] : [])],
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  if (!row) throw notFound("Email");
  await audit(db(), {
    actor: TEST_ACTOR,
    action: "test_support.outbox_read",
    entityType: "EmailOutbox",
    entityId: row.id,
    metadata: { email, template: row.template },
    meta,
  });
  return {
    id: row.id,
    to: email,
    subject: row.subject,
    template: row.template,
    text: row.text,
    html: row.html,
    status: row.status === "sent" ? "sent" : row.status === "failed" ? "failed" : "queued",
    links: [...new Set(row.text.match(LINK_RE) ?? [])],
    createdAt: row.createdAt.toISOString(),
  };
}

const OTP_TEMPLATE: Record<string, string | undefined> = {
  // Only e-mail verification codes are sent in V1 (auth.ts sendVerificationOTP); the other purposes never have a code.
  "email-verification": "verification_otp",
};

export async function latestOtp(q: { email: string; purpose: "email-verification" | "sign-in" | "forget-password" }, meta: RequestMeta) {
  const email = q.email.toLowerCase();
  const template = OTP_TEMPLATE[q.purpose];
  if (!isFixtureEmail(email) || !template) throw notFound("Code");
  const row = await db().emailOutbox.findFirst({ where: { AND: [outboxFor(email), { template }] }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
  const otp = row ? /\b(\d{6})\b/.exec(row.text)?.[1] : undefined;
  if (!row || !otp) throw notFound("Code");
  const pending = await db().verification.findFirst({
    where: { identifier: `${q.purpose}-otp-${email}` },
    orderBy: { createdAt: "desc" },
    select: { expiresAt: true },
  });
  await audit(db(), {
    actor: TEST_ACTOR,
    action: "test_support.otp_read",
    entityType: "EmailOutbox",
    entityId: row.id,
    metadata: { email, purpose: q.purpose },
    meta,
  });
  return { email, purpose: q.purpose, otp, createdAt: row.createdAt.toISOString(), expiresAt: pending ? pending.expiresAt.toISOString() : null };
}

// ---- TSUP-03 -----------------------------------------------------------------------------------------------------

type Fixture = "buyer" | "supplier_owner" | "supplier_verified" | "supplier_team" | "staff";
const SUPPLIER_MEMBER_ROLES = ["manager", "sales", "logistics", "finance", "viewer"] as const;

/** `<role>.<namespace>@example.test`; the role part carries the fixture kind so one namespace can hold every fixture. */
export const fixtureEmail = (role: string, namespace: string) => `${role}.${namespace}@${TEST_FIXTURE_EMAIL_DOMAIN}`;

export async function createFixture(
  input: { fixture: Fixture; namespace: string; password: string; staffRoles?: StaffRole[] },
  meta: RequestMeta,
) {
  const ns = input.namespace;
  const passwordHash = await hashPassword(input.password);
  const users: { id: string; email: string; role: string }[] = [];
  const companies: { id: string; kind: "buyer" | "supplier"; name: string; verificationLevel: string | null }[] = [];
  try {
    await db().$transaction(async (tx) => {
      const mkUser = async (role: string, label: string, opts: { staffRole?: StaffRole } = {}) => {
        const id = randomUUID();
        const email = fixtureEmail(role, ns);
        await tx.user.create({
          data: { id, email, name: `[TEST] ${label} ${ns}`, emailVerified: true, status: "active", termsAcceptedAt: now() },
        });
        await tx.account.create({ data: { id: randomUUID(), accountId: id, providerId: "credential", userId: id, password: passwordHash } });
        if (opts.staffRole) await tx.staffRoleAssignment.create({ data: { id: randomUUID(), userId: id, role: opts.staffRole } });
        users.push({ id, email, role: opts.staffRole ?? role.replace(/^(buyer|supplier)-/, "") });
        return id;
      };

      if (input.fixture === "buyer") {
        const userId = await mkUser("buyer-owner", "Buyer owner");
        const company = await tx.buyerCompany.create({
          data: { id: randomUUID(), name: `[TEST] Buyer ${ns} GmbH`, businessType: "importer", country: "DE", city: "Berlin", contactUserId: userId },
        });
        await tx.membership.create({ data: { id: randomUUID(), userId, companyKind: "buyer", buyerCompanyId: company.id, role: "owner" } });
        companies.push({ id: company.publicId, kind: "buyer", name: company.name, verificationLevel: null });
      } else if (input.fixture === "staff") {
        for (const role of input.staffRoles ?? []) await mkUser(`staff-${role.replace(/_/g, "-")}`, `Staff ${role}`, { staffRole: role });
      } else {
        const verified = input.fixture !== "supplier_owner";
        const prefix = input.fixture === "supplier_owner" ? "supplier-owner" : input.fixture === "supplier_verified" ? "verified-owner" : "team-owner";
        const ownerId = await mkUser(prefix, "Supplier owner");
        const company = await tx.supplierCompany.create({
          data: {
            id: randomUUID(),
            legalName: `[TEST] Supplier ${ns} ${input.fixture.replace("supplier_", "")} Ltd`,
            slug: `test-${input.fixture.replace(/_/g, "-")}-${ns}`,
            companyType: "manufacturer",
            status: verified ? "active" : "pending",
            verificationLevel: verified ? "verified" : "unverified",
            division: "Dhaka",
            district: "Gazipur",
            onboardingStep: 3,
            onboardingCompletedAt: now(),
          },
        });
        await tx.membership.create({ data: { id: randomUUID(), userId: ownerId, companyKind: "supplier", supplierCompanyId: company.id, role: "owner" } });
        await tx.verificationCase.create({
          data: {
            id: randomUUID(),
            supplierId: company.id,
            levelRequested: "verified",
            status: verified ? "approved" : "not_started",
            ...(verified ? { submittedAt: now(), decidedAt: now(), levelGranted: "verified", decisionReason: "[TEST] fixture" } : {}),
          },
        });
        if (input.fixture === "supplier_team") {
          for (const role of SUPPLIER_MEMBER_ROLES) {
            const id = await mkUser(`team-${role}`, `Supplier ${role}`);
            users[users.length - 1]!.role = role;
            await tx.membership.create({ data: { id: randomUUID(), userId: id, companyKind: "supplier", supplierCompanyId: company.id, role } });
          }
        }
        users[0]!.role = "owner";
        companies.push({ id: company.publicId, kind: "supplier", name: company.legalName, verificationLevel: company.verificationLevel });
      }
      await audit(tx, {
        actor: TEST_ACTOR,
        action: "test_support.fixture_created",
        entityType: "TestFixture",
        metadata: { fixture: input.fixture, namespace: ns, users: users.map((u) => u.email), companies: companies.map((c) => c.id) },
        meta,
      });
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      throw conflict("already_exists", "This fixture already exists in the namespace. Reset the namespace first.");
    }
    throw e;
  }
  return { fixture: input.fixture, namespace: ns, users, companies };
}

// ---- TSUP-04 -----------------------------------------------------------------------------------------------------

/** Deletes every record of the namespace. Seed data (other addresses) is never matched; audit rows are kept. */
export async function resetNamespace(namespace: string, meta: RequestMeta) {
  const suffix = `.${namespace}@${TEST_FIXTURE_EMAIL_DOMAIN}`;
  const deleted: Record<string, number> = {};
  // Security L-6b: stored objects of deleted uploads are removed after the commit.
  const blobs: { driver: string; id: string; storageKey: string; visibility: string }[] = [];
  // Security M-4: anything but a reserved `ns-…` namespace matches nothing (the schema refuses it too).
  if (!TEST_FIXTURE_NAMESPACE_RE.test(namespace)) return { namespace, deleted };
  await db().$transaction(
    async (tx) => {
      const users = (await tx.user.findMany({ where: { email: { endsWith: suffix } }, select: { id: true, email: true } })).filter((u) =>
        inTestFixtureNamespace(u.email, namespace),
      );
      const userIds = users.map((u) => u.id);
      const emails = users.map((u) => u.email);
      const memberships = await tx.membership.findMany({ where: { userId: { in: userIds } }, select: { buyerCompanyId: true, supplierCompanyId: true } });
      // Companies are fixture-owned only when every member is a namespace user (never touch a seeded company).
      const supplierIds = [...new Set(memberships.map((m) => m.supplierCompanyId).filter((x): x is string => !!x))];
      const buyerIds = [...new Set(memberships.map((m) => m.buyerCompanyId).filter((x): x is string => !!x))];
      const foreign = await tx.membership.findMany({
        where: { userId: { notIn: userIds }, OR: [{ supplierCompanyId: { in: supplierIds } }, { buyerCompanyId: { in: buyerIds } }] },
        select: { supplierCompanyId: true, buyerCompanyId: true },
      });
      const ownSuppliers = supplierIds.filter((id) => !foreign.some((f) => f.supplierCompanyId === id));
      const ownBuyers = buyerIds.filter((id) => !foreign.some((f) => f.buyerCompanyId === id));

      const count = async (name: string, p: Promise<{ count: number }>) => {
        deleted[name] = (deleted[name] ?? 0) + (await p).count;
      };
      await count("ImpersonationSession", tx.impersonationSession.deleteMany({ where: { OR: [{ staffId: { in: userIds } }, { targetId: { in: userIds } }] } }));
      const products = await tx.product.findMany({ where: { supplierId: { in: ownSuppliers } }, select: { id: true } });
      const productIds = products.map((p) => p.id);
      await count("ProductRevision", tx.productRevision.deleteMany({ where: { productId: { in: productIds } } }));
      await count("ProductImage", tx.productImage.deleteMany({ where: { productId: { in: productIds } } }));
      await count("Product", tx.product.deleteMany({ where: { id: { in: productIds } } }));
      await count("Document", tx.document.deleteMany({ where: { OR: [{ uploadedById: { in: userIds } }, { verificationCase: { supplierId: { in: ownSuppliers } } }] } }));
      await count("VerificationCase", tx.verificationCase.deleteMany({ where: { supplierId: { in: ownSuppliers } } }));
      await count(
        "Invitation",
        tx.teamInvite.deleteMany({
          where: { OR: [{ invitedById: { in: userIds } }, { email: { endsWith: suffix } }, { supplierCompanyId: { in: ownSuppliers } }, { buyerCompanyId: { in: ownBuyers } }] },
        }),
      );
      const uploadWhere = { OR: [{ ownerId: { in: userIds } }, { companyId: { in: [...ownSuppliers, ...ownBuyers] } }] };
      blobs.push(...(await tx.fileObject.findMany({ where: uploadWhere, select: { driver: true, id: true, storageKey: true, visibility: true } })));
      await count("Upload", tx.fileObject.deleteMany({ where: uploadWhere }));
      await count("Membership", tx.membership.deleteMany({ where: { userId: { in: userIds } } }));
      await count("SupplierCompany", tx.supplierCompany.deleteMany({ where: { id: { in: ownSuppliers } } }));
      await count("BuyerCompany", tx.buyerCompany.deleteMany({ where: { id: { in: ownBuyers } } }));
      await count("EmailOutbox", tx.emailOutbox.deleteMany({ where: { OR: emails.length ? emails.map((e) => outboxFor(e)) : [{ id: "00000000-0000-0000-0000-000000000000" }] } }));
      await count("Session", tx.session.deleteMany({ where: { userId: { in: userIds } } }));
      await count("Notification", tx.notification.deleteMany({ where: { userId: { in: userIds } } }));
      await count("User", tx.user.deleteMany({ where: { id: { in: userIds } } }));
      await audit(tx, {
        actor: TEST_ACTOR,
        action: "test_support.fixtures_reset",
        entityType: "TestFixture",
        metadata: { namespace, deleted },
        meta,
      });
    },
    { timeout: 30_000 },
  );
  for (const b of blobs) {
    try {
      await driverByName(b.driver as DriverName).remove({ id: b.id, storageKey: b.storageKey, access: b.visibility as never });
    } catch {
      // Best effort: an object that is already gone, or a driver not available here, leaves only an orphan blob.
    }
  }
  return { namespace, deleted };
}

// ---- TSUP-05 -----------------------------------------------------------------------------------------------------

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function base32(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

const ALNUM = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
function randomString(n: number): string {
  const bytes = randomBytes(n);
  let s = "";
  for (const b of bytes) s += ALNUM[b % ALNUM.length];
  return s;
}

/**
 * Enrols and enables TOTP for a staff fixture exactly as Better Auth's /two-factor/enable + verify would store it
 * (secret and backup codes encrypted with the auth secret), and returns the secret so Playwright can compute codes.
 */
export async function enrolStaffTotp(emailIn: string, meta: RequestMeta) {
  const email = emailIn.toLowerCase();
  if (!isFixtureEmail(email)) throw notFound("User");
  const u = await db().user.findFirst({
    where: { email, deletedAt: null, staffRoles: { some: { role: { in: [...STAFF_ROLES] } } } },
    select: { id: true, email: true },
  });
  if (!u) throw notFound("User");
  const ctx = await (await getAuth()).$context;
  const key = (ctx as unknown as { secretConfig?: unknown; secret: string }).secretConfig ?? ctx.secret;
  const secret = randomString(32);
  const backupCodes = Array.from({ length: 10 }, () => {
    const c = randomString(10);
    return `${c.slice(0, 5)}-${c.slice(5)}`;
  });
  const encSecret = await symmetricEncrypt({ key: key as string, data: secret });
  const encCodes = await symmetricEncrypt({ key: key as string, data: JSON.stringify(backupCodes) });
  await db().$transaction(async (tx) => {
    await tx.twoFactor.deleteMany({ where: { userId: u.id } });
    await tx.twoFactor.create({ data: { id: randomUUID(), userId: u.id, secret: encSecret, backupCodes: encCodes, verified: true } });
    await tx.user.update({ where: { id: u.id }, data: { twoFactorEnabled: true } });
    await audit(tx, {
      actor: TEST_ACTOR,
      action: "test_support.totp_enrolled",
      entityType: "User",
      entityId: u.id,
      after: { twoFactorEnabled: true },
      meta,
    });
  });
  const b32 = base32(Buffer.from(secret, "utf8"));
  const label = encodeURIComponent(`Tenzen.shop:${u.email}`);
  return {
    userId: u.id,
    secret: b32,
    otpauthUri: `otpauth://totp/${label}?secret=${b32}&issuer=${encodeURIComponent("Tenzen.shop")}&algorithm=SHA1&digits=6&period=30`,
    backupCodes,
  };
}
