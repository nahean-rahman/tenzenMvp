/** Shared class recipes so every control looks and focuses the same (tokens only). */
export const focusRing =
  "focus-visible:outline-2 focus-visible:outline-transparent focus-visible:shadow-focus focus-visible:outline-offset-0";

export const controlBase =
  "block w-full min-h-10 rounded-md border bg-surface-raised px-3 text-ink placeholder:text-ink-muted " +
  "text-[16px] leading-6 md:text-[14px] md:leading-5 " + // 16px on mobile prevents iOS zoom (spec 10)
  "transition-colors duration-(--duration-fast) disabled:cursor-not-allowed disabled:bg-neutral-100 disabled:text-ink-muted " +
  "max-md:min-h-11 " +
  focusRing;

/**
 * WCAG 1.4.11 (A11Y-01, ADR-DS-003): the boundary that identifies a form control must reach 3:1 against the
 * surfaces controls sit on (`surface`, `surface-raised`). `line-strong` is only 1.46:1, so controls use
 * `ink-subtle` (4.08:1 on surface-raised, 3.81:1 on surface) and darken to `ink-muted` on hover. The tokens are
 * named here so `control-contrast.test.ts` can assert the ratios from the generated token data.
 * Decorative dividers and card outlines keep `line` / `line-strong`; they are not control boundaries.
 */
export const CONTROL_BORDER_TOKENS = {
  rest: "ink-subtle",
  hover: "ink-muted",
  invalid: "error",
  checked: "ink",
} as const;

/** Surfaces a control boundary is checked against (the guard test iterates these). */
export const CONTROL_SURFACE_TOKENS = ["surface", "surface-raised"] as const;

/** Border for every boxed control (Tailwind needs the literal class names, so they are spelled out). */
export const controlBorderRest = "border-ink-subtle hover:border-ink-muted";

export const controlBorder = (invalid?: boolean) => (invalid ? "border-error" : controlBorderRest);

/**
 * A11Y-6 (M5 accessibility review): below md a small link or control gets a hit area of at least 44 × 44 px
 * (DESIGN_SYSTEM "44px on mobile") from a transparent ::after centred on it, so the layout does not move. Use on
 * text links in cards and tables; a block-level control can take `max-md:min-h-11` instead.
 */
export const tapTarget =
  "relative max-md:after:absolute max-md:after:top-1/2 max-md:after:left-1/2 max-md:after:h-[max(100%,44px)] " +
  "max-md:after:w-[max(100%,44px)] max-md:after:-translate-x-1/2 max-md:after:-translate-y-1/2 max-md:after:content-['']";
