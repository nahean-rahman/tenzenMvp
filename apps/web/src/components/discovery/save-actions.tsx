"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { SaveToggle, useToast } from "@tenzen/ui";
import { AuthPrompt, markResumeIntent, takeResumeIntent } from "@/components/inquiry";

// Save heart wiring for discovery cards (WF-005 on WF-003/004 and other lists): SAVE-01 `itemIds` for the heart state
// of the cards on screen, SAVE-02 to save, SAVE-03 to unsave. The server enforces `account.saved.manage` (buyer
// owner, manager, viewer) and ownership; this module only reflects it:
// - guests get the sign-in prompt and, after signing in, come back to the same URL with `resume=save.<id>`, and
//   the save completes there (BR-AUTH-16) — only when this tab started that sign-in (security review M2 L-5: a
//   one-time sessionStorage marker); a `resume=save…` link opened any other way focuses the heart and waits;
// - signed-in users without a buyer role (supplier-only, staff, read-only "view as") get an explanation instead;
// - an ended session (401) reopens the sign-in prompt; other failures revert the heart and show a reference.

export type SavedItemType = "product" | "supplier";

export interface SaveViewer {
  signedIn: boolean;
  canSave: boolean;
  readOnly: boolean;
}

interface SavedItemsApi {
  isSaved: (id: string) => boolean;
  isPending: (id: string) => boolean;
  /** A card asks for its saved state (batched SAVE-01 `itemIds`). */
  register: (type: SavedItemType, id: string) => void;
  toggle: (type: SavedItemType, id: string, name: string, next: boolean) => void;
  /** Opens the sign-in prompt for a gated action; `returnParams` are added to the return URL (BR-AUTH-16). */
  requireSignIn: (opts: {
    title: string;
    body: string;
    returnParams?: Record<string, string>;
  }) => void;
  viewer: SaveViewer;
}

const SavedItemsContext = createContext<SavedItemsApi | null>(null);

export function useSavedItems(): SavedItemsApi {
  const ctx = useContext(SavedItemsContext);
  if (!ctx) throw new Error("useSavedItems must be used inside <SavedItemsProvider>");
  return ctx;
}

/** `resume=save.<PRD-…|SUP-…>`, the BR-AUTH-16 encoding shared with the inquiry actions (public ids only). */
const RESUME_RE = /^save\.((PRD|SUP)-[0-9]{4,8})$/;

interface ApiError {
  status: number;
  requestId: string | null;
}

