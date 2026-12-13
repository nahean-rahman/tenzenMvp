"use client";
// WF-045 "Saved Replies" (B-73, BR-INQ-17 approved D-31; FF_SAVED_REPLIES): the supplier company's saved replies
// (SINQ-09), each with Insert (puts the text into the reply composer, where it stays editable), and Manage replies
// (SINQ-10 add, SINQ-11 edit with the ADR-005 version, SINQ-12 delete). Per company, at most 20 replies of at most
// 1,000 characters; owner, manager and sales (`supplier.inquiries.write`) only, so the page shows the panel only to
// them. No buyer quick replies (B-73: none until the founder supplies wording).
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  Button,
  Card,
  ConfirmDialog,
  Dialog,
  FormField,
  IconButton,
  InlineAlert,
  Skeleton,
  Textarea,
  useToast,
} from "@tenzen/ui";
import {
  createSavedReply,
  deleteSavedReply,
  describeFailure,
  listSavedReplies,
  updateSavedReply,
  type ApiFailure,
  type SavedReply,
} from "./api";

const BODY_MAX = 1000;

type Load = { state: "loading" } | { state: "error"; failure: ApiFailure } | { state: "ready"; items: SavedReply[]; max: number };

/** The first line of a reply, as its label in the list (saved replies have no separate title). */
const labelOf = (body: string) => {
  const first = body.split("\n").find((l) => l.trim()) ?? body;
  return first.length > 60 ? `${first.slice(0, 57).trimEnd()}…` : first;
};

