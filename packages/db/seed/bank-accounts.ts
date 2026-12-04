// Payout bank accounts for the seeded suppliers that have settlements (M5 UX-4, T5-28). FICTIONAL.
// Every seeded settlement snapshots a bank account's last 4 (BR-FIN-14); without a `supplier_bank_accounts` row the
// supplier's finance page said "Not on file" next to settlements paid to "•••• 0931". Each supplier below gets one
// primary account whose last 4 match its settlements.
// Encryption mirrors apps/web/src/server/bank-crypto.ts (version 2: AES-256-GCM, HKDF-SHA256 from
// BANK_DETAILS_ENCRYPTION_KEY; format byte | IV | tag | ciphertext). The key comes from the environment only; locally
// (APP_ENV development/test, never on Vercel) the app's documented dev-only key is used, as the app does. Without a key
// (e.g. a staging seed run without the secret) the rows are skipped, never written with a key the app can't read.
// Idempotent: deterministic ids, ON CONFLICT DO NOTHING, and a supplier that already has an account keeps it.
import { createCipheriv, hkdfSync, randomBytes } from "node:crypto";
import { M5_SETTLEMENTS } from "./data/money-support";
import { insertMany, log, uid, type Db } from "./helpers";
import { supplierUser } from "./trade";

/** Same public dev-only constant as apps/web/src/env.ts (DEV_ONLY_BANK_DETAILS_ENCRYPTION_KEY); not a secret. */
const DEV_ONLY_BANK_DETAILS_ENCRYPTION_KEY =
  "dev-only-bank-details-key-not-for-staging-or-production-00";
const ENC_KEY_VERSION = 2;
const FORMAT = 1;

/** Supplier → last 4 of the account its settlements were paid to (spec 11 STL-0409 / STL-0412 and the M5 rows). */
export const SEED_BANK_ACCOUNTS: { supplier: string; last4: string; bank: string }[] = [
  { supplier: "SUP-1006", last4: "5390", bank: "Meghna Example Bank PLC" }, // STL-0412
  { supplier: "SUP-1012", last4: "7744", bank: "Jamuna Example Bank PLC" }, // STL-0409
  ...M5_SETTLEMENTS.map((s, i) => ({
    supplier: s.supplier,
    last4: s.bankLast4,
    bank:
      ["Karnaphuli Example Bank PLC", "Surma Example Bank PLC", "Teesta Example Bank PLC"][i % 3] ??
      "Example Bank PLC",
  })),
];

function bankKey(): Buffer | null {
  const fromEnv = process.env.BANK_DETAILS_ENCRYPTION_KEY;
  const appEnv = process.env.APP_ENV ?? "development";
  const local = process.env.VERCEL !== "1" && (appEnv === "development" || appEnv === "test");
  const secret = fromEnv || (local ? DEV_ONLY_BANK_DETAILS_ENCRYPTION_KEY : null);
  return secret
    ? Buffer.from(hkdfSync("sha256", secret, "tenzen.shop", "supplier-bank-account:v2", 32))
    : null;
}

function encrypt(key: Buffer, plain: string): Uint8Array<ArrayBuffer> {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return new Uint8Array(Buffer.concat([Buffer.from([FORMAT]), iv, cipher.getAuthTag(), ct]));
}

/** A fictional 13-digit account number ending in `last4` (deterministic per supplier). */
function accountNumber(supplier: string, last4: string): string {
  const n = supplier.replace(/\D/g, "").padStart(4, "0");
  return `20${n}000${last4}`.padStart(13, "0");
}

export async function seedSupplierBankAccounts(db: Db): Promise<void> {
  const key = bankKey();
  if (!key) {
    log("supplier bank accounts skipped (no BANK_DETAILS_ENCRYPTION_KEY)", 0);
    return;
  }
  const suppliers = await db.supplierCompany.findMany({
    where: { id: { in: SEED_BANK_ACCOUNTS.map((b) => uid(b.supplier)) } },
    select: {
      id: true,
      legalName: true,
      bankAccounts: { where: { deletedAt: null }, select: { id: true } },
    },
  });
  const byId = new Map(suppliers.map((s) => [s.id, s]));
  const rows = SEED_BANK_ACCOUNTS.filter((b) => {
    const s = byId.get(uid(b.supplier));
    return s !== undefined && s.bankAccounts.length === 0;
  });
  await insertMany("supplier bank accounts (M5)", rows, (batch) =>
    db.supplierBankAccount.createMany({
      skipDuplicates: true,
      data: batch.map((b) => ({
        id: uid(`bank:${b.supplier}`),
        supplierId: uid(b.supplier),
        bankName: b.bank,
        accountNameEnc: encrypt(key, byId.get(uid(b.supplier))?.legalName ?? b.supplier),
        accountNumberEnc: encrypt(key, accountNumber(b.supplier, b.last4)),
        last4: b.last4,
        encKeyVersion: ENC_KEY_VERSION,
        isPrimary: true,
        createdById: supplierUser(b.supplier),
      })),
    }),
  );
}
