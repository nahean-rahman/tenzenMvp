"use client";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Dialog, InlineAlert } from "@tenzen/ui";
import {
  SESSION_ACTIVITY_EVENT,
  SESSION_EXPIRED_EVENT,
  signOut,
  touchSession,
  type SessionActivityDetail,
} from "./client-api";
import { describeLeft } from "./format";

/** Show the warning this many seconds before the idle limit (spec 06 §1, F-AUTH-08). */
export const IDLE_WARNING_SECONDS = 120;

/** Query parameters that shorten the client timeline in e2e tests. Honoured only when the server passes `testHooks`
 * (APP_ENV=test); on development, staging and production they do nothing. */
const TEST_REMAINING_PARAM = "tzIdleRemaining";
const TEST_WARNING_PARAM = "tzIdleWarning";

function positiveInt(v: string | null): number | null {
  return v && /^\d{1,5}$/.test(v) && Number(v) > 0 ? Number(v) : null;
}

/** The page to come back to after signing in again, without the test parameters. */
function returnPath(): string {
  const url = new URL(window.location.href);
  url.searchParams.delete(TEST_REMAINING_PARAM);
  url.searchParams.delete(TEST_WARNING_PARAM);
  return `${url.pathname}${url.search}`;
}

function formatLeft(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * Staff session idle timeout UX (spec 06 §1, BR-AUTH-02, F-AUTH-08) for the Admin and Support consoles.
 *
 * The server is authoritative: a staff session idle for more than 30 minutes is refused (401 session_idle_timeout)
 * and deleted. This component is advisory. It starts from the seconds the server reported when the page rendered and
 * restarts whenever an API response reports a refreshed window (X-Session-Idle-Remaining, see client-api.ts). Each
 * in-console navigation counts as activity and refreshes the window with ME-01.
 *
 * About two minutes before the limit it opens a warning dialog: "Stay signed in" refreshes the session through ME-01,
 * and "Sign out" ends it. At the limit it signs out and opens the console sign-in with `reason=timeout`, which shows
 * "You were signed out after 30 minutes of inactivity" and returns to this page after signing in.
 */
export function StaffIdleTimeout({
  console: consoleKind,
  remainingSeconds,
  warningSeconds = IDLE_WARNING_SECONDS,
  testHooks = false,
}: {
  console: "admin" | "support";
  /** Seconds left in the idle window when the server rendered the page. */
  remainingSeconds: number;
  warningSeconds?: number;
  /** True only when APP_ENV=test: enables the e2e query parameters above. */
  testHooks?: boolean;
}) {
  const pathname = usePathname();
  const deadline = useRef<number | null>(null);
  const warnLead = useRef(warningSeconds);
  const ending = useRef(false);
  /** e2e only: a shortened timeline from the query holds until the user chooses Stay Signed In. */
  const testTimeline = useRef(false);
  const firstPath = useRef(pathname);
  const [open, setOpen] = useState(false);
  const [left, setLeft] = useState(warningSeconds);
  /** Seconds left at the moment the warning opened (the description is written once from it). */
  const [leftAtOpen, setLeftAtOpen] = useState(warningSeconds);
  const shown = useRef(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const expire = useCallback(async () => {
    if (ending.current) return;
    ending.current = true;
    const next = returnPath();
    // Best effort: the server deletes an idle session on its next request anyway.
    await signOut();
    const q = new URLSearchParams({ next, reason: "timeout" });
    window.location.replace(`/${consoleKind}/sign-in?${q.toString()}`);
  }, [consoleKind]);

  // Initial timeline (from the server render), with the e2e overrides when allowed.
  useEffect(() => {
    let remaining = remainingSeconds;
    warnLead.current = warningSeconds;
    if (testHooks) {
      const q = new URLSearchParams(window.location.search);
      const r = positiveInt(q.get(TEST_REMAINING_PARAM));
      const w = positiveInt(q.get(TEST_WARNING_PARAM));
      remaining = r ?? remaining;
      warnLead.current = w ?? warningSeconds;
      testTimeline.current = r !== null || w !== null;
    }
    deadline.current = Date.now() + remaining * 1000;
  }, [remainingSeconds, testHooks, warningSeconds]);

  // Every server response that refreshed the window restarts the timeline.
  useEffect(() => {
    const onActivity = (e: Event) => {
      const detail = (e as CustomEvent<SessionActivityDetail>).detail;
      if (!detail || ending.current || testTimeline.current) return;
      deadline.current = Date.now() + detail.remainingSeconds * 1000;
    };
    const onExpired = () => void expire();
    window.addEventListener(SESSION_ACTIVITY_EVENT, onActivity);
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => {
      window.removeEventListener(SESSION_ACTIVITY_EVENT, onActivity);
      window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
    };
  }, [expire, warningSeconds]);

  // Navigation inside the console is activity: refresh the server window (ME-01 is a cheap authenticated read).
  useEffect(() => {
    if (pathname === firstPath.current) return;
    firstPath.current = pathname;
    void touchSession();
  }, [pathname]);

  // One tick per second drives the warning and the countdown.
  useEffect(() => {
    const id = window.setInterval(() => {
      if (deadline.current === null || ending.current) return;
      const secondsLeft = (deadline.current - Date.now()) / 1000;
      if (secondsLeft <= 0) {
        void expire();
        return;
      }
      const warn = secondsLeft <= warnLead.current;
      if (warn && !shown.current) setLeftAtOpen(secondsLeft);
      shown.current = warn;
      setOpen(warn);
      if (warn) setLeft(secondsLeft);
    }, 1000);
    return () => window.clearInterval(id);
  }, [expire]);

  const staySignedIn = async () => {
    setBusy(true);
    setFailed(false);
    // Back to the real timeline: the ME-01 response below sets the deadline (client-api activity event).
    testTimeline.current = false;
    warnLead.current = warningSeconds;
    const r = await touchSession();
    setBusy(false);
    if (r.ok) {
      shown.current = false;
      setOpen(false);
      return;
    }
    if (r.status === 401) {
      void expire();
      return;
    }
    setFailed(true);
  };

  const signOutNow = async () => {
    ending.current = true;
    setBusy(true);
    await signOut();
    window.location.replace(`/${consoleKind}/sign-in`);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // Closing the dialog (Esc, the close button) counts as "Stay signed in".
        if (!next && !busy) void staySignedIn();
      }}
      alert
      size="sm"
      title="Your session is about to end"
      description={`For security, staff sessions end after 30 minutes without activity. You will be signed out in ${describeLeft(leftAtOpen)} unless you stay signed in.`}
      // The safe, one-action choice gets focus, not the close button (A11Y-09).
      initialFocus={() =>
        document.querySelector<HTMLElement>('[data-testid="idle-stay-signed-in"]')
      }
      footer={
        <>
          <Button
            variant="outline"
            onClick={() => void signOutNow()}
            disabled={busy}
            data-testid="idle-sign-out"
          >
            Sign Out
          </Button>
          <Button
            variant="primary"
            onClick={() => void staySignedIn()}
            loading={busy}
            data-testid="idle-stay-signed-in"
          >
            Stay Signed In
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-testid="idle-timeout-dialog">
        <p className="t-body text-ink">
          You will be signed out in{" "}
          <strong className="tabular-nums" data-testid="idle-countdown">
            {formatLeft(left)}
          </strong>
          . Stay signed in to keep working.
        </p>
        {failed ? (
          <InlineAlert tone="error">
            We couldn&apos;t reach Tenzen to keep you signed in. Check your connection and try
            again.
          </InlineAlert>
        ) : null}
      </div>
    </Dialog>
  );
}
