import type { ReactNode } from "react";

/** Page title block: one h1 per page, body-lg ink-muted subtitle (tokens: h1). */
export function PageTitle({
  wf,
  title,
  subtitle,
}: {
  wf: string;
  title: string;
  subtitle: string;
}) {
  return (
    <div>
      <p className="t-mono-caps mb-2 text-ink-muted">{wf}</p>
      <h1 className="t-h1 text-ink">{title}</h1>
      <p className="t-body-lg mt-2 max-w-3xl text-ink-muted">{subtitle}</p>
    </div>
  );
}

/** Demo section with a stable id (e.g. `wf-117`) and a heading, so each screen is addressable and testable. */
export function DemoSection({
  id,
  title,
  intro,
  children,
}: {
  id: string;
  title: string;
  intro?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="scroll-mt-6">
      <h2 id={`${id}-h`} className="t-h2 text-ink">
        {title}
      </h2>
      {intro ? <p className="t-body mt-1 max-w-3xl text-ink-muted">{intro}</p> : null}
      <div className="mt-6 flex flex-col gap-6">{children}</div>
    </section>
  );
}

export function SubHeading({ children }: { children: ReactNode }) {
  return <h3 className="t-h3 text-ink">{children}</h3>;
}
