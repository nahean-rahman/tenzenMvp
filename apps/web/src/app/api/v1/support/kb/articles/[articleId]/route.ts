// KB-02 article (any status, all staff) and KB-04 edit (FF_KB_EDITOR; archived → 409; slug clash → 409).
import { kbArticleUpdateSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { getKbArticle, updateKbArticle } from "@/server/services/support/kb";

export const dynamic = "force-dynamic";

export const GET = route(async ({ params }) => ({ body: await getKbArticle(uuidParam(params.articleId, "Article")) }), {
  auth: "staff",
  permission: "support.kb.view",
  rateLimit: "read",
});

export const PATCH = flagGate(
  "FF_KB_EDITOR",
  route(
    async ({ session, params, body, ip, userAgent }) => ({ body: await updateKbArticle(session, uuidParam(params.articleId, "Article"), body, { ip, userAgent }) }),
    { auth: "staff", permission: "support.kb.manage", body: kbArticleUpdateSchema, rateLimit: "write" },
  ),
);
