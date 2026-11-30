// HELP-01 / HELP-02 (WF-030 `/help`, `/help/:article`): published, non-deleted KbArticle rows only; drafts and archived
// articles never appear (404 by slug). Public resource, no audit. Bodies go out through the shared rich-text
// allow-list; the article text is seeded DRAFT content (D-19).
import { Prisma } from "@tenzen/db";
import { richTextPlain, sanitizeRichText } from "@tenzen/shared";
import { db } from "../db";
import { notFound } from "../http/errors";
import { timed } from "./catalog/timed";
import { offsetCursor, readOffset } from "./paging";

const PUBLISHED = { status: "published", deletedAt: null, publishedAt: { not: null } } as const satisfies Prisma.KbArticleWhereInput;
const EXCERPT_MAX = 240;

type ArticleRow = Prisma.KbArticleGetPayload<object>;

function excerptOf(body: string): string {
  const plain = richTextPlain(body).replace(/\s+/g, " ").trim();
  return plain.length <= EXCERPT_MAX ? plain : `${plain.slice(0, EXCERPT_MAX - 1).trimEnd()}…`;
}

const refDto = (a: Pick<ArticleRow, "publicId" | "slug" | "title">) => ({ id: a.publicId, slug: a.slug, title: a.title });

function summaryDto(a: ArticleRow) {
  return {
    ...refDto(a),
    category: a.category,
    tags: a.tags,
    excerpt: excerptOf(a.body),
    publishedAt: (a.publishedAt ?? a.createdAt).toISOString(),
    updatedAt: a.updatedAt.toISOString(),
  };
}

/** Escapes LIKE wildcards so `q` is matched literally. */
const likeEscape = (q: string) => q.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * `q` matches title and body case-insensitively; the title is also matched trigram-tolerantly (pg_trgm
 * word_similarity), so a small typo still finds the article.
 */
async function idsMatching(q: string): Promise<string[]> {
  const like = `%${likeEscape(q)}%`;
  // Security review M2 L-1: a public, unauthenticated scan of article bodies runs under the 2 s statement timeout.
  const rows = await timed<{ id: string }[]>(Prisma.sql`
    SELECT id FROM kb_articles
    WHERE status = 'published' AND deleted_at IS NULL AND published_at IS NOT NULL
      AND (title ILIKE ${like} OR body ILIKE ${like} OR word_similarity(${q}, title) >= 0.5)`);
  return rows.map((r) => r.id);
}

export async function listHelpArticles(q: { q?: string; category?: string; tag?: string; cursor?: string; limit: number }) {
  const offset = readOffset(q.cursor);
  const where: Prisma.KbArticleWhereInput = {
    ...PUBLISHED,
    ...(q.category ? { category: { equals: q.category, mode: "insensitive" } } : {}),
    ...(q.tag ? { tags: { has: q.tag } } : {}),
  };
  if (q.q) where.id = { in: await idsMatching(q.q) };
  const [rows, groups] = await Promise.all([
    db().kbArticle.findMany({
      where,
      orderBy: [{ publishedAt: "desc" }, { id: "desc" }],
      skip: offset,
      take: q.limit + 1,
    }),
    db().kbArticle.groupBy({ by: ["category"], where: PUBLISHED, _count: { _all: true }, orderBy: { category: "asc" } }),
  ]);
  return {
    items: rows.slice(0, q.limit).map(summaryDto),
    nextCursor: rows.length > q.limit ? offsetCursor(offset + q.limit) : null,
    categories: groups.map((g) => ({ name: g.category, articleCount: g._count._all })),
  };
}

/** Whether HELP-02 serves this slug (published, not deleted): the same filter as getHelpArticle, one indexed read. */
export async function isHelpArticlePublished(slug: string): Promise<boolean> {
  return (await db().kbArticle.findFirst({ where: { slug, ...PUBLISHED }, select: { id: true } })) !== null;
}

export async function getHelpArticle(slug: string) {
  const a = await db().kbArticle.findFirst({ where: { slug, ...PUBLISHED } });
  if (!a) throw notFound("Article");
  const related = await db().kbArticle.findMany({
    where: { ...PUBLISHED, category: a.category, id: { not: a.id } },
    orderBy: [{ publishedAt: "desc" }, { id: "desc" }],
    take: 5,
    select: { publicId: true, slug: true, title: true },
  });
  return { ...summaryDto(a), body: sanitizeRichText(a.body), related: related.map(refDto) };
}
