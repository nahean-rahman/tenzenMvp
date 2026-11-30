"use client";
import { Archive, ChevronRight, FolderTree, Pencil, Plus, ArrowDown, ArrowUp } from "lucide-react";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { cn } from "../cn";
import {
  ancestorsOf,
  canMove,
  findNode,
  flattenVisible,
  treeKeyAction,
  typeAheadTarget,
  type MoveDirection,
  type TreeNode,
} from "../lib/tree";
import { Badge } from "./badge";
import { Button } from "./button";
import { ConfirmDialog } from "./dialog";
import { FormField } from "./field";
import { Input } from "./inputs";
import { LoadingRegion, Skeleton } from "./skeleton";
import { EmptyState, ErrorState } from "./states";

type Maybe<T> = T | Promise<T>;

export interface TreeEditorProps {
  nodes: readonly TreeNode[];
  /** Accessible name, e.g. "Category tree". */
  label: string;
  /** What one node is called in button labels and messages. Default "category". */
  noun?: string;
  defaultExpanded?: readonly string[];
  /** Called when the focused (= selected) node changes. */
  onSelect?: (id: string) => void;
  /** Omit any handler to hide that action. Reject/throw to show the message inline and keep the form open. */
  onAddChild?: (parentId: string | null, label: string) => Maybe<void>;
  onRename?: (id: string, label: string) => Maybe<void>;
  onMove?: (id: string, direction: MoveDirection) => Maybe<void>;
  onArchive?: (node: TreeNode) => Maybe<void>;
  /** Consequence text in the archive confirmation. */
  archiveDescription?: (node: TreeNode) => ReactNode;
  /** Longest allowed name. Default 80. */
  maxLabelLength?: number;
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
  /** Read-only: tree navigation works, every edit action is disabled. */
  disabled?: boolean;
  disabledReason?: string;
  className?: string;
}

type Form = { mode: "add"; parentId: string | null } | { mode: "rename"; id: string } | null;

const msg = (e: unknown) =>
  e instanceof Error && e.message ? e.message : "That didn't work. Try again.";
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Category taxonomy editor (WF-061, WF-065, WF-066). WAI-ARIA tree (roving focus; Up/Down, Left/Right, Home/End,
 * `*`, type-ahead) where selection follows focus. Actions for the selected node live in a toolbar above the tree
 * (Add Child, Rename, Move Up, Move Down, Archive) with shortcuts F2 rename and Alt+ArrowUp/Down move. Add and
 * rename open a labelled form; archive asks for a named confirmation. The consumer persists every change.
 */
