// Focus targets for the saved / recent lists (WCAG 2.4.3: focus never falls back to <body> after a card or row goes
// away). Items carry `data-item-id`; the empty state carries `data-focus-empty`.

/** Elements that are rendered (not inside a `display: none` branch, e.g. the hidden table/card copy of a DataTable). */
function shown(el: Element): el is HTMLElement {
  return el instanceof HTMLElement && el.getClientRects().length > 0;
}

/**
 * Focuses the item `id` inside `root` (its title link, else its first focusable control), or the empty state for
 * `"empty"`. Returns whether something was focused.
 */
export function focusItem(root: HTMLElement | null, id: string): boolean {
  if (!root) return false;
  if (id === "empty") {
    const empty = [...root.querySelectorAll("[data-focus-empty]")].find(shown);
    empty?.focus();
    return !!empty;
  }
  const items = [...root.querySelectorAll(`[data-item-id="${CSS.escape(id)}"]`)].filter(shown);
  for (const item of items) {
    const target =
      item.querySelector<HTMLElement>("h2 a, h3 a, h4 a, [data-focus-target]") ??
      item.querySelector<HTMLElement>("a[href], button:not([disabled])");
    if (target && shown(target)) {
      target.focus();
      return true;
    }
    if (item.hasAttribute("tabindex") && shown(item)) {
      item.focus();
      return true;
    }
  }
  return false;
}

/**
 * `focusItem` now and once more after a closing dialog has run its own focus return (Radix returns focus to the
 * opener on the next tick; when the opener was the removed row, focus would otherwise land on <body>).
 */
export function focusItemSoon(root: HTMLElement | null, id: string): void {
  focusItem(root, id);
  window.setTimeout(() => {
    const active = document.activeElement;
    if (!active || active === document.body || !active.isConnected) focusItem(root, id);
  }, 60);
}
