import { describe, expect, it } from "vitest";
import {
  DEFAULT_TOAST_DURATION,
  initialToastState,
  makeToast,
  toastReducer,
  type ToastState,
} from "./toast-store";

const add = (s: ToastState, id: string) =>
  toastReducer(s, { type: "add", toast: makeToast({ title: id }, id) });

describe("toast queue (WF-117)", () => {
  it("shows at most 3 and queues the rest in order", () => {
    let s = initialToastState;
    for (const id of ["a", "b", "c", "d", "e"]) s = add(s, id);
    expect(s.visible.map((t) => t.id)).toEqual(["a", "b", "c"]);
    expect(s.queue.map((t) => t.id)).toEqual(["d", "e"]);
  });
  it("promotes the next queued toast when one is dismissed", () => {
    let s = initialToastState;
    for (const id of ["a", "b", "c", "d", "e"]) s = add(s, id);
    s = toastReducer(s, { type: "dismiss", id: "b" });
    expect(s.visible.map((t) => t.id)).toEqual(["a", "c", "d"]);
    expect(s.queue.map((t) => t.id)).toEqual(["e"]);
  });
  it("dismissing a queued toast removes it without promotion", () => {
    let s = initialToastState;
    for (const id of ["a", "b", "c", "d"]) s = add(s, id);
    s = toastReducer(s, { type: "dismiss", id: "d" });
    expect(s.queue).toEqual([]);
    expect(s.visible).toHaveLength(3);
  });
  it("defaults: info tone and 5 s duration", () => {
    const t = makeToast({ title: "x" });
    expect(t.tone).toBe("info");
    expect(t.duration).toBe(5000);
  });
  it("A11Y-07: error toasts default to no auto-dismiss", () => {
    expect(makeToast({ title: "x", tone: "error" }).duration).toBe(0);
  });
  it("A11Y-07: toasts with an action default to no auto-dismiss, whatever the tone", () => {
    for (const tone of ["success", "info", "warning", "error"] as const) {
      const t = makeToast({
        title: "x",
        tone,
        action: { label: "View", onAction: () => undefined },
      });
      expect(t.duration).toBe(0);
    }
  });
  it("A11Y-07: plain success/info/warning toasts keep the 5 s default", () => {
    for (const tone of ["success", "info", "warning"] as const)
      expect(makeToast({ title: "x", tone }).duration).toBe(DEFAULT_TOAST_DURATION);
  });
  it("an explicit duration still wins", () => {
    expect(makeToast({ title: "x", tone: "error", duration: 8000 }).duration).toBe(8000);
    expect(makeToast({ title: "x", tone: "info", duration: 0 }).duration).toBe(0);
  });
  it("clear empties everything", () => {
    expect(toastReducer(add(initialToastState, "a"), { type: "clear" })).toEqual(initialToastState);
  });
});