export function TreeEditor({
  nodes,
  label,
  noun = "category",
  defaultExpanded = [],
  onSelect,
  onAddChild,
  onRename,
  onMove,
  onArchive,
  archiveDescription,
  maxLabelLength = 80,
  loading,
  error,
  onRetry,
  disabled,
  disabledReason,
  className,
}: TreeEditorProps) {
  const uid = useId();
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set(defaultExpanded));
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [form, setForm] = useState<Form>(null);
  const [draft, setDraft] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<TreeNode | null>(null);
  const [announce, setAnnounce] = useState("");
  const itemRefs = useRef(new Map<string, HTMLLIElement>());
  const inputRef = useRef<HTMLInputElement>(null);
  const refocus = useRef<string | null>(null);

  const visible = useMemo(() => flattenVisible(nodes, expanded), [nodes, expanded]);
  const current = (focusedId && findNode(nodes, focusedId)) || null;
  const activeId = current ? current.id : (visible[0]?.node.id ?? null);

  useEffect(() => {
    const id = refocus.current;
    if (!id) return;
    refocus.current = null;
    itemRefs.current.get(id)?.focus();
  });

  useEffect(() => {
    if (form) requestAnimationFrame(() => inputRef.current?.focus());
  }, [form]);

  if (loading) {
    return (
      <LoadingRegion label={`Loading ${label.toLowerCase()}`} className={className}>
        <div aria-hidden="true" className="flex flex-col gap-2">
          <Skeleton className="h-10 w-full" />
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton
              key={i}
              className="h-8"
              style={{ marginLeft: (i % 3) * 24, width: `${70 - (i % 3) * 10}%` }}
            />
          ))}
        </div>
      </LoadingRegion>
    );
  }
  if (error) {
    return (
      <ErrorState
        title={`${label} could not load`}
        message={error}
        headingLevel={3}
        {...(onRetry ? { onRetry } : {})}
        {...(className ? { className } : {})}
      />
    );
  }

  const focusNode = (id: string) => {
    setFocusedId(id);
    onSelect?.(id);
    itemRefs.current.get(id)?.focus();
  };
  const setOpen = (id: string, open: boolean) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });

  const runAction = async (fn: () => Maybe<void>, done: string, focusId: string | null) => {
    setBusy(true);
    setActionError(null);
    try {
      await fn();
      setAnnounce(done);
      if (focusId) refocus.current = focusId;
      return true;
    } catch (e) {
      setActionError(msg(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const move = (node: TreeNode, dir: MoveDirection) => {
    if (!onMove || disabled || !canMove(nodes, node.id, dir)) return;
    void runAction(() => onMove(node.id, dir), `${node.label} moved ${dir}.`, node.id);
  };

  const openForm = (f: Exclude<Form, null>) => {
    if (disabled) return;
    setForm(f);
    setFormError(null);
    setDraft(f.mode === "rename" ? (findNode(nodes, f.id)?.label ?? "") : "");
  };
  const closeForm = (focusId: string | null) => {
    setForm(null);
    setFormError(null);
    if (focusId) refocus.current = focusId;
    else requestAnimationFrame(() => (activeId ? itemRefs.current.get(activeId)?.focus() : null));
  };

  const submitForm = async () => {
    if (!form) return;
    const name = draft.trim();
    if (!name) {
      setFormError(`Enter a ${noun} name.`);
      return;
    }
    if (name.length > maxLabelLength) {
      setFormError(`Use ${maxLabelLength} characters or fewer.`);
      return;
    }
    setBusy(true);
    setFormError(null);
    try {
      if (form.mode === "add" && onAddChild) {
        await onAddChild(form.parentId, name);
        if (form.parentId) setOpen(form.parentId, true);
        setAnnounce(`${cap(noun)} ${name} added.`);
        setForm(null);
        if (form.parentId) refocus.current = form.parentId;
      } else if (form.mode === "rename" && onRename) {
        await onRename(form.id, name);
        setAnnounce(`Renamed to ${name}.`);
        setForm(null);
        refocus.current = form.id;
      }
    } catch (e) {
      setFormError(msg(e));
    } finally {
      setBusy(false);
    }
  };

  const onTreeKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    if (!activeId || e.target !== itemRefs.current.get(activeId)) return;
    const node = findNode(nodes, activeId);
    if (!node) return;
    if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      move(node, e.key === "ArrowUp" ? "up" : "down");
      return;
    }
    if (e.key === "F2" && onRename && !node.archived) {
      e.preventDefault();
      openForm({ mode: "rename", id: node.id });
      return;
    }
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const v = visible.find((x) => x.node.id === node.id);
      if (v?.hasChildren) setOpen(node.id, !v.expanded);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const r = treeKeyAction(visible, node.id, e.key);
    if (r) {
      e.preventDefault();
      if (r.type === "focus") focusNode(r.id);
      else if (r.type === "expand") setOpen(r.id, true);
      else if (r.type === "collapse") setOpen(r.id, false);
      else setExpanded((prev) => new Set([...prev, ...r.ids]));
      return;
    }
    const t = typeAheadTarget(visible, node.id, e.key);
    if (t) {
      e.preventDefault();
      focusNode(t);
    }
  };

  // Flat rendering (APG "flat" tree): every treeitem carries aria-level/setsize/posinset, and its name comes from
  // its own row only (label, meta, Archived), so nested children never leak into a parent's accessible name.
  const rows = visible.map((v) => {
    const { node, level, hasChildren: hasKids, expanded: open, posInSet, setSize } = v;
    const isActive = node.id === activeId;
    return (
      <li
        key={node.id}
        ref={(el) => {
          if (el) itemRefs.current.set(node.id, el);
          else itemRefs.current.delete(node.id);
        }}
        role="treeitem"
        aria-level={level}
        aria-setsize={setSize}
        aria-posinset={posInSet}
        aria-selected={isActive}
        {...(hasKids ? { "aria-expanded": open } : {})}
        tabIndex={isActive ? 0 : -1}
        data-node-id={node.id}
        onFocus={() => {
          if (focusedId !== node.id) {
            setFocusedId(node.id);
            onSelect?.(node.id);
          }
        }}
        onClick={() => focusNode(node.id)}
        className={cn(
          "flex min-h-10 cursor-default items-center gap-1 rounded-md pr-2 outline-none max-md:min-h-11",
          "focus-visible:shadow-focus",
          isActive ? "bg-slate-teal-100" : "hover:bg-neutral-100",
        )}
        style={{ paddingLeft: (level - 1) * 20 + 4 }}
      >
        {hasKids ? (
          <span
            aria-hidden="true"
            onClick={(e) => {
              e.stopPropagation();
              setOpen(node.id, !open);
              focusNode(node.id);
            }}
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-line max-md:size-11"
          >
            <ChevronRight
              size={16}
              className={cn("transition-transform duration-(--duration-fast)", open && "rotate-90")}
            />
          </span>
        ) : (
          <span aria-hidden="true" className="inline-block size-8 shrink-0 max-md:size-11" />
        )}
        <span
          className={cn(
            "t-body min-w-0 flex-1 truncate",
            node.archived ? "text-ink-muted" : "text-ink",
          )}
        >
          {node.label}
        </span>
        {node.meta ? (
          <span className="t-mono-id shrink-0 text-ink-muted max-md:sr-only"> {node.meta}</span>
        ) : null}
        {node.archived ? <Badge tone="neutral"> Archived</Badge> : null}
      </li>
    );
  });

  const reason = disabled ? (disabledReason ?? "Editing is not available right now.") : undefined;
  const sel = activeId ? findNode(nodes, activeId) : null;
  const locked = (why: string | false) =>
    reason ? { disabledReason: reason } : why ? { disabledReason: why } : {};
  const archivedWhy = sel?.archived ? `${sel.label} is archived.` : false;
  const formParent =
    form?.mode === "add"
      ? form.parentId
        ? findNode(nodes, form.parentId)?.label
        : null
      : undefined;

  return (
    <div className={cn("flex flex-col gap-3", className)}>
      <div role="status" aria-live="polite" className="sr-only">
        {announce}
      </div>

      {onAddChild || onRename || onMove || onArchive ? (
        <div
          role="group"
          aria-label={sel ? `Actions for ${sel.label}` : `${cap(noun)} actions`}
          className="flex flex-wrap items-center gap-2"
        >
          {onAddChild ? (
            <Button
              size="sm"
              variant="outline"
              iconLeft={<Plus aria-hidden="true" size={14} />}
              {...locked(false)}
              onClick={() => openForm({ mode: "add", parentId: null })}
            >
              Add Top-level {cap(noun)}
            </Button>
          ) : null}
          {sel ? (
            <>
              {onAddChild ? (
                <Button
                  size="sm"
                  variant="outline"
                  iconLeft={<FolderTree aria-hidden="true" size={14} />}
                  {...locked(archivedWhy)}
                  onClick={() => openForm({ mode: "add", parentId: sel.id })}
                >
                  Add Child
                </Button>
              ) : null}
              {onRename ? (
                <Button
                  size="sm"
                  variant="outline"
                  iconLeft={<Pencil aria-hidden="true" size={14} />}
                  aria-keyshortcuts="F2"
                  {...locked(archivedWhy)}
                  onClick={() => openForm({ mode: "rename", id: sel.id })}
                >
                  Rename
                </Button>
              ) : null}
              {onMove ? (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    iconLeft={<ArrowUp aria-hidden="true" size={14} />}
                    aria-keyshortcuts="Alt+ArrowUp"
                    {...locked(!canMove(nodes, sel.id, "up") && `${sel.label} is already first.`)}
                    onClick={() => move(sel, "up")}
                  >
                    Move Up
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    iconLeft={<ArrowDown aria-hidden="true" size={14} />}
                    aria-keyshortcuts="Alt+ArrowDown"
                    {...locked(!canMove(nodes, sel.id, "down") && `${sel.label} is already last.`)}
                    onClick={() => move(sel, "down")}
                  >
                    Move Down
                  </Button>
                </>
              ) : null}
              {onArchive ? (
                <Button
                  size="sm"
                  variant="ghost"
                  {...(archivedWhy || reason ? {} : { className: "text-error-strong" })}
                  iconLeft={<Archive aria-hidden="true" size={14} />}
                  {...locked(archivedWhy)}
                  onClick={() => setArchiveTarget(sel)}
                >
                  Archive
                </Button>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}

      {actionError ? (
        <p role="alert" className="t-small text-error-strong">
          {actionError}
        </p>
      ) : null}

      {form ? (
        <form
          aria-label={form.mode === "add" ? `Add ${noun}` : `Rename ${noun}`}
          className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-3 md:flex-row md:items-start"
          onSubmit={(e) => {
            e.preventDefault();
            void submitForm();
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              closeForm(form.mode === "rename" ? form.id : form.parentId);
            }
          }}
        >
          <FormField
            className="min-w-0 flex-1"
            label={
              form.mode === "rename"
                ? `New name for ${findNode(nodes, form.id)?.label ?? noun}`
                : formParent
                  ? `New ${noun} under ${formParent}`
                  : `New top-level ${noun}`
            }
            required
            {...(formError ? { error: formError } : {})}
          >
            <Input
              ref={inputRef}
              value={draft}
              maxLength={maxLabelLength + 20}
              autoComplete="off"
              onChange={(e) => {
                setDraft(e.target.value);
                setFormError(null);
              }}
            />
          </FormField>
          <div className="flex gap-2 md:pt-7">
            <Button type="submit" size="sm" variant="secondary" loading={busy}>
              {form.mode === "add" ? `Add ${cap(noun)}` : "Save Name"}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => closeForm(form.mode === "rename" ? form.id : form.parentId)}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : null}

      {nodes.length === 0 ? (
        <EmptyState
          title={`No ${noun === "category" ? "categories" : `${noun}s`} yet`}
          description={onAddChild ? `Add a top-level ${noun} to start the tree.` : undefined}
          headingLevel={3}
        />
      ) : (
        <>
          <p id={`${uid}-help`} className="sr-only">
            Use arrow keys to move through the tree, Right to expand and Left to collapse.
            {onRename ? " F2 renames." : ""}
            {onMove ? " Alt plus Up or Down arrow moves within the same parent." : ""}
          </p>
          <ul
            role="tree"
            aria-label={label}
            aria-describedby={`${uid}-help`}
            aria-busy={busy || undefined}
            onKeyDown={onTreeKeyDown}
            className="m-0 list-none rounded-lg border border-line bg-surface-raised p-1"
          >
            {rows}
          </ul>
        </>
      )}

      <ConfirmDialog
        open={archiveTarget !== null}
        onOpenChange={(o) => !o && setArchiveTarget(null)}
        title={archiveTarget ? `Archive ${archiveTarget.label}?` : `Archive ${noun}?`}
        description={
          archiveTarget && archiveDescription
            ? archiveDescription(archiveTarget)
            : `It will stay in the tree marked Archived, and you can't add ${noun === "category" ? "categories" : `${noun}s`} under it.`
        }
        confirmLabel={`Archive ${cap(noun)}`}
        tone="danger"
        onConfirm={async () => {
          if (!archiveTarget || !onArchive) return;
          // ConfirmDialog keeps itself open and shows the message if this throws.
          await onArchive(archiveTarget);
          setAnnounce(`${archiveTarget.label} archived.`);
        }}
      />
    </div>
  );
}

/** Expands the ancestors of `id` (use with defaultExpanded to reveal a deep node). */
export function expandedPathTo(nodes: readonly TreeNode[], id: string): string[] {
  return ancestorsOf(nodes, id) ?? [];
}
