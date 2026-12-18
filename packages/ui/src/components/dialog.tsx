"use client";
import * as D from "@radix-ui/react-dialog";
import { useReturnFocus, type FocusFallback } from "../lib/use-return-focus";
import { guardBrowserBack } from "../lib/back-guard";
import { X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "../cn";
import { Button, IconButton } from "./button";
import { Input } from "./inputs";
import { FormField } from "./field";

const sizes = { sm: "md:max-w-[480px]", md: "md:max-w-[640px]", lg: "md:max-w-[880px]" } as const;

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  /** sm 480 / md 640 / lg 880 (spec 02). Full-screen sheet below 768px (spec 10). */
  size?: keyof typeof sizes;
  /**
   * Below 768px: `full` (default) is a full-screen sheet for forms and long content; `auto` is a bottom sheet
   * that is only as tall as its content (max 85dvh: the visible height, so an iOS Safari toolbar never hides its top), used for short confirmations (WF-118).
   */
  mobileSheet?: "full" | "auto";
  children?: ReactNode;
  footer?: ReactNode;
  /** Set role="alertdialog" for confirmations; outside click and Esc still close unless `dismissible` is false. */
  alert?: boolean;
  dismissible?: boolean;
  /** Called on open: return the element to focus first (default: the first focusable). */
  initialFocus?: () => HTMLElement | null;
  /**
   * Where focus goes on close when the element that opened the overlay is gone (or the action removes it shortly
   * after), e.g. the next row's action. Default: the page h1 (A11Y-1).
   */
  fallbackFocus?: FocusFallback;
  className?: string;
}

/** Modal dialog: focus trap, Esc closes, focus returns to the trigger, labelled by its title. */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  size = "md",
  mobileSheet = "full",
  children,
  footer,
  alert,
  dismissible = true,
  initialFocus,
  fallbackFocus,
  className,
}: DialogProps) {
  const returnFocus = useReturnFocus(open, fallbackFocus);
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="tz-overlay fixed inset-0 z-[80] bg-ink/50" />
        <D.Content
          {...(alert ? { role: "alertdialog" } : {})}
          {...(description ? {} : { "aria-describedby": undefined })}
          onCloseAutoFocus={returnFocus}
          onOpenAutoFocus={(e) => {
            const el = initialFocus?.();
            if (el) {
              e.preventDefault();
              el.focus();
            }
          }}
          onPointerDownOutside={(e) => !dismissible && e.preventDefault()}
          onEscapeKeyDown={(e) => !dismissible && e.preventDefault()}
          className={cn(
            "tz-modal fixed z-[90] flex flex-col bg-surface-raised shadow-raised outline-none",
            // mobile: full-screen sheet or auto-height bottom sheet; >= md: centred card
            mobileSheet === "full"
              ? "inset-0"
              : "inset-x-0 bottom-0 max-h-[85dvh] rounded-t-lg border-t border-line pb-[env(safe-area-inset-bottom)]",
            "md:inset-auto md:top-1/2 md:bottom-auto md:pb-0 md:left-1/2 md:max-h-[85vh] md:w-[calc(100%-32px)] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-lg md:border md:border-line",
            sizes[size],
            className,
          )}
        >
          <div className="flex items-start justify-between gap-4 border-b border-line px-4 py-4 md:px-6">
            <div className="min-w-0">
              <D.Title className="t-h3 text-ink">{title}</D.Title>
              {description ? (
                <D.Description className="t-body mt-1 text-ink-muted">{description}</D.Description>
              ) : null}
            </div>
            <D.Close asChild>
              <IconButton label="Close dialog" tooltip={false} icon={<X size={20} />} size="sm" />
            </D.Close>
          </div>
          {children ? (
            <div className="flex-1 overflow-y-auto px-4 py-4 md:px-6">{children}</div>
          ) : mobileSheet === "full" ? (
            <div className="flex-1 md:hidden" />
          ) : null}
          {footer ? (
            <div className="flex flex-col-reverse gap-2 border-t border-line px-4 py-4 md:flex-row md:justify-end md:px-6">
              {footer}
            </div>
          ) : null}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

/* ------------------------------------------------------------ ConfirmDialog */
export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Names the object: "Reject order ORD-24031?" */
  title: string;
  /** The consequence: "The buyer will be notified. This can't be undone." */
  description: ReactNode;
  /** Verb-first label for the action: "Reject Order", never "OK" or "Yes". */
  confirmLabel: string;
  cancelLabel?: string;
  /** `danger` styles the action as destructive and focuses Cancel first. */
  tone?: "default" | "danger";
  /** Irreversible actions can require typing this text (e.g. the record id) before the button enables. */
  requireTyped?: string;
  onConfirm: () => void | Promise<void>;
  /** See `DialogProps.fallbackFocus`. */
  fallbackFocus?: FocusFallback;
}

