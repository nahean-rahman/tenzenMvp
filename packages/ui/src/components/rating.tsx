// Supplier rating display (BR-ORD-26, B-23 approved D-31; FF_SUPPLIER_REVIEWS): the 1-5 star average with its review
// count (WF-008 cards and list, WF-009 profile), and the five-star read-out of one review (WF-026). Stars are
// decorative; the text carries the value for screen readers. Colours come from the design tokens only.
import { Star } from "lucide-react";
import { cn } from "../cn";

/** "4.4" for an average (one decimal). */
export const ratingText = (average: number) => (Math.round(average * 10) / 10).toFixed(1);

const reviewsText = (count: number) =>
  `${count.toLocaleString("en-US")} ${count === 1 ? "review" : "reviews"}`;

export interface RatingSummaryProps {
  /** Average of 1-5 ratings; the summary renders nothing while `rating` is null (flag off or no reviews). */
  rating: { average: number; count: number } | null | undefined;
  /** `compact` = "4.4 (12)", default = "4.4 · 12 reviews". */
  variant?: "default" | "compact";
  className?: string;
  "data-testid"?: string;
}

export function RatingSummary({
  rating,
  variant = "default",
  className,
  ...rest
}: RatingSummaryProps) {
  if (!rating || rating.count <= 0) return null;
  const value = ratingText(rating.average);
  return (
    <span
      className={cn("t-small inline-flex items-center gap-1 text-ink", className)}
      data-testid={rest["data-testid"] ?? "rating-summary"}
    >
      <Star aria-hidden="true" size={14} className="fill-brand-orange text-brand-orange" />
      <span aria-hidden="true">
        <span className="t-body-strong">{value}</span>{" "}
        <span className="text-ink-muted">
          {variant === "compact" ? `(${rating.count})` : `· ${reviewsText(rating.count)}`}
        </span>
      </span>
      <span className="sr-only">
        Rated {value} out of 5 from {reviewsText(rating.count)}
      </span>
    </span>
  );
}

export interface StarsProps {
  /** Whole-star rating 1-5. */
  value: number;
  size?: number;
  className?: string;
}

/** Five stars with `value` filled; announced as "N out of 5 stars". */
export function Stars({ value, size = 16, className }: StarsProps) {
  const v = Math.max(0, Math.min(5, Math.round(value)));
  return (
    <span
      className={cn("inline-flex items-center gap-0.5", className)}
      role="img"
      aria-label={`${v} out of 5 stars`}
    >
      {[1, 2, 3, 4, 5].map((i) => (
        <Star
          key={i}
          aria-hidden="true"
          size={size}
          className={i <= v ? "fill-brand-orange text-brand-orange" : "text-line-strong"}
        />
      ))}
    </span>
  );
}
