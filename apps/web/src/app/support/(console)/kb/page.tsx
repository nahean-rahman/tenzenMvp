import type { Metadata } from "next";
import { SupportDenied } from "@/components/support/common";
import { param, supportPageAccess } from "@/components/support/access";
import { KbListScreen } from "@/components/support/kb-screens";

export const metadata: Metadata = { title: "Knowledge Base | Support Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-082 Knowledge Base `/support/kb` (KB-01; every staff role with `support.kb.view`). "New Article", "Edit" and the
 * Suggested Replies tab (`?tab=replies`) need `support.kb.manage` with FF_KB_EDITOR (WF-083, D-10).
 */
export default async function SupportKbPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await supportPageAccess("support.kb.view", ["support.kb.manage"] as const, ["FF_KB_EDITOR"] as const);
  if (!access.ok) return access.layout ? null : <SupportDenied resource="the knowledge base" />;
  const tab = param((await searchParams).tab) === "replies" ? "replies" : "articles";
  return (
    <KbListScreen canEdit={access.caps["support.kb.manage"]} editorOn={access.flags.FF_KB_EDITOR} initialTab={tab} />
  );
}
