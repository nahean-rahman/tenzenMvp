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
 * One tsquery per group: the group's alternatives OR-ed (`||`). With `prefix`, the last group also matches the last
 * token as a prefix (suggest, ADR-006 §3).
 */
export function groupTsQueriesSql(parsed: ParsedQuery, opts: { prefix?: boolean } = {}): Prisma.Sql[] {
  return parsed.groups.map((alts, i) => {
    const arms = alts.map(phrase);
    if (opts.prefix && i === parsed.groups.length - 1 && parsed.prefix) {
      arms.push(Prisma.sql`to_tsquery('english', ${`${parsed.prefix}:*`})`);
    }
    return Prisma.sql`(${Prisma.join(arms, " || ")})`;
  });
}

/** The tsquery for a parsed query: the group tsqueries AND-ed (`&&`). Null when the query has no tokens. */
export function tsQuerySql(parsed: ParsedQuery, opts: { prefix?: boolean } = {}): Prisma.Sql | null {
  if (parsed.groups.length === 0) return null;
  return Prisma.sql`(${Prisma.join(groupTsQueriesSql(parsed, opts), " && ")})`;
}

/** True when the trigram arm applies to some text (at least 3 characters). */
export const trigramApplies = (parsed: ParsedQuery | string) =>
  (typeof parsed === "string" ? parsed : parsed.q).length >= TRIGRAM_MIN_CHARS;

/**
 * ADR-006 §5 word-similarity thresholds, per query word. pg_trgm's default 0.6 misses the commonest typo class on
 * short words: one extra, missing or doubled letter in a 4-6 letter word scores 4/7 ≈ 0.571 ("jutte" vs "Jute") or
 * 0.5 ("lether" vs "Leather"). Words of 4+ characters therefore use 0.5. A 3-character word has only 4 trigrams, so
 * 0.5 accepts any word sharing its first two letters ("cat" vs "Carton"); those keep 0.6.
 */
export const TRIGRAM_THRESHOLD = 0.5;
export const TRIGRAM_SHORT_THRESHOLD = 0.6;
/** Whole-query similarity for multi-word queries (pg_trgm's default; see `textMatchSql`). */
export const TRIGRAM_PHRASE_THRESHOLD = 0.6;
/**
 * In the whole-query arm, every query word must still be loosely present in the same name (ADR-006 §5: every word
 * matches): its group's tsquery matches the row, or `word_similarity(word, name) >= 0.3`. Measured with pg_trgm:
 * "brnad" vs "Bravo Brand" 0.333 (kept: transposition anchored by "bravo"), "hessian" vs "<token> Cotton Polo" 0.000
 * (refused, although the whole query "<16-letter token> hessian" scores 0.680 there).
 */
export const TRIGRAM_PHRASE_WORD_FLOOR = 0.3;

/** The word-similarity threshold for one query word (or the whole query; see TRIGRAM_THRESHOLD). */
export const trigramThreshold = (text: ParsedQuery | string): number =>
  (typeof text === "string" ? text : text.q).length >= TRIGRAM_RELAXED_MIN_CHARS ? TRIGRAM_THRESHOLD : TRIGRAM_SHORT_THRESHOLD;

/**
 * Lowers `pg_trgm.word_similarity_threshold` (the `<%` operator's cut-off) to the floor TRIGRAM_THRESHOLD for the
 * current transaction only (`set_config(..., true)` = SET LOCAL), so a pooled connection never keeps it. Every
 * search statement runs it first in the same transaction (`timed` in catalog/product-search.ts). Without it the
 * operator falls back to the pg_trgm default 0.6, which only loses typo recall: `textMatchSql` re-checks the exact
 * per-word threshold itself.
 */
export const trigramThresholdSql = (): Prisma.Sql =>
  Prisma.sql`SELECT set_config('pg_trgm.word_similarity_threshold', ${String(TRIGRAM_THRESHOLD)}, true)`;

