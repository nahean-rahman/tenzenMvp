import { notFound } from "next/navigation";

// Unbuilt or unknown /buyer/* paths still pass through the buyer layout guard (sign-in redirect / permission denied)
// and then show the in-portal 404.
export default function BuyerUnknownPage(): never {
  notFound();
}
