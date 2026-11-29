"use client";
import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/**
 * False in the server HTML and during hydration, true once React owns the page (QA-07). Submit buttons of the auth
 * and onboarding forms are disabled until then: a click before hydration would otherwise be lost (or fall back to a
 * native GET submit that puts the field values in the URL). A disabled default button also blocks implicit
 * submission with Enter.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
