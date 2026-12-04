import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { DeniedPage, PageHeader } from "@/components/admin/common/ui";
import { visibleSections } from "@/components/admin/settings/sections";
import { requireWorkspace } from "@/server/guards";

export const metadata: Metadata = { title: "Settings | Admin Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * `/admin/settings` index (03 §E, 06 §14; F-ADM-33; M5 scope §9 D12): the settings sections the caller's staff role
 * opens. A role without any settings key gets the permission-denied state (Support, Moderator, Disputes).
 */
export default async function AdminSettingsIndex() {
  const r = await requireWorkspace("admin");
  if (!r.ok) return null;
  const sections = visibleSections(r.ctx.principal);
  if (sections.length === 0) {
    return (
      <DeniedPage
        resource="Settings"
        hint="Your staff role does not include any settings section. Ask a Super Admin if you need access."
      />
    );
  }
  return (
    <div className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6" data-testid="settings-index">
      <PageHeader title="Settings" subtitle="Platform configuration. Every change is audit-logged; fixed business rules are shown read-only." />
      <ul className="m-0 grid list-none gap-4 p-0 md:grid-cols-2 xl:grid-cols-3" aria-label="Settings sections">
        {sections.map((s) => (
          <li key={s.id}>
            <Link
              href={s.href}
              data-testid={`settings-card-${s.id}`}
              className="flex h-full flex-col gap-2 rounded-lg border border-line bg-surface-raised p-4 text-ink no-underline shadow-card hover:border-ink-subtle focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent md:p-6"
            >
              <span className="t-h4 inline-flex items-center justify-between gap-2">
                {s.label}
                <ArrowRight aria-hidden="true" size={16} className="shrink-0 text-ink-muted" />
              </span>
              <span className="t-body text-ink-muted">{s.description}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
