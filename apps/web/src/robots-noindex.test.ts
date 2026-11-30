import { describe, expect, it } from "vitest";
import { isNoindex } from "./robots-noindex";

describe("isNoindex", () => {
  it("defaults to true outside production", () => {
    expect(isNoindex({})).toBe(true);
    expect(isNoindex({ APP_ENV: "staging" })).toBe(true);
  });
  it("defaults to false in production", () => {
    expect(isNoindex({ APP_ENV: "production" })).toBe(false);
  });
  it("ROBOTS_NOINDEX=true always wins (production can opt in to noindex)", () => {
    expect(isNoindex({ APP_ENV: "production", ROBOTS_NOINDEX: "true" })).toBe(true);
    expect(isNoindex({ APP_ENV: "staging", ROBOTS_NOINDEX: "true" })).toBe(true);
  });
  // Review M0 S6 / CLAUDE.md hard limit "Staging is noindex": false is honoured only in production.
  it.each([undefined, "development", "test", "staging", "preview", "Production", ""])(
    "ROBOTS_NOINDEX=false is ignored when APP_ENV=%s",
    (APP_ENV) => {
      expect(isNoindex({ APP_ENV, ROBOTS_NOINDEX: "false" })).toBe(true);
    },
  );
  it("ROBOTS_NOINDEX=false is honoured in production", () => {
    expect(isNoindex({ APP_ENV: "production", ROBOTS_NOINDEX: "false" })).toBe(false);
  });
});
