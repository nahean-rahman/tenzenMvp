import { expect, test } from "@playwright/test";
import { SG, isMobile } from "./helpers";

/** M0 accessibility/UX review fixes in the shared component library (A11Y-01/08/11/15, WF-118 nit). */
const URL = `${SG}/components`;

/** WCAG relative-luminance contrast of two rgb()/rgba() computed colours (alpha ignored: tokens are opaque). */
function contrast(a: string, b: string): number {
  const lum = (c: string) => {
    const [r, g, bl] = (c.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
    const ch = [r!, g!, bl!].map((v) => {
      const x = v / 255;
      return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

test.describe("@WF-126 control boundaries and targets", () => {
  test("@WF-126 input, select, combobox, checkbox, radio and switch boundaries are >= 3:1 (A11Y-01)", async ({
    page,
  }) => {
    await page.goto(URL);
    const s = page.locator("#wf-126");
    const controls = [
      s.getByRole("combobox", { name: "Incoterm" }),
      s.getByRole("combobox", { name: "Destination country" }),
      s.getByRole("textbox", { name: "Message to supplier" }),
      s.getByRole("checkbox", { name: "Send me quotation updates" }), // unchecked: rest border
      s.getByRole("radio", { name: "Air freight" }), // unchecked: rest border
    ];
    for (const c of controls) {
      const { border, bg } = await c.evaluate((el) => {
        const cs = getComputedStyle(el);
        // The colour behind the control: walk up to the first opaque background.
        let p: Element | null = el.parentElement;
        let bg = "rgb(255, 255, 255)";
        while (p) {
          const b = getComputedStyle(p).backgroundColor;
          if (b && !b.startsWith("rgba(0, 0, 0, 0)") && b !== "transparent") {
            bg = b;
            break;
          }
          p = p.parentElement;
        }
        return { border: cs.borderTopColor, bg };
      });
      expect(contrast(border, bg), `${border} on ${bg}`).toBeGreaterThanOrEqual(3);
    }
    // Switch off track vs its white thumb and the card behind it.
    const sw = s.getByRole("switch", { name: "Auto-reply when I am away" });
    await expect(sw).toHaveAttribute("data-state", "unchecked");
    const track = await sw.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(contrast(track, "rgb(255, 255, 255)")).toBeGreaterThanOrEqual(3);
  });

  test("@WF-126 breadcrumb links and chip remove buttons are 44px targets below 768px (A11Y-08)", async ({
    page,
  }) => {
    test.skip(!isMobile(page), "44px targets apply below 768px only");
    await page.goto(URL);
    const crumbs = page.getByRole("navigation", { name: "Breadcrumb" }).first().getByRole("link");
    expect(await crumbs.count()).toBeGreaterThan(0);
    for (const l of await crumbs.all()) {
      const b = (await l.boundingBox())!;
      expect(b.height).toBeGreaterThanOrEqual(44);
      expect(b.width).toBeGreaterThanOrEqual(44);
    }
    const remove = page.getByRole("button", { name: "Remove Verified Exporter" });
    const rb = (await remove.boundingBox())!;
    expect(rb.height).toBeGreaterThanOrEqual(44);
    expect(rb.width).toBeGreaterThanOrEqual(44);
  });

  test("@WF-126 Stepper is a labelled section, not a navigation landmark (A11Y-11)", async ({
    page,
  }) => {
    await page.goto(URL);
    await expect(page.getByRole("navigation", { name: "Progress" })).toHaveCount(0);
    const progress = page.getByRole("region", { name: "Progress" });
    await expect(progress).toBeVisible();
    await expect(progress.getByRole("listitem").nth(1)).toHaveAttribute("aria-current", "step");
  });

  test("@WF-126 combobox opens on ArrowDown or typing, not on focus (A11Y-15)", async ({
    page,
  }) => {
    await page.goto(URL);
    const combo = page.getByRole("combobox", { name: "Destination country" });
    await combo.focus();
    await expect(combo).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByRole("listbox")).toHaveCount(0);
    await page.keyboard.press("ArrowDown");
    await expect(combo).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByRole("listbox")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(combo).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("Alt+ArrowDown");
    await expect(combo).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Alt+ArrowUp");
    await expect(combo).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.type("ger");
    await expect(combo).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByRole("option")).toHaveCount(1);
  });
});

test.describe("@WF-118 confirm sheet on mobile", () => {
  test("@WF-118 a short confirmation is an auto-height bottom sheet below 768px, not full screen", async ({
    page,
  }) => {
    test.skip(!isMobile(page), "mobile sheet behaviour");
    await page.goto(URL);
    await page.getByRole("button", { name: "Reject order ORD-24031" }).click();
    const dlg = page.getByRole("alertdialog", { name: "Reject order ORD-24031?" });
    await expect(dlg).toBeVisible();
    await dlg.evaluate((el) =>
      Promise.all(el.getAnimations().map((a) => a.finished.catch(() => undefined))),
    );
    const vp = page.viewportSize()!;
    const b = (await dlg.boundingBox())!;
    expect(b.height).toBeLessThan(vp.height * 0.85);
    expect(Math.round(b.y + b.height)).toBe(vp.height); // anchored to the bottom
    expect(Math.round(b.width)).toBe(vp.width);
  });
});
