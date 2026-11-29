import { Store } from "lucide-react";
import Link from "next/link";
import { Button, EmptyState } from "@tenzen/ui";

// The full homepage (WF-001) is built later; until then the marketplace shell is reachable from here.
export default function HomePage() {
  return (
    <div className="mx-auto flex max-w-[1280px] flex-col gap-8 px-4 py-10 md:px-8 md:py-16">
      <div className="max-w-2xl">
        <h1 className="t-h1 text-ink">Source from verified Bangladeshi manufacturers</h1>
        <p className="t-body-lg mt-3 text-ink-muted">
          Tenzen.shop connects international and domestic buyers with document-checked suppliers and
          exporters.
        </p>
      </div>
      <EmptyState
        icon={<Store size={24} />}
        title="The full marketplace homepage is coming soon"
        description="Featured suppliers, products and categories will appear here. Create a buyer account now to be ready when listings open."
        action={
          <Button asChild variant="primary">
            <Link href="/auth/sign-up?type=buyer">Create a Buyer Account</Link>
          </Button>
        }
      />
    </div>
  );
}
