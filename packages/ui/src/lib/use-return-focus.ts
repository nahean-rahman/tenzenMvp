"use client";
import { createContext, useContext, useRef } from "react";

/** Returns the element focus should move to when the preferred target is gone (A11Y-1, M5 accessibility review). */
export type FocusFallback = () => HTMLElement | null | undefined;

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

/** True while the element takes part in layout (not `display: none`, e.g. the hidden table or card view). */
export function isRendered(el: Element): boolean {
  return el.isConnected && el.getClientRects().length > 0;
}

/**
 * Makes `el` programmatically focusable (`tabIndex = -1`) when it is not focusable already, e.g. a heading, so it can
 * take focus without joining the Tab order.
 */
export function focusable<E extends HTMLElement>(el: E): E {
  const natural = el.matches(
    "a[href], button, input, select, textarea, [tabindex], [contenteditable=true], summary",
  );
  if (!natural) el.tabIndex = -1;
  return el;
}

/** The page's `<h1>` (inside `<main>` when there is one), made focusable. */
export function pageHeading(): HTMLElement | null {
  if (typeof document === "undefined") return null;
  const h =
    document.querySelector<HTMLElement>("main h1") ?? document.querySelector<HTMLElement>("h1");
  return h && isRendered(h) ? focusable(h) : null;
}

/** Focus is nowhere useful: on <body>, on a removed node, or on a dialog container (a focus-trap fallback). */
function focusLost(): boolean {
  const a = document.activeElement;
  return (
    a === null ||
    a === document.body ||
    !a.isConnected ||
    a.matches('[role="dialog"],[role="alertdialog"]')
  );
}

/** How long the page h1 default waits for a screen's own focus handling (e.g. apps' `focusAfter`) to act first. */
const DEFAULT_GRACE_MS = 400;

/**
 * Moves focus to `fallback()` at once or, when it returns nothing usable, to the page h1 as a last resort: only if focus
 * is still lost after a short grace period, so a screen that moves focus itself (to a status, the next row, an empty
 * state) always wins.
 */
export function focusFallback(fallback?: FocusFallback): void {
  const target = fallback?.() ?? null;
  if (target && isRendered(target)) {
    focusable(target).focus();
    return;
  }
  const started = Date.now();
  const tick = () => {
    if (!focusLost()) return;
    if (Date.now() - started < DEFAULT_GRACE_MS) {
      setTimeout(tick, 50);
      return;
    }
    pageHeading()?.focus();
  };
  setTimeout(tick, 50);
}

/**
 * Watches `el` (the control an action started from) for `ms`: when it leaves the DOM and focus fell to `<body>`, focus
 * moves to `fallback` (default: the page h1). Covers a row that a refresh removes, or a button an action replaces
 * (Approve becomes Mark Paid), seconds after the action finished. Stops once focus moves anywhere else. Returns a stop
 * function. Also stops on a click anywhere and on navigation, so focus is never pulled back after the person moved on.
 */
export function guardFocus(
  el: HTMLElement | null,
  fallback?: FocusFallback,
  ms = 10_000,
): () => void {
  if (typeof document === "undefined") return () => undefined;
  let done = false;
  const href = location.href;
  const check = () => {
    if (done) return;
    if (el && el.isConnected) return;
    stop();
    // A navigation replaced the page: the router (and the new page) own focus now.
    if (location.href !== href) return;
    if (focusLost()) focusFallback(fallback);
  };
  const observer = typeof MutationObserver === "undefined" ? null : new MutationObserver(check);
  const onFocusIn = (e: FocusEvent) => {
    if (e.target !== el) stop();
  };
  const timer = setTimeout(() => stop(), ms);
  function stop() {
    if (done) return;
    done = true;
    observer?.disconnect();
    document.removeEventListener("focusin", onFocusIn, true);
    document.removeEventListener("pointerdown", stop, true);
    clearTimeout(timer);
  }
  observer?.observe(document.body, { childList: true, subtree: true });
  document.addEventListener("focusin", onFocusIn, true);
  // The person moved on (clicked somewhere): don't pull focus back later.
  document.addEventListener("pointerdown", stop, true);
  check();
  return stop;
}

/**
 * Focus target for a row action (A11Y-1): the same row's first action when the row is still listed, otherwise the
 * first action of the row that took its place (the next row, or the new last row), otherwise `heading`. Rows mark
 * their action group with `data-row-actions="<row id>"` and may mark the primary action `data-row-primary` (default:
 * the group's first button or link); only the visible view (table or cards) counts. Call it when
 * the action starts, so the row's position is known after the row is gone.
 */
