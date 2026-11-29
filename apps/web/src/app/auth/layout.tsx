import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AuthShell } from "@/components/auth/auth-layout";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** Public auth screens (spec 03 §B): sign in, sign up, verify email, forgot / reset password. */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return <AuthShell>{children}</AuthShell>;
}
