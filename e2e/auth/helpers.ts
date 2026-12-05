// Helpers for the auth journeys (WF-131, WF-132, WF-056, WF-057, WF-076).
// Every test works with its own freshly created account (created directly in the run's throwaway database, like
// tests/api/_helpers.ts) and its own client IP, so the per-IP auth rate limit (10/min) and the one-time staff TOTP
// enrolment never couple tests or viewport projects.
// The database is opened lazily (first use of `db`), so specs importing these helpers also load in remote runs
// (PLAYWRIGHT_BASE_URL, no DATABASE_URL); tests that use the database skip themselves there (../remote.ts).
import { createHmac, randomInt, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { getDb, type PrismaClient } from "@tenzen/db";
import type { StaffRole } from "@tenzen/shared";
import { hashPassword } from "../../apps/web/src/server/password";
import { REMOTE, submitAuthForm } from "../remote";

export {
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  isMobile,
} from "../design-system/helpers";

function database(): PrismaClient {
  if (!process.env.DATABASE_URL) {
    throw new Error(
      REMOTE
        ? "e2e: this test uses the database directly, which a remote run (PLAYWRIGHT_BASE_URL) does not have. " +
            "Add `test.skip(REMOTE, NEEDS_DB)` from e2e/remote.ts to it."
        : "DATABASE_URL is not set (run the suite through `pnpm e2e`, which provides a throwaway database)",
    );
  }
  return getDb();
}

/** Prisma client for the run's database, connected on first use (never at import time). */
export const db: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, prop) {
    const real = database();
    const value = Reflect.get(real, prop, real) as unknown;
    return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(real) : value;
  },
});
export const TEST_PASSWORD = "Correct-Horse-42!";

export const uniqueEmail = (tag: string) =>
  `${tag}.${randomUUID().slice(0, 8)}@example.test`.toLowerCase();

/**
 * Gives the page a client IP of its own (X-Forwarded-For, honoured by the local app), keeping any configured
 * headers (e.g. the Vercel protection bypass).
 */
export async function isolateClient(page: Page): Promise<string> {
  const ip = `10.${randomInt(1, 255)}.${randomInt(0, 256)}.${randomInt(1, 255)}`;
  const base = test.info().project.use.extraHTTPHeaders ?? {};
  await page.context().setExtraHTTPHeaders({ ...base, "x-forwarded-for": ip });
  return ip;
}

const trimSlash = (url: string) => url.replace(/\/+$/, "");

/** The URL the tests request (navigation, `page.request`): the project baseURL, else the local app. */
export function baseUrl(): string {
  return trimSlash(test.info().project.use.baseURL ?? "http://localhost:3100");
}

/**
 * The site URL that canonical, og:url, og:image, sitemap <loc>, JSON-LD urls and the robots Sitemap line are built
 * from (ADR-007 §4.2, D-26: `primaryBaseUrl()`, never the Host header). On a Vercel preview that is the branch alias,
 * not the immutable deployment URL the tests request, so the remote workflow passes it as E2E_SITE_URL. Unset
 * (local runs), it is the baseURL, which the local app is started with as APP_BASE_URL.
 */
export function siteUrl(): string {
  const env = process.env.E2E_SITE_URL?.trim();
  return env ? trimSlash(env) : baseUrl();
}

/** `path` as an absolute URL on the site URL (what a canonical / og:url / sitemap <loc> must equal). */
export const siteAbs = (path: string) => new URL(path, `${siteUrl()}/`).toString();

/**
 * Maps a site-URL address (taken from a sitemap <loc> or a canonical) to the same path on the baseURL, so it can be
 * requested. Anything not on the site URL is returned unchanged, so a wrong origin still fails the test.
 */
export function requestUrl(siteAddress: string): string {
  const site = `${siteUrl()}/`;
  return siteAddress.startsWith(site)
    ? `${baseUrl()}/${siteAddress.slice(site.length)}`
    : siteAddress;
}