/**
 * Text match on one row, per query group (ADR-006 §5): EVERY group must match, and a group matches when
 *   - `<vector> @@ <group tsquery>` (its own word, its synonyms, the suggest prefix), or
 *   - the user's own word for the group (3+ characters) is word-similar to a name column: `w <% name` (GIN-indexed,
 *     cut-off = the transaction's `word_similarity_threshold`, see `trigramThresholdSql`) AND
 *     `word_similarity(w, name) >= trigramThreshold(w)` (exact, independent of session state), or
 *   - its tsquery is empty (an English stop word such as "of") while the whole query's is not, as in `&&`.
 * A multi-word query also matches when the whole query is word-similar to a name at TRIGRAM_PHRASE_THRESHOLD (0.6)
 * AND every query word is loosely present in that same name (its group's tsquery matches the row, or its word
 * similarity to the name is at least TRIGRAM_PHRASE_WORD_FLOOR, 0.3). The whole-query score alone is not enough: an
 * exact long word carries it ("<16-letter token> hessian" vs "<token> Cotton Polo" scores 0.680, and a 10-letter
 * token 0.579), so without the per-word floor one exact word could carry an unrelated one (QA M2 B2). `tsq` is the
 * alias of a column holding the whole tsquery (CTE `sq`); pass `prefix` when that tsquery was built with it (suggest).
 */
export function textMatchSql(
  parsed: ParsedQuery,
  row: string,
  vector: string,
  names: readonly string[],
  opts: { prefix?: boolean; tsq?: string } = {},
): Prisma.Sql {
  const r = alias(row);
  const t = Prisma.raw((opts.tsq ?? "sq.tsq").replace(/[^a-z_.]/g, ""));
  const v = Prisma.sql`${r}.${alias(vector)}`;
  if (parsed.groups.length === 0) return Prisma.sql`(${v} @@ ${t})`;
  const groupTsq = groupTsQueriesSql(parsed, opts);
  /** The group matches the row through its tsquery (own word, synonyms, prefix) or is an empty stop-word group. */
  const tsArms = (g: Prisma.Sql) => [Prisma.sql`${v} @@ ${g}`, Prisma.sql`(numnode(${g}) = 0 AND numnode(${t}) > 0)`];
  const groups = parsed.groups.map((alts, i) => {
    const g = groupTsq[i]!;
    const arms: Prisma.Sql[] = tsArms(g);
    const word = alts[0]!;
    if (trigramApplies(word)) {
      const threshold = trigramThreshold(word);
      for (const n of names) {
        const col = Prisma.sql`${r}.${alias(n)}`;
        arms.push(Prisma.sql`(${word} <% ${col} AND word_similarity(${word}, ${col}) >= ${threshold}::real)`);
      }
    }
    return Prisma.sql`(${Prisma.join(arms, " OR ")})`;
  });
  const perWord = Prisma.sql`(${Prisma.join(groups, " AND ")})`;
  if (parsed.groups.length < 2 || !trigramApplies(parsed)) return perWord;
  // Multi-word: the whole query may also match a name at the strict 0.6 (the original ADR-006 rule), which keeps a
  // transposed word anchored by an exact one ("bravo brnad" vs "Bravo Brand": whole 0.600, "brnad" 0.333), but only
  // when every word is still loosely present in that name (TRIGRAM_PHRASE_WORD_FLOOR): "<token> hessian" vs
  // "<token> Cotton Polo" scores 0.680 as a whole with "hessian" at 0.000, so it does not match.
  const whole = names.map((n) => {
    const col = Prisma.sql`${r}.${alias(n)}`;
    const everyWord = parsed.groups.map((alts, i) => {
      const arms = tsArms(groupTsq[i]!);
      arms.push(Prisma.sql`word_similarity(${alts[0]!}, ${col}) >= ${TRIGRAM_PHRASE_WORD_FLOOR}::real`);
      return Prisma.sql`(${Prisma.join(arms, " OR ")})`;
    });
    return Prisma.sql`(${parsed.q} <% ${col} AND word_similarity(${parsed.q}, ${col}) >= ${TRIGRAM_PHRASE_THRESHOLD}::real AND ${Prisma.join(everyWord, " AND ")})`;
  });
  return Prisma.sql`(${perWord} OR ${Prisma.join(whole, " OR ")})`;
}

/** ADR-006 §6 / BR-DISC-20 verification-level boost: the score is multiplied by 1 + this factor (unverified 0). */
export const VERIFICATION_BOOST = { unverified: 0, verified: 0.05, verified_exporter: 0.07, audited: 0.1 } as const;
/** ADR-006 §6 / BR-DISC-20 freshness boost: the score is multiplied by 1 + 0.1·e^(−age_days/90). */
export const FRESHNESS_WEIGHT = 0.1;
export const FRESHNESS_DAYS = 90;

