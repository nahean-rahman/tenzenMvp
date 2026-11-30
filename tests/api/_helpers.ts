// Helpers for API tests: real route handlers, real Better Auth, real PostgreSQL (scripts/with-db.mjs).
import { createHmac, randomInt, randomUUID } from "node:crypto";
import { hashPassword } from "../../apps/web/src/server/password";
import { getDb } from "@tenzen/db";
import type { StaffRole } from "@tenzen/shared";
import { handleAuthRequest } from "../../apps/web/src/server/auth-handler";
import type { NextRouteContext } from "../../apps/web/src/server/http/route";

export const BASE = "http://localhost:3000";
export const db = getDb();

// Companies created by these tests take public IDs far above the spec 11 seed range, so the seed test
// (which may run later in the same database) still finds BUY-2001…, SUP-1001…, PRD-… free.
await db.$executeRaw`
  INSERT INTO id_counter (prefix, value) VALUES ('BUY', 900000), ('SUP', 900000), ('PRD', 900000)
  ON CONFLICT (prefix) DO UPDATE SET value = GREATEST(id_counter.value, EXCLUDED.value)`;

// Each test file starts at its own random offset: files share one database (and so Better Auth's rate_limits rows),
// and a counter starting at 0 in every file made the same IPs cross the 10/min auth limit across files.
let ipCounter = randomInt(1, 1 << 23);
/** A fresh client IP per actor so Better Auth's per-IP auth rate limit never couples tests. */
export function freshIp(): string {
  ipCounter += 1;
  return `10.${(ipCounter >> 16) & 255}.${(ipCounter >> 8) & 255}.${ipCounter & 255}`;
}

export const uniqueEmail = (tag: string) => `${tag}.${randomUUID().slice(0, 8)}@example.test`;

