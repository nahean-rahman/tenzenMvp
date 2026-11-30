import { describe, expect, it } from "vitest";
import { D10_FLAGS, FLAG_KEYS, defaultFlagValue, resolveFlags } from "./feature-flags";

describe("feature flag defaults (BR-GEN-19, D-10)", () => {
  it("D-10 flags are on outside production and off in production", () => {
    for (const { key } of D10_FLAGS) {
      expect(defaultFlagValue(key, "development")).toBe(true);
      expect(defaultFlagValue(key, "test")).toBe(true);
      expect(defaultFlagValue(key, "staging")).toBe(true);
      expect(defaultFlagValue(key, "production")).toBe(false);
    }
  });

  it("every other proposed flag is off by default everywhere", () => {
    const d10 = new Set<string>(D10_FLAGS.map((f) => f.key));
    for (const key of FLAG_KEYS.filter((k) => !d10.has(k)))
      for (const env of ["development", "test", "staging", "production"] as const)
        expect(defaultFlagValue(key, env), `${key} ${env}`).toBe(false);
  });

  it("override rows win and unknown rows are ignored", () => {
    const flags = resolveFlags("staging", [
      { key: "FF_COLLECTIONS", enabled: false },
      { key: "FF_AUTH_POLICY", enabled: true },
      { key: "FF_UNKNOWN", enabled: true },
    ]);
    expect(flags.FF_COLLECTIONS).toBe(false);
    expect(flags.FF_AUTH_POLICY).toBe(true);
    expect(flags.FF_KB_EDITOR).toBe(true);
    expect("FF_UNKNOWN" in flags).toBe(false);
    expect(resolveFlags("production", []).FF_KB_EDITOR).toBe(false);
  });

  it("registers 47 unique flags, without the retired duplicate names", () => {
    // 45 at M0 kickoff + FF_STAFF_NO_COMPANY (BR-ACC-05, B-29) + FF_SUPPORT_NO_ADMIN_CONSOLE (BR-ACC-13, B-46).
    expect(FLAG_KEYS).toHaveLength(47);
    expect(new Set(FLAG_KEYS).size).toBe(47);
    for (const retired of ["FF_BULK_IMPORT", "FF_MODERATION_APPEAL"]) expect(FLAG_KEYS).not.toContain(retired);
    expect(FLAG_KEYS).toEqual(expect.arrayContaining(["FF_PRODUCT_CSV_IMPORT", "FF_MODERATION_APPEALS"]));
  });

  it("the account-model flags are proposed and off everywhere (BR-ACC-05, BR-ACC-13)", () => {
    for (const key of ["FF_STAFF_NO_COMPANY", "FF_SUPPORT_NO_ADMIN_CONSOLE"] as const)
      for (const env of ["development", "test", "staging", "production"] as const) {
        expect(defaultFlagValue(key, env), `${key} ${env}`).toBe(false);
        expect(resolveFlags(env, [])[key], `${key} ${env}`).toBe(false);
      }
  });
});
