import { Globe } from "lucide-react";
import { cn } from "../cn";

/**
 * Stand-in Tenzen logo rebuilt from the design-system bundle (D-17): orange disc with a white globe + wordmark.
 * Replace with the founder-supplied SVGs when available. Never place the disc on an orange ground.
 */
export function Logo({
  inverse,
  markOnly,
  size = 32,
  className,
}: {
  inverse?: boolean;
  markOnly?: boolean;
  size?: number;
  className?: string;
}) {
  const mark = (
    <span
      aria-hidden="true"
      style={{ width: size, height: size }}
      className="inline-flex shrink-0 items-center justify-center rounded-pill bg-brand-orange text-on-brand"
    >
      <Globe size={Math.round(size * 0.56)} strokeWidth={2} />
    </span>
  );
  if (markOnly) {
    return (
      <span role="img" aria-label="Tenzen" className={cn("inline-flex", className)}>
        {mark}
      </span>
    );
  }
  return (
    <span
      className={cn(
        "inline-flex items-center gap-2.5",
        inverse ? "text-on-night" : "text-ink",
        className,
      )}
    >
      {mark}
      <span className="font-display text-[22px] leading-none font-bold tracking-[-0.01em]">
        Tenzen
      </span>
    </span>
  );
}
