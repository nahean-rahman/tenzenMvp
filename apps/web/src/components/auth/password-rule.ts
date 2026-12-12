import { LIBRARY_DEFAULTS } from "@tenzen/shared";

/** The password rule in force, as CFG-01 `auth` reports it (B-24 / BR-AUTH-12: stricter while FF_AUTH_POLICY is on). */
export interface PasswordRule {
  minLength: number;
  /** BR-AUTH-12: show the strength meter under new-password fields. */
  strengthMeter: boolean;
}

type ConfigResult = { ok: boolean; data?: unknown };

export function passwordRuleOf(cfg: ConfigResult): PasswordRule {
  const auth = cfg.ok
    ? (cfg.data as { auth?: { passwordMinLength?: number; passwordStrengthMeter?: boolean } } | undefined)?.auth
    : undefined;
  return {
    minLength: auth?.passwordMinLength ?? LIBRARY_DEFAULTS.passwordMinLength,
    strengthMeter: auth?.passwordStrengthMeter === true,
  };
}
