// HELP-01: published help articles (search, category, tag) and the category counts (WF-030 /help). Public.
import { helpArticlesQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { listHelpArticles } from "@/server/services/help";

export const dynamic = "force-dynamic";

export const GET = route(async ({ query }) => ({ body: await listHelpArticles(query) }), {
  auth: "public",
  query: helpArticlesQuerySchema,
  rateLimit: "public-read",
});