/** What `rankSql` multiplies the text score by when FF_SEARCH_RANKING_BOOSTS is on (BR-DISC-20, approved D-31). */
export interface RankBoost {
  /** Alias of the supplier row whose `verification_level` sets the level factor. */
  supplier: string;
  /** Alias and column of the listing's publish time (`p.published_at`) for the freshness factor; omitted = none. */
  publishedAt?: { row: string; column: string };
  /** Reference time for age_days (the injectable clock, server/clock.ts). */
  now: Date;
}

/**
 * The ADR-006 §6 boost factor, exactly:
 * (1 + 0.05 Verified / 0.07 Verified Exporter / 0.10 Audited) × (1 + 0.1·e^(−age_days/90)).
 * A listing with no publish time gets no freshness boost; a publish time after `now` counts as age 0.
 */
export function boostSql(boost: RankBoost): Prisma.Sql {
  const s = alias(boost.supplier);
  const level = Prisma.sql`(1 + CASE ${s}.verification_level::text
      WHEN 'verified' THEN ${VERIFICATION_BOOST.verified}::float8
      WHEN 'verified_exporter' THEN ${VERIFICATION_BOOST.verified_exporter}::float8
      WHEN 'audited' THEN ${VERIFICATION_BOOST.audited}::float8
      ELSE 0::float8 END)`;
  if (!boost.publishedAt) return level;
  const pub = Prisma.sql`${alias(boost.publishedAt.row)}.${alias(boost.publishedAt.column)}`;
  const ageDays = Prisma.sql`GREATEST(EXTRACT(EPOCH FROM (${boost.now}::timestamptz - ${pub}))::float8 / 86400.0, 0)`;
  const fresh = Prisma.sql`(1 + ${FRESHNESS_WEIGHT}::float8 * COALESCE(exp(-(${ageDays}) / ${FRESHNESS_DAYS}::float8), 0))`;
  return Prisma.sql`(${level} * ${fresh})`;
}

/** Pure mirror of `boostSql` for unit tests and docs (same constants, same clamping). */
export function boostFactor(level: keyof typeof VERIFICATION_BOOST, publishedAt: Date | null, now: Date): number {
  const lvl = 1 + VERIFICATION_BOOST[level];
  if (!publishedAt) return lvl;
  const ageDays = Math.max((now.getTime() - publishedAt.getTime()) / 86_400_000, 0);
  return lvl * (1 + FRESHNESS_WEIGHT * Math.exp(-ageDays / FRESHNESS_DAYS));
}

/**
 * ADR-006 §6 relevance: ts_rank_cd with weights {D,C,B,A} = {0.1,0.2,0.4,1.0} and normalisation 32 (0-1)
 * plus 0.3 × the best word similarity of q against the name columns. With `boost` (FF_SEARCH_RANKING_BOOSTS on,
 * BR-DISC-20 approved D-31) that text score is multiplied by `boostSql`; without it relevance is text-only.
 */
export function rankSql(
  parsed: ParsedQuery,
  row: string,
  vector: string,
  names: readonly string[],
  tsq = "sq.tsq",
  boost?: RankBoost,
): Prisma.Sql {
  const r = alias(row);
  const t = Prisma.raw(tsq.replace(/[^a-z_.]/g, ""));
  const sims = names.map((n) => Prisma.sql`COALESCE(word_similarity(${parsed.q}, ${r}.${alias(n)}), 0)`);
  const best = sims.length === 1 ? sims[0]! : Prisma.sql`GREATEST(${Prisma.join(sims, ", ")})`;
  const text = Prisma.sql`(ts_rank_cd('{0.1,0.2,0.4,1.0}', ${r}.${alias(vector)}, ${t}, 32) + 0.3 * ${best})`;
  return boost ? Prisma.sql`(${text} * ${boostSql(boost)})` : text;
}

/** The `rankSql` boost for the current flag state: undefined (text-only) while FF_SEARCH_RANKING_BOOSTS is off. */
export function rankBoost(
  flags: { FF_SEARCH_RANKING_BOOSTS: boolean },
  supplier: string,
  publishedAt: RankBoost["publishedAt"],
  at: Date,
): RankBoost | undefined {
  return flags.FF_SEARCH_RANKING_BOOSTS ? { supplier, publishedAt, now: at } : undefined;
}
