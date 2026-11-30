// Security review M2 L-4: stored links are http(s) only.
import { describe, expect, it } from "vitest";
import { urlSchema } from "./m0";

describe("urlSchema (http/https only, max 2048)", () => {
  it.each(["https://jute.example", "http://jute.example/catalog?x=1", "HTTPS://JUTE.EXAMPLE/A"])("accepts %s", (v) => {
    expect(urlSchema.safeParse(v).success).toBe(true);
  });
  it.each([
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "file:///etc/passwd",
    "ms-officecmd:open",
    "vbscript:msgbox",
    "ftp://jute.example",
    "mailto:a@b.example",
    "//jute.example",
    "jute.example",
  ])("refuses %s", (v) => {
    expect(urlSchema.safeParse(v).success).toBe(false);
  });
  it("caps the length at 2048", () => {
    const base = "https://jute.example/";
    expect(urlSchema.safeParse(base + "a".repeat(2048 - base.length)).success).toBe(true);
    expect(urlSchema.safeParse(base + "a".repeat(2049 - base.length)).success).toBe(false);
  });
});
