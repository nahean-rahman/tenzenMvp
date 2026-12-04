"use client";
// Shared building blocks for the M1 admin console screens: data loading with spec 10 states, page header, the
// reason dialog used by every destructive or audited action, and display labels.
import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { formatDate, roleLabel } from "@tenzen/shared";
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  ErrorState,
  FormField,
  InlineAlert,
  Input,
  LoadingRegion,
  PermissionDenied,
  Skeleton,
  SkeletonTable,
  Textarea,
  type BadgeTone,
} from "@tenzen/ui";
import { withNextParam } from "@/lib/safe-next";
import {
  describeFailure,
  fieldErrors,
  isSessionExpired,
  type ApiFailure,
  type ApiResult,
  type UserStatus,
} from "./api";

export type Resource<T> =
  | { state: "loading" }
  | { state: "ready"; data: T }
  | { state: "error"; failure: ApiFailure };

/**
 * Loads one API resource whenever `deps` change; `reload` refetches (Try Again, conflict reload). `quiet` keeps the
 * current data on screen while refetching (after a successful action).
 */
export function useResource<T>(load: () => Promise<ApiResult<T>>, deps: readonly unknown[] = []) {
  const key = JSON.stringify(deps);
  const [entry, setEntry] = useState<{ key: string; res: Resource<T> } | null>(null);
  const loader = useRef(load);
  const seq = useRef(0);
  useEffect(() => {
    loader.current = load;
  });
  const settle = useCallback((k: string, r: ApiResult<T>) => {
    setEntry({ key: k, res: r.ok ? { state: "ready", data: r.data } : { state: "error", failure: r } });
  }, []);
  useEffect(() => {
    const n = ++seq.current;
    void loader.current().then((r) => {
      if (n === seq.current) settle(key, r);
    });
  }, [key, settle]);
  const reload = useCallback(
    async (opts: { quiet?: boolean } = {}) => {
      const n = ++seq.current;
      if (!opts.quiet) setEntry({ key, res: { state: "loading" } });
      const r = await loader.current();
      if (n === seq.current) settle(key, r);
      return r;
    },
    [key, settle],
  );
  const set = useCallback((data: T) => setEntry({ key, res: { state: "ready", data } }), [key]);
  const res: Resource<T> = entry && entry.key === key ? entry.res : { state: "loading" };
  return { res, reload, set };
}

/** Page title row (WF-059 et al.): h1, one-line purpose, actions on the right (wrap under on phones). */
export function PageHeader({
  title,
  subtitle,
  actions,
  breadcrumb,
  meta,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  breadcrumb?: ReactNode;
  /** Status badges beside the title, outside the h1 so the heading names only the record (M5 UX-6). */
  meta?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      {breadcrumb}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          {meta ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h1 className="t-h1 text-ink break-words">{title}</h1>
              {meta}
            </div>
          ) : (
            <h1 className="t-h1 text-ink break-words">{title}</h1>
          )}
          {subtitle ? <p className="t-body-lg mt-1 text-ink-muted">{subtitle}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </div>
  );
}

/** Skeleton for a list page (WF-128). */
export function ListSkeleton({ label, columns = 6 }: { label: string; columns?: number }) {
  return (
    <LoadingRegion label={label} className="flex flex-col gap-4">
      <div data-testid="page-loading" className="flex flex-col gap-4">
        <Skeleton className="h-12 w-full" />
        <SkeletonTable rows={6} columns={columns} />
      </div>
    </LoadingRegion>
  );
}

/** Skeleton for a detail page. */
export function DetailSkeleton({ label }: { label: string }) {
  return (
    <LoadingRegion label={label} className="flex flex-col gap-6">
      <div data-testid="page-loading" className="flex flex-col gap-6">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-8 w-72 max-w-full" />
          <Skeleton className="h-4 w-96 max-w-full" />
        </div>
        <div className="grid gap-6 @3xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <Skeleton className="h-72 w-full" />
          <Skeleton className="h-72 w-full" />
        </div>
      </div>
    </LoadingRegion>
  );
}

