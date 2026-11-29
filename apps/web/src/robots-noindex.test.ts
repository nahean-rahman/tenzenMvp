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
  it("respects explicit values", () => {
    expect(isNoindex({ APP_ENV: "production", ROBOTS_NOINDEX: "true" })).toBe(true);
    expect(isNoindex({ APP_ENV: "staging", ROBOTS_NOINDEX: "false" })).toBe(false);
  });
});
