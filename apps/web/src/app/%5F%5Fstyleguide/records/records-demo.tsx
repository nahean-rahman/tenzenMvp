"use client";
import { deferFocus } from "@tenzen/ui/focus";
import {
  addChild,
  archiveNode,
  Button,
  Card,
  CardHeader,
  ConflictBanner,
  Dialog,
  DocumentChecklist,
  FieldDiff,
  FieldDiffList,
  FormField,
  Input,
  MediaGalleryEditor,
  moveSibling,
  RadioGroup,
  renameNode,
  RichTextEditor,
  StatusTimeline,
  TreeEditor,
  useToast,
  type DocumentChecklistItem,
  type MediaItem,
  type TimelineEntry,
  type TreeNode,
  type UploadContext,
} from "@tenzen/ui";
import { colorTokens } from "@tenzen/ui/tokens";
import { useRef, useState } from "react";
import { DemoSection } from "../section";

/* Demo-only fixtures (fictional). Shipped screens get these from the API. */
type DemoState = "default" | "loading" | "empty" | "error" | "disabled";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function StateSwitch({
  name,
  value,
  onChange,
  states = ["default", "loading", "empty", "error", "disabled"],
}: {
  name: string;
  value: DemoState;
  onChange: (s: DemoState) => void;
  states?: DemoState[];
}) {
  return (
    <RadioGroup
      aria-label={`${name} demo state`}
      orientation="horizontal"
      value={value}
      onValueChange={(v) => onChange(v as DemoState)}
      options={states.map((s) => ({ value: s, label: s.charAt(0).toUpperCase() + s.slice(1) }))}
    />
  );
}

async function fakeUpload(file: File, ctx: UploadContext) {
  for (let p = 0; p <= 100; p += 25) {
    if (ctx.signal.aborted) return;
    ctx.onProgress(p);
    await sleep(50);
  }
  if (file.name.startsWith("fail"))
    throw new Error("The server could not store this file. Try again.");
  return { id: `FILE-${file.name}` };
}

export function RecordsDemo() {
  return (
    <>
      <TimelineDemo />
      <ConflictDemo />
      <ChecklistDemo />
      <FieldDiffDemo />
      <RichTextDemo />
      <MediaDemo />
      <TreeDemo />
    </>
  );
}

/* ---------------------------------------------------------------- Timeline */
const TIMELINE: TimelineEntry[] = [
  {
    id: "t1",
    action: "Submitted for review",
    actor: "Farhana Akter",
    actorRole: "Supplier owner",
    at: "2026-01-03T09:10:00Z",
    status: { domain: "verification", value: "submitted" },
  },
  {
    id: "t2",
    action: "Review started",
    actor: "Verification team",
    at: "2026-01-04T05:00:00Z",
    status: { domain: "verification", value: "in_review" },
  },
  {
    id: "t3",
    action: "Information requested",
    actor: "Verification team",
    at: "2026-01-05T11:30:00Z",
    note: "ERC copy is cropped. Please upload all pages.",
    status: { domain: "verification", value: "info_requested" },
  },
  {
    id: "t4",
    action: "Approved as Verified Exporter (ERC)",
    actor: "Verification team",
    at: "2026-01-08T08:00:00Z",
    status: { domain: "verification", value: "approved" },
    current: true,
  },
];

function TimelineDemo() {
  const [state, setState] = useState<DemoState>("default");
  return (
    <DemoSection
      id="ds-timeline"
      title="Status timeline"
      intro="Audit and status history as an ordered list. Actor, action and date are always text; the dots are decorative. The current entry is tagged in text and with aria-current."
    >
      <StateSwitch
        name="Status timeline"
        value={state}
        onChange={setState}
        states={["default", "loading", "empty", "error"]}
      />
      <Card className="max-w-xl">
        <CardHeader title="Status History" />
        <StatusTimeline
          label="Status history"
          entries={state === "empty" ? [] : TIMELINE}
          loading={state === "loading"}
          {...(state === "error"
            ? {
                error: "We couldn't load the history. Check your connection.",
                onRetry: () => setState("default"),
              }
            : {})}
        />
      </Card>
    </DemoSection>
  );
}

