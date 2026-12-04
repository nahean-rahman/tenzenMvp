// Server-side access for the M5 Finance console pages (T5-15). View key `admin.finance.view` (Super Admin, Finance);
// the caps choose which actions the screens offer: clear / hold / release / record receipt (`admin.finance.clear`),
// settle (`admin.finance.settle`), exports (`admin.finance.export`), record refund (`admin.finance.refund_record`) and
// the Payments & FX link (`admin.settings.fx_rates`). Every endpoint checks again (BR-GEN-09).
import { adminPageAccess } from "@/components/admin/common/access";

export async function financePageAccess() {
  const a = await adminPageAccess(
    "admin.finance.view",
    [
      "admin.finance.clear",
      "admin.finance.settle",
      "admin.finance.export",
      "admin.finance.refund_record",
      "admin.settings.fx_rates",
    ] as const,
    ["FF_PLATFORM_FEE"] as const,
  );
  if (!a.ok) return a;
  return {
    ok: true as const,
    userId: a.userId,
    caps: {
      clear: a.caps["admin.finance.clear"],
      settle: a.caps["admin.finance.settle"],
      export: a.caps["admin.finance.export"],
      refund: a.caps["admin.finance.refund_record"],
    },
    showCurrency: a.caps["admin.settings.fx_rates"],
    platformFee: a.flags.FF_PLATFORM_FEE,
  };
}
