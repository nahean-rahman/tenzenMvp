/**
 * The shape of a /legal/:doc text (SEO-17, D-19). The texts describe the system as built (Model A: Tenzen records
 * payment status, it does not take, hold or move money). They stay behind the "DRAFT – not approved" banner until the
 * founder sets LEGAL_TEXT_APPROVED=true. Everything the founder must supply is a bracketed placeholder from
 * LEGAL_PLACEHOLDERS, so nothing about the company is invented.
 *
 * Inline markup in a paragraph or list item: `[label](/path)` or `[label](#section-id)` renders a link. Any other
 * `[...]` is a placeholder and is shown as written.
 */

/** A paragraph, a bulleted list, or a list of term/definition rows (cookie tables, data categories). */
export type LegalBlock =
  string | { list: readonly string[] } | { rows: readonly { term: string; detail: string }[] };

export interface LegalSection {
  /** Anchor id, unique in the document. */
  id: string;
  heading: string;
  blocks: readonly LegalBlock[];
}

export interface LegalText {
  /** One or two plain sentences shown under the title. */
  summary: string;
  sections: readonly LegalSection[];
}

/** The effective date every text shows until the founder approves it. */
export const LEGAL_EFFECTIVE_DATE = "[to be set on approval]";

/**
 * Every placeholder the texts may contain. The founder replaces each one on approval; legal-texts.test.ts fails on
 * any other bracketed token, so a placeholder cannot slip in unlisted.
 */
export const LEGAL_PLACEHOLDERS = [
  "[to be set on approval]",
  "[Company legal name]",
  "[registered address]",
  "[registration number]",
  "[governing law / venue]",
  "[contact e-mail]",
  "[DPO/representative if any]",
  "[liability cap amount]",
  "[notice period]",
  "[retention period]",
  "[hosting region]",
] as const;
