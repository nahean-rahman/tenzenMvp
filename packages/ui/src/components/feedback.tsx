"use client";
import { AlertTriangle, CheckCircle2, Info, OctagonAlert, X } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { cn } from "../cn";
import {
  initialToastState,
  makeToast,
  MAX_VISIBLE_TOASTS,
  toastReducer,
  type ToastInput,
  type ToastItem,
  type ToastTone,
} from "../lib/toast-store";
import { Button, IconButton } from "./button";

const toneStyles: Record<ToastTone, { box: string; icon: ReactNode }> = {
  success: {
    box: "border-success-strong",
    icon: <CheckCircle2 aria-hidden="true" size={20} className="text-success-strong" />,
  },
  error: {
    box: "border-error",
    icon: <OctagonAlert aria-hidden="true" size={20} className="text-error-strong" />,
  },
  warning: {
    box: "border-caution",
    icon: <AlertTriangle aria-hidden="true" size={20} className="text-caution" />,
  },
  info: { box: "border-info", icon: <Info aria-hidden="true" size={20} className="text-info" /> },
};

/* ------------------------------------------------------------------- Toasts */
interface ToastApi {
  toast: (input: ToastInput) => string;
  dismiss: (id: string) => void;
}
const ToastContext = createContext<ToastApi | null>(null);

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used inside <ToastProvider>");
  return ctx;
}

/**
 * WF-117 toast queue: max 3 visible (extra ones wait), 5 s auto-dismiss (action and error toasts stay until
 * dismissed, A11Y-07), pauses on hover and keyboard focus, bottom-right on desktop and top on mobile.
 * Announcements (A11Y-13): ONE mechanism. The "Notifications" region is a persistent polite live region that
 * exists from first render; toasts are appended to it and carry no live role of their own, so nothing is
 * nested and each toast is announced exactly once when it becomes visible (queued ones when promoted).
 */
export function ToastProvider({
  children,
  max = MAX_VISIBLE_TOASTS,
}: {
  children: ReactNode;
  max?: number;
}) {
  const [state, dispatch] = useReducer(toastReducer, initialToastState);
  const toast = useCallback(
    (input: ToastInput) => {
      const t = makeToast(input);
      dispatch({ type: "add", toast: t, max });
      return t.id;
    },
    [max],
  );
  const dismiss = useCallback((id: string) => dispatch({ type: "dismiss", id, max }), [max]);
  const api = useMemo(() => ({ toast, dismiss }), [toast, dismiss]);
  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        role="region"
        aria-label="Notifications"
        aria-live="polite"
        aria-relevant="additions text"
        aria-atomic="false"
        className="pointer-events-none fixed inset-x-4 top-4 z-[100] flex flex-col gap-2 md:inset-x-auto md:top-auto md:right-6 md:bottom-6 md:w-[380px]"
      >
        {state.visible.map((t) => (
          <ToastView key={t.id} toast={t} onDismiss={dismiss} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function ToastView({ toast, onDismiss }: { toast: ToastItem; onDismiss: (id: string) => void }) {
  const [paused, setPaused] = useState(false);
  const remaining = useRef(toast.duration);
  const started = useRef(0);
  useEffect(() => {
    if (paused || toast.duration === 0) return;
    started.current = Date.now();
    const t = setTimeout(() => onDismiss(toast.id), remaining.current);
    return () => {
      clearTimeout(t);
      remaining.current = Math.max(0, remaining.current - (Date.now() - started.current));
    };
  }, [paused, toast.id, toast.duration, onDismiss]);
  const s = toneStyles[toast.tone];
  return (
    <div
      data-toast=""
      data-tone={toast.tone}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className={cn(
        "tz-toast pointer-events-auto flex items-start gap-3 rounded-lg border border-l-4 bg-surface-raised p-4 shadow-raised",
        s.box,
      )}
    >
      <span className="mt-0.5">{s.icon}</span>
      <div className="min-w-0 flex-1">
        <p className="t-body-strong text-ink">
          {toast.tone === "error" ? <span className="sr-only">Error: </span> : null}
          {toast.title}
        </p>
        {toast.description ? (
          <p className="t-body mt-0.5 text-ink-muted">{toast.description}</p>
        ) : null}
        {toast.action ? (
          <Button
            variant="link"
            size="sm"
            className="mt-1"
            onClick={() => {
              toast.action?.onAction();
              onDismiss(toast.id);
            }}
          >
            {toast.action.label}
          </Button>
        ) : null}
      </div>
      <IconButton
        label="Dismiss notification"
        icon={<X size={16} />}
        size="sm"
        onClick={() => onDismiss(toast.id)}
      />
    </div>
  );
}

/* -------------------------------------------------------------- InlineAlert */
export type AlertTone = "info" | "success" | "warning" | "error";
const alertStyles: Record<AlertTone, { box: string; icon: ReactNode }> = {
  info: {
    box: "bg-info-tint border-info/30",
    icon: <Info aria-hidden="true" size={20} className="text-info" />,
  },
  success: {
    box: "bg-success-strong-tint border-success-strong/30",
    icon: <CheckCircle2 aria-hidden="true" size={20} className="text-success-strong" />,
  },
  warning: {
    box: "bg-caution-tint border-caution/30",
    icon: <AlertTriangle aria-hidden="true" size={20} className="text-caution" />,
  },
  error: {
    box: "bg-error-tint border-error/30",
    icon: <OctagonAlert aria-hidden="true" size={20} className="text-error-strong" />,
  },
};

export interface InlineAlertProps {
  tone?: AlertTone;
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  /** Adds a close button. Inline alerts otherwise stay until the condition is resolved (WF-117). */
  onDismiss?: () => void;
  className?: string;
}

/** Inline alert. Errors use role="alert" (assertive); the others role="status". All text is ink for AA contrast. */
export function InlineAlert({
  tone = "info",
  title,
  children,
  action,
  onDismiss,
  className,
}: InlineAlertProps) {
  const s = alertStyles[tone];
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      data-tone={tone}
      className={cn("flex items-start gap-3 rounded-lg border p-4", s.box, className)}
    >
      <span className="mt-0.5">{s.icon}</span>
      <div className="min-w-0 flex-1 text-ink">
        {title ? <p className="t-body-strong">{title}</p> : null}
        {children ? <div className={cn("t-body", title && "mt-0.5")}>{children}</div> : null}
        {action ? <div className="mt-2">{action}</div> : null}
      </div>
      {onDismiss ? (
        <IconButton label="Dismiss alert" icon={<X size={16} />} size="sm" onClick={onDismiss} />
      ) : null}
    </div>
  );
}