/** Minimal cookie jar fed from Set-Cookie headers. */
export class Jar {
  private cookies = new Map<string, string>();
  constructor(readonly ip: string = freshIp()) {}
  absorb(res: Response): void {
    for (const line of res.headers.getSetCookie()) {
      const [pair, ...attrs] = line.split(";");
      const eq = pair!.indexOf("=");
      const name = pair!.slice(0, eq).trim();
      const value = pair!.slice(eq + 1).trim();
      const expired = attrs.some((a) => /max-age=0\b/i.test(a.trim())) || value === "";
      if (expired) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }
  header(): string {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  }
  has(name: string): boolean {
    return [...this.cookies.keys()].some((k) => k.includes(name));
  }
}

export interface CallOptions {
  method?: string;
  body?: unknown;
  rawBody?: BodyInit;
  jar?: Jar;
  headers?: Record<string, string>;
  params?: Record<string, string>;
  origin?: string | null;
}

export function makeRequest(path: string, o: CallOptions = {}): Request {
  const method = o.method ?? (o.body !== undefined || o.rawBody !== undefined ? "POST" : "GET");
  const headers: Record<string, string> = {
    "x-forwarded-for": o.jar?.ip ?? "10.255.255.254",
    "user-agent": "tenzen-api-tests",
    ...(o.origin === null ? {} : { origin: o.origin ?? BASE }),
    ...(o.body !== undefined ? { "content-type": "application/json" } : {}),
    ...(o.jar ? { cookie: o.jar.header() } : {}),
    ...o.headers,
  };
  return new Request(`${BASE}${path}`, {
    method,
    headers,
    body: o.rawBody ?? (o.body !== undefined ? JSON.stringify(o.body) : undefined),
  });
}

type Handler = (req: Request, ctx?: NextRouteContext) => Promise<Response>;

/** Calls a Next route handler the way Next does (params as a promise). */
export async function call(handler: Handler, path: string, o: CallOptions = {}): Promise<Response> {
  const res = await handler(makeRequest(path, o), { params: Promise.resolve(o.params ?? {}) });
  o.jar?.absorb(res);
  return res;
}

/** Calls the Better Auth handler at /api/auth{path}. */
export async function authCall(path: string, o: CallOptions = {}): Promise<Response> {
  const res = await handleAuthRequest(makeRequest(`/api/auth${path}`, { method: "POST", ...o }));
  o.jar?.absorb(res);
  return res;
}

export const TEST_PASSWORD = "Correct-Horse-42!";

/** Creates an e-mail-verified, active user with a credential account (and optional staff role). */
export async function createUser(opts: {
  email?: string;
  name?: string;
  password?: string;
  staffRoles?: StaffRole[];
  emailVerified?: boolean;
  status?: "pending_email" | "active" | "suspended" | "deactivated";
}) {
  const email = opts.email ?? uniqueEmail("user");
  const id = randomUUID();
  await db.user.create({
    data: {
      id,
      email,
      name: opts.name ?? "Test User",
      emailVerified: opts.emailVerified ?? true,
      status: opts.status ?? "active",
    },
  });
  await db.account.create({
    data: {
      id: randomUUID(),
      accountId: id,
      providerId: "credential",
      userId: id,
      password: await hashPassword(opts.password ?? TEST_PASSWORD),
    },
  });
  for (const role of opts.staffRoles ?? []) {
    await db.staffRoleAssignment.create({ data: { id: randomUUID(), userId: id, role } });
  }
  return { id, email, password: opts.password ?? TEST_PASSWORD };
}

export async function signIn(email: string, password = TEST_PASSWORD, jar = new Jar()) {
  const res = await authCall("/sign-in/email", { body: { email, password }, jar });
  return { res, jar, body: (await res.clone().json()) as Record<string, unknown> };
}

/** Buyer with a company + owner membership, signed in. */
export async function createBuyer(tag = "buyer") {
  const user = await createUser({ email: uniqueEmail(tag) });
  const company = await db.buyerCompany.create({
    data: { id: randomUUID(), name: `${tag} GmbH (fictional)`, businessType: "importer", country: "DE", city: "Berlin" },
  });
  await db.membership.create({
    data: { id: randomUUID(), userId: user.id, companyKind: "buyer", buyerCompanyId: company.id, role: "owner" },
  });
  const { jar } = await signIn(user.email);
  return { ...user, company, jar };
}

/** Supplier member with a company, signed in. */
export async function createSupplier(tag = "supplier", role: "owner" | "sales" = "owner") {
  const user = await createUser({ email: uniqueEmail(tag) });
  const company = await db.supplierCompany.create({
    data: {
      id: randomUUID(),
      legalName: `${tag} Ltd (fictional)`,
      slug: `${tag}-${randomUUID().slice(0, 8)}`,
      companyType: "manufacturer",
      status: "active",
      verificationLevel: "verified",
    },
  });
  await db.membership.create({
    data: { id: randomUUID(), userId: user.id, companyKind: "supplier", supplierCompanyId: company.id, role },
  });
  const { jar } = await signIn(user.email);
  return { ...user, company, jar };
}

// ---- TOTP (RFC 6238) for enrolment tests -------------------------------------------------------------------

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

export function totpFromUri(uri: string, at = Date.now()): string {
  const secret = new URL(uri).searchParams.get("secret");
  if (!secret) throw new Error("no secret in otpauth URI");
  const key = base32Decode(secret);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / 30)));
  const h = createHmac("sha1", key).update(counter).digest();
  const offset = h[h.length - 1]! & 0xf;
  const code = (h.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return code.toString().padStart(6, "0");
}

/** Reads the latest 6-digit verification code e-mailed to an address (outbox driver). */
export async function latestOtp(email: string): Promise<string> {
  const row = await db.emailOutbox.findFirst({
    where: { toEmail: email, template: "verification_otp" },
    orderBy: { createdAt: "desc" },
  });
  const m = /\b(\d{6})\b/.exec(row?.text ?? "");
  if (!m) throw new Error(`no verification code for ${email}`);
  return m[1]!;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = Record<string, any>;
export async function json(res: Response): Promise<Json> {
  return (await res.json()) as Json;
}
