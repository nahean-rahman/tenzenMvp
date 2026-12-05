// Literal substring search (M6 T6-07, KNOWN_ISSUES M5 "Unescaped % / _ in search"). PostgreSQL LIKE / ILIKE treat
// `%` and `_` as wildcards and `\` as the escape character, and Prisma 7 passes `contains` / `startsWith` /
// `endsWith` terms to ILIKE / LIKE without escaping them (checked against the test database). Every user-supplied
// search term goes through these helpers, so `%`, `_` and `\` in `q` match themselves.

/** Escapes `\`, `%` and `_` for a LIKE / ILIKE pattern with the default escape character `\`. */
export const escapeLike = (text: string): string => text.replace(/[\\%_]/g, (c) => `\\${c}`);

/** `%term%` with the term taken literally, for raw-SQL `ILIKE`. */
export const likePattern = (text: string): string => `%${escapeLike(text)}%`;

/** Prisma case-insensitive substring filter with the term taken literally. */
export const containsText = (text: string) => ({ contains: escapeLike(text), mode: "insensitive" as const });

/** Prisma prefix filter with the term taken literally (case-sensitive, like Prisma's default). */
export const startsWithText = (text: string) => ({ startsWith: escapeLike(text) });
