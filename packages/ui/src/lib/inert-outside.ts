/**
 * Makes everything outside `target` inert, mirroring the `hideOthers` walk Radix uses for modal popovers (aria-hidden
 * library): ancestors of the target and of live regions stay untouched, every other branch gets `inert`. Radix only
 * applies `aria-hidden` and a focus trap, which leaves the hidden controls focusable in the accessibility tree
 * (axe `aria-hidden-focus`, WCAG 4.1.2). `inert` removes them from focus and from assistive tech in one step.
 * Live regions are kept (as `hideOthers` does) so status messages are still announced while a list is open.
 * Returns the undo function; nodes that were already inert are left as they were.
 */
export function inertOutside(target: Element): () => void {
  const root = target.ownerDocument.body;
  const keep = new Set<Element>();
  const stop = new Set<Element>([target]);
  const mark = (el: Element | null) => {
    for (let n = el; n && !keep.has(n); n = n.parentElement) keep.add(n);
  };
  mark(target);
  root.querySelectorAll("[aria-live], script").forEach((el) => {
    if (el.contains(target)) return;
    stop.add(el);
    mark(el);
  });
  const changed: Element[] = [];
  const walk = (parent: Element) => {
    if (stop.has(parent)) return;
    for (const child of Array.from(parent.children)) {
      if (keep.has(child)) walk(child);
      else if (!child.hasAttribute("inert")) {
        child.setAttribute("inert", "");
        changed.push(child);
      }
    }
  };
  walk(root);
  return () => changed.forEach((el) => el.removeAttribute("inert"));
}
