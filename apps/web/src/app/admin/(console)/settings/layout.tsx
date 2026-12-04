import type { ReactNode } from "react";
import { SettingsFrame } from "@/components/admin/settings/settings-frame";
import { visibleSections } from "@/components/admin/settings/sections";
import { getCurrentUser } from "@/server/guards";

/**
 * `/admin/settings/*` layout (03 §E, 06 §14; M5 scope §9 D12): the section list for the caller's keys beside the open
 * section. Never redirects or denies: the console layout guards the workspace and every section page guards itself.
 */
export default async function AdminSettingsLayout({ children }: { children: ReactNode }) {
  const ctx = await getCurrentUser();
  const sections =
    ctx && ctx.isStaff && ctx.twoFactorSatisfied
      ? visibleSections(ctx.principal).map(({ id, href, label }) => ({ id, href, label }))
      : [];
  return <SettingsFrame sections={sections}>{children}</SettingsFrame>;
}