export function SavedRepliesPanel({
  canInsert,
  canManage,
  onInsert,
}: {
  /** The composer is open (reply allowed): Insert is offered. */
  canInsert: boolean;
  /** Add / edit / delete (not in a view-as session). */
  canManage: boolean;
  onInsert: (text: string) => void;
}) {
  const toast = useToast();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [managing, setManaging] = useState(false);

  const fetchReplies = useCallback(
    () =>
      listSavedReplies().then((r) =>
        setLoad(r.ok ? { state: "ready", items: r.data.items, max: r.data.max } : { state: "error", failure: r }),
      ),
    [],
  );
  useEffect(() => {
    let live = true;
    void listSavedReplies().then((r) => {
      if (live) setLoad(r.ok ? { state: "ready", items: r.data.items, max: r.data.max } : { state: "error", failure: r });
    });
    return () => {
      live = false;
    };
  }, []);

  return (
    <Card as="section" aria-labelledby="saved-replies-h" className="flex min-w-0 flex-col gap-3" data-testid="saved-replies">
      <div className="flex items-center justify-between gap-2">
        <h2 id="saved-replies-h" className="t-h4 text-ink">
          Saved Replies
        </h2>
        {canManage && load.state === "ready" ? (
          <Button variant="ghost" size="sm" onClick={() => setManaging(true)} data-testid="saved-replies-manage">
            Manage
          </Button>
        ) : null}
      </div>
      {load.state === "loading" ? (
        <div className="flex flex-col gap-2" role="status" aria-busy="true" aria-label="Loading saved replies">
          <Skeleton className="h-5 w-3/4" />
          <Skeleton className="h-5 w-2/3" />
        </div>
      ) : load.state === "error" ? (
        <InlineAlert
          tone="error"
          title="We couldn't load your saved replies"
          action={
            <Button variant="outline" size="sm" onClick={() => void fetchReplies()}>
              Try Again
            </Button>
          }
        >
          {describeFailure(load.failure, "load")}
        </InlineAlert>
      ) : load.items.length === 0 ? (
        <p className="t-body text-ink-muted" data-testid="saved-replies-empty">
          No saved replies yet.{canManage ? " Save answers you send often, then insert them in one click." : ""}
        </p>
      ) : (
        <ul className="flex flex-col gap-2" aria-label="Saved replies">
          {load.items.map((r) => (
            <li key={r.id} className="flex min-w-0 items-center justify-between gap-2" data-testid="saved-reply">
              <span className="t-body min-w-0 text-ink [overflow-wrap:anywhere]" title={r.body}>
                {labelOf(r.body)}
              </span>
              {canInsert ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="shrink-0"
                  onClick={() => {
                    onInsert(r.body);
                    toast.toast({ tone: "info", title: "Reply inserted", description: "Edit it before you send if you need to." });
                  }}
                  aria-label={`Insert saved reply: ${labelOf(r.body)}`}
                  data-testid="saved-reply-insert"
                >
                  Insert
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {managing && load.state === "ready" ? (
        <ManageDialog
          items={load.items}
          max={load.max}
          onClose={() => setManaging(false)}
          onChanged={(items) => setLoad({ state: "ready", items, max: load.max })}
          reload={fetchReplies}
        />
      ) : null}
    </Card>
  );
}

/** Add, edit and delete the company's saved replies (SINQ-10…12). */
function ManageDialog({
  items,
  max,
  onClose,
  onChanged,
  reload,
}: {
  items: SavedReply[];
  max: number;
  onClose: () => void;
  onChanged: (items: SavedReply[]) => void;
  reload: () => Promise<void>;
}) {
  const toast = useToast();
  const [editing, setEditing] = useState<SavedReply | "new" | null>(items.length ? null : "new");
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<SavedReply | null>(null);
  const full = items.length >= max;

  const start = (r: SavedReply | "new") => {
    setEditing(r);
    setText(r === "new" ? "" : r.body);
    setError(null);
  };
  const save = async () => {
    const body = text.trim();
    if (!body) return setError("Write the reply first.");
    if (body.length > BODY_MAX) return setError(`Keep it to ${BODY_MAX.toLocaleString("en-US")} characters.`);
    setBusy(true);
    setError(null);
    const r = editing === "new" || editing === null ? await createSavedReply(body) : await updateSavedReply(editing.id, body, editing.version);
    setBusy(false);
    if (!r.ok) {
      if (r.status === 409) void reload();
      setError(
        r.status === 409 && r.reason === "stale_version"
          ? "Someone on your team changed this reply. We loaded the latest version; check it and save again."
          : r.status === 409
            ? `Your company already has ${max} saved replies. Delete one to add another.`
            : (r.issues[0]?.message ?? describeFailure(r)),
      );
      return;
    }
    const saved = r.data;
    onChanged(
      editing === "new" || editing === null ? [saved, ...items] : items.map((x) => (x.id === saved.id ? saved : x)),
    );
    toast.toast({ tone: "success", title: editing === "new" || editing === null ? "Saved reply added" : "Saved reply updated" });
    setEditing(null);
    setText("");
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !busy && onClose()}
      title="Saved replies"
      description={`Your team's saved replies: up to ${max}, each up to ${BODY_MAX.toLocaleString("en-US")} characters. Everyone who can reply to inquiries can use and change them.`}
      size="md"
      mobileSheet="auto"
      footer={
        <Button variant="outline" onClick={onClose} disabled={busy}>
          Done
        </Button>
      }
    >
      <div className="flex flex-col gap-4" data-testid="saved-replies-dialog">
        {editing !== null ? (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <FormField label={editing === "new" ? "New saved reply" : "Edit saved reply"} error={error ?? undefined}>
              <Textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                rows={5}
                maxLength={BODY_MAX}
                showCount
                invalid={!!error}
                data-testid="saved-reply-body"
              />
            </FormField>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="primary" loading={busy} data-testid="saved-reply-save">
                Save Reply
              </Button>
              <Button type="button" variant="outline" disabled={busy} onClick={() => setEditing(null)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <Button
            variant="secondary"
            className="self-start"
            onClick={() => start("new")}
            disabled={full}
            data-testid="saved-reply-add"
          >
            <Plus aria-hidden="true" size={16} />
            Add Saved Reply
          </Button>
        )}
        {full && editing === null ? (
          <p className="t-small text-ink-muted">Your company has {max} saved replies, the most allowed. Delete one to add another.</p>
        ) : null}
        <ul className="flex flex-col gap-2" aria-label="Your saved replies">
          {items.map((r) => (
            <li key={r.id} className="flex min-w-0 items-start justify-between gap-2 rounded-md border border-line p-3" data-testid="saved-reply-row">
              <p className="t-body min-w-0 whitespace-pre-line text-ink [overflow-wrap:anywhere]">{r.body}</p>
              <div className="flex shrink-0 gap-1">
                <IconButton label={`Edit saved reply: ${labelOf(r.body)}`} icon={<Pencil size={16} />} variant="ghost" size="sm" onClick={() => start(r)} data-testid="saved-reply-edit" />
                <IconButton label={`Delete saved reply: ${labelOf(r.body)}`} icon={<Trash2 size={16} />} variant="ghost" size="sm" onClick={() => setDeleting(r)} data-testid="saved-reply-delete" />
              </div>
            </li>
          ))}
        </ul>
      </div>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="Delete this saved reply?"
        description="It is removed for your whole team. Messages already sent are not changed."
        confirmLabel="Delete"
        tone="danger"
        onConfirm={async () => {
          if (!deleting) return;
          const r = await deleteSavedReply(deleting.id);
          if (!r.ok && r.status !== 404) throw new Error(describeFailure(r));
          onChanged(items.filter((x) => x.id !== deleting.id));
          if (editing !== null && editing !== "new" && editing.id === deleting.id) setEditing(null);
          setDeleting(null);
          toast.toast({ tone: "success", title: "Saved reply deleted" });
        }}
      />
    </Dialog>
  );
}
