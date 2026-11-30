"use client";
// The email waiting for verification (WF-132 step 2) is handed from sign-up / sign-in to /auth/verify-email through
// sessionStorage, so the address never appears in a URL (logs, Referer) and survives a reload of the tab.

const KEY = "tz.pendingVerification";

export interface PendingVerification {
  email: string;
  /** When the last code was sent (ms epoch), for the resend cooldown; null if none was sent from this tab. */
  sentAt: number | null;
}

export function savePendingVerification(p: PendingVerification): void {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* storage unavailable (private mode): the verify page asks for the email instead */
  }
}

export function readPendingVerification(): PendingVerification | null {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<PendingVerification>;
    return typeof v.email === "string"
      ? { email: v.email, sentAt: typeof v.sentAt === "number" ? v.sentAt : null }
      : null;
  } catch {
    return null;
  }
}

export function clearPendingVerification(): void {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
