import { describe, expect, it } from "vitest";
import { createBackGuard, type GuardedForm } from "./back-guard";

/** A fake session history: entries by index, `go` queues a traversal that `flush` delivers as a popstate. */
function harness(opts: { start?: number; withIndex?: boolean } = {}) {
  let index = opts.start ?? 3;
  const queued: number[] = [];
  const timers: (() => void)[] = [];
  const env = {
    go: (d: number) => queued.push(d),
    index: () => (opts.withIndex === false ? null : index),
    setTimeout: (fn: () => void) => timers.push(fn),
  };
  const guard = createBackGuard(env);
  /** The browser (or the person) traverses by `d`; returns whether the router saw the popstate. */
  const traverse = (d: number) => {
    index += d;
    return !guard.onPopState();
  };
  /** Deliver the traversals the guard asked for; returns what the router saw for each. */
  const flush = () => {
    const seen: boolean[] = [];
    while (queued.length) seen.push(traverse(queued.shift()!));
    return seen;
  };
  const push = () => {
    index += 1;
    guard.noteEntry();
  };
  return { guard, traverse, flush, push, queued, timers, at: () => index };
}

function form(dirty: boolean) {
  const f = {
    dirty,
    leave: null as null | (() => void),
    prompts: 0,
    isDirty: () => f.dirty,
    prompt: (leave: () => void) => {
      f.prompts++;
      f.leave = leave;
    },
  };
  return f satisfies GuardedForm & { dirty: boolean };
}

describe("back guard (T4-15)", () => {
  it("lets Back through untouched when nothing is unsaved", () => {
    const h = harness();
    const f = form(false);
    h.guard.register(f);
    expect(h.traverse(-1)).toBe(true);
    expect(h.queued).toEqual([]);
    expect(f.prompts).toBe(0);
  });

  it("Back with unsaved edits: the router never sees it, the entry is restored, the dialog opens", () => {
    const h = harness({ start: 5 });
    const f = form(true);
    h.guard.register(f);
    expect(h.traverse(-1)).toBe(false);
    expect(f.prompts).toBe(1);
    expect(h.queued).toEqual([1]);
    expect(h.flush()).toEqual([false]); // the restoring traversal is swallowed too
    expect(h.at()).toBe(5);
  });

  it("Keep Editing then Back again prompts again (history is as before)", () => {
    const h = harness({ start: 5 });
    const f = form(true);
    h.guard.register(f);
    h.traverse(-1);
    h.flush();
    expect(h.traverse(-1)).toBe(false);
    h.flush();
    expect(f.prompts).toBe(2);
    expect(h.at()).toBe(5);
  });

  it("Discard Changes repeats the traversal and lets the router handle it", () => {
    const h = harness({ start: 5 });
    const f = form(true);
    h.guard.register(f);
    h.traverse(-1);
    h.flush();
    f.leave!();
    expect(h.flush()).toEqual([true]);
    expect(h.at()).toBe(4);
    expect(f.prompts).toBe(1);
  });

  it("Forward and multi-entry jumps restore and replay the exact delta", () => {
    const h = harness({ start: 2 });
    const f = form(true);
    h.guard.register(f);
    expect(h.traverse(+1)).toBe(false);
    expect(h.queued).toEqual([-1]);
    h.flush();
    expect(h.at()).toBe(2);
    expect(h.traverse(-2)).toBe(false);
    expect(h.queued).toEqual([2]);
    h.flush();
    f.leave!();
    expect(h.queued).toEqual([-2]);
    expect(h.flush()).toEqual([true]);
    expect(h.at()).toBe(0);
  });

  it("without an entry index (no Navigation API) a Back is assumed", () => {
    const h = harness({ withIndex: false });
    const f = form(true);
    h.guard.register(f);
    expect(h.traverse(-1)).toBe(false);
    expect(h.queued).toEqual([1]);
  });

  it("a push or replace while mounted moves the form's entry", () => {
    const h = harness({ start: 1 });
    const f = form(true);
    h.guard.register(f);
    h.push(); // e.g. a same-page router.push: now at entry 2
    expect(h.traverse(-2)).toBe(false); // a long-press jump back two entries
    expect(h.queued).toEqual([2]);
    h.flush();
    expect(h.at()).toBe(2);
  });

  it("only the most recently registered dirty form prompts, once", () => {
    const h = harness();
    const a = form(true);
    const b = form(true);
    h.guard.register(a);
    h.guard.register(b);
    h.traverse(-1);
    expect(a.prompts).toBe(0);
    expect(b.prompts).toBe(1);
    expect(h.queued).toEqual([1]);
  });

  it("unregistering leaves no state behind: the next Back goes through", () => {
    const h = harness();
    const f = form(true);
    const off = h.guard.register(f);
    expect(h.guard.size()).toBe(1);
    off();
    expect(h.guard.size()).toBe(0);
    expect(h.traverse(-1)).toBe(true);
    expect(f.prompts).toBe(0);
  });

  it("a restore that never arrives is cleared by the safety timer", () => {
    const h = harness();
    const f = form(true);
    h.guard.register(f);
    h.traverse(-1);
    h.queued.length = 0; // the browser dropped the restoring traversal
    h.timers.forEach((t) => t());
    expect(h.traverse(-1)).toBe(false);
    expect(f.prompts).toBe(2);
  });
});