/** WF-118 universal confirm pattern: one dialog for delete, cancel and accept. Keeps open and shows the error if onConfirm throws. */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel = "Cancel",
  tone = "default",
  requireTyped,
  onConfirm,
  fallbackFocus,
}: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const cancelRef = useRef<HTMLButtonElement>(null);
  const typedRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) {
      setTyped("");
      setError(null);
      setBusy(false);
    }
  }, [open]);

  const matches = !requireTyped || typed === requireTyped;
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
      onOpenChange(false);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title={title}
      description={description}
      size="sm"
      mobileSheet="auto"
      alert
      {...(fallbackFocus ? { fallbackFocus } : {})}
      initialFocus={() =>
        requireTyped ? typedRef.current : tone === "danger" ? cancelRef.current : null
      }
      footer={
        <>
          <Button
            ref={cancelRef}
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={busy}
          >
            {cancelLabel}
          </Button>
          <Button
            variant={tone === "danger" ? "danger" : "primary"}
            loading={busy}
            {...(!matches ? { disabledReason: `Type ${requireTyped} to enable this action.` } : {})}
            onClick={run}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {requireTyped || error ? (
        <div className="flex flex-col gap-3">
          {requireTyped ? (
            <FormField label={`Type ${requireTyped} to confirm`}>
              <Input
                ref={typedRef}
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                autoComplete="off"
                spellCheck={false}
              />
            </FormField>
          ) : null}
          {error ? (
            <p role="alert" className="t-body text-error-strong">
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
    </Dialog>
  );
}

/* ----------------------------------------------------- UnsavedChangesDialog */
export interface UnsavedChangesDialogProps {
  open: boolean;
  /** Form name for the message: you changed 3 fields on "Create RFQ". */
  formName?: string;
  changedCount?: number;
  onKeepEditing: () => void;
  onDiscard: () => void;
  /** When provided, shows the "Save as Draft" action (the primary one). */
  onSaveDraft?: () => void | Promise<void>;
}

/** WF-119: Discard / Save as Draft / Keep Editing. Focus starts on the safe option (Keep Editing). */
export function UnsavedChangesDialog({
  open,
  formName,
  changedCount,
  onKeepEditing,
  onDiscard,
  onSaveDraft,
}: UnsavedChangesDialogProps) {
  const keepRef = useRef<HTMLButtonElement>(null);
  const [saving, setSaving] = useState(false);
  const what =
    changedCount && formName
      ? `You changed ${changedCount} ${changedCount === 1 ? "field" : "fields"} on “${formName}”.`
      : formName
        ? `You have unsaved changes on “${formName}”.`
        : "You have unsaved changes.";
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onKeepEditing()}
      title="Discard unsaved changes?"
      description={`${what} If you leave now, these changes will be lost.`}
      size="sm"
      mobileSheet="auto"
      alert
      initialFocus={() => keepRef.current}
      footer={
        <>
          <Button variant="ghost" className="text-error-strong" onClick={onDiscard}>
            Discard Changes
          </Button>
          <Button
            ref={keepRef}
            variant={onSaveDraft ? "outline" : "primary"}
            onClick={onKeepEditing}
          >
            Keep Editing
          </Button>
          {onSaveDraft ? (
            <Button
              variant="primary"
              loading={saving}
              onClick={async () => {
                setSaving(true);
                try {
                  await onSaveDraft();
                } finally {
                  setSaving(false);
                }
              }}
            >
              Save as Draft
            </Button>
          ) : null}
        </>
      }
    />
  );
}

/* ------------------------------------------------- useUnsavedChangesGuard */
/**
 * Guards a dirty form against accidental exit:
 *  - browser close/reload/back-to-another-site: native beforeunload prompt;
 *  - browser Back/Forward between in-app pages (popstate): the entry is restored and the dialog opens;
 *    Discard Changes completes the traversal (lib/back-guard.ts, T4-15);
 *  - clicks on same-origin links (including next/link): intercepted, the dialog opens;
 *  - programmatic exits: wrap them in `requestLeave(() => router.push(...))`.
 * Render <UnsavedChangesDialog {...dialogProps} formName=... /> next to the form.
 */
export function useUnsavedChangesGuard(dirty: boolean) {
  const [pending, setPending] = useState<(() => void) | null>(null);
  const bypass = useRef(false);
  const dirtyRef = useRef(dirty);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);

  // Back/Forward: registered for the guard's whole lifetime (not per dirty change), so a popstate that arrives while
  // `dirty` flips is still handled consistently.
  useEffect(
    () =>
      guardBrowserBack({
        isDirty: () => dirtyRef.current && !bypass.current,
        prompt: (leave) => setPending(() => leave),
      }),
    [],
  );

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (bypass.current) return;
      e.preventDefault();
      e.returnValue = "";
    };
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
        return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search)
        return; // hash / same page
      e.preventDefault();
      e.stopPropagation();
      setPending(() => () => window.location.assign(url.href));
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [dirty]);

  const requestLeave = (proceed: () => void) => {
    if (!dirty) proceed();
    else setPending(() => proceed);
  };
  const keepEditing = () => setPending(null);
  const discard = () => {
    const go = pending;
    bypass.current = true;
    setPending(null);
    go?.();
    // Re-arm shortly after in case the navigation was client-side and the form stays mounted.
    setTimeout(() => (bypass.current = false), 1000);
  };
  return {
    requestLeave,
    dialogProps: { open: pending !== null, onKeepEditing: keepEditing, onDiscard: discard },
  };
}
