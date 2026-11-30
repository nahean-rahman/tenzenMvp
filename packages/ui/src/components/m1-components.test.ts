/**
 * Server-render checks for the M1 shared components (T1-06, T1-07). The unit project runs in node (no DOM), so these
 * assert the static ARIA structure and text; interaction is covered by e2e/design-system/m1-components.spec.ts.
 */
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ConflictBanner } from "./conflict-banner";
import { DocumentChecklist } from "./document-checklist";
import { FieldDiff, FieldDiffList, valuesDiffer } from "./field-diff";
import { MediaGalleryEditor } from "./media-gallery-editor";
import { RichTextEditor } from "./rich-text-editor";
import { StatusTimeline } from "./timeline";
import { TreeEditor } from "./tree-editor";

const noop = () => undefined;
const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;

describe("StatusTimeline", () => {
  const html = renderToStaticMarkup(
    h(StatusTimeline, {
      label: "Status history",
      entries: [
        {
          id: "1",
          action: "Submitted for review",
          actor: "Rahim Uddin",
          actorRole: "Owner",
          at: "2026-11-24T10:00:00Z",
        },
        {
          id: "2",
          action: "Info requested",
          actor: "Verification team",
          at: "2026-11-25T08:00:00Z",
          note: "ERC copy is <cropped>",
          status: { domain: "verification", value: "info_requested" },
          current: true,
        },
      ],
    }),
  );
  it("is a labelled ordered list with one item per entry", () => {
    expect(html).toMatch(/^<ol aria-label="Status history"/);
    expect(count(html, /<li /g)).toBe(2);
  });
  it("shows actor, action and the product date format in <time>", () => {
    expect(html).toContain("Rahim Uddin");
    expect(html).toContain("(Owner)");
    expect(html).toMatch(/<time dateTime="2026-11-24T10:00:00.000Z"[^>]*>24 Nov 2026<\/time>/);
  });
  it("marks the current entry in text and aria-current, and escapes notes", () => {
    expect(html).toContain('aria-current="true"');
    expect(html).toContain(">Current<");
    expect(html).toContain("ERC copy is &lt;cropped&gt;");
    expect(html).toContain("Info Requested");
  });
  it("renders loading, empty and error states", () => {
    expect(
      renderToStaticMarkup(h(StatusTimeline, { label: "History", entries: [], loading: true })),
    ).toContain('aria-busy="true"');
    expect(renderToStaticMarkup(h(StatusTimeline, { label: "History", entries: [] }))).toContain(
      "No history yet",
    );
    const err = renderToStaticMarkup(
      h(StatusTimeline, { label: "History", entries: [], error: "Network down", onRetry: noop }),
    );
    expect(err).toContain('role="alert"');
    expect(err).toContain("Try Again");
  });
});

describe("ConflictBanner", () => {
  it("is a focusable named region (not a second alert) that names the resource, the editor, the date and offers reload + view changes", () => {
    const html = renderToStaticMarkup(
      h(ConflictBanner, {
        resource: "this supplier profile",
        changedBy: "Nusrat Jahan",
        changedAt: "2026-11-24T09:00:00Z",
        onReload: noop,
        onViewChanges: noop,
      }),
    );
    // A11Y-14: focus announces it; role="alert" on top made screen readers read it twice.
    expect(html).toContain('role="region"');
    expect(html).not.toContain('role="alert"');
    expect(html).toContain('tabindex="-1"');
    expect(html).toContain("Someone else changed this supplier profile");
    expect(html).toContain("by Nusrat Jahan");
    expect(html).toContain(">24 Nov 2026<");
    expect(html).toContain("Your changes were not saved.");
    expect(html).toContain("Reload Latest Version");
    expect(html).toContain("View Changes");
  });
  it("omits View Changes and shows a busy reload", () => {
    const html = renderToStaticMarkup(
      h(ConflictBanner, { resource: "product PRD-4401", onReload: noop, reloading: true }),
    );
    expect(html).not.toContain("View Changes");
    expect(html).toContain('aria-busy="true"');
  });
});

