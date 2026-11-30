// SQL fragments for the FTS + trigram search (ADR-006 §3, §5, §6). Every user value is a bound parameter
// (`Prisma.sql`), never concatenated; aliases are fixed identifiers checked against a pattern.
import { Prisma } from "@tenzen/db";
import { TRIGRAM_MIN_CHARS, type ParsedQuery } from "./query";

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
 * Text match on one row: `<vector> @@ tsq` OR pg_trgm word similarity of q against each name column (`q <% name`,
 * default threshold 0.6, GIN-indexed). `tsq` is the alias of a column holding the tsquery (CTE `sq`).
 */
export function textMatchSql(parsed: ParsedQuery, row: string, vector: string, names: readonly string[], tsq = "sq.tsq"): Prisma.Sql {
  const r = alias(row);
  const t = Prisma.raw(tsq.replace(/[^a-z_.]/g, ""));
  const arms: Prisma.Sql[] = [Prisma.sql`${r}.${alias(vector)} @@ ${t}`];
  if (trigramApplies(parsed)) for (const n of names) arms.push(Prisma.sql`${parsed.q} <% ${r}.${alias(n)}`);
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
