// BR-DISC-19 (approved D-31, B-63): mounts the browser-side guest-history merge (RECV-02 `{ items }`) for a signed-in
// caller who may keep a recently viewed list (`account.saved.manage`), outside read-only impersonation, while
// FF_GUEST_RECENTLY_VIEWED is on. The marketplace and buyer layouts render it, so the merge runs on the first page
// after sign-in wherever the sign-in redirect lands. The server re-checks everything on the call.
import { can } from "@tenzen/shared";
import { getFlags } from "@/server/flags";
import { getCurrentUser } from "@/server/guards";
import { GuestRecentMerge } from "./guest-recently-viewed";

async function mayMerge(): Promise<boolean> {
  try {
    const [session, flags] = await Promise.all([getCurrentUser(), getFlags()]);
    if (!session || !flags.FF_GUEST_RECENTLY_VIEWED) return false;
    return !session.principal.impersonation && can(session.principal, "account.saved.manage");
  } catch {
    return false;
  }
}

export async function GuestRecentMergeGate() {
  return (await mayMerge()) ? <GuestRecentMerge /> : null;
}
