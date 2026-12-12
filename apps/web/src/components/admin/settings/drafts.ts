// SET-02 editors: a setting value ⇄ the form draft (06 §14; M5 scope §9 D12). Plain module (unit-tested).
import type { SettingValue } from "@tenzen/shared";

export type Draft =
  | { kind: "maintenance"; enabled: boolean; message: string; until: string }
  | { kind: "days"; text: string }
  /** BR-FIN-07 (approved D-31, B-17): `fees.platform_fee_percent`, 0–100 with at most two decimals. */
  | { kind: "percent"; text: string }
  | { kind: "list"; text: string; upper: boolean };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** ISO date-time → `YYYY-MM-DDTHH:mm` for a datetime-local input (viewer's time zone). */
function toLocalInput(iso: unknown): string {
  if (typeof iso !== "string") return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function draftOf(v: SettingValue): Draft | null {
  if (!v.editable) return null;
  if (v.key === "system.maintenance") {
    const m = isRecord(v.value) ? v.value : {};
    return {
      kind: "maintenance",
      enabled: m.enabled === true,
      message: typeof m.message === "string" ? m.message : "",
      until: toLocalInput(m.until),
    };
  }
  if (v.key === "fees.platform_fee_percent") return { kind: "percent", text: typeof v.value === "number" ? String(v.value) : "0" };
  if (typeof v.value === "number") return { kind: "days", text: String(v.value) };
  if (Array.isArray(v.value)) {
    return { kind: "list", text: v.value.map(String).join("\n"), upper: v.key === "marketplace.supported_countries" };
  }
  return null;
}

const splitList = (text: string, upper: boolean) =>
  text
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => (upper ? s.toUpperCase() : s));

/** Draft → SET-02 value, or a client-side message (the server validates again). */
export function valueOf(d: Draft): { ok: true; value: unknown } | { ok: false; message: string } {
  switch (d.kind) {
    case "maintenance": {
      let until: string | null = null;
      if (d.until) {
        const t = new Date(d.until);
        if (Number.isNaN(t.getTime())) return { ok: false, message: "Enter a valid end time." };
        until = t.toISOString();
      }
      if (d.message.trim().length > 500) return { ok: false, message: "Keep the message to 500 characters." };
      return { ok: true, value: { enabled: d.enabled, message: d.message.trim() || null, until } };
    }
    case "days": {
      const n = Number(d.text);
      if (!/^\d+$/.test(d.text.trim()) || n < 1 || n > 60) return { ok: false, message: "Enter whole days from 1 to 60." };
      return { ok: true, value: n };
    }
    case "percent": {
      const t = d.text.trim().replace(/%$/, "").trim();
      if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return { ok: false, message: "Enter a percentage from 0 to 100 with at most two decimals." };
      const n = Number(t);
      if (n > 100) return { ok: false, message: "Enter a percentage from 0 to 100 with at most two decimals." };
      return { ok: true, value: n };
    }
    case "list": {
      const items = splitList(d.text, d.upper);
      if (new Set(items).size !== items.length) return { ok: false, message: "Each value at most once." };
      if (d.upper && items.some((c) => !/^[A-Z]{2}$/.test(c)))
        return { ok: false, message: "Use two-letter ISO country codes, e.g. US, DE, BD." };
      return { ok: true, value: items };
    }
  }
}
