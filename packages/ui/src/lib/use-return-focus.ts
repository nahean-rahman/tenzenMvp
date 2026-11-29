"use client";
import { useRef } from "react";

/**
 * Remembers the element that had focus when an overlay opens, so closing it (Esc, buttons, outside click)
 * can return focus there even when the overlay was opened programmatically rather than via a Radix Trigger.
 * Captured during render on the false -> true transition, before Radix moves focus into the overlay.
 */
export function useReturnFocus(open: boolean) {
  const previous = useRef<HTMLElement | null>(null);
  const wasOpen = useRef(false);
  if (open && !wasOpen.current && typeof document !== "undefined") {
    previous.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }
  wasOpen.current = open;
  return (event: Event) => {
    event.preventDefault();
    const el = previous.current;
    if (el && el.isConnected) el.focus();
  };
}
