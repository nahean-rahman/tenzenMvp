// Drift guard (CTO note, T1-08): the RichTextEditor (packages/ui) and the server sanitiser (packages/shared) must use
// the same allowlist. The canonical list lives in @tenzen/shared; this test fails if the editor's copy differs.
import { describe, expect, it } from "vitest";
import {
  RICH_TEXT_ALLOWED_ATTRIBUTES as SERVER_ATTRS,
  RICH_TEXT_ALLOWED_TAGS as SERVER_TAGS,
  sanitizeRichText,
} from "@tenzen/shared";
import {
  RICH_TEXT_ALLOWED_ATTRIBUTES as EDITOR_ATTRS,
  RICH_TEXT_ALLOWED_TAGS as EDITOR_TAGS,
} from "../../../../packages/ui/src/lib/rich-text";

describe("rich text allowlist: editor and server agree", () => {
  it("uses the same tags and attributes", () => {
    expect([...EDITOR_TAGS].sort()).toEqual([...SERVER_TAGS].sort());
    expect(EDITOR_ATTRS).toEqual(SERVER_ATTRS);
  });

  it("the server keeps every tag the editor can emit (normalised)", () => {
    for (const tag of EDITOR_TAGS) {
      const html = tag === "br" ? "x<br>" : tag === "a" ? '<a href="https://x.test/">x</a>' : `<${tag}>x</${tag}>`;
      expect(sanitizeRichText(html), tag).toMatch(/</);
    }
  });
});
