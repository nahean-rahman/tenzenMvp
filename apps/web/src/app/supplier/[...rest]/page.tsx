import { notFound } from "next/navigation";

// Unbuilt or unknown /supplier/* paths still pass through the supplier layout guard (sign-in redirect / permission denied)
// and then show the in-portal 404.
export default function SupplierUnknownPage(): never {
  notFound();
}
