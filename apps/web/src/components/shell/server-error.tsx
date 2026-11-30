"use client";
import Link from "@/components/link";
import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";
import { Button } from "@tenzen/ui";
import { SiteFooter } from "./footer";
import { errorRef } from "./format";
import { BareHeader, SystemMessage } from "./system-pages";

/**
 * WF-123 500 page body (used by app/error.tsx and app/global-error.tsx). The reference is `ERR-` plus the start of
 * Next's error digest, which is also written to the server log, so support can find the failure. No stack traces are shown.
 */
export function ServerErrorView({
  digest,
  reset,
}: {
  digest?: string | undefined;
  reset: () => void;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const ref = errorRef(digest);
  useEffect(() => {
    document.getElementById("main")?.focus();
  }, []);
  return (
    <>
      <BareHeader />
      <main id="main" tabIndex={-1} className="outline-none">
        <SystemMessage
          code="500"
          title="Something went wrong on our side"
          testId="server-error"
          actions={
            <>
              <Button
                variant="primary"
                size="lg"
                loading={pending}
                onClick={() =>
                  start(() => {
                    router.refresh();
                    reset();
                  })
                }
              >
                Try Again
              </Button>
              <Button asChild variant="outline" size="lg">
                <Link href="/help">Contact Support</Link>
              </Button>
            </>
          }
        >
          <p>Your data is safe. Please try again in a moment.</p>
          <p className="mt-2">
            {ref ? (
              <>
                If it keeps happening, contact support with reference{" "}
                <span className="t-mono-id text-ink" data-testid="error-ref" data-digest={digest}>
                  {ref}
                </span>
                .
              </>
            ) : (
              "If it keeps happening, contact support."
            )}
          </p>
        </SystemMessage>
      </main>
      <SiteFooter />
    </>
  );
}
