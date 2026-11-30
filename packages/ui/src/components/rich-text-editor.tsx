"use client";
import { Bold, Italic, Link2, List, ListOrdered } from "lucide-react";
import {
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { cn } from "../cn";
import {
  normaliseLink,
  RICH_TEXT_ALLOWED_TAGS,
  richTextShortcut,
  type RichTextCommand,
} from "../lib/rich-text";
import { Button } from "./button";
import { useFieldProps } from "./field";
import { Input } from "./inputs";
import { Skeleton } from "./skeleton";
import { controlBorder, focusRing } from "./ui-classes";

export interface RichTextEditorProps {
  id?: string;
  /** Controlled HTML value. Must be server-sanitised HTML; the editor also re-sanitises it before display. */
  value?: string;
  defaultValue?: string;
  /** Emits the editor HTML (allowlisted tags only, "" when empty). The server MUST sanitise it again. */
  onChange?: (html: string) => void;
  onBlur?: () => void;
  placeholder?: string;
  disabled?: boolean;
  readOnly?: boolean;
  invalid?: boolean;
  required?: boolean;
  /** Renders a hidden input with the HTML so the editor works inside a plain <form>. */
  name?: string;
  /** Visible-character budget. Shows "n / max" and turns invalid when exceeded (typing is not blocked). */
  maxLength?: number;
  /** Shows a skeleton while the initial value loads. */
  loading?: boolean;
  /** Needed only outside a FormField (inside one, the field label names the editor). */
  "aria-label"?: string;
  "aria-describedby"?: string;
  /** Minimum editing height in px (default 160). */
  minHeight?: number;
  className?: string;
}

export interface RichTextEditorHandle {
  focus: () => void;
}

const DROP_WITH_CONTENT = new Set([
  "SCRIPT",
  "STYLE",
  "IFRAME",
  "OBJECT",
  "EMBED",
  "TEMPLATE",
  "NOSCRIPT",
  "SVG",
  "MATH",
]);
const ALLOWED = new Set<string>(RICH_TEXT_ALLOWED_TAGS.map((t) => t.toUpperCase()));

/**
 * Browser-side allowlist pass (defence in depth; the server sanitiser is the real control). Parses into an inert
 * DOMParser document (no scripts run, nothing loads), keeps only allowlisted tags, unwraps the rest, drops
 * script-like elements with their content and every attribute except a safe <a href>.
 */
export function sanitiseRichTextHtml(html: string): string {
  if (typeof DOMParser === "undefined" || !html) return "";
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  const walk = (el: Element) => {
    for (const child of Array.from(el.children)) {
      if (DROP_WITH_CONTENT.has(child.tagName.toUpperCase())) {
        child.remove();
        continue;
      }
      walk(child);
      if (!ALLOWED.has(child.tagName)) {
        child.replaceWith(...Array.from(child.childNodes));
        continue;
      }
      const href = child.tagName === "A" ? normaliseLink(child.getAttribute("href") ?? "") : null;
      for (const attr of Array.from(child.attributes)) child.removeAttribute(attr.name);
      if (child.tagName === "A") {
        if (href) {
          child.setAttribute("href", href);
          child.setAttribute("rel", "noopener noreferrer nofollow");
        } else child.replaceWith(...Array.from(child.childNodes));
      }
    }
    // Comments and processing instructions are dropped.
    for (const node of Array.from(el.childNodes)) if (node.nodeType === 8) node.remove();
  };
  walk(doc.body);
  const out = doc.body.innerHTML.trim();
  return (doc.body.textContent ?? "").trim() === "" ? "" : out;
}

type ToolId = "bold" | "italic" | "insertUnorderedList" | "insertOrderedList" | "link";
const TOOLS: { id: ToolId; label: string; shortcut: string; icon: ReactNode }[] = [
  { id: "bold", label: "Bold", shortcut: "Ctrl+B", icon: <Bold size={16} /> },
  { id: "italic", label: "Italic", shortcut: "Ctrl+I", icon: <Italic size={16} /> },
  {
    id: "insertUnorderedList",
    label: "Bulleted list",
    shortcut: "Ctrl+Shift+8",
    icon: <List size={16} />,
  },
  {
    id: "insertOrderedList",
    label: "Numbered list",
    shortcut: "Ctrl+Shift+7",
    icon: <ListOrdered size={16} />,
  },
  { id: "link", label: "Link", shortcut: "Ctrl+K", icon: <Link2 size={16} /> },
];

function exec(command: string, arg?: string) {
  // execCommand is the only cross-browser way to edit a contenteditable without a framework (see DESIGN_SYSTEM.md).
  document.execCommand(command, false, arg);
}

/**
 * Limited rich text (product descriptions, company profile; WF-036, WF-040, WF-041). Toolbar: bold, italic, bulleted
 * and numbered lists, link. contenteditable + execCommand (no editor framework; ADR in DESIGN_SYSTEM.md). Paste is
 * plain text only. Toolbar is an ARIA toolbar (one tab stop, arrows move, aria-pressed shows active formats).
 */
export const RichTextEditor = forwardRef<RichTextEditorHandle, RichTextEditorProps>(
  function RichTextEditor(
    {
      id,
      value,
      defaultValue,
      onChange,
      onBlur,
      placeholder,
      disabled,
      readOnly,
      invalid,
      required,
      name,
      maxLength,
      loading,
      "aria-label": ariaLabel,
      "aria-describedby": describedBy,
      minHeight = 160,
      className,
    },
    ref,
  ) {
    const uid = useId();
    const f = useFieldProps({ id, "aria-describedby": describedBy, invalid, required });
    const editorId = f.id ?? `${uid}-editor`;
    const editorRef = useRef<HTMLDivElement>(null);
    const savedRange = useRef<Range | null>(null);
    const [html, setHtml] = useState(value ?? defaultValue ?? "");
    const [chars, setChars] = useState(0);
    const [active, setActive] = useState<Partial<Record<ToolId, boolean>>>({});
    const [focusIndex, setFocusIndex] = useState(0);
    const [linkOpen, setLinkOpen] = useState(false);
    const [linkValue, setLinkValue] = useState("");
    const [linkError, setLinkError] = useState<string | null>(null);
    const toolRefs = useRef<(HTMLButtonElement | null)[]>([]);
    const linkInputRef = useRef<HTMLInputElement>(null);
    const editable = !disabled && !readOnly;
    const over = maxLength !== undefined && chars > maxLength;
    const isInvalid = f.invalid || over;

    useImperativeHandle(ref, () => ({ focus: () => editorRef.current?.focus() }), []);

    // Sync the DOM from props without moving the caret when the content already matches.
    const external = value ?? null;
    useEffect(() => {
      const el = editorRef.current;
      if (!el) return;
      const next = sanitiseRichTextHtml(
        external ?? (el.dataset.init ? el.innerHTML : (defaultValue ?? "")),
      );
      el.dataset.init = "1";
      if (sanitiseRichTextHtml(el.innerHTML) !== next) el.innerHTML = next;
      setChars((el.textContent ?? "").length);
      setHtml(next);
      // defaultValue is only read on mount (uncontrolled); `loading` re-runs this when the editor first appears.
    }, [external, loading]);

    const refreshActive = useCallback(() => {
      const el = editorRef.current;
      const sel = document.getSelection();
      if (!el || !sel || sel.rangeCount === 0 || !el.contains(sel.anchorNode)) return;
      savedRange.current = sel.getRangeAt(0).cloneRange();
      const q = (c: string) => {
        try {
          return document.queryCommandState(c);
        } catch {
          return false;
        }
      };
      let node: Node | null = sel.anchorNode;
      let inLink = false;
      while (node && node !== el) {
        if (node.nodeName === "A") inLink = true;
        node = node.parentNode;
      }
      setActive({
        bold: q("bold"),
        italic: q("italic"),
        insertUnorderedList: q("insertUnorderedList"),
        insertOrderedList: q("insertOrderedList"),
        link: inLink,
      });
    }, []);

    useEffect(() => {
      document.addEventListener("selectionchange", refreshActive);
      return () => document.removeEventListener("selectionchange", refreshActive);
    }, [refreshActive]);

    const emit = useCallback(() => {
      const el = editorRef.current;
      if (!el) return;
      const out = sanitiseRichTextHtml(el.innerHTML);
      setChars((el.textContent ?? "").length);
      setHtml(out);
      onChange?.(out);
    }, [onChange]);

    const restoreSelection = () => {
      const el = editorRef.current;
      if (!el) return;
      el.focus();
      const r = savedRange.current;
      const sel = document.getSelection();
      if (r && sel && el.contains(r.startContainer)) {
        sel.removeAllRanges();
        sel.addRange(r);
      }
    };

    const openLink = () => {
      const sel = document.getSelection();
      if (sel && sel.rangeCount > 0 && editorRef.current?.contains(sel.anchorNode)) {
        savedRange.current = sel.getRangeAt(0).cloneRange();
      }
      let node: Node | null = sel?.anchorNode ?? null;
      let existing = "";
      while (node && node !== editorRef.current) {
        if (node instanceof HTMLAnchorElement) existing = node.getAttribute("href") ?? "";
        node = node.parentNode;
      }
      setLinkValue(existing);
      setLinkError(null);
      setLinkOpen(true);
      requestAnimationFrame(() => linkInputRef.current?.focus());
    };

    const run = (cmd: RichTextCommand) => {
      if (!editable) return;
      if (cmd === "link") {
        openLink();
        return;
      }
      restoreSelection();
      exec(cmd);
      emit();
      refreshActive();
    };

    const applyLink = () => {
      const href = normaliseLink(linkValue);
      if (!href) {
        setLinkError("Enter a web address (https://…) or an email address.");
        return;
      }
      restoreSelection();
      const sel = document.getSelection();
      if (sel && sel.isCollapsed) {
        const a = document.createElement("a");
        a.href = href;
        a.textContent = linkValue.trim();
        exec("insertHTML", a.outerHTML);
      } else {
        exec("createLink", href);
      }
      setLinkOpen(false);
      emit();
    };
    const removeLink = () => {
      restoreSelection();
      exec("unlink");
      setLinkOpen(false);
      emit();
    };
    const closeLink = () => {
      setLinkOpen(false);
      restoreSelection();
    };

    const onEditorKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
      const cmd = richTextShortcut(e);
      if (cmd) {
        e.preventDefault();
        run(cmd);
      }
    };

    const onToolbarKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
      const last = TOOLS.length - 1;
      let next: number | null = null;
      if (e.key === "ArrowRight") next = focusIndex === last ? 0 : focusIndex + 1;
      else if (e.key === "ArrowLeft") next = focusIndex === 0 ? last : focusIndex - 1;
      else if (e.key === "Home") next = 0;
      else if (e.key === "End") next = last;
      if (next === null) return;
      e.preventDefault();
      setFocusIndex(next);
      toolRefs.current[next]?.focus();
    };

    if (loading) {
      return (
        <div role="status" aria-busy="true" className={cn("flex flex-col gap-1", className)}>
          <span className="sr-only">Loading editor</span>
          <Skeleton className="h-10 w-full rounded-b-none" />
          <Skeleton className="w-full rounded-t-none" style={{ height: minHeight }} />
        </div>
      );
    }

    const empty = chars === 0 && !/<(li|ul|ol)\b/i.test(html);
    const counterId = maxLength !== undefined ? `${uid}-count` : undefined;
    const descIds = [f["aria-describedby"], `${uid}-shortcuts`, counterId]
      .filter(Boolean)
      .join(" ");

    return (
      <div className={cn("flex flex-col gap-1", className)}>
        <div
          className={cn(
            "overflow-hidden rounded-md border bg-surface-raised",
            controlBorder(isInvalid),
            disabled && "bg-neutral-100",
            "focus-within:shadow-focus",
          )}
          data-invalid={isInvalid || undefined}
        >
          <div
            role="toolbar"
            aria-label="Text formatting"
            aria-controls={editorId}
            aria-disabled={!editable || undefined}
            onKeyDown={onToolbarKeyDown}
            className="flex flex-wrap items-center gap-1 border-b border-line bg-surface px-1.5 py-1"
          >
            {TOOLS.map((t, i) => (
              <button
                key={t.id}
                ref={(el) => {
                  toolRefs.current[i] = el;
                }}
                type="button"
                tabIndex={i === focusIndex ? 0 : -1}
                aria-label={t.label}
                aria-pressed={t.id === "link" ? undefined : Boolean(active[t.id])}
                {...(t.id === "link"
                  ? { "aria-expanded": linkOpen, "aria-haspopup": "dialog" as const }
                  : {})}
                aria-keyshortcuts={t.shortcut.replace("Ctrl", "Control")}
                title={`${t.label} (${t.shortcut})`}
                disabled={!editable}
                onMouseDown={(e) => e.preventDefault()}
                onFocus={() => setFocusIndex(i)}
                onClick={() => run(t.id)}
                className={cn(
                  "inline-flex size-8 items-center justify-center rounded-md border border-transparent text-ink max-md:size-11",
                  "hover:bg-neutral-100 disabled:cursor-not-allowed disabled:text-ink-muted disabled:opacity-60",
                  (active[t.id] || (t.id === "link" && linkOpen)) &&
                    "border-ink-subtle bg-slate-teal-100",
                  focusRing,
                )}
              >
                <span aria-hidden="true" className="inline-flex">
                  {t.icon}
                </span>
              </button>
            ))}
          </div>

          {linkOpen ? (
            <div
              role="dialog"
              aria-label="Insert link"
              className="flex flex-col gap-2 border-b border-line bg-surface-raised p-3 md:flex-row md:items-start"
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  closeLink();
                }
              }}
            >
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <label htmlFor={`${uid}-link`} className="t-body-strong text-ink">
                  Link address
                </label>
                <Input
                  id={`${uid}-link`}
                  ref={linkInputRef}
                  type="url"
                  inputMode="url"
                  autoComplete="off"
                  placeholder="https://example.com"
                  value={linkValue}
                  invalid={Boolean(linkError)}
                  aria-describedby={linkError ? `${uid}-link-err` : undefined}
                  onChange={(e) => {
                    setLinkValue(e.target.value);
                    setLinkError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      applyLink();
                    }
                  }}
                />
                {linkError ? (
                  <p id={`${uid}-link-err`} role="alert" className="t-small text-error-strong">
                    {linkError}
                  </p>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2 md:pt-7">
                <Button size="sm" variant="secondary" onClick={applyLink}>
                  Apply Link
                </Button>
                {active.link ? (
                  <Button size="sm" variant="outline" onClick={removeLink}>
                    Remove Link
                  </Button>
                ) : null}
                <Button size="sm" variant="ghost" onClick={closeLink}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : null}

          <div className="relative">
            {empty && placeholder ? (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-2 left-3 text-[16px] leading-6 text-ink-muted md:text-[14px] md:leading-5"
              >
                {placeholder}
              </span>
            ) : null}
            <div
              ref={editorRef}
              id={editorId}
              role="textbox"
              aria-multiline="true"
              {...(f.labelId && !ariaLabel ? { "aria-labelledby": f.labelId } : {})}
              {...(ariaLabel ? { "aria-label": ariaLabel } : {})}
              aria-describedby={descIds || undefined}
              aria-invalid={isInvalid || undefined}
              aria-required={f.required || undefined}
              aria-disabled={disabled || undefined}
              aria-readonly={readOnly || undefined}
              {...(placeholder ? { "aria-placeholder": placeholder } : {})}
              contentEditable={editable}
              suppressContentEditableWarning
              tabIndex={disabled ? -1 : 0}
              spellCheck
              onInput={emit}
              onKeyDown={onEditorKeyDown}
              onKeyUp={refreshActive}
              onMouseUp={refreshActive}
              onFocus={() => {
                try {
                  exec("defaultParagraphSeparator", "p");
                } catch {
                  /* unsupported: browser default is fine */
                }
              }}
              onBlur={() => onBlur?.()}
              onPaste={(e) => {
                e.preventDefault();
                exec("insertText", e.clipboardData.getData("text/plain"));
              }}
              onDrop={(e) => {
                e.preventDefault();
              }}
              style={{ minHeight }}
              className={cn(
                "max-h-[480px] overflow-y-auto px-3 py-2 text-[16px] leading-6 text-ink outline-none md:text-[14px] md:leading-5",
                "[&_a]:text-brand-orange-ink [&_a]:underline [&_li]:my-0.5 [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:my-1 [&_ul]:list-disc [&_ul]:pl-6",
                disabled && "cursor-not-allowed text-ink-muted",
              )}
            />
          </div>
        </div>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <p id={`${uid}-shortcuts`} className="sr-only">
            Formatting shortcuts: Control or Command plus B for bold, I for italic, K for a link,
            Shift 8 for a bulleted list, Shift 7 for a numbered list. Pasted text keeps no
            formatting.
          </p>
          {maxLength !== undefined ? (
            <p
              id={counterId}
              className={cn("t-small ml-auto", over ? "text-error-strong" : "text-ink-muted")}
            >
              {chars} / {maxLength}
              {over ? ` · ${chars - maxLength} over the limit` : ""}
            </p>
          ) : null}
        </div>
        {name ? <input type="hidden" name={name} value={html} /> : null}
      </div>
    );
  },
);
