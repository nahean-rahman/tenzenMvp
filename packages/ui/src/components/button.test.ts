import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Button } from "./button";

const classOf = (html: string) => /class="([^"]*)"/.exec(html)?.[1]?.split(" ") ?? [];

describe("Button wrap (UX-M6-1)", () => {
  it("keeps a single line by default", () => {
    const cls = classOf(renderToStaticMarkup(h(Button, null, "Checkout")));
    expect(cls).toContain("whitespace-nowrap");
    expect(cls).not.toContain("py-2");
  });

  it("wraps long labels with vertical padding, centred, growing in height", () => {
    const cls = classOf(renderToStaticMarkup(h(Button, { wrap: true }, "Checkout A Very Long Supplier Name Ltd")));
    expect(cls).toEqual(expect.arrayContaining(["whitespace-normal", "py-2", "text-center", "h-auto"]));
    expect(cls).not.toContain("whitespace-nowrap");
  });
});
