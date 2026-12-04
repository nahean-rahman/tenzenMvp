// KB-01 knowledge base list (all staff) and KB-03 create a draft (FF_KB_EDITOR, D-10; Super Admin, Support).
import { kbArticleCreateSchema, supportListKbArticlesQuerySchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { createKbArticle, listKbArticles } from "@/server/services/support/kb";

export const dynamic = "force-dynamic";

export const GET = route(async ({ query }) => ({ body: await listKbArticles(query) }), {
  auth: "staff",
  permission: "support.kb.view",
  query: supportListKbArticlesQuerySchema,
  rateLimit: "read",
});

export const POST = flagGate(
  "FF_KB_EDITOR",
  route(async ({ session, body, ip, userAgent }) => ({ status: 201, body: await createKbArticle(session, body, { ip, userAgent }) }), {
    auth: "staff",
    permission: "support.kb.manage",
    body: kbArticleCreateSchema,
    rateLimit: "write",
    operationId: "supportCreateKbArticle",
    idempotency: "optional",
  }),
);
