"use client";
import { LogIn, UserPlus } from "lucide-react";
import Link from "@/components/link";
import { Button, Dialog } from "@tenzen/ui";

export interface AuthPromptProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** e.g. "Sign in to send an inquiry". */
  title: string;
  description: string;
  /** `/auth/sign-in?next=…` carrying the `resume` action (BR-AUTH-16). */
  signInHref: string;
}

/**
 * BR-AUTH-16 auth modal for a guest who triggered a gated action. "Sign in" returns to the same page with the action
 * resumed; "Create a buyer account" starts sign-up (email verification and company setup come first, so the action is
 * not resumed from there).
 */
export function AuthPrompt({
  open,
  onOpenChange,
  title,
  description,
  signInHref,
}: AuthPromptProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      size="sm"
      mobileSheet="auto"
    >
      <div className="flex flex-col gap-3" data-testid="auth-prompt">
        <Button asChild variant="primary" size="lg" fullWidth>
          <Link href={signInHref} data-testid="auth-prompt-sign-in">
            <LogIn aria-hidden="true" size={18} />
            Sign In
          </Link>
        </Button>
        <Button asChild variant="outline" size="lg" fullWidth>
          <Link href="/auth/sign-up?type=buyer" data-testid="auth-prompt-sign-up">
            <UserPlus aria-hidden="true" size={18} />
            Create a Buyer Account
          </Link>
        </Button>
      </div>
    </Dialog>
  );
}
