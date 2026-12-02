import type { Metadata } from "next";
import { LogIn, UserPlus } from "lucide-react";
import { redirect } from "next/navigation";
import { Breadcrumbs, Button, Card } from "@tenzen/ui";
import Link from "@/components/link";
import { getCurrentUser } from "@/server/guards";
import { privateMetadata } from "@/server/seo/metadata";

// Spec-only route (03 §A "Create RFQ (prompts login)"); private, never indexed (ADR-007 §4).
export const metadata: Metadata = privateMetadata("Post an RFQ");
export const dynamic = "force-dynamic";

/**
 * The query the entry points pass on to the wizard (`supplier`, `category`, `q`, and the home RFQ band's `quantity` /
 * `destination`); nothing else is forwarded. The wizard validates each value again.
 */
function forwarded(sp: Record<string, string | string[] | undefined>): string {
  const q = new URLSearchParams();
  for (const k of ["supplier", "category", "q", "quantity", "destination"] as const) {
    const v = sp[k];
    const s = (Array.isArray(v) ? v[0] : v)?.slice(0, 200);
    if (s) q.set(k, s);
  }
  const s = q.toString();
  return `/buyer/rfqs/new${s ? `?${s}` : ""}`;
}

/**
 * `/rfq/new` (03 §A; BR-RFQ-17): creating an RFQ needs sign-in. Signed-in users go straight to the wizard
 * (`/buyer/rfqs/new`, whose layout handles users without a buyer workspace). A guest gets the sign-in prompt; signing
 * in returns to the wizard with the same pre-selection (BR-AUTH-16 resume: `next` carries the query).
 * Reachable directly while FF_RELEASE_M3_QUOTING is off; the switch only hides the links to it (ADR-007 §8).
 */
export default async function PostRfqPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const target = forwarded(await searchParams);
  if (await getCurrentUser()) redirect(target);
  const signIn = `/auth/sign-in?${new URLSearchParams({ next: target }).toString()}`;
  return (
    <div
      className="mx-auto flex w-full max-w-[640px] flex-col gap-6 px-4 py-6 md:px-8 md:py-10"
      data-testid="rfq-auth-prompt"
    >
      <Breadcrumbs
        linkComponent={Link}
        items={[{ label: "Home", href: "/" }, { label: "Post an RFQ" }]}
      />
      <Card className="flex flex-col gap-4">
        <h1 className="t-h1 text-ink">Sign in to post an RFQ</h1>
        <p className="t-body-lg text-ink-muted">
          Describe what you need. Verified suppliers will send quotations. Sign in with your buyer
          account and you&apos;ll continue to the RFQ form.
        </p>
        <div className="flex flex-col gap-3 md:flex-row">
          <Button asChild variant="primary" size="lg">
            <Link href={signIn} data-testid="rfq-sign-in">
              <LogIn aria-hidden="true" size={18} />
              Sign In
            </Link>
          </Button>
          <Button asChild variant="outline" size="lg">
            <Link href="/auth/sign-up?type=buyer" data-testid="rfq-sign-up">
              <UserPlus aria-hidden="true" size={18} />
              Create a Buyer Account
            </Link>
          </Button>
        </div>
      </Card>
    </div>
  );
}
