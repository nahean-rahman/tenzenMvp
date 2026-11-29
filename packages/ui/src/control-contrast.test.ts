/// <reference types="node" />
/**
 * A11Y-01 / ADR-DS-003 guard (WCAG 1.4.11 non-text contrast). axe does not check control borders, so this test
 * computes the ratios from the GENERATED token data (tokens.json + D-16 additions) and fails if a control boundary
 * token drops below 3:1 on either surface controls sit on, or if a control file goes back to a decorative border.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CONTROL_BORDER_TOKENS, CONTROL_SURFACE_TOKENS } from "./components/ui-classes";
import { colorTokens } from "./tokens.generated";

const hex = (name: string): string => {
  const t = colorTokens.find((c) => c.name === name);
  if (!t) throw new Error(`token ${name} is not in tokens.generated.ts`);
  return t.value;
};

/** WCAG 2.x relative luminance of an sRGB #rrggbb colour. */
function luminance(h: string): number {
  const m = /^#([0-9a-f]{6})$/i.exec(h);
  if (!m) throw new Error(`not a #rrggbb colour: ${h}`);
  const n = parseInt(m[1]!, 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe("contrast helper", () => {
  it("matches known WCAG values", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#ffffff", "#ffffff")).toBeCloseTo(1, 5);
    // The A11Y-01 finding: the old border was 1.46:1 on white.
    expect(contrast(hex("line-strong"), hex("surface-raised"))).toBeLessThan(3);
  });
});

describe("A11Y-01 control boundaries reach 3:1 (WCAG 1.4.11)", () => {
  for (const [state, token] of Object.entries(CONTROL_BORDER_TOKENS)) {
    for (const surface of CONTROL_SURFACE_TOKENS) {
      it(`${state} border (${token}) vs ${surface} >= 3:1`, () => {
        expect(contrast(hex(token), hex(surface))).toBeGreaterThanOrEqual(3);
      });
    }
  }
  it("the Switch off-track (ink-subtle) is >= 3:1 against its white thumb", () => {
    expect(contrast(hex("ink-subtle"), hex("surface-raised"))).toBeGreaterThanOrEqual(3);
  });
});

describe("control components use the control border recipe, not decorative lines", () => {
  const read = (f: string) =>
    readFileSync(fileURLToPath(new URL(`./components/${f}`, import.meta.url)), "utf8");
  it("controlBorder() resolves to the guarded tokens", async () => {
    const { controlBorder } = await import("./components/ui-classes");
    expect(controlBorder()).toContain(`border-${CONTROL_BORDER_TOKENS.rest}`);
    expect(controlBorder()).toContain(`hover:border-${CONTROL_BORDER_TOKENS.hover}`);
    expect(controlBorder(true)).toContain(`border-${CONTROL_BORDER_TOKENS.invalid}`);
  });
  for (const f of [
    "choice.tsx",
    "combobox.tsx",
    "date-picker.tsx",
    "inputs.tsx",
    "select.tsx",
    "ui-classes.ts",
  ]) {
    it(`${f} has no line/line-strong control borders`, () => {
      // Popup surfaces (tz-menu listboxes) are not control boundaries and may keep the decorative line.
      const offenders = read(f)
        .split("\n")
        .filter((l: string) => !l.includes("tz-menu"))
        .filter((l: string) => /(?:^|[\s"'`:])(?:border|bg)-line(?:-strong)?\b/.test(l));
      expect(offenders).toEqual([]);
    });
  }
});
