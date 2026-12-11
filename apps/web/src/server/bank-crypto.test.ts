import { createCipheriv, hkdfSync, randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { DEV_ONLY_AUTH_SECRET, DEV_ONLY_BANK_DETAILS_ENCRYPTION_KEY, parseEnv, resetEnvCache } from "@/env";
import { BANK_ENC_KEY_VERSION, decryptField, encryptField, last4Of } from "./bank-crypto";

afterEach(() => {
  delete process.env.BANK_DETAILS_ENCRYPTION_KEY;
  resetEnvCache();
});

/** A version-1 value exactly as T1-09 wrote it (key derived from AUTH_SECRET). */
function legacyEncrypt(plain: string): Uint8Array {
  const k = Buffer.from(hkdfSync("sha256", DEV_ONLY_AUTH_SECRET, "tenzen.shop", "supplier-bank-account:v1", 32));
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", k, iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return new Uint8Array(Buffer.concat([Buffer.from([1]), iv, c.getAuthTag(), ct]));
}

describe("bank field encryption (D-25 J4)", () => {
  it("round-trips and never stores the plain text", () => {
    const enc = encryptField("1234567890123");
    expect(Buffer.from(enc).toString("utf8")).not.toContain("1234567890123");
    expect(decryptField(enc)).toBe("1234567890123");
  });

  it("uses a fresh IV per value and detects tampering", () => {
    const a = encryptField("same");
    const b = encryptField("same");
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(false);
    const t = Buffer.from(a);
    t[t.length - 1] = t[t.length - 1]! ^ 1;
    expect(() => decryptField(t)).toThrow();
  });

  it("keeps only the last four characters in clear", () => {
    expect(last4Of("0012-3456-7890")).toBe("7890");
    expect(last4Of("AB12")).toBe("AB12");
  });

  it("writes with the dedicated BANK_DETAILS_ENCRYPTION_KEY (version 2), not AUTH_SECRET", () => {
    expect(BANK_ENC_KEY_VERSION).toBe(2);
    process.env.BANK_DETAILS_ENCRYPTION_KEY = "k".repeat(48);
    resetEnvCache();
    const enc = encryptField("4242424242");
    expect(decryptField(enc, 2)).toBe("4242424242");
    // A different bank key cannot read it, although AUTH_SECRET is unchanged.
    process.env.BANK_DETAILS_ENCRYPTION_KEY = "z".repeat(48);
    resetEnvCache();
    expect(() => decryptField(enc, 2)).toThrow();
    // And it is not the legacy AUTH_SECRET derivation.
    expect(() => decryptField(enc, 1)).toThrow();
  });

  it("still reads legacy version-1 rows and refuses unknown versions", () => {
    expect(decryptField(legacyEncrypt("legacy-001"), 1)).toBe("legacy-001");
    expect(() => decryptField(encryptField("x"), 3)).toThrow(/unknown bank encryption key version/);
  });
});

describe("BANK_DETAILS_ENCRYPTION_KEY environment rules", () => {
  const staging = {
    APP_ENV: "staging",
    DATABASE_URL: "postgresql://u:p@h/db",
    AUTH_SECRET: "a".repeat(40),
    CRON_SECRET: "c".repeat(40),
    BANK_DETAILS_ENCRYPTION_KEY: "b".repeat(40),
  };
  it("falls back to the dev-only key in development and test only", () => {
    const db = { DATABASE_URL: "postgresql://u:p@h/db" }; // ADR-013: no database fallback
    expect(parseEnv({ ...db }).BANK_DETAILS_ENCRYPTION_KEY).toBe(DEV_ONLY_BANK_DETAILS_ENCRYPTION_KEY);
    expect(parseEnv({ ...db, APP_ENV: "test" }).BANK_DETAILS_ENCRYPTION_KEY).toBe(DEV_ONLY_BANK_DETAILS_ENCRYPTION_KEY);
  });
  it("is required on Vercel / staging (fails closed by name, never by value)", () => {
    const without: Record<string, string | undefined> = { ...staging, BANK_DETAILS_ENCRYPTION_KEY: undefined };
    expect(() => parseEnv({ ...without, VERCEL: "1", VERCEL_ENV: "preview" })).toThrow(
      /Missing required environment variables for staging: BANK_DETAILS_ENCRYPTION_KEY/,
    );
    expect(() => parseEnv(without)).toThrow(/BANK_DETAILS_ENCRYPTION_KEY/);
    let message = "";
    try {
      parseEnv({ ...staging, BANK_DETAILS_ENCRYPTION_KEY: "short-key" });
    } catch (e) {
      message = String(e);
    }
    expect(message).toMatch(/BANK_DETAILS_ENCRYPTION_KEY \(min 32 chars\)/);
    expect(message).not.toContain("short-key");
  });
  it("rejects the dev-only key and re-use of AUTH_SECRET outside development/test", () => {
    expect(() => parseEnv({ ...staging, BANK_DETAILS_ENCRYPTION_KEY: DEV_ONLY_BANK_DETAILS_ENCRYPTION_KEY })).toThrow(/Dev-only/);
    expect(() => parseEnv({ ...staging, BANK_DETAILS_ENCRYPTION_KEY: staging.AUTH_SECRET })).toThrow(/must differ/);
    expect(parseEnv({ ...staging, VERCEL: "1", VERCEL_ENV: "preview" }).BANK_DETAILS_ENCRYPTION_KEY).toBe("b".repeat(40));
  });
});
