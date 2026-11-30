// ME-02: switch the active workspace; only the caller's own workspaces are accepted (403 otherwise).
import { activeWorkspaceSchema } from "@tenzen/shared";
import { getFlags } from "@/server/flags";
import { route } from "@/server/http/route";
import { meDto, setActiveWorkspace } from "@/server/services/me";

export const dynamic = "force-dynamic";

export const PUT = route(
  async ({ session, body, ip, userAgent }) => {
    await setActiveWorkspace(session, body.workspace, { ip, userAgent });
    return { body: meDto(session, await getFlags()) };
  },
  {
    auth: "user",
    permission: "account.workspace.switch",
    body: activeWorkspaceSchema,
    rateLimit: "write",
  },
);
