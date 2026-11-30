import type { Metadata } from "next";
import { StaffSignInPage } from "@/components/auth/staff-sign-in-page";

export const metadata: Metadata = {
  title: "Sign in | Support Console | Tenzen.shop",
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";

/**
 * WF-076 support sign-in: staff email + password + mandatory TOTP (BR-AUTH-14). The wireframe's "Continue with
 * Google Workspace SSO" is not built (BR-AUTH-15 rejected; ADR-001 Google sign-in off).
 */
export default async function SupportSignInPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <StaffSignInPage console="support" searchParams={await searchParams} />;
}
