// D-33 controlled soft launch: server-side gate on self-registration (AUTH-01 POST /api/auth/sign-up/email).
// Hiding the sign-up link is not access control, so the auth wrapper refuses unlisted e-mails here.
// Company invitations (TEAM-09 /api/v1/invitations/register) and staff accounts created by admins do not pass
// through AUTH-01 and are unaffected.
import type { Env } from "@/env";

export type SignUpRefusal = "closed" | "not_allowlisted";

/** Why AUTH-01 must refuse this e-mail, or null when self-registration is allowed. */
export function signUpRefusal(
  rawEmail: unknown,
  env: Pick<Env, "SIGNUP_MODE" | "SIGNUP_ALLOWLIST">,
): SignUpRefusal | null {
  if (env.SIGNUP_MODE === "open") return null;
  if (env.SIGNUP_MODE === "closed") return "closed";
  const email = typeof rawEmail === "string" ? rawEmail.trim().toLowerCase() : "";
  const at = email.lastIndexOf("@");
  if (at < 1 || at === email.length - 1) return "not_allowlisted";
  const domain = email.slice(at);
  return env.SIGNUP_ALLOWLIST.some((entry) => entry === email || entry === domain) ? null : "not_allowlisted";
}
