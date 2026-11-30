"use client";
// A11Y-03 / A11Y-04: after an async action whose trigger disappears on success (a row leaves the list, Suspend turns
// into Reactivate, a panel is replaced by text), focus would fall back to <body>. `focusAfter` waits until any open
// dialog has closed and React has re-rendered, and if focus was lost by then, moves it to a stable target.

function lost(): boolean {
  const a = document.activeElement;
  // A dialog container (a drawer's focus-trap fallback) counts as lost too.
  return !a || a === document.body || !a.isConnected || a.matches('[role="dialog"],[role="alertdialog"]');
}

/** Visible means rendered (not inside a `hidden` / `display: none` subtree such as the off-breakpoint table view). */
export function isShown(el: Element | null | undefined): el is HTMLElement {
  return el instanceof HTMLElement && el.getClientRects().length > 0;
}

/**
 * Polls for up to ~1.5 s: once focus is lost (on <body> or a removed node) and no dialog other than one holding the
 * target is open, focuses the element `target()` returns. Does nothing while focus stays on a live control (the user
 * may have moved on).
 */
export function focusAfter(target: () => HTMLElement | null | undefined, tries = 30): void {
  if (typeof document === "undefined") return;
  let n = 0;
  const tick = () => {
    n += 1;
    const el = lost() ? target() : null;
    // Wait while a dialog that doesn't hold the target is still open (the confirm closing over a drawer, say).
    const dialogs = [...document.querySelectorAll('[role="dialog"],[role="alertdialog"]')];
    const blocked = dialogs.some((d) => !el || !d.contains(el));
    if (el && !blocked) {
      if (!el.hasAttribute("tabindex") && !el.matches("a[href],button,input,select,textarea,[tabindex]")) {
        el.setAttribute("tabindex", "-1");
      }
      el.focus();
      return;
    }
    if (n < tries) setTimeout(tick, 50);
  };
  setTimeout(tick, 0);
}

/** The first visible element matching `selector` at `index` (clamped), else the first visible `fallback` match. */
export function pickShown(selector: string, index: number, fallback?: string): HTMLElement | null {
  const items = [...document.querySelectorAll(selector)].filter(isShown);
  if (items.length) return items[Math.min(index, items.length - 1)] ?? null;
  return fallback ? ([...document.querySelectorAll(fallback)].find(isShown) ?? null) : null;
}

/**
 * A11Y-08: after validation fails, focus the first invalid control inside `root` (once React has committed the
 * error state). A radio group is entered on its checked option, or its first one.
 */
export function focusFirstInvalid(root: () => HTMLElement | null | undefined): void {
  if (typeof window === "undefined") return;
  requestAnimationFrame(() => {
    const el = root()?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (!el) return;
    if (el.getAttribute("role") === "radiogroup") {
      (
        el.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]') ??
        el.querySelector<HTMLElement>('[role="radio"]')
      )?.focus();
      return;
    }
    el.focus();
  });
}
