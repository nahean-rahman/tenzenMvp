import { passwordStrength } from "@tenzen/shared";
import { cn } from "../cn";

/** Bar colours per level (design tokens only): 0 too short, 1 weak, 2 fair, 3 good, 4 strong. */
const LEVEL_FILL = ["bg-line-strong", "bg-error", "bg-warning", "bg-success", "bg-success-strong"] as const;

export interface PasswordStrengthMeterProps {
  password: string;
  minLength: number;
  /** The account e-mail: a password equal to it, or containing its local part, rates as too short or weak. */
  email?: string | null;
  className?: string;
  "data-testid"?: string;
}

/**
 * BR-AUTH-12 strength meter (WF-131 / WF-132 sign-up, WF-029 security): four segments and a text label, announced
 * politely. Advice only; the enforced rules (minimum length, not the e-mail) are checked by the form and the server.
 * Renders nothing until the user types.
 */
export function PasswordStrengthMeter({
  password,
  minLength,
  email,
  className,
  "data-testid": testId = "password-strength",
}: PasswordStrengthMeterProps) {
  if (!password) return null;
  const { level, label } = passwordStrength(password, { minLength, email });
  return (
    <div className={cn("flex items-center gap-3", className)} data-testid={testId} data-level={level}>
      <div className="flex flex-1 gap-1" aria-hidden="true">
        {[1, 2, 3, 4].map((i) => (
          <span
            key={i}
            className={cn("h-1.5 flex-1 rounded-full", i <= level ? LEVEL_FILL[level] : "bg-neutral-100")}
          />
        ))}
      </div>
      <span className="text-right text-xs text-ink-muted" aria-live="polite" data-testid={`${testId}-label`}>
        Password strength: <span className="font-medium text-ink">{label}</span>
      </span>
    </div>
  );
}
