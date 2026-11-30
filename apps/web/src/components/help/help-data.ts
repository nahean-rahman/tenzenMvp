import { randomUUID } from "node:crypto";
import { ApiError } from "@/server/http/errors";
import { getHelpArticle, listHelpArticles } from "@/server/services/help";
import { listMyTickets } from "@/server/services/tickets";
import type { SessionContext } from "@/server/session";

// In-process reads of HELP-01 / HELP-02 / RTKT-01 for the server-rendered help pages (same services and the same
// published-only rule as the /api/v1 routes; the pages are crawlable without client JavaScript, ADR-007).

export type Loaded<T> = { ok: true; data: T } | { ok: false; notFound: boolean; ref: string };

async function attempt<T>(fn: () => Promise<T>): Promise<Loaded<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return { ok: false, notFound: true, ref: "" };
    const ref = `ERR-${randomUUID().slice(0, 8).toUpperCase()}`;
    console.error(`[help] ${ref}`, e);
    return { ok: false, notFound: false, ref };
  }
}

export type HelpArticlePage = Awaited<ReturnType<typeof listHelpArticles>>;
export type HelpArticleDetail = Awaited<ReturnType<typeof getHelpArticle>>;

export const loadArticles = (q: {
  q?: string;
  category?: string;
  tag?: string;
  cursor?: string;
  limit: number;
}) => attempt(() => listHelpArticles(q));
export const loadArticle = (slug: string) => attempt(() => getHelpArticle(slug));
export const loadRecentTickets = (ctx: SessionContext) =>
  attempt(() => listMyTickets(ctx, { workspace: "buyer", limit: 3 }));
