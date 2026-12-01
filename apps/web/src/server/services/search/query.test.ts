// ADR-006 §3-§5 query parsing and synonym expansion (BR-GEN-17), and the CATL-03 / CATL-06 server-computed actions
// with the D2 release switches (code-only flags, so their on-state is tested here rather than through the API).
import { describe, expect, it } from "vitest";
import { FLAG_KEYS, type FlagKey } from "@tenzen/shared";
import { productActions, supplierActions } from "../catalog/detail";
import { buildSynonymIndex, normaliseQuery, parseQuery, synonymVocabulary } from "./query";

const index = buildSynonymIndex([
  { term: "hessian", synonyms: ["jute", "burlap"] },
  { term: "tee", synonyms: ["t-shirt"] },
  { term: "tote bag", synonyms: ["shopping bag"] },
]);

describe("normaliseQuery", () => {
  it("lower-cases, trims, strips edge punctuation, caps at 100 characters and 8 tokens", () => {
    expect(normaliseQuery("  Jute   BAGS!! ")).toEqual({ q: "jute bags", tokens: ["jute", "bags"] });
    expect(normaliseQuery("a b c d e f g h i j").tokens).toHaveLength(8);
    expect(normaliseQuery("x".repeat(150)).q).toHaveLength(100);
    expect(normaliseQuery("'); DROP TABLE products;--").q).toBe("drop table products");
    expect(normaliseQuery("t-shirt").q).toBe("t-shirt");
  });
});

describe("parseQuery", () => {
  it("expands one hop, symmetrically, and reports the expansions", () => {
    expect(parseQuery("hessian sacks", index)).toMatchObject({
      groups: [["hessian", "jute", "burlap"], ["sacks"]],
      synonymsApplied: ["jute", "burlap"],
    });
    // One hop: jute reaches the row term hessian, not hessian's other synonym burlap.
    expect(parseQuery("Jute", index).groups).toEqual([["jute", "hessian"]]);
    expect(parseQuery("t-shirt", index).groups).toEqual([["t-shirt", "tee"]]);
  });

  it("matches the longest n-gram first (up to 3 words)", () => {
    expect(parseQuery("organic tote bag", index).groups).toEqual([["organic"], ["tote bag", "shopping bag"]]);
  });

  it("caps a group at 6 alternatives", () => {
    const big = buildSynonymIndex([{ term: "rug", synonyms: ["mat", "carpet", "runner", "dhurrie", "kilim", "floor cover", "doormat"] }]);
    expect(parseQuery("rug", big).groups[0]).toHaveLength(6);
  });

  it("exposes the last token as a suggest prefix only when it is [a-z0-9]", () => {
    expect(parseQuery("jute ba", index).prefix).toBe("ba");
    expect(parseQuery("jute t-sh", index).prefix).toBeNull();
    expect(parseQuery("", index)).toMatchObject({ q: "", groups: [], prefix: null });
  });

  it("vocabulary lists every term and synonym once", () => {
    expect(synonymVocabulary(index).sort()).toEqual(["burlap", "hessian", "jute", "shopping bag", "t-shirt", "tee", "tote bag"]);
  });
});

describe("server-computed actions (D2 / D3 release switches)", () => {
  const flags = (on: FlagKey[] = []) => Object.fromEntries(FLAG_KEYS.map((k) => [k, on.includes(k)])) as Record<FlagKey, boolean>;
  it("available: inquiry and save; quote / order only with their release switch", () => {
    expect(productActions(true, flags())).toEqual({ sendInquiry: true, requestQuote: false, requestOrder: false, save: true });
    expect(productActions(true, flags(["FF_RELEASE_M3_QUOTING", "FF_RELEASE_M4_ORDERS"]))).toEqual({
      sendInquiry: true,
      requestQuote: true,
      requestOrder: true,
      save: true,
    });
    expect(supplierActions(true, flags(["FF_RELEASE_M3_QUOTING"]))).toEqual({ sendInquiry: true, requestQuote: true, save: true });
  });
  it("notice states hide every action, whatever the switches", () => {
    const all = flags(["FF_RELEASE_M3_QUOTING", "FF_RELEASE_M4_ORDERS"]);
    expect(Object.values(productActions(false, all)).every((v) => v === false)).toBe(true);
    expect(Object.values(supplierActions(false, all)).every((v) => v === false)).toBe(true);
  });
});
