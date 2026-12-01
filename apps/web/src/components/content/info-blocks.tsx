import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Badge, Card, InlineAlert } from "@tenzen/ui";
import { DRAFT_LABEL } from "./legal-docs";

/**
 * Building blocks of the public content pages (WF-129 About, WF-130 Contact, and the spec 03 §A info pages
 * `/how-it-works`, `/trade-assurance`, `/sell`). The copy is DRAFT on staging (D-19, B-35); contact facts are labelled
 * placeholders until the founder confirms them (D-18, B-03; BR-DISC-07 rejected the wireframe's phone, email,
 * address, DBID number, founding year and office map).
 */

export const contentLink =
  "rounded-sm text-brand-orange-ink underline underline-offset-2 hover:text-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent";

/** D-18 label for contact facts awaiting the founder's confirmation (not the D-19 legal DRAFT label). */
export const PLACEHOLDER_LABEL = "Placeholder – pending confirmation";

export function PlaceholderBadge() {
  return (
    <Badge tone="neutral" data-testid="placeholder-label">
      {PLACEHOLDER_LABEL}
    </Badge>
  );
}

export function DraftBadge() {
  return (
    <Badge tone="warning" data-testid="draft-label">
      {DRAFT_LABEL}
    </Badge>
  );
}

/** The page-level DRAFT notice under the hero. */
export function DraftNotice({ children }: { children: ReactNode }) {
  return (
    <div data-testid="draft-notice">
      <InlineAlert tone="warning" title="This page is a draft">
        {children}
      </InlineAlert>
    </div>
  );
}

/** Dark hero band in the wireframes' style (WF-129 "Our Story", WF-130 "Get in Touch"); holds the page h1. */
export function ContentHero({
  eyebrow,
  title,
  children,
  testId,
}: {
  eyebrow: string;
  title: string;
  children?: ReactNode;
  testId?: string;
}) {
  return (
    <section
      aria-labelledby="content-hero-title"
      className="flex flex-col items-start gap-3 rounded-xl bg-night-deep px-4 py-8 text-on-night md:px-10 md:py-12"
      data-testid={testId}
    >
      <span className="t-small inline-flex rounded-pill bg-night-active px-3 py-1 font-semibold text-on-night">
        {eyebrow}
      </span>
      <h1
        id="content-hero-title"
        className="t-display max-w-3xl text-on-night [overflow-wrap:anywhere]"
      >
        {title}
      </h1>
      {children ? (
        <div className="t-body-lg flex max-w-3xl flex-col gap-2 text-on-night">{children}</div>
      ) : null}
    </section>
  );
}

/** A contact fact that is not confirmed yet (D-18 / B-03): the label, then "Pending confirmation". */
export function PendingFact({ label, icon: Icon }: { label: string; icon?: LucideIcon }) {
  return (
    <div className="flex min-w-0 items-start gap-3" data-testid="pending-fact">
      {Icon ? (
        <span
          aria-hidden="true"
          className="inline-flex size-10 shrink-0 items-center justify-center rounded-md bg-slate-teal-100 text-slate-teal-700"
        >
          <Icon size={20} />
        </span>
      ) : null}
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="t-label-caps text-ink-muted">{label}</span>
        <span className="t-body-strong text-ink">Pending confirmation</span>
      </div>
    </div>
  );
}

/** Numbered step card (How Tenzen works). The number tile is decoration, not an action, so it is not orange-filled. */
export function StepCard({
  n,
  title,
  children,
}: {
  n: number;
  title?: string;
  children: ReactNode;
}) {
  return (
    <Card className="flex h-full flex-col gap-3">
      <span
        aria-hidden="true"
        className="t-h3 inline-flex size-10 items-center justify-center rounded-md bg-orange-tint-100 text-brand-orange-ink"
      >
        {n}
      </span>
      {title ? (
        <h3 className="t-body-strong text-ink">
          <span className="sr-only">Step {n}: </span>
          {title}
        </h3>
      ) : null}
      <p className="t-body text-ink">
        {title ? null : <span className="sr-only">Step {n}: </span>}
        {children}
      </p>
    </Card>
  );
}

/** Icon + text card (What makes us different, trust features). */
export function FeatureCard({
  icon: Icon,
  title,
  children,
}: {
  icon: LucideIcon;
  title?: string;
  children: ReactNode;
}) {
  return (
    <Card className="flex h-full flex-col gap-3">
      <span
        aria-hidden="true"
        className="inline-flex size-10 items-center justify-center rounded-md bg-slate-teal-100 text-slate-teal-700"
      >
        <Icon size={20} />
      </span>
      {title ? <h3 className="t-body-strong text-ink">{title}</h3> : null}
      <p className="t-body text-ink">{children}</p>
    </Card>
  );
}

/** Page wrapper shared by the content pages. */
export function ContentPage({ children, testId }: { children: ReactNode; testId: string }) {
  return (
    <article
      className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-8 px-4 py-6 md:px-8 md:py-10"
      data-testid={testId}
    >
      {children}
    </article>
  );
}
