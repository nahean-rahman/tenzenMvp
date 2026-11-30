"use client";
// BR-IMP-03: the read-only banner carries End Session for the whole view-as session (WF-060, WF-115). IMP-03 is the
// one write the overlay allows; it is idempotent and audit-logged by the server. Afterwards the staff member goes
// back to the user they were viewing in the Admin console.
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@tenzen/ui";
import { endImpersonation } from "../common/api";

export function ImpersonationExit({ targetUserId }: { targetUserId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <div className="flex items-center gap-2">
      {failed ? (
        <span role="alert" className="t-small text-error-strong">
          The session didn&apos;t end. Try again.
        </span>
      ) : null}
      <Button
        variant="secondary"
        size="sm"
        loading={busy}
        data-testid="impersonation-end"
        onClick={async () => {
          setBusy(true);
          setFailed(false);
          const r = await endImpersonation();
          if (!r.ok && r.status !== 401) {
            setBusy(false);
            setFailed(true);
            return;
          }
          // Server components re-render for the new route, so the console shell resolves the staff session again.
          router.replace(`/admin/users/${encodeURIComponent(targetUserId)}`);
          router.refresh();
        }}
      >
        End Session
      </Button>
    </div>
  );
}
