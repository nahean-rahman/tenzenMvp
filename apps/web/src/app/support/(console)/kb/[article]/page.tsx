import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SupportDenied } from "@/components/support/common";
import { supportPageAccess } from "@/components/support/access";
import { KbArticleScreen } from "@/components/support/kb-screens";

export const metadata: Metadata = { title: "Knowledge Base Article | Support Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * WF-083 KB Editor `/support/kb/:article` (KB-02, KB-04…06, KB-08…11). Editing needs `support.kb.manage` with
 * FF_KB_EDITOR; other staff with `support.kb.view` read the article.
 */
export default async function SupportKbArticlePage({ params }: { params: Promise<{ article: string }> }) {
  const access = await supportPageAccess("support.kb.view", ["support.kb.manage"] as const, ["FF_KB_EDITOR"] as const);
  if (!access.ok) return access.layout ? null : <SupportDenied resource="the knowledge base" />;
  const { article } = await params;
  if (!UUID_RE.test(article)) notFound();
  return (
    <KbArticleScreen articleId={article} canEdit={access.caps["support.kb.manage"]} editorOn={access.flags.FF_KB_EDITOR} />
  );
}
