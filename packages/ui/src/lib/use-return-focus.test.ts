import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deferFocus, focusFirstInvalid, focusUnmoved } from "./use-return-focus";

// C6-10: deferred focus moves only if focus is still where it was when the submit was rejected (or on <body>).
// Node environment: a minimal stand-in for `document` and focusable elements.
type FakeEl = { focus: () => void; id: string };
let frames: Array<() => void> = [];
const body = { id: "body" } as unknown as FakeEl;
const doc: { activeElement: unknown; body: unknown } = { activeElement: body, body };
const el = (id: string): FakeEl => {
  const e: FakeEl = { id, focus: () => (doc.activeElement = e) };
  return e;
};
const flush = () => {
  const run = frames;
  frames = [];
  run.forEach((f) => f());
};

beforeEach(() => {
  frames = [];
  doc.activeElement = body;
  vi.stubGlobal("document", doc);
  vi.stubGlobal("requestAnimationFrame", (f: () => void) => frames.push(f));
});
afterEach(() => vi.unstubAllGlobals());

describe("deferFocus (C6-10)", () => {
  it("focuses the target when focus has not moved since the call", () => {
    const submit = el("submit");
    const field = el("field");
    submit.focus();
    deferFocus(() => field as unknown as HTMLElement);
    flush();
    expect(doc.activeElement).toBe(field);
  });

  it("focuses the target when focus fell to <body> (the trigger was removed)", () => {
    const submit = el("submit");
    const field = el("field");
    submit.focus();
    deferFocus(() => field as unknown as HTMLElement);
    doc.activeElement = body;
    flush();
    expect(doc.activeElement).toBe(field);
  });

  it("leaves focus alone when the person moved to another field before the frame", () => {
    const submit = el("submit");
    const field = el("field");
    const other = el("other");
    submit.focus();
    deferFocus(() => field as unknown as HTMLElement);
    other.focus();
    flush();
    expect(doc.activeElement).toBe(other);
  });

  it("waits the requested number of frames and checks focus at the last one", () => {
    const submit = el("submit");
    const field = el("field");
    const other = el("other");
    submit.focus();
    const then = vi.fn();
    deferFocus(() => field as unknown as HTMLElement, { frames: 2, then });
    flush();
    expect(doc.activeElement).toBe(submit);
    other.focus();
    flush();
    expect(doc.activeElement).toBe(other);
    expect(then).not.toHaveBeenCalled();
  });

  it("calls then() with the focused element", () => {
    const field = el("field");
    const then = vi.fn();
    deferFocus(() => field as unknown as HTMLElement, { frames: 2, then });
    flush();
    flush();
    expect(doc.activeElement).toBe(field);
    expect(then).toHaveBeenCalledWith(field);
  });

  it("task mode uses a macrotask and the same guard", async () => {
    const submit = el("submit");
    const field = el("field");
    const other = el("other");
    submit.focus();
    deferFocus(() => field as unknown as HTMLElement, { task: true });
    other.focus();
    await new Promise((r) => setTimeout(r, 5));
    expect(doc.activeElement).toBe(other);
    deferFocus(() => field as unknown as HTMLElement, { task: true });
    await new Promise((r) => setTimeout(r, 5));
    expect(doc.activeElement).toBe(field);
  });

  it("focusUnmoved is true for the same element and for <body>", () => {
    const a = el("a");
    a.focus();
    expect(focusUnmoved(a as unknown as Element)).toBe(true);
    doc.activeElement = body;
    expect(focusUnmoved(a as unknown as Element)).toBe(true);
    el("b").focus();
    expect(focusUnmoved(a as unknown as Element)).toBe(false);
  });

  it("focusFirstInvalid skips when the person has moved on", () => {
    const invalid = { ...el("invalid"), getAttribute: () => null };
    invalid.focus = () => (doc.activeElement = invalid);
    const root = { querySelector: () => invalid } as unknown as ParentNode;
    const submit = el("submit");
    const other = el("other");
    submit.focus();
    focusFirstInvalid(() => root);
    other.focus();
    flush();
    expect(doc.activeElement).toBe(other);
    focusFirstInvalid(() => root);
    flush();
    expect(doc.activeElement).toBe(invalid);
  });
});
