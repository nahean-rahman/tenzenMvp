// Security review M2 L-4: stored links are http(s) only.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseContractYaml } from "./contract-yaml";
import { IMAGE_RENDITION_WIDTHS, publicFileQuerySchema, urlSchema } from "./m0";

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

// T4-F7: UPL-09 `?w=` (image renditions). The contract is the source of truth for the allowed widths.
describe("publicFileQuerySchema (UPL-09 w)", () => {
  type Node = Record<string, unknown>;
  const spec = parseContractYaml(
    readFileSync(new URL("../../../../docs/api/openapi.yaml", import.meta.url), "utf8"),
  ) as { paths: Record<string, Record<string, Node>> };
  const op = spec.paths["/api/v1/files/{uploadId}"]!.get!;

  it("matches the contract: optional integer `w` with the rendition widths, 422 for anything else", () => {
    expect(op["x-api-id"]).toBe("UPL-09");
    const w = (op.parameters as Node[]).find((p) => p.name === "w")!;
    expect(w).toMatchObject({ in: "query", required: false, schema: { type: "integer" } });
    expect((w.schema as Node).enum).toEqual([...IMAGE_RENDITION_WIDTHS]);
    expect(Object.keys(op.responses as Node)).toContain("422");
  });

  it.each(["320", "640", "1200"])("accepts w=%s as a number", (v) => {
    expect(publicFileQuerySchema.parse({ w: v })).toEqual({ w: Number(v) });
  });

  it("w is optional and other query keys are ignored", () => {
    expect(publicFileQuerySchema.parse({})).toEqual({});
    expect(publicFileQuerySchema.parse({ v: "2" })).toEqual({});
  });

  it.each([["100"], ["0"], ["-320"], ["320.0"], ["abc"], [""], [["320", "640"]]])("refuses w=%j", (v) => {
    expect(publicFileQuerySchema.safeParse({ w: v }).success).toBe(false);
  });
});
