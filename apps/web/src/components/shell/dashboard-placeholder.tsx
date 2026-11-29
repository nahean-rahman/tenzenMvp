import { LayoutDashboard } from "lucide-react";
import Link from "next/link";
import { Button, EmptyState } from "@tenzen/ui";

/**
 * Dashboard landing for a workspace whose dashboard is built in a later milestone. No figures are shown until the
 * real data exists (no fake data); one next-step action (spec 10 empty state).
 */
export function DashboardPlaceholder({
  title,
  milestone,
  greeting,
  action,
}: {
  title: string;
  milestone: string;
  greeting: string;
  /** Optional single next step (only to routes that exist today). */
  action?: { href: string; label: string };
}) {
  return (
    <div className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6">
      <div>
        <h1 className="t-h1 text-ink">{title}</h1>
        <p className="t-body-lg mt-1 text-ink-muted">{greeting}</p>
      </div>
      <EmptyState
        icon={<LayoutDashboard size={24} />}
        title={`Dashboard arrives in ${milestone}`}
        description="Your figures and to-dos will appear here once this part of Tenzen is live."
        action={
          action ? (
            <Button asChild variant="primary">
              <Link href={action.href}>{action.label}</Link>
            </Button>
          ) : undefined
        }
      />
    </div>
  );
}
