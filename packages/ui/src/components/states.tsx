import { Ban, FileSearch, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../cn";
import { Button } from "./button";

/** Heading level for a state's title. Use 1 when the state replaces the whole page content (A11Y-10). */
export type StateHeadingLevel = 1 | 2 | 3 | 4;

function StateShell({
  icon,
  title,
  children,
  actions,
  className,
  role,
  headingLevel = 2,
}: {
  icon: ReactNode;
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
  className?: string;
  role?: "alert" | "status";
  headingLevel?: StateHeadingLevel | undefined;
}) {
  const Heading = `h${headingLevel}` as "h1" | "h2" | "h3" | "h4";
  return (
    <div
      role={role}
      className={cn(
        "flex flex-col items-center gap-3 rounded-lg border border-line bg-surface px-6 py-12 text-center",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className="flex size-12 items-center justify-center rounded-lg bg-slate-teal-100 text-ink"
      >
        {icon}
      </span>
      <Heading className="t-h3 text-ink">{title}</Heading>
      {children ? <div className="t-body max-w-md text-ink-muted">{children}</div> : null}
      {actions ? <div className="mt-2 flex flex-wrap justify-center gap-2">{actions}</div> : null}
    </div>
  );
}

/** Empty: icon + one line + ONE next-step CTA (spec 10). Use `filtered` when filters returned nothing. */
export function EmptyState({
  title,
  description,
  action,
  icon,
  className,
  headingLevel,
}: {
  title: string;
  description?: ReactNode;
  /** Exactly one call to action. */
  action?: ReactNode;
  icon?: ReactNode;
  className?: string;
  /** Default 2. Use 1 when the empty state is the page's main content. */
  headingLevel?: StateHeadingLevel;
}) {
  return (
    <StateShell
      icon={icon ?? <FileSearch size={24} />}
      title={title}
      actions={action}
      className={className}
      headingLevel={headingLevel}
    >
      {description}
    </StateShell>
  );
}

/** Error: plain message that never blames the user, Retry, and a support link with the error reference (spec 10). */
export function ErrorState({
  title = "Something went wrong",
  message,
  errorRef,
  onRetry,
  supportHref,
  className,
  headingLevel,
}: {
  title?: string;
  message: ReactNode;
  /** e.g. ERR-7F21, shown so support can find the failure. */
  errorRef?: string;
  onRetry?: () => void;
  supportHref?: string;
  className?: string;
  /** Default 2. Use 1 when the error replaces the whole page (e.g. a route error boundary). */
  headingLevel?: StateHeadingLevel;
}) {
  return (
    <StateShell
      role="alert"
      icon={<TriangleAlert size={24} />}
      title={title}
      className={className}
      headingLevel={headingLevel}
      actions={
        <>
          {onRetry ? (
            <Button variant="primary" onClick={onRetry}>
              Try Again
            </Button>
          ) : null}
          {supportHref ? (
            <Button asChild variant="outline">
              <a href={supportHref}>Contact Support</a>
            </Button>
          ) : null}
        </>
      }
    >
      <p>{message}</p>
      {errorRef ? (
        <p className="t-small mt-2">
          Reference <span className="t-mono-id text-ink">{errorRef}</span>
        </p>
      ) : null}
    </StateShell>
  );
}

/** Permission denied: names the thing, says who can help, offers a safe exit (spec 10). */
export function PermissionDenied({
  resource,
  hint = "Ask your account owner or an admin for access.",
  exit,
  className,
  headingLevel,
}: {
  resource: string;
  hint?: ReactNode;
  /** Safe exit, e.g. a link back to the dashboard. */
  exit?: { href: string; label: string };
  className?: string;
  /** Default 2. Use 1 when the denial replaces the whole page or console (A11Y-10). */
  headingLevel?: StateHeadingLevel;
}) {
  return (
    <StateShell
      role="alert"
      icon={<Ban size={24} />}
      title="You don't have access"
      className={className}
      headingLevel={headingLevel}
      actions={
        exit ? (
          <Button asChild variant="outline">
            <a href={exit.href}>{exit.label}</a>
          </Button>
        ) : null
      }
    >
      <p>You don&apos;t have access to {resource}.</p>
      <p>{hint}</p>
    </StateShell>
  );
}
