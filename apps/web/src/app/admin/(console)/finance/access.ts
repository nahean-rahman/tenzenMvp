// Server-side access for the M5 Finance console pages (T5-15). View key `admin.finance.view` (Super Admin, Finance);
// the caps choose which actions the screens offer: clear / hold / release / record receipt (`admin.finance.clear`),
// settle (`admin.finance.settle`), exports (`admin.finance.export`), record refund (`admin.finance.refund_record`) and
// the Payments & FX link (`admin.settings.fx_rates`). Every endpoint checks again (BR-GEN-09). D-31: the flags of the
// approved finance defaults (FF_BANK_RECONCILIATION B-18, FF_PAYMENT_INSTALMENTS B-13, FF_REFUND_OUTCOMES B-97) and
// whether the viewer holds the Finance role (B-106: only Finance gives a second settlement approval).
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
    ["FF_PLATFORM_FEE", "FF_BANK_RECONCILIATION", "FF_PAYMENT_INSTALMENTS", "FF_REFUND_OUTCOMES"] as const,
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
      reconciliation: a.flags.FF_BANK_RECONCILIATION,
      instalments: a.flags.FF_PAYMENT_INSTALMENTS,
      refundOutcomes: a.flags.FF_REFUND_OUTCOMES,
      financeRole: a.staffRoles.includes("finance"),
    },
    showCurrency: a.caps["admin.settings.fx_rates"],
    platformFee: a.flags.FF_PLATFORM_FEE,
  };
}
