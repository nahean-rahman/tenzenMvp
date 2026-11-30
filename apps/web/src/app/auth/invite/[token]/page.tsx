import type { Metadata } from "next";
import { LIBRARY_DEFAULTS, invitationTokenSchema } from "@tenzen/shared";
import { InviteAccept } from "@/components/auth/invite-accept";
import { getPublicConfig } from "@/components/shell/session";
import { getCurrentUser } from "@/server/guards";

export const metadata: Metadata = {
  title: "Accept Invitation | Tenzen.shop",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";

/**
 * `/auth/invite/:token` (CTO decision 4, WF-131/132 auth layout): team invitations (WF-037) and staff invitations
 * (WF-059). The token is checked with TEAM-08 in the browser (sent in the body, never re-logged in a query); a
 * malformed token shows the invalid state without a request.
 */
export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const valid = invitationTokenSchema.safeParse(token).success && /^[A-Za-z0-9_-]+$/.test(token);
  const [ctx, cfg] = await Promise.all([getCurrentUser(), getPublicConfig()]);
  const minLength =
    (cfg.ok
      ? (cfg.data as { auth?: { passwordMinLength?: number } }).auth?.passwordMinLength
      : null) ?? LIBRARY_DEFAULTS.passwordMinLength;
  return (
    <div data-testid="invite-page">
      <InviteAccept
        token={valid ? token : ""}
        signedInEmail={ctx?.user.email ?? null}
        passwordMinLength={minLength}
      />
    </div>
  );
}
