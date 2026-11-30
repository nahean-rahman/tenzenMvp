"use client";
import { ChevronDown } from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";
import { Tabs, cn } from "@tenzen/ui";

export interface ProductSection {
  id: string;
  label: string;
  content: ReactNode;
}

function useWide(): boolean {
  const [wide, setWide] = useState(true);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 768px)");
    const sync = () => setWide(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  return wide;
}

/**
 * Spec 04 §3 tabs (Description · Specifications · Packaging & Shipping · Documents); below 768 px they become
 * accordions (disclosure buttons with `aria-expanded`, the first one open).
 */
export function ProductSections({ sections }: { sections: readonly ProductSection[] }) {
  const wide = useWide();
  const uid = useId();
  const [open, setOpen] = useState<Record<string, boolean>>(() =>
    sections[0] ? { [sections[0].id]: true } : {},
  );
  if (sections.length === 0) return null;
  if (wide) {
    return (
      <div data-testid="pdp-tabs">
        <Tabs
          label="Product information"
          items={sections.map((s) => ({
            value: s.id,
            label: s.label,
            content: <div data-testid={`pdp-section-${s.id}`}>{s.content}</div>,
          }))}
        />
      </div>
    );
  }
  return (
    <div
      className="flex flex-col divide-y divide-line border-y border-line"
      data-testid="pdp-accordion"
    >
      {sections.map((s) => {
        const expanded = Boolean(open[s.id]);
        const panelId = `${uid}-${s.id}`;
        return (
          <section key={s.id} aria-labelledby={`${panelId}-h`}>
            <h2 id={`${panelId}-h`} className="t-body-strong m-0">
              <button
                type="button"
                aria-expanded={expanded}
                aria-controls={panelId}
                onClick={() => setOpen((o) => ({ ...o, [s.id]: !expanded }))}
                className="flex min-h-12 w-full items-center justify-between gap-3 py-3 text-left text-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
              >
                {s.label}
                <ChevronDown
                  aria-hidden="true"
                  size={18}
                  className={cn("shrink-0 transition-transform", expanded && "rotate-180")}
                />
              </button>
            </h2>
            <div
              id={panelId}
              hidden={!expanded}
              className="pb-4"
              data-testid={`pdp-section-${s.id}`}
            >
              {s.content}
            </div>
          </section>
        );
      })}
    </div>
  );
}