async function call<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<{ ok: true; data: T } | ({ ok: false } & ApiError)> {
  try {
    const res = await fetch(path, {
      method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
      credentials: "same-origin",
      cache: "no-store",
      headers: {
        accept: "application/json",
        ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
    const text = await res.text();
    if (res.ok) return { ok: true, data: (text ? JSON.parse(text) : null) as T };
    let requestId: string | null = res.headers.get("x-request-id");
    try {
      requestId =
        (JSON.parse(text) as { error?: { requestId?: string } }).error?.requestId ?? requestId;
    } catch {
      /* non-JSON error body */
    }
    return { ok: false, status: res.status, requestId };
  } catch {
    return { ok: false, status: 0, requestId: null };
  }
}

/** components/schemas/SavedItem (the fields used here). */
interface SavedItemRow {
  id: string;
  itemType: SavedItemType;
  itemId: string;
}

/**
 * Holds the saved state of the cards on screen and the sign-in prompt. Each SaveButton registers its id; the ids
 * registered in one render are looked up together (one SAVE-01 `itemIds` call per type, up to 100 ids each).
 */
export function SavedItemsProvider({
  viewer,
  children,
}: {
  viewer: SaveViewer;
  children: ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { toast } = useToast();
  /** public id → saved item uuid */
  const [saved, setSaved] = useState<ReadonlyMap<string, string>>(new Map());
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [prompt, setPrompt] = useState<{ title: string; body: string; next: string } | null>(null);

  // Heart state: ids already asked for, ids waiting for the next batched SAVE-01 call.
  const asked = useRef(new Set<string>());
  const queue = useRef<{ product: Set<string>; supplier: Set<string> }>({
    product: new Set(),
    supplier: new Set(),
  });
  const timer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  const flush = useCallback(async () => {
    timer.current = null;
    const batches = (["product", "supplier"] as const).map((type) => {
      const ids = [...queue.current[type]];
      queue.current[type].clear();
      return { type, ids };
    });
    for (const { type, ids } of batches) {
      for (let i = 0; i < ids.length; i += 100) {
        const p = new URLSearchParams({ itemType: type, limit: "100" });
        for (const id of ids.slice(i, i + 100)) p.append("itemIds", id);
        const r = await call<{ items: SavedItemRow[] }>(`/api/v1/me/saved-items?${p.toString()}`);
        if (!r.ok) continue;
        setSaved((prev) => {
          const next = new Map(prev);
          for (const row of r.data.items) next.set(row.itemId, row.id);
          return next;
        });
      }
    }
  }, []);

  const register = useCallback(
    (type: SavedItemType, id: string) => {
      if (!viewer.canSave || asked.current.has(id)) return;
      asked.current.add(id);
      queue.current[type].add(id);
      if (timer.current === null) timer.current = window.setTimeout(() => void flush(), 30);
    },
    [viewer.canSave, flush],
  );

  const currentUrl = useCallback(
    (extra?: Record<string, string>) => {
      const sp = new URLSearchParams(searchParams.toString());
      sp.delete("resume");
      sp.delete("save");
      for (const [k, v] of Object.entries(extra ?? {})) sp.set(k, v);
      const qs = sp.toString();
      return qs ? `${pathname}?${qs}` : pathname;
    },
    [pathname, searchParams],
  );

  const requireSignIn = useCallback(
    ({
      title,
      body,
      returnParams,
    }: {
      title: string;
      body: string;
      returnParams?: Record<string, string>;
    }) => {
      const back = currentUrl(returnParams);
      if (returnParams?.resume?.startsWith("save.")) markResumeIntent(returnParams.resume);
      setPrompt({ title, body, next: back });
    },
    [currentUrl],
  );

  const setBusy = (id: string, on: boolean) =>
    setPending((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const failed = useCallback(
    (r: ApiError, type: SavedItemType, id: string, name: string, what: "save" | "unsave") => {
      if (r.status === 401) {
        requireSignIn({
          title: "Your session has ended",
          body: `Sign in again to ${what} ${name}.`,
          ...(what === "save" ? { returnParams: { resume: `save.${id}` } } : {}),
        });
        return;
      }
      if (r.status === 403) {
        toast({
          tone: "warning",
          title: "Saving is for buyer accounts",
          description: "Sign in with a buyer account to save products and suppliers.",
        });
        return;
      }
      if (r.status === 422) {
        toast({
          tone: "warning",
          title: `${name} can't be saved`,
          description: "It is no longer available on Tenzen.",
        });
        return;
      }
      toast({
        tone: "error",
        title: what === "save" ? `We couldn't save ${name}` : `We couldn't remove ${name}`,
        description: `Try again in a moment.${r.requestId ? ` Reference ${r.requestId}.` : ""}`,
      });
    },
    [requireSignIn, toast],
  );

  /** SAVE-02 (next = true) or SAVE-03 with the saved item's uuid (next = false). */
  const doToggle = useCallback(
    async (type: SavedItemType, id: string, name: string, next: boolean, savedId?: string) => {
      if (!next && !savedId) return;
      setBusy(id, true);
      if (next) {
        const r = await call<SavedItemRow>("/api/v1/me/saved-items", {
          body: { itemType: type, itemId: id },
        });
        setBusy(id, false);
        if (r.ok) {
          setSaved((prev) => new Map(prev).set(id, r.data.id));
          toast({
            tone: "success",
            title: `Saved ${name}`,
            description:
              type === "product"
                ? "Find it under Saved products in your buyer account."
                : "Find it under Saved suppliers in your buyer account.",
          });
          return;
        }
        failed(r, type, id, name, "save");
        return;
      }
      const r = await call<null>(`/api/v1/me/saved-items/${encodeURIComponent(savedId!)}`, {
        method: "DELETE",
      });
      setBusy(id, false);
      // 404: already removed elsewhere, which is the state the user asked for.
      if (r.ok || r.status === 404) {
        setSaved((prev) => {
          const m = new Map(prev);
          m.delete(id);
          return m;
        });
        toast({ tone: "info", title: `Removed ${name} from saved` });
        return;
      }
      failed(r, type, id, name, "unsave");
    },
    [toast, failed],
  );

  const toggle = useCallback(
    (type: SavedItemType, id: string, name: string, next: boolean) => {
      if (!viewer.signedIn) {
        requireSignIn({
          title: "Sign in to save",
          body: `Sign in to your buyer account to save ${name}. You'll come back to this page and we'll finish saving it.`,
          returnParams: { resume: `save.${id}` },
        });
        return;
      }
      if (!viewer.canSave) {
        toast({
          tone: "warning",
          title: viewer.readOnly ? "Read-only view" : "Saving is for buyer accounts",
          description: viewer.readOnly
            ? "You are viewing as another user. Saving is turned off."
            : "Your account has no buyer role. Sign in with a buyer account to save products and suppliers.",
        });
        return;
      }
      void doToggle(type, id, name, next, saved.get(id));
    },
    [viewer, requireSignIn, toast, doToggle, saved],
  );

  // BR-AUTH-16: finish the save the guest started before signing in, then drop `resume` from the URL.
  const resumed = useRef(false);
  useEffect(() => {
    if (resumed.current) return;
    // Only `save.` resumes are ours; other actions (e.g. `inquiry.`) belong to their own provider.
    const m = RESUME_RE.exec(searchParams.get("resume") ?? "");
    if (!m) return;
    resumed.current = true;
    router.replace(currentUrl(), { scroll: false });
    const intended = takeResumeIntent(m[0]);
    if (!viewer.signedIn) return;
    const id = m[1]!;
    const type: SavedItemType = m[2] === "SUP" ? "supplier" : "product";
    // After this render: the toast and the save update state outside the effect body.
    if (intended) {
      window.setTimeout(() => toggle(type, id, id, true), 0);
      return;
    }
    // Not from this tab's sign-in (e.g. a link someone sent): point at the heart and wait for a click.
    window.setTimeout(() => {
      const heart = document.querySelector<HTMLElement>(`[data-testid="save-toggle"][data-item-id="${id}"] button`);
      heart?.scrollIntoView({ block: "center" });
      heart?.focus();
      toast({
        tone: "info",
        title: `Save ${id}?`,
        description: "Select the heart to save it. Nothing was saved yet.",
      });
    }, 0);
  }, [searchParams, router, currentUrl, viewer, toggle, toast]);

  const api = useMemo<SavedItemsApi>(
    () => ({
      isSaved: (id) => saved.has(id),
      isPending: (id) => pending.has(id),
      register,
      toggle,
      requireSignIn,
      viewer,
    }),
    [saved, pending, register, toggle, requireSignIn, viewer],
  );

  return (
    <SavedItemsContext.Provider value={api}>
      {children}
      <AuthPrompt
        open={prompt !== null}
        onOpenChange={(o) => {
          if (!o) setPrompt(null);
        }}
        title={prompt?.title ?? "Sign in"}
        description={prompt?.body ?? ""}
        signInHref={`/auth/sign-in?${new URLSearchParams({ next: prompt?.next ?? "/" }).toString()}`}
      />
    </SavedItemsContext.Provider>
  );
}

/** The heart on a card, bound to the provider. */
export function SaveButton({ type, id, name }: { type: SavedItemType; id: string; name: string }) {
  const s = useSavedItems();
  const { register } = s;
  useEffect(() => register(type, id), [register, type, id]);
  return (
    <span data-testid="save-toggle" data-item-id={id}>
      <SaveToggle
        itemName={name}
        saved={s.isSaved(id)}
        pending={s.isPending(id)}
        onToggle={(next) => s.toggle(type, id, name, next)}
      />
    </span>
  );
}
