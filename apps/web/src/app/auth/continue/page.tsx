import { redirect } from "next/navigation";
import { getCurrentUser } from "@/server/guards";
import { continueTarget } from "@/server/continue-target";
import { safeNext } from "@/lib/safe-next";

export const dynamic = "force-dynamic";

type Search = Promise<Record<string, string | string[] | undefined>>;

/**
 * Post-sign-in router (BR-AUTH-17): validated `next`, else the user's active workspace from the session (ME-01
 * data; staff consoles open at the first page the role can see, T1-00), else onboarding for the account type chosen
 * at sign-up. Staff without 2FA in this session go to the console 2FA step first (BR-AUTH-01). Never renders.
 */
export default async function ContinuePage({ searchParams }: { searchParams: Search }) {
  const next = safeNext((await searchParams).next);
  redirect(continueTarget(await getCurrentUser(), next));
}
