import { notFound } from "next/navigation";
import { getEnv } from "@/env";

/** The styleguide exists only outside production (returns a 404 when APP_ENV=production). */
export function assertStyleguideEnabled(): void {
  if (getEnv().APP_ENV === "production") notFound();
}
