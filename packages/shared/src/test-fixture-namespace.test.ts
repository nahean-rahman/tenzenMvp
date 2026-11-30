// Security M-4: test-support fixtures (`<role>.ns-…@example.test`) never overlap the fictional seed accounts, so
// TSUP-01/02/04/05 can't read, reset or re-enrol a seeded user (e.g. TSUP-04 namespace "admin").
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { inTestFixtureNamespace, isTestFixtureEmail } from "./schemas/m1";

const SEED_DIR = fileURLToPath(new URL("../../db/seed", import.meta.url));

function seedEmails(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...seedEmails(p));
    else if (/\.(ts|json)$/.test(name)) out.push(...(readFileSync(p, "utf8").match(/[A-Za-z0-9._+-]+@example\.test/g) ?? []));
  }
  return [...new Set(out.map((e) => e.toLowerCase()))];
}

describe("test-support fixture namespaces (security M-4)", () => {
  const emails = seedEmails(SEED_DIR);

  it("finds the seed accounts", () => {
    expect(emails.length).toBeGreaterThan(10);
  });

  it("resetNamespace('admin') and any other namespace match no seed account; no seed address is fixture-shaped", () => {
    for (const ns of ["admin", "super-admin", "farhana", "ns-admin", "ns-seed", "example"]) {
      for (const e of emails) expect(inTestFixtureNamespace(e, ns), `${ns} ${e}`).toBe(false);
    }
    for (const e of emails) expect(isTestFixtureEmail(e), e).toBe(false);
  });

  it("matches only the namespace's own fixture addresses", () => {
    expect(inTestFixtureNamespace("buyer-owner.ns-j3m1-1a2b3c4d@example.test", "ns-j3m1-1a2b3c4d")).toBe(true);
    expect(inTestFixtureNamespace("buyer-owner.ns-j3m1-1a2b3c4d@example.test", "ns-j3m1")).toBe(false);
    expect(inTestFixtureNamespace("buyer-owner.admin@example.test", "admin")).toBe(false);
  });
});