/** An e-mail-verified, active user with a credential account (optionally staff, optionally a buyer company). */
export async function createUser(opts: {
  tag: string;
  name?: string;
  staffRoles?: StaffRole[];
  buyerCompany?: boolean;
  emailVerified?: boolean;
}) {
  const email = uniqueEmail(opts.tag);
  const id = randomUUID();
  await db.user.create({
    data: {
      id,
      email,
      name: opts.name ?? "Test User (fictional)",
      emailVerified: opts.emailVerified ?? true,
      status: opts.emailVerified === false ? "pending_email" : "active",
    },
  });
  await db.account.create({
    data: {
      id: randomUUID(),
      accountId: id,
      providerId: "credential",
      userId: id,
      password: await hashPassword(TEST_PASSWORD),
    },
  });
  for (const role of opts.staffRoles ?? []) {
    await db.staffRoleAssignment.create({ data: { id: randomUUID(), userId: id, role } });
  }
  if (opts.buyerCompany) {
    const company = await db.buyerCompany.create({
      data: {
        id: randomUUID(),
        name: `${opts.tag} GmbH (fictional)`,
        businessType: "importer",
        country: "DE",
        city: "Berlin",
      },
    });
    await db.membership.create({
      data: {
        id: randomUUID(),
        userId: id,
        companyKind: "buyer",
        buyerCompanyId: company.id,
        role: "owner",
      },
    });
  }
  return { id, email, password: TEST_PASSWORD };
}

/** Latest message of a template sent to an address (outbox driver in test). */
export async function latestEmail(email: string, template: "verification_otp" | "password_reset") {
  let text = "";
  await expect
    .poll(
      async () => {
        const row = await db.emailOutbox.findFirst({
          where: { toEmail: email, template },
          orderBy: { createdAt: "desc" },
        });
        text = row?.text ?? "";
        return text.length > 0;
      },
      { timeout: 10_000 },
    )
    .toBe(true);
  return text;
}

export async function latestOtp(email: string): Promise<string> {
  const m = /\b(\d{6})\b/.exec(await latestEmail(email, "verification_otp"));
  if (!m) throw new Error(`no verification code for ${email}`);
  return m[1]!;
}

// ---- TOTP (RFC 6238, SHA-1, 6 digits, 30 s), same as tests/api/_helpers.ts -----------------------------------

function base32Decode(input: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of input.replace(/=+$/, "").toUpperCase()) {
    const idx = alphabet.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** TOTP code for a base32 secret (the setup key shown on the enrolment screen, spaces allowed). */
export function totp(secret: string, at = Date.now()): string {
  const key = base32Decode(secret.replace(/\s+/g, ""));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / 30)));
  const h = createHmac("sha1", key).update(counter).digest();
  const offset = h[h.length - 1]! & 0xf;
  const code = (h.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return code.toString().padStart(6, "0");
}

/** Waits until the auth screen has hydrated (HydrationMarker sets html[data-auth-ready]). */
export async function ready(page: Page) {
  await expect(page.locator("html[data-auth-ready]")).toHaveCount(1);
}

/** Signs in on a staff console page and completes first-time TOTP enrolment. Returns the TOTP secret. */
export async function enrolStaffViaUi(
  page: Page,
  consoleKind: "admin" | "support",
  email: string,
  opts: { alreadyOnSignIn?: boolean } = {},
): Promise<{ secret: string; backupCodes: string[] }> {
  if (!opts.alreadyOnSignIn) await page.goto(`/${consoleKind}/sign-in`);
  await ready(page);
  await page.getByLabel("Work email").fill(email);
  await page.getByRole("textbox", { name: "Password", exact: true }).fill(TEST_PASSWORD);
  await submitAuthForm(page, page.getByRole("button", { name: "Continue" }));
  const enrol = page.getByTestId("two-factor-enrol");
  await expect(
    enrol.getByRole("heading", { name: "Set Up Two-Factor Authentication" }),
  ).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/${consoleKind}/sign-in\\?step=two-factor`));
  await expect(enrol.getByTestId("totp-qr")).toBeVisible();
  const secret = (await enrol.getByTestId("totp-setup-key").textContent())!.replace(/\s+/g, "");
  expect(secret).toMatch(/^[A-Z2-7]{16,}$/);
  // The code is filled right before the submission: a remote run may wait for an auth slot first (30 s TOTP step).
  await submitAuthForm(page, enrol.getByRole("button", { name: "Verify & Turn On" }), "/two-factor/verify-totp", () =>
    enrol.getByLabel("Verification code").fill(totp(secret)),
  );
  const codes = page.getByTestId("backup-codes");
  await expect(codes.getByRole("heading", { name: "Save Your Backup Codes" })).toBeVisible();
  const backupCodes = (
    await codes.getByTestId("backup-code-list").getByRole("listitem").allTextContents()
  ).map((c) => c.trim());
  expect(backupCodes.length).toBeGreaterThan(0);
  return { secret, backupCodes };
}