/* ---------------------------------------------------------------- Conflict */
function ConflictDemo() {
  const [name, setName] = useState("Rupali Jute Crafts");
  const [conflict, setConflict] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [diffOpen, setDiffOpen] = useState(false);
  const bannerRef = useRef<HTMLDivElement>(null);
  const { toast } = useToast();
  const latest = "Rupali Jute Crafts Ltd";
  return (
    <DemoSection
      id="ds-conflict"
      title="Conflict banner (stale version)"
      intro="ADR-005: when a save returns 409 stale_version, the form shows this banner, moves focus to it and offers a reload. Saving below always simulates a conflict."
    >
      <Card className="flex max-w-2xl flex-col gap-4">
        {conflict ? (
          <ConflictBanner
            ref={bannerRef}
            resource="this company profile"
            changedBy="Tanvir Hasan"
            changedAt="2026-11-24T10:15:00Z"
            reloading={reloading}
            onViewChanges={() => setDiffOpen(true)}
            onReload={async () => {
              setReloading(true);
              await sleep(400);
              setName(latest);
              setReloading(false);
              setConflict(false);
              toast({ tone: "info", title: "Latest version loaded" });
            }}
          />
        ) : null}
        <FormField label="Company display name">
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </FormField>
        <div>
          <Button
            variant="primary"
            onClick={() => {
              setConflict(true);
              deferFocus(() => bannerRef.current);
            }}
          >
            Save Changes
          </Button>
        </div>
      </Card>
      <Dialog
        open={diffOpen}
        onOpenChange={setDiffOpen}
        title="Changes since you started editing"
        description="Compare your version with the latest saved version."
        footer={
          <Button variant="outline" onClick={() => setDiffOpen(false)}>
            Close
          </Button>
        }
      >
        <FieldDiffList label="Changes since you started editing" changedCount={1}>
          <FieldDiff
            label="Company display name"
            current={name}
            proposed={latest}
            currentLabel="Your version"
            proposedLabel="Latest saved"
          />
        </FieldDiffList>
      </Dialog>
    </DemoSection>
  );
}

/* --------------------------------------------------------------- Checklist */
const DOCS: DocumentChecklistItem[] = [
  {
    id: "trade",
    label: "Trade License",
    required: true,
    status: "approved",
    uploadedAt: "2026-01-03T00:00:00Z",
  },
  {
    id: "tin",
    label: "TIN / BIN certificates",
    required: true,
    status: "approved",
    uploadedAt: "2026-01-03T00:00:00Z",
  },
  {
    id: "erc",
    label: "Export Registration Certificate (ERC)",
    required: true,
    status: "rejected",
    uploadedAt: "2026-01-03T00:00:00Z",
    reviewNote: "ERC copy is cropped. Please upload all pages.",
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
    description: "Needed for the Audited Factory level.",
    status: "not_uploaded",
  },
];

function ChecklistDemo() {
  const [state, setState] = useState<DemoState>("default");
  const [items, setItems] = useState(DOCS);
  return (
    <DemoSection
      id="ds-checklist"
      title="Document checklist"
      intro="One row per document kind: required marker in text, dates, status badge and an Upload or Replace action that opens the shared file upload. File names starting with “fail” simulate a server error."
    >
      <StateSwitch name="Document checklist" value={state} onChange={setState} />
      <Card className="max-w-3xl">
        <CardHeader title="Document Checklist" />
        <DocumentChecklist
          label="Verification documents"
          items={state === "empty" ? [] : items}
          loading={state === "loading"}
          disabled={state === "disabled"}
          disabledReason="Your case is under review. You can replace documents after a decision."
          {...(state === "error"
            ? { error: "We couldn't load your documents.", onRetry: () => setState("default") }
            : {})}
          onUpload={async (id, file, ctx) => {
            const r = await fakeUpload(file, ctx);
            setItems((prev) =>
              prev.map((it) =>
                it.id === id
                  ? {
                      id: it.id,
                      label: it.label,
                      ...(it.required ? { required: true } : {}),
                      status: "pending_review",
                      uploadedAt: new Date().toISOString(),
                    }
                  : it,
              ),
            );
            return r;
          }}
        />
      </Card>
    </DemoSection>
  );
}

