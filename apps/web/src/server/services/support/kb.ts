// Knowledge base (KB-01…07; WF-082 list / article for all staff, `support.kb.view`; WF-083 editor KB-03…06 behind
// FF_KB_EDITOR, `support.kb.manage`, D-10) and canned responses (KB-08 read for all staff; KB-09…11 behind
// FF_KB_EDITOR). Article bodies are stored through the shared rich-text allow-list (as HELP-02 renders them); the help
// center (HELP-01/02) shows published, non-deleted articles only. `kb_articles` and `canned_responses` have no version
// column: last write wins (contract KB-04 / KB-10). KB- public ids are returned; display waits for B-33.
import { Prisma } from "@tenzen/db";
import {
  can,
  sanitizeRichText,
  type CannedResponse,
  type CannedResponseCreateInput,
  type CannedResponseUpdateInput,
  type KbArticle,
  type KbArticleCreateInput,
  type KbArticleSummary,
  type KbArticleUpdateInput,
} from "@tenzen/shared";
import { actorOf, audit, type RequestMeta } from "../../audit";
import { now } from "../../clock";
import { db } from "../../db";
import { conflict, forbidden, notFound } from "../../http/errors";
import { assertWriteAllowed } from "../../http/write-gate";
import type { SessionContext } from "../../session";
import { offsetCursor, readOffset } from "../paging";
import { ticketCategoryOf } from "../tickets";
import { readableTicket } from "./common";

const articleInclude = { author: { select: { id: true, name: true } } } as const;
type ArticleRow = Prisma.KbArticleGetPayload<{ include: typeof articleInclude }>;

const likeEscape = (q: string) => q.replace(/[\\%_]/g, (c) => `\\${c}`);

function summaryDto(a: ArticleRow): KbArticleSummary {
  return {
    id: a.id,
    publicId: /^KB-[0-9]{4,8}$/.test(a.publicId) ? a.publicId : null,
    slug: a.slug,
    title: a.title,
    category: a.category,
    tags: a.tags,
    status: a.status,
    author: a.author ? { id: a.author.id, name: a.author.name, kind: "staff" } : null,
    publishedAt: a.publishedAt?.toISOString() ?? null,
    helpfulYes: a.helpfulYes,
    helpfulNo: a.helpfulNo,
    updatedAt: a.updatedAt.toISOString(),
  };
}

function articleDto(a: ArticleRow): KbArticle {
  return { ...summaryDto(a), body: a.body, helpCenterPath: a.status === "published" ? `/help/${a.slug}` : null };
}

/** Article ids whose title, tags or body match `q` (case-insensitive, literal). */
async function idsMatching(q: string, published = false): Promise<string[]> {
  const like = `%${likeEscape(q)}%`;
  const rows = await db().$queryRaw<{ id: string }[]>`
    SELECT id::text AS id FROM kb_articles
     WHERE deleted_at IS NULL ${published ? Prisma.sql`AND status = 'published'` : Prisma.empty}
       AND (title ILIKE ${like} OR body ILIKE ${like} OR EXISTS (SELECT 1 FROM unnest(tags) t WHERE t ILIKE ${like}))`;
  return rows.map((r) => r.id);
}

// ---- KB-01 / KB-02 --------------------------------------------------------------------------------------------------

export async function listKbArticles(q: { status?: ("draft" | "published" | "archived")[]; category?: string; q?: string; cursor?: string; limit: number }) {
  const offset = readOffset(q.cursor);
  const where: Prisma.KbArticleWhereInput = {
    deletedAt: null,
    ...(q.status?.length ? { status: { in: q.status } } : {}),
    ...(q.category ? { category: { equals: q.category, mode: "insensitive" } } : {}),
  };
  if (q.q) where.id = { in: await idsMatching(q.q) };
  const rows = await db().kbArticle.findMany({ where, include: articleInclude, orderBy: [{ updatedAt: "desc" }, { id: "desc" }], skip: offset, take: q.limit + 1 });
  return { items: rows.slice(0, q.limit).map(summaryDto), nextCursor: rows.length > q.limit ? offsetCursor(offset + q.limit) : null };
}

async function findArticle(id: string): Promise<ArticleRow> {
  const a = await db().kbArticle.findFirst({ where: { id, deletedAt: null }, include: articleInclude });
  if (!a) throw notFound("Article");
  return a;
}

export async function getKbArticle(id: string): Promise<KbArticle> {
  return articleDto(await findArticle(id));
}

// ---- KB-03…06 -------------------------------------------------------------------------------------------------------

const slugify = (title: string) =>
  title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100)
    .replace(/-+$/g, "") || "article";

