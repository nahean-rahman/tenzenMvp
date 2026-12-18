import { describe, expect, it } from "vitest";
import { signUpRefusal } from "./signup-gate";

const gate = (mode: "open" | "allowlist" | "closed", list: string[] = []) => ({
  SIGNUP_MODE: mode,
  SIGNUP_ALLOWLIST: list,
});

describe("signUpRefusal (D-33 soft-launch gate on AUTH-01)", () => {
  it("allows everyone in open mode and nobody in closed mode", () => {
    expect(signUpRefusal("anyone@example.test", gate("open"))).toBeNull();
    expect(signUpRefusal("anyone@example.test", gate("closed", ["anyone@example.test"]))).toBe("closed");
  });

  it("allows exact e-mails and @domain entries in allowlist mode, case-insensitively", () => {
    const env = gate("allowlist", ["buyer.one@acme.test", "@knit-bd.test"]);
    expect(signUpRefusal("Buyer.One@ACME.test", env)).toBeNull();
    expect(signUpRefusal("  owner@knit-bd.test ", env)).toBeNull();
    expect(signUpRefusal("buyer.two@acme.test", env)).toBe("not_allowlisted");
    // A domain entry must match the whole domain, not a suffix.
    expect(signUpRefusal("x@evil-knit-bd.test", env)).toBe("not_allowlisted");
  });

  it("refuses everyone when the allowlist is empty and refuses malformed input", () => {
    expect(signUpRefusal("a@b.test", gate("allowlist"))).toBe("not_allowlisted");
    const env = gate("allowlist", ["@acme.test"]);
    for (const bad of [undefined, null, 42, "", "@acme.test", "no-at-sign", "user@"])
      expect(signUpRefusal(bad, env), String(bad)).toBe("not_allowlisted");
  });
});
