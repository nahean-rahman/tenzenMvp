import { LayoutDashboard } from "lucide-react";
import Link from "@/components/link";
import { Button, EmptyState } from "@tenzen/ui";

/**
 * Dashboard landing for a workspace whose dashboard is not built yet. No figures are shown until the real data
 * exists (no fake data); plain "coming soon" copy and exactly one next step (spec 10 empty state, UX WF-110).
 */
export function DashboardPlaceholder({
  title,
  greeting,
  action,
}: {
  title: string;
  greeting: string;
  /** The single next step. Only routes that exist today. */
  action: { href: string; label: string };
}) {
  return (
    <div className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6">
      <div>
        <h1 className="t-h1 text-ink">{title}</h1>
        <p className="t-body-lg mt-1 text-ink-muted">{greeting}</p>
      </div>
      <EmptyState
        icon={<LayoutDashboard size={24} />}
        title="Your dashboard is coming soon"
        description="Your figures and to-dos will appear here once this part of Tenzen is live."
        action={
          <Button asChild variant="primary">
            <Link href={action.href} data-testid="placeholder-action">
              {action.label}
            </Link>
          </Button>
        }
      />
    </div>
  );
}
