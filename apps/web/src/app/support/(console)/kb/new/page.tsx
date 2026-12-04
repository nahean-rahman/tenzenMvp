import type { Metadata } from "next";
import { SupportDenied } from "@/components/support/common";
import { supportPageAccess } from "@/components/support/access";
import { KbArticleScreen } from "@/components/support/kb-screens";

export const metadata: Metadata = { title: "New Article | Support Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

/** WF-083 `/support/kb/new` (KB-03): `support.kb.manage` with FF_KB_EDITOR (D-10); the API checks both again. */
export default async function SupportKbNewPage() {
  const access = await supportPageAccess("support.kb.manage", [] as const, ["FF_KB_EDITOR"] as const);
  if (!access.ok)
    return access.layout ? null : (
      <SupportDenied
        resource="the article editor"
        hint="Writing knowledge base articles needs the Support or Super Admin role."
        exit={{ href: "/support/kb", label: "Back to the Knowledge Base" }}
      />
    );
  return <KbArticleScreen articleId={null} canEdit editorOn={access.flags.FF_KB_EDITOR} />;
}
