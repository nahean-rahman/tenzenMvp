"use client";
// A11Y-05 (M3 accessibility review): the autosave state of the RFQ wizard and the quotation composer as a polite live
// region. Only settled states are announced ("Draft saved", "Draft not saved…"), never "Saving…" or "Unsaved changes",
// and only after the state has held for a moment, so the 10-second autosave does not chatter. "Draft saved" carries no
// clock on purpose: the same text is not read again on every autosave.
import { useEffect, useState } from "react";

const SETTLE_MS = 800;

export function SaveAnnouncer({
  status,
  dirty,
  saved,
}: {
  status: string;
  dirty: boolean;
  saved: boolean;
}) {
  const settled =
    status === "conflict"
      ? "Draft not saved: it was changed elsewhere."
      : status === "error" || status === "locked"
        ? "Draft not saved."
        : status !== "saving" && !dirty && saved
          ? "Draft saved."
          : null;
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!settled) return;
    const t = setTimeout(() => setMessage(settled), SETTLE_MS);
    return () => clearTimeout(t);
  }, [settled]);
  return (
    <span role="status" className="sr-only" data-testid="save-announcer">
      {message}
    </span>
  );
}
