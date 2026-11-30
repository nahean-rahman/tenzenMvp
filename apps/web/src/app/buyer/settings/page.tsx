import { redirect } from "next/navigation";

/** `/buyer/settings` opens the first tab (spec 03 §C lists the tab routes only). */
export default function BuyerSettingsIndex(): never {
  redirect("/buyer/settings/profile");
}
