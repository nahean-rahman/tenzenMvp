// Pure helpers of the KB editor (WF-083; unit-tested in kb-form.test.ts). Limits follow KbArticleCreate / Update:
// at most 20 unique tags of up to 40 characters.

/** "a, b ,c" → ["a", "b", "c"]; empty entries dropped, duplicates (case-insensitive) dropped. */
export function parseTags(text: string): { tags: string[]; error: string | null } {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const raw of text.split(",")) {
    const t = raw.trim();
    if (!t) continue;
    const k = t.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    tags.push(t);
  }
  if (tags.length > 20) return { tags, error: "Use 20 tags or fewer." };
  if (tags.some((t) => t.length > 40)) return { tags, error: "Keep each tag to 40 characters or fewer." };
  return { tags, error: null };
}

export const tagsText = (tags: readonly string[]) => tags.join(", ");
