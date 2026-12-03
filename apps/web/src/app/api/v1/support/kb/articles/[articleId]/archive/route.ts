// KB-06 archive (draft / published → archived); FF_KB_EDITOR (D-10), Super Admin and Support.
import { flagGate } from "@/server/http/flag-gate";
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { archiveKbArticle } from "@/server/services/support/kb";

export const dynamic = "force-dynamic";

export const POST = flagGate(
  "FF_KB_EDITOR",
  route(async ({ session, params, ip, userAgent }) => ({ body: await archiveKbArticle(session, uuidParam(params.articleId, "Article"), { ip, userAgent }) }), {
    auth: "staff",
    permission: "support.kb.manage",
    rateLimit: "write",
  }),
);
