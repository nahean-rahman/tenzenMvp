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

  it("registers 45 unique flags, without the retired duplicate names", () => {
    expect(FLAG_KEYS).toHaveLength(45);
    expect(new Set(FLAG_KEYS).size).toBe(45);
    for (const retired of ["FF_BULK_IMPORT", "FF_MODERATION_APPEAL"]) expect(FLAG_KEYS).not.toContain(retired);
    expect(FLAG_KEYS).toEqual(expect.arrayContaining(["FF_PRODUCT_CSV_IMPORT", "FF_MODERATION_APPEALS"]));
  });
});