const isSlugClash = (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
const slugTaken = () => conflict("already_exists", "Another article already uses this URL slug.");

const articleSnapshot = (a: ArticleRow) => ({ title: a.title, slug: a.slug, category: a.category, tags: a.tags, status: a.status, bodyLength: a.body.length });

export async function createKbArticle(ctx: SessionContext, input: KbArticleCreateInput, meta: RequestMeta): Promise<KbArticle> {
  assertWriteAllowed(ctx);
  const slug = input.slug ?? slugify(input.title);
  try {
    return await db().$transaction(async (tx) => {
      if (await tx.kbArticle.findUnique({ where: { slug }, select: { id: true } })) throw slugTaken();
      const a = await tx.kbArticle.create({
        data: { title: input.title, slug, body: sanitizeRichText(input.body), category: input.category, tags: input.tags ?? [], status: "draft", authorId: ctx.user.id },
        include: articleInclude,
      });
      await audit(tx, { actor: actorOf(ctx), action: "kb_article.created", entityType: "KbArticle", entityId: a.id, entityPublicId: a.publicId, after: articleSnapshot(a), meta });
      return articleDto(a);
    });
  } catch (err) {
    if (isSlugClash(err)) throw slugTaken();
    throw err;
  }
}

async function lockArticle(tx: Prisma.TransactionClient, id: string): Promise<ArticleRow> {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM kb_articles WHERE id = ${id}::uuid AND deleted_at IS NULL FOR UPDATE`;
  if (!rows.length) throw notFound("Article");
  return tx.kbArticle.findUniqueOrThrow({ where: { id }, include: articleInclude });
}

export async function updateKbArticle(ctx: SessionContext, id: string, input: KbArticleUpdateInput, meta: RequestMeta): Promise<KbArticle> {
  assertWriteAllowed(ctx);
  try {
    return await db().$transaction(async (tx) => {
      const before = await lockArticle(tx, id);
      if (before.status === "archived")
        throw conflict("invalid_state_transition", "An archived article can't be edited. Publish it again first.", { currentStatus: "archived", attemptedAction: "update" });
      if (input.slug && input.slug !== before.slug && (await tx.kbArticle.findUnique({ where: { slug: input.slug }, select: { id: true } }))) throw slugTaken();
      const a = await tx.kbArticle.update({
        where: { id },
        data: {
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.slug !== undefined ? { slug: input.slug } : {}),
          ...(input.body !== undefined ? { body: sanitizeRichText(input.body) } : {}),
          ...(input.category !== undefined ? { category: input.category } : {}),
          ...(input.tags !== undefined ? { tags: input.tags } : {}),
        },
        include: articleInclude,
      });
      await audit(tx, { actor: actorOf(ctx), action: "kb_article.updated", entityType: "KbArticle", entityId: a.id, entityPublicId: a.publicId, before: articleSnapshot(before), after: articleSnapshot(a), meta });
      return articleDto(a);
    });
  } catch (err) {
    if (isSlugClash(err)) throw slugTaken();
    throw err;
  }
}

async function moveArticle(ctx: SessionContext, id: string, to: "published" | "archived", meta: RequestMeta): Promise<KbArticle> {
  assertWriteAllowed(ctx);
  return db().$transaction(async (tx) => {
    const before = await lockArticle(tx, id);
    if (before.status === to)
      throw conflict("invalid_state_transition", `This article is already ${to}.`, { currentStatus: before.status, attemptedAction: to === "published" ? "publish" : "archive" });
    const at = now();
    const { count } = await tx.kbArticle.updateMany({
      where: { id, status: before.status },
      data: { status: to, ...(to === "published" && !before.publishedAt ? { publishedAt: at } : {}) },
    });
    if (count !== 1) throw conflict("concurrent_update", "Someone else is changing this. Try again.");
    const a = await tx.kbArticle.findUniqueOrThrow({ where: { id }, include: articleInclude });
    await audit(tx, {
      actor: actorOf(ctx),
      action: to === "published" ? "kb_article.published" : "kb_article.archived",
      entityType: "KbArticle",
      entityId: a.id,
      entityPublicId: a.publicId,
      before: { status: before.status },
      after: { status: to, publishedAt: a.publishedAt?.toISOString() ?? null },
      meta,
    });
    return articleDto(a);
  });
}

export const publishKbArticle = (ctx: SessionContext, id: string, meta: RequestMeta) => moveArticle(ctx, id, "published", meta);
export const archiveKbArticle = (ctx: SessionContext, id: string, meta: RequestMeta) => moveArticle(ctx, id, "archived", meta);

// ---- KB-07 ----------------------------------------------------------------------------------------------------------

/** TicketCategory → help center category (seed HELP_CATEGORIES, WF-030). Categories without a section match by text only. */
export const KB_CATEGORY_FOR_TICKET: Partial<Record<string, string>> = {
  verification: "Verification & Trust",
  inquiry_rfq: "RFQs & Quotations",
  quotation: "RFQs & Quotations",
  order: "Orders & order requests",
  payment_settlement: "Orders & order requests",
  dispute_related: "Orders & order requests",
  shipment: "Shipping & Delivery",
};

const SUGGESTIONS = 5;

export async function suggestKbArticles(ctx: SessionContext, q: { ticketId: string; q?: string }) {
  const tk = await readableTicket(db(), ctx, q.ticketId);
  const kbCategory = KB_CATEGORY_FOR_TICKET[ticketCategoryOf(tk.category)];
  const published = { deletedAt: null, status: "published" as const };
  const out: ArticleRow[] = [];
  if (kbCategory && !q.q) {
    out.push(
      ...(await db().kbArticle.findMany({
        where: { ...published, category: { equals: kbCategory, mode: "insensitive" } },
        include: articleInclude,
        orderBy: [{ helpfulYes: "desc" }, { updatedAt: "desc" }, { id: "desc" }],
        take: SUGGESTIONS,
      })),
    );
  }
  if (out.length < SUGGESTIONS) {
    const words = (q.q ?? tk.subject).split(/\s+/).filter((w) => w.length >= 4).slice(0, 6);
    const terms = q.q ? [q.q] : words;
    const ids = new Set<string>();
    for (const term of terms) for (const id of await idsMatching(term, true)) ids.add(id);
    for (const o of out) ids.delete(o.id);
    if (ids.size) {
      out.push(
        ...(await db().kbArticle.findMany({
          where: { ...published, id: { in: [...ids] } },
          include: articleInclude,
          orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
          take: SUGGESTIONS - out.length,
        })),
      );
    }
  }
  return { items: out.slice(0, SUGGESTIONS).map(summaryDto) };
}

// ---- KB-08…11 canned responses --------------------------------------------------------------------------------------

const cannedInclude = { author: { select: { id: true, name: true } } } as const;
type CannedRow = Prisma.CannedResponseGetPayload<{ include: typeof cannedInclude }>;

function cannedDto(c: CannedRow): CannedResponse {
  return {
    id: c.id,
    title: c.title,
    body: c.body,
    category: c.category ? (ticketCategoryOf(c.category) as CannedResponse["category"]) : null,
    status: c.status,
    author: c.author ? { id: c.author.id, name: c.author.name, kind: "staff" } : null,
    updatedAt: c.updatedAt.toISOString(),
  };
}

const cannedSnapshot = (c: CannedRow) => ({ title: c.title, category: c.category, status: c.status, bodyLength: c.body.length });

export async function listCannedResponses(ctx: SessionContext, q: { status?: ("draft" | "published" | "archived")[]; category?: string; q?: string }) {
  const statuses = q.status?.length ? q.status : ["published" as const];
  if (statuses.some((s) => s !== "published") && !can(ctx.principal, "support.kb.manage")) throw forbidden("missing_permission");
  const rows = await db().cannedResponse.findMany({
    where: {
      deletedAt: null,
      status: { in: statuses },
      ...(q.category ? { category: q.category } : {}),
      ...(q.q ? { OR: [{ title: { contains: q.q, mode: "insensitive" } }, { body: { contains: q.q, mode: "insensitive" } }] } : {}),
    },
    include: cannedInclude,
    orderBy: [{ title: "asc" }, { id: "asc" }],
    take: 500,
  });
  return { items: rows.map(cannedDto) };
}

export async function createCannedResponse(ctx: SessionContext, input: CannedResponseCreateInput, meta: RequestMeta): Promise<CannedResponse> {
  assertWriteAllowed(ctx);
  return db().$transaction(async (tx) => {
    const c = await tx.cannedResponse.create({
      data: { title: input.title, body: input.body, category: input.category ?? null, status: input.status ?? "draft", authorId: ctx.user.id },
      include: cannedInclude,
    });
    await audit(tx, { actor: actorOf(ctx), action: "canned_response.created", entityType: "CannedResponse", entityId: c.id, after: cannedSnapshot(c), meta });
    return cannedDto(c);
  });
}

async function lockCanned(tx: Prisma.TransactionClient, id: string): Promise<CannedRow> {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM canned_responses WHERE id = ${id}::uuid AND deleted_at IS NULL FOR UPDATE`;
  if (!rows.length) throw notFound("Canned response");
  return tx.cannedResponse.findUniqueOrThrow({ where: { id }, include: cannedInclude });
}

export async function updateCannedResponse(ctx: SessionContext, id: string, input: CannedResponseUpdateInput, meta: RequestMeta): Promise<CannedResponse> {
  assertWriteAllowed(ctx);
  return db().$transaction(async (tx) => {
    const before = await lockCanned(tx, id);
    const c = await tx.cannedResponse.update({
      where: { id },
      data: {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.body !== undefined ? { body: input.body } : {}),
        ...(input.category !== undefined ? { category: input.category } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
      },
      include: cannedInclude,
    });
    await audit(tx, { actor: actorOf(ctx), action: "canned_response.updated", entityType: "CannedResponse", entityId: c.id, before: cannedSnapshot(before), after: cannedSnapshot(c), meta });
    return cannedDto(c);
  });
}

export async function deleteCannedResponse(ctx: SessionContext, id: string, meta: RequestMeta): Promise<void> {
  assertWriteAllowed(ctx);
  await db().$transaction(async (tx) => {
    const before = await lockCanned(tx, id);
    await tx.cannedResponse.update({ where: { id }, data: { deletedAt: now() } });
    await audit(tx, { actor: actorOf(ctx), action: "canned_response.deleted", entityType: "CannedResponse", entityId: id, before: cannedSnapshot(before), meta });
  });
}
