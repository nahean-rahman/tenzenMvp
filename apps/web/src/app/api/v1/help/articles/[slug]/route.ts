// HELP-02: one published help article by slug (WF-030 /help/:article). Public; anything unpublished is 404.
import { helpArticleParamsSchema } from "@tenzen/shared";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { getHelpArticle } from "@/server/services/help";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ params }) => {
    const p = helpArticleParamsSchema.safeParse(params);
    if (!p.success) throw notFound("Article");
    return { body: await getHelpArticle(p.data.slug) };
  },
  { auth: "public", rateLimit: "public-read" },
);