/* --------------------------------------------------------------- FieldDiff */
function FieldDiffDemo() {
  return (
    <DemoSection
      id="ds-field-diff"
      title="Field diff"
      intro="Current against proposed values for product revisions and legal changes. Each side is labelled in text, the old value is struck through and unchanged fields say so."
    >
      <Card className="max-w-3xl">
        <CardHeader title="Proposed changes to PRD-4401" />
        <FieldDiffList label="Proposed changes to PRD-4401" changedCount={3}>
          <FieldDiff
            label="Product name"
            current="Natural Jute Shopping Bag"
            proposed="Natural Jute Tote Bag with Cotton Handles"
          />
          <FieldDiff label="Unit price (1,000 – 4,999)" current="$1.65" proposed="$1.58" />
          <FieldDiff label="HS code" current="6305.10" proposed="6305.10" />
          <FieldDiff label="Certifications" current={null} proposed="OEKO-TEX Standard 100" />
        </FieldDiffList>
      </Card>
    </DemoSection>
  );
}

/* --------------------------------------------------------------- Rich text */
function RichTextDemo() {
  const [state, setState] = useState<DemoState>("default");
  const [html, setHtml] = useState(
    "<p>Hand-woven <b>natural jute</b> bag with cotton handles.</p><ul><li>Load: 10 kg</li><li>Custom print available</li></ul>",
  );
  const [touched, setTouched] = useState(false);
  const invalid = state === "error" || (touched && html === "");
  return (
    <DemoSection
      id="ds-rich-text"
      title="Rich text editor"
      intro="Bold, italic, lists and links only. Shortcuts: Ctrl/Cmd+B, I, K, Shift+8 bulleted, Shift+7 numbered. Paste keeps no formatting. The HTML is sanitised again on the server."
    >
      <StateSwitch
        name="Rich text editor"
        value={state}
        onChange={setState}
        states={["default", "loading", "error", "disabled"]}
      />
      <div className="flex max-w-3xl flex-col gap-4">
        <FormField
          label="Product description"
          required
          hint="Describe materials, sizes and finishing. Buyers see this on the product page."
          {...(invalid
            ? {
                error:
                  state === "error"
                    ? "The description could not be saved. Try again."
                    : "Add a product description.",
              }
            : {})}
        >
          <RichTextEditor
            value={html}
            onChange={setHtml}
            onBlur={() => setTouched(true)}
            placeholder="Describe the product"
            maxLength={2000}
            loading={state === "loading"}
            disabled={state === "disabled"}
          />
        </FormField>
        <div>
          <p className="t-label-caps text-ink-muted">Emitted HTML</p>
          <pre
            data-testid="rich-text-output"
            className="t-mono-id mt-1 overflow-x-auto rounded-md border border-line bg-surface p-3 whitespace-pre-wrap text-ink"
          >
            {html || "(empty)"}
          </pre>
        </div>
      </div>
    </DemoSection>
  );
}

/* ------------------------------------------------------------------- Media */
const tokenHex = (name: string) => colorTokens.find((c) => c.name === name)?.value ?? "";
/** Placeholder artwork drawn only with token colours (no external images in the styleguide). */
const swatch = (bg: string, fg: string, label: string) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><rect width="400" height="300" fill="${tokenHex(bg)}"/><circle cx="200" cy="140" r="70" fill="${tokenHex(fg)}"/><text x="200" y="265" font-family="sans-serif" font-size="24" text-anchor="middle" fill="${tokenHex("ink")}">${label}</text></svg>`,
  )}`;
const MEDIA: MediaItem[] = [
  {
    id: "img-1",
    name: "jute-bag-front.jpg",
    url: swatch("orange-tint-300", "brand-orange", "Front"),
    alt: "Natural jute tote bag, front view",
  },
  {
    id: "img-2",
    name: "jute-bag-side.jpg",
    url: swatch("slate-teal-100", "slate-teal", "Side"),
    alt: "",
  },
  {
    id: "img-3",
    name: "jute-bag-detail.jpg",
    url: swatch("neutral-100", "ink-subtle", "Detail"),
    alt: "Close-up of the cotton handle stitching",
  },
];

