"use client";
import { forwardRef } from "react";
import { Button, type ButtonProps } from "@tenzen/ui";
import { useHydrated } from "./use-hydrated";

/**
 * The submit button of the auth and onboarding forms: a `Button type="submit"` that stays disabled until the page has
 * hydrated (QA-07), so an early click is never lost and the form never falls back to a native submit.
 */
export const SubmitButton = forwardRef<HTMLButtonElement, Omit<ButtonProps, "type">>(function SubmitButton(
  { disabled, ...props },
  ref,
) {
  const hydrated = useHydrated();
  return <Button ref={ref} {...props} type="submit" disabled={Boolean(disabled) || !hydrated} />;
});
