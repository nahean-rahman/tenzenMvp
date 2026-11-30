import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SignInForm } from "@/components/auth/sign-in-form";
import { safeNext, withNextParam } from "@/lib/safe-next";
import { getCurrentUser } from "@/server/guards";

export const metadata: Metadata = { title: "Sign In | Tenzen.shop" };
export const dynamic = "force-dynamic";

type Search = Promise<Record<string, string | string[] | undefined>>;

/** WF-131 sign in for buyers and suppliers. */
export default async function SignInPage({ searchParams }: { searchParams: Search }) {
  const sp = await searchParams;
  const next = safeNext(sp.next);
  const reason = typeof sp.reason === "string" ? sp.reason : null;
  // Already signed in: go straight to the destination (or the default workspace).
  if (await getCurrentUser()) redirect(withNextParam("/auth/continue", next));
  const notice =
    reason === "timeout" || reason === "suspended" ? reason : sp.reset === "done" ? "reset" : null;

  return (
    <div
      className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,460px)] lg:gap-8"
      data-testid="sign-in-page"
    >
      <section className="relative flex overflow-hidden rounded-xl bg-night-deep lg:min-h-[520px]">
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-[radial-gradient(circle_at_20%_20%,var(--night-active),transparent_60%)]"
        />
        <div className="relative mt-auto flex flex-col gap-2 p-6 md:p-8">
          <h1 className="t-h1 text-on-night">Welcome back to Tenzen</h1>
          <p className="t-body-lg text-on-night-muted">
            One sign-in for buyers and suppliers. We take you to your own workspace.
          </p>
        </div>
      </section>
      <SignInForm next={next} notice={notice} />
    </div>
  );
}
