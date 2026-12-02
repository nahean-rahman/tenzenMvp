// Browser Back/Forward guard for dirty forms (T4-15, BR-RFQ-16, WF-119). Framework-free so it can be unit tested.
//
// How it works with the Next.js App Router: client navigations are same-document history entries, so Back/Forward
// fires `popstate`, which the router handles with a bubble listener on `window`. The guard listens in the capture
// phase (capture listeners on the target run first), and while a registered form is dirty it:
//   1. swallows the event (stopImmediatePropagation), so the router never renders the other entry;
//   2. moves straight back to the form's entry (`history.go(-delta)`), so the URL and history are as before;
//   3. asks the form to show its "Discard unsaved changes?" dialog with a `leave` callback that repeats the
//      traversal (`history.go(delta)`) and lets that one through to the router.
// No extra ("sentinel") history entries are pushed, so nothing is left behind when the form is saved or unmounts.
// Traversals to another document fire `beforeunload` instead of `popstate`, so the native prompt and this dialog
// never both appear for one Back press.
// `delta` comes from the Navigation API entry index (all current browsers); without it a Back (-1) is assumed.

export interface BackGuardEnv {
  go(delta: number): void;
  /** Index of the current session-history entry (`navigation.currentEntry.index`), or null when unknown. */
  index(): number | null;
  /** Safety reset for flags set before a traversal that never arrives. */
  setTimeout(fn: () => void, ms: number): unknown;
}

export interface GuardedForm {
  isDirty(): boolean;
  /** Show the dialog; call `leave` to complete the traversal the person asked for. */
  prompt(leave: () => void): void;
}

export interface BackGuard {
  /** Register a guarded form; returns its unregister function. The most recently registered dirty form prompts. */
  register(form: GuardedForm): () => void;
  /** Number of registered forms (the DOM listeners are installed while this is above 0). */
  size(): number;
  /** A push or replace made the current entry the form's entry. */
  noteEntry(): void;
  /** Handle a popstate; true = swallow it (do not let the router see it). */
  onPopState(): boolean;
}

const SAFETY_MS = 2000;

export function createBackGuard(env: BackGuardEnv): BackGuard {
  const forms: GuardedForm[] = [];
  let home: number | null = null;
  let restoring = false;
  let leaving = false;

  const reset = (which: "restoring" | "leaving") =>
    env.setTimeout(() => {
      if (which === "restoring") restoring = false;
      else leaving = false;
    }, SAFETY_MS);

  return {
    register(form) {
      forms.push(form);
      home = env.index();
      return () => {
        const i = forms.indexOf(form);
        if (i >= 0) forms.splice(i, 1);
      };
    },
    size: () => forms.length,
    noteEntry() {
      home = env.index();
    },
    onPopState() {
      // Our own return to the form's entry: the router must not see it.
      if (restoring) {
        restoring = false;
        return true;
      }
      // The traversal the person confirmed with Discard Changes: the router handles it.
      if (leaving) {
        leaving = false;
        home = env.index();
        return false;
      }
      const form = [...forms].reverse().find((f) => f.isDirty());
      if (!form) {
        home = env.index();
        return false;
      }
      const now = env.index();
      const delta = now !== null && home !== null && now !== home ? now - home : -1;
      restoring = true;
      reset("restoring");
      env.go(-delta);
      form.prompt(() => {
        leaving = true;
        reset("leaving");
        env.go(delta);
      });
      return true;
    },
  };
}

// ---- the DOM binding (one shared instance per window) -------------------------------------------------------------
//
// Listener order matters: `window` is not a DOM node, so Chrome runs its popstate listeners in registration order even
// for capture listeners, and the guard must run before the router's listener (added when the router mounts) to stop
// it. `installBackGuard()` is therefore called from `apps/web/src/instrumentation-client.ts`, which Next.js runs
// before hydration. The listener stays for the page's lifetime and does nothing while no registered form is dirty.
// Without that early install (a host that never calls it), `guardBrowserBack` registers forms with a passive guard
// and no popstate listener: a late listener would run after the router, so Back keeps its plain behaviour there.

interface EntryChange {
  navigationType?: string | null;
}
interface NavigationLike {
  currentEntry: { index: number } | null;
  addEventListener(type: "currententrychange", fn: (e: EntryChange) => void): void;
}

let shared: BackGuard | null = null;

/** Install the window's shared Back guard (idempotent). Call before the router mounts. */
export function installBackGuard(listen = true): BackGuard | null {
  if (typeof window === "undefined") return null;
  if (shared) return shared;
  const nav = (window as unknown as { navigation?: NavigationLike }).navigation;
  const guard = createBackGuard({
    go: (d) => window.history.go(d),
    index: () => nav?.currentEntry?.index ?? null,
    setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  });
  if (!listen) return (shared = guard);
  window.addEventListener("popstate", (e) => {
    if (guard.onPopState()) e.stopImmediatePropagation();
  });
  nav?.addEventListener("currententrychange", (e) => {
    if (e.navigationType && e.navigationType !== "traverse") guard.noteEntry();
  });
  shared = guard;
  return guard;
}

/** Register a form with the window's shared Back guard; returns its unregister function. */
export function guardBrowserBack(form: GuardedForm): () => void {
  return installBackGuard(false)?.register(form) ?? (() => {});
}