/** Spec 10 session-expired state for the staff console. */
export function SessionExpired({ next }: { next: string }) {
  return (
    <div data-testid="session-expired">
      <InlineAlert
        tone="warning"
        title="Your session has ended"
        action={
          <Button asChild variant="primary" size="sm">
            <Link href={withNextParam("/admin/sign-in", next, { reason: "timeout" })}>
              Sign In Again
            </Link>
          </Button>
        }
      >
        Staff sessions end after 30 minutes without activity. Sign in again to continue; changes you
        haven&apos;t saved on this page will be lost.
      </InlineAlert>
    </div>
  );
}

/**
 * The failure state for a page or panel load: session expired → sign in again; 403 → permission denied; 404 → not
 * found; anything else → error with the reference and Try Again (spec 10).
 */
export function LoadFailure({
  failure,
  onRetry,
  resource,
  next,
  headingLevel = 2,
  notFoundExit,
}: {
  failure: ApiFailure;
  onRetry: () => void;
  /** Lower case, e.g. "the user directory". */
  resource: string;
  next: string;
  headingLevel?: 1 | 2;
  /** UX-11 (T4-43): on a record page, a 404 offers a way back to the list instead of Try Again (spec 10). */
  notFoundExit?: { href: string; label: string };
}) {
  if (isSessionExpired(failure)) return <SessionExpired next={next} />;
  if (failure.status === 403) {
    return (
      <div data-testid="permission-denied">
        <PermissionDenied
          headingLevel={headingLevel}
          resource={resource}
          hint="Your staff role doesn't include it. Ask a Super Admin if you need access."
          exit={{ href: "/admin", label: "Go to Admin Console" }}
        />
      </div>
    );
  }
  if (failure.status === 404 && notFoundExit) {
    return (
      <div data-testid="not-found">
        <EmptyState
          headingLevel={headingLevel}
          title="We couldn't find this record"
          description="It may have been removed, or the link is out of date."
          action={
            <Button asChild variant="secondary">
              <Link href={notFoundExit.href} data-testid="not-found-exit">
                {notFoundExit.label}
              </Link>
            </Button>
          }
        />
      </div>
    );
  }
  if (failure.status === 404) {
    return (
      <div data-testid="not-found">
        <ErrorState
          headingLevel={headingLevel}
          title="We couldn't find this record"
          message="It may have been removed, or the link is out of date."
          onRetry={onRetry}
        />
      </div>
    );
  }
  return (
    <div data-testid="load-error">
      <ErrorState
        headingLevel={headingLevel}
        title={`We couldn't load ${resource}`}
        message={describeFailure(failure, "load")}
        {...(failure.requestId ? { errorRef: failure.requestId } : {})}
        onRetry={onRetry}
        supportHref="/help"
      />
    </div>
  );
}

/** Server-rendered permission-denied page body (guards return `ok: false`). */
export function DeniedPage({ resource, hint }: { resource: string; hint?: string }) {
  return (
    <div className="mx-auto max-w-(--layout-content-max)" data-testid="page-permission-denied">
      <PermissionDenied
        headingLevel={1}
        resource={resource}
        hint={hint ?? "Your staff role does not include this area. Ask a Super Admin if you need access."}
        exit={{ href: "/admin", label: "Go to Admin Console" }}
      />
    </div>
  );
}

/** A feature that is switched off by its flag (D-10 / proposed rules). */
export function FeatureOff({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div data-testid="feature-off">
      <InlineAlert tone="info" title={title}>
        {children}
      </InlineAlert>
    </div>
  );
}

// ---- Reason dialog -------------------------------------------------------------------------------------------------

export interface ReasonDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Names the object: "Suspend Emma Schneider?" */
  title: string;
  description: ReactNode;
  confirmLabel: string;
  tone?: "default" | "danger";
  /** Label of the reason field. Default "Reason". */
  reasonLabel?: string;
  reasonHint?: string;
  /** Destructive actions: the user types this (e.g. the account email) before the action enables. */
  requireTyped?: string;
  /** Extra controls above the reason (e.g. checkboxes). */
  children?: ReactNode;
  /** Return null on success (dialog closes) or the failure to show it inline. */
  onConfirm: (reason: string) => Promise<ApiFailure | null>;
  testId?: string;
}

const REASON_MIN = 3;
const REASON_MAX = 1000;

