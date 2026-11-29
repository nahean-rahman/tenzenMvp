import {
  colorTokens,
  motionTokens,
  radiusTokens,
  shadowTokens,
  spacingTokens,
  typeStyles,
} from "@tenzen/ui/tokens";
import { Card, StatusBadge, type StatusDomain } from "@tenzen/ui";
import { assertStyleguideEnabled } from "./guard";
import { DemoSection, PageTitle, SubHeading } from "./section";

const groups: { title: string; names: string[] }[] = [
  { title: "Brand", names: ["brand-orange", "brand-orange-deep", "brand-orange-ink", "on-brand"] },
  { title: "Text", names: ["ink", "ink-muted", "ink-subtle"] },
  {
    title: "Surfaces and lines",
    names: ["surface", "surface-raised", "line", "line-strong", "neutral-100", "field"],
  },
  { title: "Warm tints", names: ["orange-tint-100", "orange-tint-200", "orange-tint-300"] },
  {
    title: "Slate-teal (secondary accent)",
    names: [
      "slate-teal",
      "slate-teal-700",
      "slate-teal-200",
      "slate-teal-100",
      "slate-teal-50",
      "slate-teal-25",
    ],
  },
  {
    title: "Night (sidebar and dark callouts)",
    names: ["night", "night-raised", "night-active", "night-deep", "on-night", "on-night-muted"],
  },
  {
    title: "Status",
    names: [
      "success",
      "success-tint",
      "success-strong",
      "success-strong-tint",
      "warning",
      "warning-tint",
      "caution",
      "caution-tint",
      "info",
      "info-tint",
      "error",
      "error-tint",
      "error-strong",
    ],
  },
];

const sampleStatuses: [StatusDomain, string][] = [
  ["order", "pending_supplier_acceptance"],
  ["order", "processing"],
  ["order", "in_transit"],
  ["order", "delivered"],
  ["order", "completed"],
  ["dispute", "open"],
  ["dispute", "investigating"],
  ["dispute", "waiting_info"],
  ["dispute", "resolved"],
  ["dispute", "closed"],
];

