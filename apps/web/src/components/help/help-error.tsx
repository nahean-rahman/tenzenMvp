"use client";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { ErrorState } from "@tenzen/ui";

/** Spec 10 error state for a server-rendered help section: message, reference and Try Again (re-renders the page). */
export function HelpLoadError({
  title,
  errorRef,
  headingLevel = 2,
}: {
  title: string;
  errorRef: string;
  headingLevel?: 1 | 2;
}) {
  const router = useRouter();
  const [, start] = useTransition();
  return (
    <div data-testid="help-load-error">
      <ErrorState
        headingLevel={headingLevel}
        title={title}
        message="Something went wrong on our side. Try again in a moment."
        errorRef={errorRef}
        onRetry={() => start(() => router.refresh())}
      />
    </div>
  );
}
