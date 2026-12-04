import { redirect } from "next/navigation";

/** `/supplier/settings` opens the first tab (03 §D lists the tab routes only). */
export default function SupplierSettingsIndex(): never {
  redirect("/supplier/settings/profile");
}