function MediaDemo() {
  const [state, setState] = useState<DemoState>("default");
  const [items, setItems] = useState(MEDIA);
  const [primary, setPrimary] = useState<string | null>("img-1");
  return (
    <DemoSection
      id="ds-media"
      title="Media gallery editor"
      intro="Reorder by dragging the handle or with the arrow buttons, set the primary image, edit alt text and remove with a named confirmation. Changes are announced to screen readers."
    >
      <StateSwitch name="Media gallery editor" value={state} onChange={setState} />
      <MediaGalleryEditor
        label="Product images"
        items={state === "empty" ? [] : items}
        primaryId={primary}
        maxItems={8}
        altRequired
        loading={state === "loading"}
        disabled={state === "disabled"}
        {...(state === "error"
          ? { error: "We couldn't load the images.", onRetry: () => setState("default") }
          : {})}
        onReorder={setItems}
        onSetPrimary={setPrimary}
        onAltChange={(id, alt) =>
          setItems((prev) => prev.map((m) => (m.id === id ? { ...m, alt } : m)))
        }
        onRemove={async (item) => {
          await sleep(200);
          setItems((prev) => prev.filter((m) => m.id !== item.id));
          if (primary === item.id) setPrimary(null);
        }}
        onUpload={async (file, ctx) => {
          const r = await fakeUpload(file, ctx);
          setItems((prev) => [
            ...prev,
            { id: `img-${Date.now()}`, name: file.name, url: URL.createObjectURL(file), alt: "" },
          ]);
          return r;
        }}
      />
    </DemoSection>
  );
}

/* -------------------------------------------------------------------- Tree */
const TREE: TreeNode[] = [
  {
    id: "cat-jute",
    label: "Jute",
    meta: "HS 53",
    children: [
      {
        id: "cat-jute-bags",
        label: "Bags",
        meta: "HS 6305.10",
        children: [
          { id: "cat-totes", label: "Tote bags" },
          { id: "cat-sacks", label: "Sacks" },
        ],
      },
      { id: "cat-jute-rugs", label: "Rugs and carpets", meta: "HS 5702" },
      { id: "cat-jute-old", label: "Jute yarn (legacy)", archived: true },
    ],
  },
  {
    id: "cat-apparel",
    label: "Apparel",
    meta: "HS 61",
    children: [
      { id: "cat-knit", label: "Knitwear" },
      { id: "cat-woven", label: "Woven garments" },
    ],
  },
  { id: "cat-leather", label: "Leather goods", meta: "HS 42" },
];

function TreeDemo() {
  const [state, setState] = useState<DemoState>("default");
  const [nodes, setNodes] = useState<TreeNode[]>(TREE);
  const failIf = (name: string) => {
    if (name.toLowerCase().startsWith("fail"))
      throw new Error("The server could not save this change. Try again.");
  };
  return (
    <DemoSection
      id="ds-tree"
      title="Category tree editor"
      intro="WAI-ARIA tree: arrows move, Right/Left expand and collapse, Home/End jump, type a letter to jump. Actions apply to the selected category; F2 renames and Alt+Up/Down moves. Names starting with “fail” simulate a server error."
    >
      <StateSwitch name="Category tree editor" value={state} onChange={setState} />
      <Card className="max-w-3xl">
        <CardHeader title="Category taxonomy" />
        <TreeEditor
          label="Category tree"
          nodes={state === "empty" ? [] : nodes}
          defaultExpanded={["cat-jute"]}
          loading={state === "loading"}
          disabled={state === "disabled"}
          disabledReason="You can view the taxonomy but not change it."
          {...(state === "error"
            ? { error: "We couldn't load the categories.", onRetry: () => setState("default") }
            : {})}
          onAddChild={async (parentId, label) => {
            await sleep(150);
            failIf(label);
            setNodes((prev) => addChild(prev, parentId, { id: `cat-${Date.now()}`, label }));
          }}
          onRename={async (id, label) => {
            await sleep(150);
            failIf(label);
            setNodes((prev) => renameNode(prev, id, label));
          }}
          onMove={(id, dir) => setNodes((prev) => moveSibling(prev, id, dir))}
          onArchive={async (node) => {
            await sleep(150);
            setNodes((prev) => archiveNode(prev, node.id));
          }}
        />
      </Card>
    </DemoSection>
  );
}