describe("FieldDiff", () => {
  it("labels both sides in text, uses del/ins, and flags the change", () => {
    const html = renderToStaticMarkup(
      h(
        FieldDiffList,
        { label: "Proposed changes", changedCount: 1 },
        h(FieldDiff, {
          label: "Legal name",
          current: "Rupali Jute Ltd",
          proposed: "Rupali Jute Mills Ltd",
        }),
      ),
    );
    expect(html).toContain('<dl aria-label="Proposed changes"');
    expect(html).toContain("1 field changed");
    expect(html).toMatch(/<del[^>]*><span class="sr-only">Current: <\/span>Rupali Jute Ltd<\/del>/);
    expect(html).toMatch(
      /<ins[^>]*><span class="sr-only">Proposed: <\/span>Rupali Jute Mills Ltd<\/ins>/,
    );
    expect(html).toContain(">Changed<");
  });
  it("says No change and shows empty values as text", () => {
    const same = renderToStaticMarkup(
      h(FieldDiff, { label: "MOQ", current: "1,000", proposed: "1,000 " }),
    );
    expect(same).toContain("(No change)");
    expect(same).not.toContain("<del");
    const empty = renderToStaticMarkup(
      h(FieldDiff, { label: "Website", current: null, proposed: "https://example.com" }),
    );
    expect(empty).toContain("Not set");
  });
  it("valuesDiffer compares primitives after trimming", () => {
    expect(valuesDiffer("a", " a ")).toBe(false);
    expect(valuesDiffer(1, "1")).toBe(false);
    expect(valuesDiffer(null, "")).toBe(false);
    expect(valuesDiffer("a", "b")).toBe(true);
  });
});

describe("DocumentChecklist", () => {
  const items = [
    {
      id: "tl",
      label: "Trade License",
      required: true,
      status: "approved",
      uploadedAt: "2026-01-03T00:00:00Z",
    },
    {
      id: "bank",
      label: "Bank solvency certificate",
      required: true,
      status: "expiring",
      expiresAt: "2026-12-31T00:00:00Z",
    },
    {
      id: "audit",
      label: "Factory audit report",
      status: "not_uploaded",
      error: "Upload failed on the server.",
    },
    { id: "erc", label: "ERC", required: true, status: "rejected", reviewNote: "Cropped image" },
  ];
  const html = renderToStaticMarkup(
    h(DocumentChecklist, {
      label: "Verification documents",
      items,
      onUpload: async () => undefined,
    }),
  );
  it("renders a labelled list with a text summary", () => {
    expect(html).toContain('aria-label="Verification documents"');
    expect(html).toContain("2 of 3 required documents approved · 3 need action");
    expect(count(html, /<li /g)).toBe(4);
  });
  it("shows required as text, dates in product format and status badges", () => {
    expect(html).toContain("(required)");
    expect(html).toContain("Uploaded 3 Jan 2026");
    expect(html).toContain("Expires 31 Dec 2026");
    expect(html).toContain("Expiring");
    expect(html).toContain("Not Uploaded");
  });
  it("offers Upload or Replace with aria-expanded/aria-controls, and shows row errors and notes", () => {
    expect(html).toContain('aria-label="Upload Factory audit report"');
    expect(html).toContain('aria-label="Replace Trade License"');
    expect(count(html, /aria-expanded="false"/g)).toBe(4);
    expect(html).toContain("Upload failed on the server.");
    expect(html).toContain("Reviewer note: </span>Cropped image");
  });
  it("hides actions for locked rows and supports empty/loading/error", () => {
    const locked = renderToStaticMarkup(
      h(DocumentChecklist, {
        label: "Docs",
        items: [{ ...items[0]!, locked: true }],
        onUpload: async () => undefined,
      }),
    );
    expect(locked).not.toContain("Replace");
    expect(renderToStaticMarkup(h(DocumentChecklist, { label: "Docs", items: [] }))).toContain(
      "No documents required",
    );
    expect(
      renderToStaticMarkup(h(DocumentChecklist, { label: "Docs", items: [], loading: true })),
    ).toContain("Loading docs");
    expect(
      renderToStaticMarkup(h(DocumentChecklist, { label: "Docs", items: [], error: "Boom" })),
    ).toContain("Documents could not load");
  });
});

describe("RichTextEditor", () => {
  const html = renderToStaticMarkup(
    h(RichTextEditor, {
      "aria-label": "Product description",
      placeholder: "Describe the product",
      maxLength: 2000,
      name: "description",
    }),
  );
  it("is a labelled multi-line textbox with a formatting toolbar", () => {
    expect(html).toContain('role="textbox"');
    expect(html).toContain('aria-multiline="true"');
    expect(html).toContain('aria-label="Product description"');
    expect(html).toContain('role="toolbar"');
    expect(html).toContain('aria-label="Text formatting"');
    for (const name of ["Bold", "Italic", "Bulleted list", "Numbered list", "Link"])
      expect(html).toContain(`aria-label="${name}"`);
  });
  it("uses a roving tab stop and exposes shortcuts", () => {
    expect(count(html, /<button[^>]*tabindex="0"/g)).toBe(1);
    expect(count(html, /<button[^>]*tabindex="-1"/g)).toBe(4);
    expect(html).toContain('aria-keyshortcuts="Control+B"');
    expect(html).toContain("0 / 2000");
    expect(html).toContain('type="hidden" name="description"');
  });
  it("disables editing and the toolbar when disabled, and shows a skeleton while loading", () => {
    const d = renderToStaticMarkup(h(RichTextEditor, { "aria-label": "D", disabled: true }));
    expect(d).toContain('contentEditable="false"');
    expect(d).toContain('aria-disabled="true"');
    expect(count(d, /<button[^>]*disabled=""/g)).toBe(5);
    expect(renderToStaticMarkup(h(RichTextEditor, { "aria-label": "D", loading: true }))).toContain(
      "Loading editor",
    );
  });
});

