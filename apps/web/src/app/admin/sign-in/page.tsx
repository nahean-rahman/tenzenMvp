import type { Metadata } from "next";
import { StaffSignInPage } from "@/components/auth/staff-sign-in-page";

export const metadata: Metadata = {
  title: "Sign in | Admin Console | Tenzen.shop",
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";

/** WF-056 admin sign-in; `?step=two-factor` is the WF-057 2FA step. Outside the (console) guard. */
export default async function AdminSignInPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <StaffSignInPage console="admin" searchParams={await searchParams} />;
}