export default function TokensPage() {
  assertStyleguideEnabled();
  const byName = new Map<string, (typeof colorTokens)[number]>(colorTokens.map((c) => [c.name, c]));
  return (
    <>
      <PageTitle
        wf="WF-125"
        title="Design Tokens and Style Guide"
        subtitle="Generated from design/tokens (decisions D-15 to D-17). Brand: #EE6C29 orange, #282B2B charcoal, #7AA6B3 slate-teal."
      />

      <DemoSection
        id="wf-125-colour"
        title="Colour"
        intro="Orange means action: at most one primary orange button per view region. Orange as text uses brand-orange-ink (AA); small teal text uses slate-teal-700."
      >
        {groups.map((g) => (
          <div key={g.title} className="flex flex-col gap-3">
            <SubHeading>{g.title}</SubHeading>
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {g.names.map((n) => {
                const c = byName.get(n);
                if (!c) return null;
                return (
                  <li
                    key={n}
                    className="flex items-center gap-3 rounded-lg border border-line bg-surface p-3"
                    data-token={n}
                  >
                    <span
                      aria-hidden="true"
                      className="size-12 shrink-0 rounded-md border border-line"
                      style={{ background: c.value }}
                    />
                    <div className="min-w-0">
                      <p className="t-body-strong text-ink">{c.name}</p>
                      <p className="t-mono-id text-ink-muted">{c.value}</p>
                      <p className="t-small text-ink-muted">{c.usage}</p>
                      {c.added ? <p className="t-small text-ink-muted">Added by D-16</p> : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        <p className="t-body text-ink-muted">
          White text on brand-orange is 3.08:1 (below AA for small text): primary labels are 16px
          semibold per spec 02, and ink on orange is 4.63:1 where a smaller label is unavoidable.
        </p>
      </DemoSection>

      <DemoSection
        id="wf-125-status"
        title="Status badges"
        intro="Always a word, never colour alone. Full mapping for every status machine is on the Components page."
      >
        <ul className="flex flex-wrap gap-2">
          {sampleStatuses.map(([d, s]) => (
            <li key={`${d}-${s}`}>
              <StatusBadge domain={d} status={s} />
            </li>
          ))}
        </ul>
      </DemoSection>

      <DemoSection
        id="wf-125-type"
        title="Typography"
        intro="Plus Jakarta Sans for display and headings, Inter for UI text, JetBrains Mono for IDs. Display, h1 and h2 shrink below 768px."
      >
        <Card className="flex flex-col divide-y divide-line p-0 md:p-0">
          {typeStyles.map((t) => (
            <div
              key={t.name}
              className="flex flex-col gap-1 px-4 py-4 md:flex-row md:items-baseline md:gap-6 md:px-6"
            >
              <p className="t-mono-id w-56 shrink-0 text-ink-muted">
                {t.name} ·{" "}
                {t.family === "display"
                  ? "Plus Jakarta Sans"
                  : t.family === "sans"
                    ? "Inter"
                    : "JetBrains Mono"}{" "}
                {t.fontSize}/{t.lineHeight} {t.fontWeight}
              </p>
              <p className={`t-${t.name} min-w-0 text-ink`}>{t.sample}</p>
            </div>
          ))}
        </Card>
      </DemoSection>

      <DemoSection id="wf-125-spacing" title="Spacing (4px base)">
        <ul className="flex flex-col gap-2">
          {spacingTokens.map((s) => (
            <li key={s.name} className="flex items-center gap-4">
              <span className="t-mono-id w-24 text-ink-muted">{s.name}</span>
              <span className="t-mono-id w-12 text-ink-muted">{s.value}</span>
              <span
                aria-hidden="true"
                className="h-4 rounded-sm bg-brand-orange"
                style={{ width: s.value }}
              />
            </li>
          ))}
        </ul>
      </DemoSection>

      <DemoSection id="wf-125-radius" title="Radius">
        <ul className="flex flex-wrap gap-4">
          {radiusTokens.map((r) => (
            <li key={r.name} className="flex flex-col items-center gap-2">
              <span
                aria-hidden="true"
                className="size-20 border-2 border-ink bg-slate-teal-100"
                style={{ borderRadius: r.value }}
              />
              <span className="t-mono-id text-ink-muted">
                {r.name} {r.value === "9999px" ? "pill" : r.value}
              </span>
            </li>
          ))}
        </ul>
      </DemoSection>

      <DemoSection id="wf-125-shadow" title="Shadows and focus">
        <ul className="grid gap-6 sm:grid-cols-3">
          {shadowTokens.map((s) => (
            <li key={s.name} className="flex flex-col gap-2">
              <span
                aria-hidden="true"
                className="block h-20 rounded-lg border border-line bg-surface-raised"
                style={{ boxShadow: s.value }}
              />
              <span className="t-mono-id text-ink-muted">{s.name}</span>
            </li>
          ))}
        </ul>
      </DemoSection>

      <DemoSection
        id="wf-125-motion"
        title="Motion"
        intro="Animate only opacity and transform. Reduced-motion preference makes everything instant."
      >
        <div className="grid gap-6 md:grid-cols-2">
          <ul className="flex flex-col gap-2">
            {motionTokens.durations.map((d) => (
              <li key={d.name} className="flex gap-4">
                <span className="t-mono-id w-28 text-ink-muted">duration-{d.name}</span>
                <span className="t-mono-id w-14 text-ink">{d.value}</span>
                <span className="t-body text-ink-muted">{d.use}</span>
              </li>
            ))}
          </ul>
          <ul className="flex flex-col gap-2">
            {motionTokens.easing.map((e) => (
              <li key={e.name} className="flex flex-wrap gap-4">
                <span className="t-mono-id w-28 text-ink-muted">ease-{e.name}</span>
                <span className="t-mono-id text-ink">{e.value}</span>
              </li>
            ))}
          </ul>
        </div>
      </DemoSection>
    </>
  );
}