export function rowActionFallback(
  scope: () => HTMLElement | null,
  rowId: string,
  heading: () => HTMLElement | null,
): FocusFallback {
  const groups = () =>
    Array.from(scope()?.querySelectorAll<HTMLElement>("[data-row-actions]") ?? []).filter(
      isRendered,
    );
  const index = groups().findIndex((g) => g.dataset.rowActions === rowId);
  const first = (g: HTMLElement | undefined) =>
    g?.querySelector<HTMLElement>("[data-row-primary]:not([disabled])") ??
    g?.querySelector<HTMLElement>("button:not([disabled]), a[href]") ??
    null;
  return () => {
    const now = groups();
    const same = now.find((g) => g.dataset.rowActions === rowId);
    const target =
      first(same) ??
      (now.length && index >= 0 ? first(now[Math.min(index, now.length - 1)]) : null);
    return target ?? heading();
  };
}

/**
 * Supplies the focus fallback to every Dialog / Drawer rendered inside it (through portals too), so a screen can set
 * "next row's action" for a dialog component it does not render directly.
 */
export const FocusFallbackContext = createContext<FocusFallback | undefined>(undefined);
export const FocusFallbackProvider = FocusFallbackContext.Provider;

/**
 * Remembers the element that had focus when an overlay opens, so closing it (Esc, buttons, outside click)
 * can return focus there even when the overlay was opened programmatically rather than via a Radix Trigger.
 * Captured during render on the false -> true transition, before Radix moves focus into the overlay.
 * When that element is gone on close, or leaves the DOM shortly after (the action removed it), focus moves to
 * `fallback` (or the nearest `FocusFallbackProvider`; default: the page h1) instead of dropping to `<body>` (A11Y-1, WCAG 2.4.3).
 */
export function useReturnFocus(open: boolean, fallback?: FocusFallback) {
  const previous = useRef<HTMLElement | null>(null);
  const wasOpen = useRef(false);
  const inherited = useContext(FocusFallbackContext);
  const fallbackRef = useRef(fallback ?? inherited);
  fallbackRef.current = fallback ?? inherited;
  if (open && !wasOpen.current && typeof document !== "undefined") {
    previous.current = returnTarget(document.activeElement);
  }
  wasOpen.current = open;
  return (event: Event) => {
    event.preventDefault();
    const el = previous.current;
    const fb: FocusFallback = () => fallbackRef.current?.() ?? null;
    if (el && el.isConnected) {
      el.focus();
      guardFocus(el, fb);
      return;
    }
    // The trigger is gone. If the screen already moved focus somewhere on the page (e.g. the next row after a delete),
    // keep it; only focus that is lost or still inside the closing overlay moves to the fallback.
    const content = event.target instanceof Node ? event.target : null;
    const active = document.activeElement;
    if (focusLost() || !active?.isConnected || (content !== null && content.contains(active))) {
      focusFallback(fb);
    }
  };
}

/**
 * C6-10: moves focus to `target()` after `frames` animation frames (default 1, i.e. once React has committed), but only
 * if the person hasn't moved focus themselves in the meantime. The frame can arrive late on a busy main thread; by then
 * the person may be typing in another field, and stealing focus sends the rest of their keystrokes into the target
 * (seen on WF-036, fixed in `useForm` by `ec8d76a`). Focus counts as unmoved when it is still on the element that had
 * it at call time, or has fallen to `<body>` / nowhere (the trigger was removed or a step changed). `then` runs after
 * the focus moved (e.g. to scroll the field's box into view). `task: true` waits for a macrotask (`setTimeout(0)`)
 * instead of animation frames, for callers that relied on that timing.
 */
export function deferFocus(
  target: () => HTMLElement | null | undefined,
  options: { frames?: number; task?: boolean; then?: (el: HTMLElement) => void } = {},
): void {
  if (typeof document === "undefined") return;
  const from = document.activeElement;
  if (options.task) {
    setTimeout(() => finish(), 0);
    return;
  }
  if (typeof requestAnimationFrame === "undefined") return;
  let left = Math.max(1, options.frames ?? 1);
  const run = () => {
    left -= 1;
    if (left > 0) {
      requestAnimationFrame(run);
      return;
    }
    finish();
  };
  function finish() {
    if (!focusUnmoved(from)) return;
    const el = target();
    if (!el) return;
    el.focus();
    options.then?.(el);
  }
  requestAnimationFrame(run);
}

/** True when focus is still on `from`, or on `<body>` / nowhere (see `deferFocus`). */
export function focusUnmoved(from: Element | null): boolean {
  const now = document.activeElement;
  return now === from || now === null || now === document.body;
}

/** The control to focus for an invalid element: the element itself, or for a radio group its checked (else first) option. */
export function invalidFocusTarget(el: HTMLElement | null | undefined): HTMLElement | null {
  if (!el) return null;
  if (el.getAttribute("role") !== "radiogroup") return el;
  return (
    el.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]') ??
    el.querySelector<HTMLElement>('[role="radio"]')
  );
}

/**
 * Moves focus to the first invalid control in `root` once React has rendered the errors (A11Y-4): the field itself,
 * or for a radio group its checked (else first) option. Not if the person has moved focus since (C6-10, `deferFocus`).
 */
export function focusFirstInvalid(
  root: () => ParentNode | null | undefined,
  selector = '[aria-invalid="true"]',
): void {
  deferFocus(() => invalidFocusTarget(root()?.querySelector<HTMLElement>(selector)));
}