describe("MediaGalleryEditor", () => {
  const items = [
    { id: "m1", url: "/a.jpg", name: "front.jpg", alt: "Jute bag, front" },
    { id: "m2", url: "/b.jpg", name: "side.jpg", alt: "" },
  ];
  const html = renderToStaticMarkup(
    h(MediaGalleryEditor, {
      label: "Product images",
      items,
      primaryId: "m1",
      onReorder: noop,
      onSetPrimary: noop,
      onAltChange: noop,
      onRemove: noop,
    }),
  );
  it("names every control after its image and marks the primary in text", () => {
    expect(html).toContain('aria-label="Product images"');
    expect(html).toContain('aria-label="Move front.jpg later"');
    // Visible text first, file name appended for screen readers (label-in-name, WCAG 2.5.3).
    expect(html).toContain('Set as Primary<span class="sr-only"> for side.jpg</span>');
    expect(html).toContain('Remove<span class="sr-only"> side.jpg</span>');
    expect(html).toContain(">Primary<");
    expect(html).toContain("1 of 2");
    expect(html).toContain('alt="Jute bag, front"');
  });
  it("disables moves at the edges", () => {
    expect(html).toMatch(
      /aria-label="Move front.jpg earlier"[^>]*disabled=""|disabled=""[^>]*aria-label="Move front.jpg earlier"/,
    );
    expect(html).toMatch(
      /aria-label="Move side.jpg later"[^>]*disabled=""|disabled=""[^>]*aria-label="Move side.jpg later"/,
    );
  });
  it("has empty, loading and error states", () => {
    const base = {
      label: "Images",
      onReorder: noop,
      onSetPrimary: noop,
      onAltChange: noop,
      onRemove: noop,
    };
    expect(renderToStaticMarkup(h(MediaGalleryEditor, { ...base, items: [] }))).toContain(
      "No images yet",
    );
    expect(
      renderToStaticMarkup(h(MediaGalleryEditor, { ...base, items: [], loading: true })),
    ).toContain('aria-busy="true"');
    expect(
      renderToStaticMarkup(h(MediaGalleryEditor, { ...base, items: [], error: "x" })),
    ).toContain("Images could not load");
  });
});

describe("TreeEditor", () => {
  const nodes = [
    {
      id: "jute",
      label: "Jute",
      children: [
        { id: "bags", label: "Bags", meta: "HS 6305" },
        { id: "old", label: "Old", archived: true },
      ],
    },
    { id: "leather", label: "Leather" },
  ];
  const html = renderToStaticMarkup(
    h(TreeEditor, {
      label: "Category tree",
      nodes,
      defaultExpanded: ["jute"],
      onAddChild: noop,
      onRename: noop,
      onMove: noop,
      onArchive: noop,
    }),
  );
  it("follows the WAI-ARIA tree pattern", () => {
    expect(html).toContain('role="tree"');
    expect(count(html, /role="treeitem"/g)).toBe(4);
    expect(html).toContain('aria-level="2"');
    expect(html).toContain('aria-setsize="2"');
    expect(html).toContain('aria-expanded="true"');
    expect(count(html, /role="treeitem"[^>]*tabindex="0"/g)).toBe(1);
  });
  it("names the action group after the selected node and gives archived state in text", () => {
    expect(html).toContain('aria-label="Actions for Jute"');
    expect(html).toContain("Add Top-level Category");
    expect(html).toContain(">Archive</button>");
    expect(html).toContain("> Archived</span>");
    expect(html).toContain("> HS 6305</span>");
    // Flat tree: a treeitem contains only its own row, never its children.
    expect(html).not.toMatch(/role="treeitem"[^]*?<ul/);
  });
  it("has empty, loading and error states", () => {
    expect(
      renderToStaticMarkup(h(TreeEditor, { label: "T", nodes: [], onAddChild: noop })),
    ).toContain("No categories yet");
    expect(renderToStaticMarkup(h(TreeEditor, { label: "T", nodes: [], loading: true }))).toContain(
      'aria-busy="true"',
    );
    expect(renderToStaticMarkup(h(TreeEditor, { label: "T", nodes: [], error: "x" }))).toContain(
      "T could not load",
    );
  });
});
