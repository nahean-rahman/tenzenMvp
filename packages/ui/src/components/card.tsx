import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "../cn";

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  /** `raised` lifts above the page (white fill); default cards share the surface fill and separate by line + shadow (C-01). */
  tone?: "default" | "raised" | "warm" | "cool";
  as?: "div" | "section" | "article";
}

const tones = {
  default: "bg-surface",
  raised: "bg-surface-raised",
  warm: "bg-orange-tint-200",
  cool: "bg-slate-teal-25",
};

/** Card: 1px line border + shadow-card, radius-lg, 24px padding desktop / 16px mobile (spec 02 §3). */
export function Card({ tone = "default", as: As = "div", className, ...rest }: CardProps) {
  return (
    <As
      className={cn("rounded-lg border border-line p-4 shadow-card md:p-6", tones[tone], className)}
      {...rest}
    />
  );
}

export function CardHeader({
  title,
  subtitle,
  actions,
  headingLevel: H = "h2",
  className,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  headingLevel?: "h2" | "h3" | "h4";
  className?: string;
}) {
  return (
    <div className={cn("mb-4 flex flex-wrap items-start justify-between gap-3", className)}>
      <div className="min-w-0">
        <H className="t-h3 text-ink">{title}</H>
        {subtitle ? <p className="t-body mt-1 text-ink-muted">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
    </div>
  );
}
