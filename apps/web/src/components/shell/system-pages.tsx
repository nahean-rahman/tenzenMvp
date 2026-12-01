import Link from "@/components/link";
import type { ReactNode } from "react";
import { Button, Logo } from "@tenzen/ui";

/** Big status code + headline + copy + actions, shared by the 404 and 500 pages (WF-122, WF-123). */
export function SystemMessage({
  code,
  title,
  children,
  actions,
  testId,
}: {
  code: string;
  title: string;
  children: ReactNode;
  actions: ReactNode;
  testId: string;
}) {
  return (
    <section
      className="mx-auto flex max-w-2xl flex-col items-center px-4 py-16 text-center md:py-24"
      data-testid={testId}
    >
      <p className="font-display text-[64px] leading-none font-extrabold text-brand-orange-ink md:text-[96px]">
        {code}
      </p>
      <h1 className="t-h1 mt-4 text-ink">{title}</h1>
      <div className="t-body-lg mt-3 max-w-xl text-ink-muted">{children}</div>
      <div className="mt-8 flex w-full flex-col justify-center gap-3 md:w-auto md:flex-row md:flex-wrap">
        {actions}
      </div>
    </section>
  );
}

export function NotFoundContent() {
  return (
    <SystemMessage
      code="404"
      title="We couldn't find that page"
      testId="not-found"
      actions={
        <>
          <Button asChild variant="primary" size="lg">
            <Link href="/">Go to Homepage</Link>
          </Button>
          <Button asChild variant="outline" size="lg">
            {/* Product search ships in M2; until then the homepage is where browsing starts. */}
            <Link href="/">Browse Products</Link>
          </Button>
          <Button asChild variant="ghost" size="lg">
            <Link href="/help">Contact Support</Link>
          </Button>
        </>
      }
    >
      <p>
        The link may be broken or the listing may have been removed. Go back to the homepage, or
        visit the Help Center if you need a hand.
      </p>
    </SystemMessage>
  );
}

/** Minimal top bar for pages that render without the data-loading shells (error boundaries). */
export function BareHeader() {
  return (
    <header className="border-b border-line bg-surface-raised">
      <div className="mx-auto flex h-16 max-w-[1280px] items-center px-4 md:px-8">
        <Link
          href="/"
          aria-label="Tenzen home"
          className="inline-flex rounded-md focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
        >
          <Logo />
        </Link>
      </div>
    </header>
  );
}
