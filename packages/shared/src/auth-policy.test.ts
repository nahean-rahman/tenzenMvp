import { describe, expect, it } from "vitest";
import { LIBRARY_DEFAULTS, PROPOSED_AUTH_POLICY, authPolicy, passwordEqualsEmail, passwordStrength } from "./auth-policy";

describe("authPolicy (B-24, BR-AUTH-08/11/12)", () => {
  it("off: library defaults and none of the BR-AUTH-12 extras", () => {
    expect(authPolicy(false)).toEqual({ ...LIBRARY_DEFAULTS });
    expect(authPolicy(false)).toMatchObject({ passwordNotEmail: false, strengthMeter: false, browserSessionWithoutRememberMe: false });
  });
  it("on: 10 characters, 15-min code and lock, 60-min link, not-the-email, meter, browser sessions", () => {
    expect(authPolicy(true)).toEqual({ ...PROPOSED_AUTH_POLICY });
    expect(authPolicy(true)).toMatchObject({
      passwordMinLength: 10,
      otpExpiresInSeconds: 900,
      resetLinkExpiresInSeconds: 3600,
      lockSeconds: 900,
      passwordNotEmail: true,
      strengthMeter: true,
      browserSessionWithoutRememberMe: true,
    });
  });
});

describe("passwordEqualsEmail", () => {
  it("compares trimmed and case-insensitively", () => {
    expect(passwordEqualsEmail(" Emma@Example.TEST ", "emma@example.test")).toBe(true);
    expect(passwordEqualsEmail("emma@example.test1", "emma@example.test")).toBe(false);
    expect(passwordEqualsEmail("anything", null)).toBe(false);
  });
});

describe("passwordStrength (BR-AUTH-12 meter)", () => {
  const rate = (p: string, email?: string) => passwordStrength(p, { minLength: 10, email }).label;
  it("too short below the minimum or when equal to the e-mail", () => {
    expect(rate("Ab1!")).toBe("Too short");
    expect(rate("emma@example.test", "emma@example.test")).toBe("Too short");
  });
  it("grows with length, mixed case, digits and symbols", () => {
    expect(rate("abcdefghij")).toBe("Weak");
    expect(rate("abcdefghij12")).toBe("Fair");
    expect(rate("Abcdefghij12")).toBe("Good");
    expect(rate("Abcdefghij12!x")).toBe("Strong");
  });
  it("is weak for one repeated character or a password containing the e-mail name", () => {
    expect(rate("aaaaaaaaaaaaaaaa")).toBe("Weak");
    expect(rate("Emma-2026-Secure!", "emma@example.test")).toBe("Weak");
  });
});
