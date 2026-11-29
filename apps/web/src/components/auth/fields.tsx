"use client";
import { Eye, EyeOff } from "lucide-react";
import { forwardRef, useState } from "react";
import { Input, cn, type InputProps } from "@tenzen/ui";
import { emailSchema, twoFactorVerifySchema } from "@tenzen/shared";

/** Password input with a show/hide toggle (WF-131). The toggle is a real button with a state-aware name. */
export const PasswordInput = forwardRef<HTMLInputElement, Omit<InputProps, "type" | "suffix">>(
  function PasswordInput(props, ref) {
    const [visible, setVisible] = useState(false);
    return (
      <Input
        ref={ref}
        {...props}
        type={visible ? "text" : "password"}
        suffix={
          <button
            type="button"
            onClick={() => setVisible((v) => !v)}
            aria-label={visible ? "Hide password" : "Show password"}
            data-testid="password-toggle"
            className="-mr-2 inline-flex size-9 items-center max-md:size-11 justify-center rounded-md text-ink-muted hover:bg-neutral-100 hover:text-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
          >
            {visible ? (
              <EyeOff aria-hidden="true" size={18} />
            ) : (
              <Eye aria-hidden="true" size={18} />
            )}
          </button>
        }
      />
    );
  },
);

/** One input for a 6-digit code (email OTP or TOTP): numeric keyboard, one-time-code autofill, digits only. */
export const CodeInput = forwardRef<
  HTMLInputElement,
  Omit<InputProps, "type" | "onChange" | "value"> & {
    value: string;
    onValueChange: (v: string) => void;
  }
>(function CodeInput({ value, onValueChange, className, ...rest }, ref) {
  return (
    <Input
      ref={ref}
      {...rest}
      type="text"
      inputMode="numeric"
      autoComplete="one-time-code"
      pattern="[0-9]*"
      maxLength={6}
      value={value}
      onChange={(e) => onValueChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
      className={cn("font-mono text-center text-[22px] tracking-[0.4em] md:text-[22px]", className)}
    />
  );
});

/** Friendly field messages; validity itself comes from the shared Zod schemas (@tenzen/shared). */
export function validateEmail(v: string): string | null {
  if (!v.trim()) return "Enter your email address.";
  return emailSchema.safeParse(v.trim()).success
    ? null
    : "Enter an email address like name@company.com.";
}

export function validateCode(v: string): string | null {
  if (!v) return "Enter the 6-digit code.";
  return twoFactorVerifySchema.shape.code.safeParse(v).success ? null : "The code has 6 digits.";
}
