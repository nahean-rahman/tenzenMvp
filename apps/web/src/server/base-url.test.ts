import { afterEach, describe, expect, it } from "vitest";
import { parseEnv, resetEnvCache } from "@/env";
import { trustedAppOrigins } from "./base-url";
import { absoluteUrl } from "./seo/metadata";

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
  resetEnvCache();
});

describe("trustedAppOrigins EXTRA_TRUSTED_ORIGINS", () => {
  it("appends the extra origins after the Vercel URLs, so the primary base URL is unchanged", () => {
    process.env.VERCEL_BRANCH_URL = "tenzen-mvp-git-develop.example.vercel.app";
    process.env.EXTRA_TRUSTED_ORIGINS = " https://new.example.test/ ,https://other.example.test";
    resetEnvCache();
    const origins = trustedAppOrigins();
    expect(origins[0]).toBe("https://tenzen-mvp-git-develop.example.vercel.app");
    expect(origins).toContain("https://new.example.test");
    expect(origins).toContain("https://other.example.test");
  });

  it("refuses a non-https extra origin", () => {
    expect(() => parseEnv({ ...process.env, EXTRA_TRUSTED_ORIGINS: "http://new.example.test" })).toThrow(/https/);
  });

  it("PUBLIC_SITE_URL changes only SEO URLs (absoluteUrl), not the trusted / primary origins", () => {
    process.env.VERCEL_BRANCH_URL = "tenzen-mvp-git-develop.example.vercel.app";
    process.env.PUBLIC_SITE_URL = "https://new.example.test/";
    resetEnvCache();
    expect(absoluteUrl("/c/jute?page=2")).toBe("https://new.example.test/c/jute?page=2");
    expect(trustedAppOrigins()[0]).toBe("https://tenzen-mvp-git-develop.example.vercel.app");
    delete process.env.PUBLIC_SITE_URL;
    resetEnvCache();
    expect(absoluteUrl("/")).toBe("https://tenzen-mvp-git-develop.example.vercel.app/");
  });
});
