// Search query parsing and synonym expansion (ADR-006 §3-§5, BR-GEN-17). Pure functions plus a 60 s in-process cache
// of the enabled `search_synonyms` rows. The cache changes matching only, never visibility (ADR-007 §1).
//
// - `q` is trimmed, lower-cased, cut to 100 characters and 8 tokens. User text never reaches `to_tsquery` syntax:
//   each alternative becomes `phraseto_tsquery('english', $alt)` (a bound parameter); the only `to_tsquery` input is
//   the suggest prefix token, restricted to [a-z0-9].
// - Synonyms: a token or n-gram (up to 3 words, longest match first) `t` expands one hop, symmetrically, to
//   {t} ∪ row(t).synonyms ∪ {r.term | t ∈ r.synonyms}, at most 6 alternatives per group.
import type { DbOrTx } from "@tenzen/db";
import { nowMs } from "../../clock";
import { db } from "../../db";

export const MAX_QUERY_CHARS = 100;
export const MAX_QUERY_TOKENS = 8;
export const MAX_ALTERNATIVES = 6;
export const MAX_NGRAM = 3;
/** Queries shorter than this skip the trigram arm (ADR-006 §5). */
export const TRIGRAM_MIN_CHARS = 3;
/** Queries of at least this many characters use the relaxed word-similarity threshold (ADR-006 §5, search/sql.ts). */
export const TRIGRAM_RELAXED_MIN_CHARS = 4;
const SYNONYM_TTL_MS = 60_000;

export interface SynonymRow {
  term: string;
  synonyms: readonly string[];
}

/** term → its alternatives (one hop, symmetric), built from the enabled rows. */
export type SynonymIndex = ReadonlyMap<string, readonly string[]>;

export interface ParsedQuery {
  /** The normalised query (trimmed, lower-cased, ≤ 100 chars, ≤ 8 tokens), echoed as `query.q`. */
  q: string;
  tokens: string[];
  /** AND-ed groups of OR-ed alternatives (the first alternative is the user's own text). */
  groups: string[][];
  /** Expansions used (BR-GEN-17), e.g. ["jute"] for q = hessian. */
  synonymsApplied: string[];
  /** The last token when it is [a-z0-9] only (suggest prefix match), else null. */
  prefix: string | null;
}

const collapse = (s: string) => s.replace(/\s+/g, " ").trim();

/** Lower-case, trim, strip leading/trailing punctuation from each token, cap length and token count. */
export function normaliseQuery(raw: string): { q: string; tokens: string[] } {
  const lowered = collapse(raw.toLowerCase()).slice(0, MAX_QUERY_CHARS);
  const tokens = lowered
    .split(" ")
    .map((t) => t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
    .filter((t) => t.length > 0)
    .slice(0, MAX_QUERY_TOKENS);
  return { q: tokens.join(" "), tokens };
}

/** Builds the one-hop symmetric index from synonym rows (terms and synonyms normalised the same way as queries). */
export function buildSynonymIndex(rows: readonly SynonymRow[]): SynonymIndex {
  const idx = new Map<string, string[]>();
  const add = (from: string, to: string) => {
    if (!from || !to || from === to) return;
    const list = idx.get(from) ?? [];
    if (!list.includes(to)) list.push(to);
    idx.set(from, list);
  };
  for (const r of rows) {
    const term = normaliseQuery(r.term).q;
    for (const raw of r.synonyms) {
      const syn = normaliseQuery(raw).q;
      add(term, syn);
      add(syn, term);
    }
  }
  return idx;
}

/** Splits tokens into groups (longest synonym n-gram first) and expands each group. */
export function parseQuery(raw: string, synonyms: SynonymIndex): ParsedQuery {
  const { q, tokens } = normaliseQuery(raw);
  const groups: string[][] = [];
  const applied: string[] = [];
  for (let i = 0; i < tokens.length; ) {
    let matched = false;
    for (let n = Math.min(MAX_NGRAM, tokens.length - i); n >= 1; n--) {
      const gram = tokens.slice(i, i + n).join(" ");
      const alts = synonyms.get(gram);
      if (alts && alts.length) {
        const group = [gram, ...alts.filter((a) => a !== gram)].slice(0, MAX_ALTERNATIVES);
        groups.push(group);
        for (const a of group.slice(1)) if (!applied.includes(a)) applied.push(a);
        i += n;
        matched = true;
        break;
      }
    }
    if (!matched) {
      groups.push([tokens[i]!]);
      i += 1;
    }
  }
  const last = tokens[tokens.length - 1] ?? "";
  return { q, tokens, groups, synonymsApplied: applied, prefix: /^[a-z0-9]+$/.test(last) ? last : null };
}

// ---- synonym cache ----------------------------------------------------------------------------------------------

let cache: { at: number; index: SynonymIndex } | undefined;

export async function loadSynonyms(client: DbOrTx = db()): Promise<SynonymIndex> {
  if (client === db() && cache && nowMs() - cache.at < SYNONYM_TTL_MS) return cache.index;
  const rows = await client.searchSynonym.findMany({ where: { enabled: true }, select: { term: true, synonyms: true } });
  const index = buildSynonymIndex(rows);
  if (client === db()) cache = { at: nowMs(), index };
  return index;
}

/** Drops the cache (tests, and after the synonym list changes). */
export function resetSynonymCache(): void {
  cache = undefined;
}

/** Every term and synonym in the index (suggest `terms` completions). */
export function synonymVocabulary(index: SynonymIndex): string[] {
  const all = new Set<string>();
  for (const [k, v] of index) {
    all.add(k);
    for (const s of v) all.add(s);
  }
  return [...all];
}
