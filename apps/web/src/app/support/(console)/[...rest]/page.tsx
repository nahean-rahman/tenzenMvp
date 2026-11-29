import { notFound } from "next/navigation";

// Unknown /support/* paths pass through the console layout guard first (sign-in redirect, 2FA step or permission
// denied), then show the in-console 404. /support/sign-in is a static route outside (console), so no redirect loop.
export default function SupportUnknownPage(): never {
  notFound();
}
