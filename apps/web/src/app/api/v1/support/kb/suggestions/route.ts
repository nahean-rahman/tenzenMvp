// KB-07 suggested published articles for a ticket in the caller's scope (WF-079 KB panel).
import { supportSuggestKbArticlesQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { suggestKbArticles } from "@/server/services/support/kb";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, query }) => ({ body: await suggestKbArticles(session, query) }), {
  auth: "staff",
  permission: "support.kb.view",
  query: supportSuggestKbArticlesQuerySchema,
  rateLimit: "read",
});
