// ADR-006 §5 trigram arm: per-query threshold, transaction-local operator cut-off, and the SQL each arm produces.
import { describe, expect, it } from "vitest";
import { buildSynonymIndex, parseQuery } from "./query";
import {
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
  it("ORs the tsquery arm with an indexed `<%` arm re-checked against the per-query threshold, per name column", () => {
    const sql = textMatchSql(parse("jutte"), "s", "search_vector", ["legal_name", "brand_name"]);
    expect(sql.sql).toBe(
      "(s.search_vector @@ sq.tsq OR (? <% s.legal_name AND word_similarity(?, s.legal_name) >= ?::real)" +
        " OR (? <% s.brand_name AND word_similarity(?, s.brand_name) >= ?::real))",
    );
    expect(sql.values).toEqual(["jutte", "jutte", 0.5, "jutte", "jutte", 0.5]);
  });

  it("uses 0.6 for a 3-character query and skips the trigram arm below 3", () => {
    expect(textMatchSql(parse("cat"), "p", "search_vector", ["name"]).values).toEqual(["cat", "cat", 0.6]);
    const short = textMatchSql(parse("qz"), "p", "search_vector", ["name"]);
    expect(short.sql).toBe("(p.search_vector @@ sq.tsq)");
    expect(short.values).toEqual([]);
  });

  it("rejects an alias that is not a plain identifier", () => {
    expect(() => textMatchSql(parse("jute"), "p; DROP", "search_vector", ["name"])).toThrow(/Invalid SQL alias/);
  });
});
