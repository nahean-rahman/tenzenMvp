// SQL fragments for the FTS + trigram search (ADR-006 §3, §5, §6). Every user value is a bound parameter
// (`Prisma.sql`), never concatenated; aliases are fixed identifiers checked against a pattern.
import { Prisma } from "@tenzen/db";
import { TRIGRAM_MIN_CHARS, TRIGRAM_RELAXED_MIN_CHARS, type ParsedQuery } from "./query";

const ALIAS_RE = /^[a-z_][a-z0-9_]{0,30}$/;
function alias(a: string): Prisma.Sql {
  if (!ALIAS_RE.test(a)) throw new Error(`Invalid SQL alias: ${a}`);
  return Prisma.raw(a);
}

const phrase = (text: string) => Prisma.sql`phraseto_tsquery('english', ${text})`;

/**
 * The tsquery for a parsed query: alternatives OR-ed (`||`) within a group, groups AND-ed (`&&`). With `prefix`, the
 * last group also matches the last token as a prefix (suggest, ADR-006 §3). Null when the query has no tokens.
 */
export function tsQuerySql(parsed: ParsedQuery, opts: { prefix?: boolean } = {}): Prisma.Sql | null {
  if (parsed.groups.length === 0) return null;
  const groups = parsed.groups.map((alts, i) => {
    const arms = alts.map(phrase);
    if (opts.prefix && i === parsed.groups.length - 1 && parsed.prefix) {
      arms.push(Prisma.sql`to_tsquery('english', ${`${parsed.prefix}:*`})`);
    }
    return Prisma.sql`(${Prisma.join(arms, " || ")})`;
  });
  return Prisma.sql`(${Prisma.join(groups, " && ")})`;
}

/** True when the trigram arm applies (the normalised query has at least 3 characters). */
export const trigramApplies = (parsed: ParsedQuery) => parsed.q.length >= TRIGRAM_MIN_CHARS;

/**
 * ADR-006 §5 word-similarity thresholds. pg_trgm's default 0.6 misses the commonest typo class on short words: one
 * extra, missing or doubled letter in a 4-6 letter word scores 4/7 ≈ 0.571 ("jutte" vs "Jute") or 0.5 ("lether" vs
 * "Leather"). Queries of 4+ characters therefore use 0.5. A 3-character query has only 4 trigrams, so 0.5 accepts
 * any word sharing its first two letters ("cat" vs "Carton"); those keep 0.6.
 */
export const TRIGRAM_THRESHOLD = 0.5;
export const TRIGRAM_SHORT_THRESHOLD = 0.6;

/** The word-similarity threshold for this query (see TRIGRAM_THRESHOLD). */
export const trigramThreshold = (parsed: ParsedQuery): number =>
  parsed.q.length >= TRIGRAM_RELAXED_MIN_CHARS ? TRIGRAM_THRESHOLD : TRIGRAM_SHORT_THRESHOLD;

/**
 * Lowers `pg_trgm.word_similarity_threshold` (the `<%` operator's cut-off) to the floor TRIGRAM_THRESHOLD for the
 * current transaction only (`set_config(..., true)` = SET LOCAL), so a pooled connection never keeps it. Every
 * search statement runs it first in the same transaction (`timed` in catalog/product-search.ts). Without it the
 * operator falls back to the pg_trgm default 0.6, which only loses typo recall: `textMatchSql` re-checks the exact
 * per-query threshold itself.
 */
export const trigramThresholdSql = (): Prisma.Sql =>
  Prisma.sql`SELECT set_config('pg_trgm.word_similarity_threshold', ${String(TRIGRAM_THRESHOLD)}, true)`;

/**
 * Text match on one row: `<vector> @@ tsq` OR pg_trgm word similarity of q against each name column. The trigram arm
 * is `q <% name` (GIN-indexed, cut-off = the transaction's `word_similarity_threshold`, see `trigramThresholdSql`)
 * AND `word_similarity(q, name) >= trigramThreshold(q)` (the exact per-query threshold, independent of session state).
 * `tsq` is the alias of a column holding the tsquery (CTE `sq`).
 */
export function textMatchSql(parsed: ParsedQuery, row: string, vector: string, names: readonly string[], tsq = "sq.tsq"): Prisma.Sql {
  const r = alias(row);
  const t = Prisma.raw(tsq.replace(/[^a-z_.]/g, ""));
  const arms: Prisma.Sql[] = [Prisma.sql`${r}.${alias(vector)} @@ ${t}`];
  if (trigramApplies(parsed)) {
    const threshold = trigramThreshold(parsed);
    for (const n of names) {
      const col = Prisma.sql`${r}.${alias(n)}`;
      arms.push(Prisma.sql`(${parsed.q} <% ${col} AND word_similarity(${parsed.q}, ${col}) >= ${threshold}::real)`);
    }
  }
  return Prisma.sql`(${Prisma.join(arms, " OR ")})`;
}

/**
 * ADR-006 §6 text-only relevance: ts_rank_cd with weights {D,C,B,A} = {0.1,0.2,0.4,1.0} and normalisation 32 (0-1)
 * plus 0.3 × the best word similarity of q against the name columns. No verification, freshness or featured boost
 * (BR-DISC-20 is proposed behind FF_SEARCH_RANKING_BOOSTS, off).
 */
export function rankSql(parsed: ParsedQuery, row: string, vector: string, names: readonly string[], tsq = "sq.tsq"): Prisma.Sql {
  const r = alias(row);
  const t = Prisma.raw(tsq.replace(/[^a-z_.]/g, ""));
  const sims = names.map((n) => Prisma.sql`COALESCE(word_similarity(${parsed.q}, ${r}.${alias(n)}), 0)`);
  const best = sims.length === 1 ? sims[0]! : Prisma.sql`GREATEST(${Prisma.join(sims, ", ")})`;
  return Prisma.sql`(ts_rank_cd('{0.1,0.2,0.4,1.0}', ${r}.${alias(vector)}, ${t}, 32) + 0.3 * ${best})`;
}
