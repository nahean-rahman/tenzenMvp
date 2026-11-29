/** Shared class recipes so every control looks and focuses the same (tokens only). */
export const focusRing =
  "focus-visible:outline-2 focus-visible:outline-transparent focus-visible:shadow-focus focus-visible:outline-offset-0";

export const controlBase =
  "block w-full min-h-10 rounded-md border bg-surface-raised px-3 text-ink placeholder:text-ink-muted " +
  "text-[16px] leading-6 md:text-[14px] md:leading-5 " + // 16px on mobile prevents iOS zoom (spec 10)
  "transition-colors duration-(--duration-fast) disabled:cursor-not-allowed disabled:bg-neutral-100 disabled:text-ink-muted " +
  "max-md:min-h-11 " +
  focusRing;

export const controlBorder = (invalid?: boolean) =>
  invalid ? "border-error" : "border-line-strong hover:border-ink-subtle";