/** Confirm + required reason (spec 06: every staff decision records why). Shows server errors inline. */
export function ReasonDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  tone = "default",
  reasonLabel = "Reason",
  reasonHint = "Recorded in the audit log.",
  requireTyped,
  children,
  onConfirm,
  testId = "reason-dialog",
}: ReasonDialogProps) {
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const formId = useId();

  const close = () => {
    setReason("");
    setTyped("");
    setError(null);
    setFormError(null);
    setBusy(false);
    onOpenChange(false);
  };

  const submit = async () => {
    const trimmed = reason.trim();
    if (trimmed.length < REASON_MIN) {
      setError(`Enter a reason of at least ${REASON_MIN} characters.`);
      reasonRef.current?.focus();
      return;
    }
    if (requireTyped && typed.trim() !== requireTyped) {
      setFormError(`Type ${requireTyped} to confirm.`);
      return;
    }
    setBusy(true);
    setError(null);
    setFormError(null);
    const f = await onConfirm(trimmed);
    setBusy(false);
    if (!f) {
      close();
      return;
    }
    const fields = fieldErrors(f);
    if (fields.reason) {
      setError(fields.reason);
      reasonRef.current?.focus();
    } else setFormError(describeFailure(f));
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (busy) return;
        if (o) onOpenChange(true);
        else close();
      }}
      title={title}
      description={description}
      size="sm"
      alert
      initialFocus={() => reasonRef.current}
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            variant={tone === "danger" ? "danger" : "primary"}
            loading={busy}
            data-testid={`${testId}-confirm`}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        data-testid={testId}
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {children}
        <FormField label={reasonLabel} required hint={reasonHint} error={error}>
          <Textarea
            ref={reasonRef}
            value={reason}
            maxLength={REASON_MAX}
            rows={3}
            onChange={(e) => setReason(e.target.value)}
            data-testid={`${testId}-reason`}
          />
        </FormField>
        {requireTyped ? (
          <FormField label={`Type ${requireTyped} to confirm`} required>
            <Input
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              data-testid={`${testId}-typed`}
            />
          </FormField>
        ) : null}
        {formError ? (
          <p role="alert" className="t-body text-error-strong" data-testid={`${testId}-error`}>
            {formError}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}

// ---- Labels ----------------------------------------------------------------------------------------------------------

export const USER_STATUS: Record<UserStatus, { label: string; tone: BadgeTone }> = {
  active: { label: "Active", tone: "success" },
  pending_email: { label: "Email Unverified", tone: "warning" },
  suspended: { label: "Suspended", tone: "error" },
  deactivated: { label: "Deactivated", tone: "neutral" },
};

export function UserStatusBadge({ status }: { status: UserStatus }) {
  const s = USER_STATUS[status] ?? { label: status, tone: "neutral" as const };
  return (
    <Badge tone={s.tone} dot>
      {s.label}
    </Badge>
  );
}

export const TYPE_LABEL = { buyer: "Buyer", supplier: "Supplier", staff: "Staff" } as const;

export const rolesText = (roles: readonly string[]) =>
  roles.length ? roles.map(roleLabel).join(", ") : "—";

export const SUPPLIER_STATUS: Record<string, { label: string; tone: BadgeTone }> = {
  active: { label: "Active", tone: "success" },
  pending: { label: "Pending Review", tone: "warning" },
  suspended: { label: "Suspended", tone: "error" },
};

export function SupplierStatusBadge({ status }: { status: string }) {
  const s = SUPPLIER_STATUS[status] ?? {
    label: status.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()),
    tone: "neutral" as const,
  };
  return (
    <Badge tone={s.tone} dot>
      {s.label}
    </Badge>
  );
}

export const SEVERITY: Record<string, { label: string; tone: BadgeTone }> = {
  high: { label: "High", tone: "error" },
  medium: { label: "Medium", tone: "warning" },
  low: { label: "Low", tone: "neutral" },
};

/** Date in the product format `24 Nov 2026` ("Never" when missing). */
export function shortDate(iso: string | null): string {
  if (!iso) return "Never";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : formatDate(d);
}

/** Age in hours → "6h" / "3d". */
export function ageText(hours: number): string {
  if (hours < 1) return "<1h";
  if (hours < 48) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}
