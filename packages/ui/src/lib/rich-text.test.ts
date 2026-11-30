import { describe, expect, it } from "vitest";
import { isRichTextEmpty, normaliseLink, richTextShortcut, richTextToPlain } from "./rich-text";

const key = (
  k: string,
  mods: Partial<{ ctrl: boolean; meta: boolean; shift: boolean; alt: boolean }>,
  code?: string,
) => ({
  key: k,
  ...(code ? { code } : {}),
  ctrlKey: Boolean(mods.ctrl),
  metaKey: Boolean(mods.meta),
  shiftKey: Boolean(mods.shift),
  altKey: Boolean(mods.alt),
});

describe("normaliseLink", () => {
  it("accepts http(s) and mailto, adding https:// to bare domains", () => {
    expect(normaliseLink("https://tenzen.shop/suppliers")).toBe("https://tenzen.shop/suppliers");
    expect(normaliseLink("  example.com/catalogue ")).toBe("https://example.com/catalogue");
    expect(normaliseLink("sales@example.com")).toBe("mailto:sales@example.com");
    expect(normaliseLink("mailto:sales@example.com")).toBe("mailto:sales@example.com");
  });
  it("rejects script and data schemes, whitespace tricks and junk", () => {
    expect(normaliseLink("javascript:alert(1)")).toBeNull();
    expect(normaliseLink("JaVaScRiPt:alert(1)")).toBeNull();
    expect(normaliseLink("java\tscript:alert(1)")).toBeNull();
    expect(normaliseLink("data:text/html,<b>x</b>")).toBeNull();
    expect(normaliseLink("vbscript:msgbox")).toBeNull();
    expect(normaliseLink("")).toBeNull();
    expect(normaliseLink("not a url")).toBeNull();
    expect(normaliseLink("localhostish")).toBeNull();
  });
});

describe("richTextShortcut", () => {
  it("maps Mod+B / I / K on Ctrl and Cmd", () => {
    expect(richTextShortcut(key("b", { ctrl: true }))).toBe("bold");
    expect(richTextShortcut(key("I", { meta: true }))).toBe("italic");
    expect(richTextShortcut(key("k", { ctrl: true }))).toBe("link");
  });
  it("maps Mod+Shift+7/8 to lists by code or key", () => {
    expect(richTextShortcut(key("&", { ctrl: true, shift: true }, "Digit7"))).toBe(
      "insertOrderedList",
    );
    expect(richTextShortcut(key("*", { meta: true, shift: true }))).toBe("insertUnorderedList");
  });
  it("ignores plain keys, Alt combos and unknown shortcuts", () => {
    expect(richTextShortcut(key("b", {}))).toBeNull();
    expect(richTextShortcut(key("b", { ctrl: true, alt: true }))).toBeNull();
    expect(richTextShortcut(key("u", { ctrl: true }))).toBeNull();
  });
});

describe("richTextToPlain / isRichTextEmpty", () => {
  it("strips tags and decodes entities", () =>
    expect(richTextToPlain("<p>Jute &amp; <b>cotton</b></p><ul><li>A</li><li>B</li></ul>")).toBe(
      "Jute & cotton\nA\nB",
    ));
  it("treats empty markup as empty", () => {
    expect(isRichTextEmpty("<p><br></p>")).toBe(true);
    expect(isRichTextEmpty("&nbsp;")).toBe(true);
    expect(isRichTextEmpty(undefined)).toBe(true);
    expect(isRichTextEmpty("<p>x</p>")).toBe(false);
  });
});
