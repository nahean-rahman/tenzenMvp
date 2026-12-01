// ADR-006 §5 trigram arm: per-query threshold, transaction-local operator cut-off, and the SQL each arm produces.
import { describe, expect, it } from "vitest";
import { buildSynonymIndex, parseQuery } from "./query";
import {
  TRIGRAM_PHRASE_WORD_FLOOR,
  TRIGRAM_SHORT_THRESHOLD,
  TRIGRAM_THRESHOLD,
  textMatchSql,
  trigramApplies,
  trigramThreshold,
  trigramThresholdSql,
} from "./sql";

const parse = (q: string) => parseQuery(q, buildSynonymIndex([]));

describe("trigramThreshold", () => {
  it("is 0.5 for queries of 4+ characters (one-letter typos of short words score 0.5-0.6) and 0.6 for 3", () => {
    expect(TRIGRAM_THRESHOLD).toBe(0.5);
    expect(TRIGRAM_SHORT_THRESHOLD).toBe(0.6);
    expect(trigramThreshold(parse("jutte"))).toBe(0.5);
    expect(trigramThreshold(parse("jute"))).toBe(0.5);
    expect(trigramThreshold(parse("cat"))).toBe(0.6);
    expect(trigramThreshold(parse("  LETHER "))).toBe(0.5);
    expect(trigramThreshold("bag")).toBe(0.6);
    expect(trigramThreshold("sack")).toBe(0.5);
  });

  it("the trigram arm applies from 3 characters", () => {
    expect(trigramApplies(parse("ab"))).toBe(false);
    expect(trigramApplies(parse("abc"))).toBe(true);
  });
});

describe("trigramThresholdSql", () => {
  it("sets the operator cut-off transaction-locally (set_config is_local = true) as a bound value", () => {
    const sql = trigramThresholdSql();
    expect(sql.sql).toBe("SELECT set_config('pg_trgm.word_similarity_threshold', ?, true)");
    expect(sql.values).toEqual(["0.5"]);
  });
});

describe("textMatchSql", () => {
  const syn = (q: string) => parseQuery(q, buildSynonymIndex([{ term: "hessian", synonyms: ["jute"] }]));

  it("one group: tsquery arm, stop-word arm, and an indexed `<%` arm re-checked at the word's threshold, per name", () => {
    const sql = textMatchSql(parse("jutte"), "s", "search_vector", ["legal_name", "brand_name"]);
    expect(sql.sql).toBe(
      "((s.search_vector @@ (phraseto_tsquery('english', ?))" +
        " OR (numnode((phraseto_tsquery('english', ?))) = 0 AND numnode(sq.tsq) > 0)" +
        " OR (? <% s.legal_name AND word_similarity(?, s.legal_name) >= ?::real)" +
        " OR (? <% s.brand_name AND word_similarity(?, s.brand_name) >= ?::real)))",
    );
    expect(sql.values).toEqual(["jutte", "jutte", "jutte", "jutte", 0.5, "jutte", "jutte", 0.5]);
  });

  it("multi-word: every group must match on its own (AND), so one exact word cannot carry the others", () => {
    const sql = textMatchSql(syn("zqtok hessian"), "p", "search_vector", ["name"]);
    const [perWord, whole] = sql.sql.split(") OR (? <% p.name AND word_similarity(?, p.name) >= ?::real AND ");
    expect(whole, "whole-query arm").toBeDefined();
    expect(perWord!.split(") AND (")).toHaveLength(2);
    // ... or the whole query is word-similar to the name at the strict 0.6 AND every word is loosely in that name
    // (QA M2 B2): its tsquery matches, or its own word scores at least TRIGRAM_PHRASE_WORD_FLOOR.
    expect(whole!.split(") AND (")).toHaveLength(2);
    expect(whole!.match(/OR word_similarity\(\?, p\.name\) >= \?::real\)/g)).toHaveLength(2);
    // The synonym only widens the tsquery arm; the trigram arm uses the user's own word.
    expect(sql.values).toEqual([
      "zqtok", "zqtok", "zqtok", "zqtok", 0.5,
      "hessian", "jute", "hessian", "jute", "hessian", "hessian", 0.5,
      "zqtok hessian", "zqtok hessian", 0.6,
      "zqtok", "zqtok", "zqtok", TRIGRAM_PHRASE_WORD_FLOOR,
      "hessian", "jute", "hessian", "jute", "hessian", TRIGRAM_PHRASE_WORD_FLOOR,
    ]);
  });

  it("per-word thresholds: 0.6 for a 3-character word, no trigram arm below 3", () => {
    const sql = textMatchSql(parse("cat of jutte"), "p", "search_vector", ["name"]);
    // Per-word arms (0.6 for "cat", 0.5 for "jutte"), the whole query at 0.6, then one floor per word in that arm.
    expect(sql.values.filter((x) => typeof x === "number")).toEqual([0.6, 0.5, 0.6, 0.3, 0.3, 0.3]);
    expect(sql.values).not.toContain(undefined);
    const short = textMatchSql(parse("qz"), "p", "search_vector", ["name"]);
    expect(short.sql).not.toContain("<%");
  });

  it("suggest: the prefix match joins the last group's tsquery arm", () => {
    const sql = textMatchSql(parse("jute ba"), "p", "search_vector", ["name"], { prefix: true });
    expect(sql.values).toContain("ba:*");
    expect(textMatchSql(parse("jute ba"), "p", "search_vector", ["name"]).values).not.toContain("ba:*");
  });

  it("rejects an alias that is not a plain identifier", () => {
    expect(() => textMatchSql(parse("jute"), "p; DROP", "search_vector", ["name"])).toThrow(/Invalid SQL alias/);
  });
});
