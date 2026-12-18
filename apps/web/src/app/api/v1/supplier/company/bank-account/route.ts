// SUP-03 masked bank account (access audited), SUP-04 set the bank account (encrypted at rest; D-25 J4). SUP-04 needs
// the caller's current password (step-up, security S-04) and counts against the `auth` rate class (10/min).
import { bankAccountUpdateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { getSupplierBankAccount, putSupplierBankAccount } from "@/server/services/supplier-company";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ session, ip, userAgent }) => ({ body: await getSupplierBankAccount(session, { ip, userAgent }) }),
  { auth: "user", permission: "supplier.bank.manage", rateLimit: "read" },
);

export const PUT = route(
  async ({ session, body, ip, userAgent }) => ({ body: await putSupplierBankAccount(session, body, { ip, userAgent }) }),
  { auth: "user", permission: "supplier.bank.manage", body: bankAccountUpdateSchema, rateLimit: "auth" },
);
