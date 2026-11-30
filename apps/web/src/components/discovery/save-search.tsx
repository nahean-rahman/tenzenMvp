"use client";
import { BookmarkPlus } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import type { SearchQueryInput } from "@tenzen/shared";
import {
  Button,
  Dialog,
  FormField,
  Input,
  InlineAlert,
  RadioGroup,
  Switch,
  useToast,
} from "@tenzen/ui";
import { useSavedItems } from "./save-actions";

/**
 * "Save This Search" (WF-003 / WF-113, F-DISC-14, D-10 behind FF_SAVED_SEARCHES): SAVE-05 stores the search words,
 * filters and sort of the current URL as a `search` saved search, with optional new-match alerts (product searches
 * only, BR-DISC-17). Guests get the sign-in prompt and return with `save=1`, which reopens this dialog (BR-AUTH-16);
 * signed-in users without a buyer role get an explanation. The server re-validates the stored query.
 * "Save as" offers a `filter_set` too (WF-013 Saved Filter Sets, D-10; review R-2/UX-8): the same filters and sort
 * without the search words, which the server refuses on a filter set; alerts are for product searches only.
 */
export function SaveSearchButton({
  query,
  defaultName,
}: {
  /** The effective query of the page (already validated by CATL-02 / CATL-05). */
  query: SearchQueryInput;
  defaultName: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { viewer, requireSignIn } = useSavedItems();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(defaultName);
  const [alerts, setAlerts] = useState(false);
  const [kind, setKind] = useState<"search" | "filter_set">("search");
  const [error, setError] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const formId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const products = query.type === "products";
  const filterSet = kind === "filter_set";

  const urlWithout = (key: string, extra?: Record<string, string>) => {
    const sp = new URLSearchParams(searchParams.toString());
    sp.delete(key);
    for (const [k, v] of Object.entries(extra ?? {})) sp.set(k, v);
    const qs = sp.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  };

  const start = () => {
    if (!viewer.signedIn) {
      requireSignIn({
        title: "Sign in to save this search",
        body: "Sign in to your buyer account to save this search and run it again later. You'll come back to these results.",
        returnParams: { save: "1" },
      });
      return;
    }
    if (!viewer.canSave) {
      toast({
        tone: "warning",
        title: viewer.readOnly ? "Read-only view" : "Saving is for buyer accounts",
        description: viewer.readOnly
          ? "You are viewing as another user. Saving is turned off."
          : "Your account has no buyer role. Sign in with a buyer account to save searches.",
      });
      return;
    }
    setName(defaultName);
    setAlerts(false);
    setKind("search");
    setError(null);
    setFailure(null);
    setOpen(true);
  };

  // `save=1` (from the WF-113 overlay link or the sign-in return) opens the dialog once, then leaves the URL.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || searchParams.get("save") !== "1") return;
    opened.current = true;
    router.replace(urlWithout("save"), { scroll: false });
    // A11Y-03: opened without a click, so focus starts on <body>. Focus the page's button first: the dialog returns
    // focus to it on close (Esc, Cancel, Save) instead of losing it.
    buttonRef.current?.focus({ preventScroll: true });
    start();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once for the `save=1` entry.
  }, [searchParams]);

  const submit = async () => {
    const clean = name.trim();
    if (!clean) {
      setError("Enter a name for this search.");
      inputRef.current?.focus();
      return;
    }
    if (clean.length > 80) {
      setError("Use 80 characters or fewer.");
      inputRef.current?.focus();
      return;
    }
    setBusy(true);
    setFailure(null);
    let res: Response | null = null;
    try {
      res = await fetch("/api/v1/me/saved-searches", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          "idempotency-key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          name: clean,
          kind,
          // A filter set keeps the filters and sort only (no search words; SAVE-05 refuses `q` on it).
          query: filterSet ? withoutWords(query) : query,
          alertsEnabled: products && !filterSet && alerts,
        }),
      });
    } catch {
      res = null;
    }
    setBusy(false);
    if (res?.ok) {
      setOpen(false);
      toast({
        tone: "success",
        title: filterSet ? `Saved filter set “${clean}”` : `Saved search “${clean}”`,
        description: filterSet
          ? "Apply it from Saved filter sets in your buyer account."
          : "Run it again from Saved searches in your buyer account.",
      });
      return;
    }
    const body = (await res?.json().catch(() => null)) as {
      error?: { requestId?: string; details?: { issues?: { path: string; message: string }[] } };
    } | null;
    if (res?.status === 401) {
      setOpen(false);
      requireSignIn({
        title: "Your session has ended",
        body: "Sign in again to save this search.",
        returnParams: { save: "1" },
      });
      return;
    }
    if (res?.status === 422) {
      const issue = body?.error?.details?.issues?.[0];
      if (issue?.path === "name") {
        setError(issue.message);
        inputRef.current?.focus();
        return;
      }
      setFailure("Some filters on this page can't be saved. Remove them and try again.");
      return;
    }
    const ref = body?.error?.requestId ?? res?.headers.get("x-request-id");
    setFailure(
      `We couldn't save this search. Try again in a moment.${ref ? ` Reference ${ref}.` : ""}`,
    );
  };

  return (
    <>
      <Button
        ref={buttonRef}
        variant="outline"
        iconLeft={<BookmarkPlus aria-hidden="true" size={16} />}
        onClick={start}
        aria-haspopup="dialog"
        data-testid="save-search"
      >
        Save This Search
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="Save this search"
        description="Keep these search words, filters and sort to run again later."
        size="sm"
        initialFocus={() => inputRef.current}
        footer={
          <>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              type="submit"
              form={formId}
              loading={busy}
              data-testid="save-search-submit"
            >
              Save Search
            </Button>
          </>
        }
      >
        <form
          id={formId}
          noValidate
          className="flex flex-col gap-4"
          data-testid="save-search-dialog"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          {failure ? (
            <InlineAlert tone="error" title="Not saved">
              {failure}
            </InlineAlert>
          ) : null}
          <FormField label="Name" required error={error} hint="Up to 80 characters.">
            <Input
              ref={inputRef}
              value={name}
              maxLength={120}
              onChange={(e) => {
                setName(e.target.value);
                if (error) setError(null);
              }}
              data-testid="save-search-name"
            />
          </FormField>
          <div data-testid="save-search-kind">
            <FormField label="Save as">
              <RadioGroup
                value={kind}
                onValueChange={(v) => setKind(v === "filter_set" ? "filter_set" : "search")}
                options={[
                  {
                    value: "search",
                    label: "Search",
                    hint: query.q
                      ? `The search words “${query.q}” with these filters and sort.`
                      : "These filters and sort.",
                  },
                  {
                    value: "filter_set",
                    label: "Filter set",
                    hint: "These filters and sort without search words, to apply to any search.",
                  },
                ]}
              />
            </FormField>
          </div>
          {products && !filterSet ? (
            <Switch
              label="Email me when new products match"
              checked={alerts}
              onCheckedChange={setAlerts}
            />
          ) : null}
        </form>
      </Dialog>
    </>
  );
}

/** The query without its search words: what a filter set stores. */
function withoutWords(query: SearchQueryInput): SearchQueryInput {
  const rest = { ...query };
  delete rest.q;
  return rest;
}
