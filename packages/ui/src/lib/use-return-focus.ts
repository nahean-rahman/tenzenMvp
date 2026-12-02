"use client";
import { useRef } from "react";

/**
 * The element focus should return to: the focused element itself, or, when it is an item of a Radix dropdown menu
 * (`[role=menu]`, labelled by its trigger), the menu's trigger. A menu item that opens a dialog is unmounted with the
 * menu, so returning to it would leave focus on `<body>` (M3 accessibility A11Y-01).
 */
function returnTarget(active: Element | null): HTMLElement | null {
  if (!(active instanceof HTMLElement)) return null;
  const menu = active.closest<HTMLElement>('[role="menu"]');
  const triggerId = menu?.getAttribute("aria-labelledby");
  if (triggerId) {
    const trigger = document.getElementById(triggerId);
    if (trigger) return trigger;
  }
  return active;
}

/**
 * Remembers the element that had focus when an overlay opens, so closing it (Esc, buttons, outside click)
 * can return focus there even when the overlay was opened programmatically rather than via a Radix Trigger.
 * Captured during render on the false -> true transition, before Radix moves focus into the overlay.
 */
export function useReturnFocus(open: boolean) {
  const previous = useRef<HTMLElement | null>(null);
  const wasOpen = useRef(false);
  if (open && !wasOpen.current && typeof document !== "undefined") {
    previous.current = returnTarget(document.activeElement);
  }
  wasOpen.current = open;
  return (event: Event) => {
    event.preventDefault();
    const el = previous.current;
    if (el && el.isConnected) el.focus();
  };
}
