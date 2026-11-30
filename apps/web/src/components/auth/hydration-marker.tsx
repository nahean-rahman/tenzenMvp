"use client";
import { useEffect } from "react";

/** Marks <html data-auth-ready> once the auth screens are interactive (hydrated); e2e waits on it. */
export function HydrationMarker() {
  useEffect(() => {
    document.documentElement.dataset.authReady = "true";
  }, []);
  return null;
}
