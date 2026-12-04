"use client";
// WF-082 Knowledge Base `/support/kb` (KB-01; all staff with `support.kb.view`) and WF-083 KB Editor & Suggested Replies
// `/support/kb/:article`, `/support/kb/new` (KB-02…06, KB-08…11; `support.kb.manage` with FF_KB_EDITOR, D-10).
// - List: search, status and category filters; columns Article (KB- id), Category, Updated, Status, Helpful. The
//   wireframe's "Audience" and "Views (30d)" columns have no field or source (scope) and are not built.
// - Editor: Article tab (title, URL slug, category, tags, rich-text body; Save Draft, Publish, Archive, "Preview in
//   Help Center" = the published HELP-02 page) and Suggested Replies tab (canned responses: create, edit, publish,
//   archive, delete). Unsaved changes are guarded.
// - Without the editor (flag off or no manage key) an article opens read-only.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ExternalLink, Plus, Search } from "lucide-react";
import {
  TICKET_CATEGORIES,
  type CannedResponse,
  type KbArticle,
  type KbArticleSummary,
} from "@tenzen/shared";
import {
  Badge,
  Breadcrumbs,
  Button,
  Card,
  ConfirmDialog,
  CursorPagination,
  DataTable,
  DateText,
  Dialog,
  EmptyState,
  FormField,
  Input,
  RecordId,
  RichTextEditor,
  Select,
  Tabs,
  Textarea,
  UnsavedChangesDialog,
  sanitiseRichTextHtml,
  ticketCategoryLabel,
  useToast,
  useUnsavedChangesGuard,
  type BadgeTone,
  type Column,
} from "@tenzen/ui";
import {
  archiveKbArticle,
  createCannedResponse,
  createKbArticle,
  deleteCannedResponse,
  getKbArticle,
  listCannedResponses,
  listKbArticles,
  publishKbArticle,
  updateCannedResponse,
  updateKbArticle,
  type ApiFailure,
} from "./api";
import {
  DetailSkeleton,
  FeatureOff,
  FormError,
  ListSkeleton,
  LoadFailure,
  PageHeader,
  Stack,
  fieldErrors,
  linkClass,
  useResource,
} from "./common";
import { parseTags, tagsText } from "./kb-form";

type KbStatus = "draft" | "published" | "archived";
const STATUS: Record<KbStatus, { label: string; tone: BadgeTone }> = {
  draft: { label: "Draft", tone: "neutral" },
  published: { label: "Published", tone: "success" },
  archived: { label: "Archived", tone: "warning" },
};
export function KbStatusBadge({ status }: { status: KbStatus }) {
  return <Badge tone={STATUS[status].tone}>{STATUS[status].label}</Badge>;
}

const richClass =
  "t-body text-ink [&_a]:text-brand-orange-ink [&_a]:underline [&_h2]:t-h3 [&_h3]:t-h4 [&_li]:my-0.5 [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:my-2 [&_ul]:list-disc [&_ul]:pl-6";

// ---- WF-082 list -----------------------------------------------------------------------------------------------------

export function KbListScreen({
  canEdit,
  editorOn,
  initialTab,
}: {
  /** support.kb.manage */
  canEdit: boolean;
  /** FF_KB_EDITOR */
  editorOn: boolean;
  initialTab: "articles" | "replies";
}) {
  const manage = canEdit && editorOn;
  const [tab, setTab] = useState(manage ? initialTab : "articles");
  return (
    <div className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6" data-testid="support-kb">
      <PageHeader
        title="Knowledge Base"
        subtitle="Articles shown in the Help Center and used as suggested replies."
        actions={
          manage ? (
            <Button asChild variant="primary">
              <Link href="/support/kb/new" data-testid="kb-new">
                <Plus aria-hidden="true" size={16} />
                New Article
              </Link>
            </Button>
          ) : null
        }
      />
      {manage ? (
        <Tabs
          label="Knowledge base sections"
          value={tab}
          onValueChange={(v) => setTab(v as "articles" | "replies")}
          items={[
            { value: "articles", label: "Articles", content: <ArticleList manage={manage} /> },
            { value: "replies", label: "Suggested Replies", content: <CannedResponsesPanel /> },
          ]}
        />
      ) : (
        <ArticleList manage={false} />
      )}
    </div>
  );
}

function ArticleList({ manage }: { manage: boolean }) {
  const [draftQ, setDraftQ] = useState("");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<"any" | KbStatus>("any");
  const [category, setCategory] = useState("");
  const [appliedCategory, setAppliedCategory] = useState("");
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const cursor = cursors[cursors.length - 1];
  const { res, reload } = useResource(
    () =>
      listKbArticles({
        ...(status !== "any" ? { status: [status] } : {}),
        ...(appliedCategory ? { category: appliedCategory } : {}),
        ...(q ? { q } : {}),
        cursor,
      }),
    [status, appliedCategory, q, cursor],
  );
  const filtered = !!q || status !== "any" || !!appliedCategory;
  const clear = () => {
    setDraftQ("");
    setQ("");
    setStatus("any");
    setCategory("");
    setAppliedCategory("");
    setCursors([undefined]);
  };
  const columns: Column<KbArticleSummary>[] = [
    {
      id: "article",
      header: "Article",
      hideable: false,
      mobile: "title",
      cell: (a) => (
        <Stack
          title={
            <Link href={`/support/kb/${a.id}`} className={linkClass} data-testid={`kb-link-${a.id}`}>
              {a.title}
            </Link>
          }
          sub={a.publicId ? <RecordId id={a.publicId} /> : a.tags.length ? a.tags.join(", ") : null}
        />
      ),
    },
    { id: "category", header: "Category", mobile: "field", cell: (a) => a.category },
    { id: "updated", header: "Updated", mobile: "field", cell: (a) => <DateText value={a.updatedAt} /> },
    { id: "status", header: "Status", mobile: "status", cell: (a) => <KbStatusBadge status={a.status} /> },
    {
      id: "helpful",
      header: "Helpful",
      cell: (a) =>
        a.helpfulYes === undefined && a.helpfulNo === undefined ? (
          <span className="text-ink-muted">—</span>
        ) : (
          <span className="t-small">
            {a.helpfulYes ?? 0} yes · {a.helpfulNo ?? 0} no
          </span>
        ),
    },
    ...(manage
      ? [
          {
            id: "actions",
            header: "Actions",
            hideable: false,
            cell: (a: KbArticleSummary) => (
              <Button asChild size="sm" variant="ghost">
                <Link href={`/support/kb/${a.id}`} aria-label={`Edit ${a.title}`}>
                  Edit
                </Link>
              </Button>
            ),
          } satisfies Column<KbArticleSummary>,
        ]
      : []),
  ];
  return (
    <Card className="flex min-w-0 flex-col gap-4">
      <form
        role="search"
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          setQ(draftQ.trim());
          setAppliedCategory(category.trim());
          setCursors([undefined]);
        }}
      >
        <FormField label="Search" className="min-w-0 flex-1 basis-64">
          <Input type="search" value={draftQ} maxLength={200} onChange={(e) => setDraftQ(e.target.value)} placeholder="Title, text or tag" data-testid="kb-search" />
        </FormField>
        <FormField label="Category" className="w-full md:w-56">
          <Input value={category} maxLength={60} onChange={(e) => setCategory(e.target.value)} placeholder="e.g. Shipping & Delivery" />
        </FormField>
        <FormField label="Status" className="w-full md:w-48">
          <Select
            name="status"
            value={status}
            onValueChange={(v) => {
              setStatus(v as "any" | KbStatus);
              setCursors([undefined]);
            }}
            options={[
              { value: "any", label: "Any status" },
              { value: "published", label: "Published" },
              { value: "draft", label: "Draft" },
              { value: "archived", label: "Archived" },
            ]}
          />
        </FormField>
        <Button type="submit" variant="secondary">
          <Search aria-hidden="true" size={16} />
          Search
        </Button>
      </form>
      {res.state === "loading" ? (
        <ListSkeleton label="Loading articles" columns={5} />
      ) : res.state === "error" ? (
        <LoadFailure failure={res.failure} onRetry={() => void reload()} resource="the knowledge base" next="/support/kb" />
      ) : res.data.items.length === 0 ? (
        <div data-testid="kb-empty">
          <EmptyState
            headingLevel={2}
            title={filtered ? "No articles match" : "No articles yet"}
            description={filtered ? "Change or clear the filters." : manage ? "Write the first article with New Article." : "Articles appear here once Support publishes them."}
            {...(filtered ? { action: <Button variant="secondary" onClick={clear}>Clear Filters</Button> } : {})}
          />
        </div>
      ) : (
        <>
          <div data-testid="kb-table">
            <DataTable
              label="Knowledge base articles"
              columns={columns}
              rows={res.data.items}
              getRowId={(a) => a.id}
              getRowLabel={(a) => a.title}
              manualSort
              tableFrom="4xl"
            />
          </div>
          {cursors.length > 1 || res.data.nextCursor ? (
            <CursorPagination
              hasPrev={cursors.length > 1}
              hasNext={!!res.data.nextCursor}
              onPrev={() => setCursors((c) => c.slice(0, -1))}
              onNext={() => {
                const n = res.data.nextCursor;
                if (n) setCursors((c) => [...c, n]);
              }}
            />
          ) : null}
        </>
      )}
    </Card>
  );
}

// ---- WF-083 article view / editor ------------------------------------------------------------------------------------

export function KbArticleScreen({
  articleId,
  canEdit,
  editorOn,
}: {
  /** null = new article. */
  articleId: string | null;
  canEdit: boolean;
  editorOn: boolean;
}) {
  const manage = canEdit && editorOn;
  const article = useResource(
    () => (articleId ? getKbArticle(articleId) : Promise.resolve({ ok: true as const, data: null as KbArticle | null })),
    [articleId],
  );
  const next = articleId ? `/support/kb/${articleId}` : "/support/kb/new";

  if (!articleId && !manage)
    return (
      <div className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6">
        <PageHeader title="New Article" breadcrumb={<Breadcrumbs items={[{ label: "Knowledge Base", href: "/support/kb" }, { label: "New Article" }]} />} />
        <FeatureOff title="The article editor is not available">
          {canEdit ? "The knowledge base editor is switched off on this environment." : "Writing articles needs the Support or Super Admin role."}
        </FeatureOff>
      </div>
    );
  if (article.res.state === "loading")
    return (
      <div className="mx-auto w-full max-w-(--layout-content-max)">
        <DetailSkeleton label="Loading the article" />
      </div>
    );
  if (article.res.state === "error")
    return (
      <div className="mx-auto w-full max-w-(--layout-content-max)">
        <LoadFailure
          failure={article.res.failure}
          onRetry={() => void article.reload()}
          resource="this article"
          next={next}
          headingLevel={1}
          notFoundExit={{ href: "/support/kb", label: "Back to the Knowledge Base" }}
        />
      </div>
    );
  const a = article.res.data;
  if (!manage && a) return <ArticleView a={a} />;
  return <ArticleEditor key={a?.id ?? "new"} a={a} onSaved={article.set} next={next} />;
}

function ArticleView({ a }: { a: KbArticle }) {
  return (
    <div className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6" data-testid="kb-article-view">
      <PageHeader
        breadcrumb={<Breadcrumbs items={[{ label: "Knowledge Base", href: "/support/kb" }, { label: a.publicId ?? a.title }]} />}
        title={a.title}
        subtitle={
          <>
            {a.category} · Updated <DateText value={a.updatedAt} />
            {a.author ? ` by ${a.author.name}` : ""}
          </>
        }
        actions={
          a.helpCenterPath ? (
            <Button asChild variant="outline">
              <a href={a.helpCenterPath} target="_blank" rel="noopener noreferrer">
                <ExternalLink aria-hidden="true" size={16} />
                Open in Help Center
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </Button>
          ) : null
        }
      />
      <Card className="flex flex-col gap-3">
        <p className="flex flex-wrap gap-2">
          <KbStatusBadge status={a.status} />
          {a.tags.map((t) => (
            <Badge key={t} tone="neutral">
              {t}
            </Badge>
          ))}
        </p>
        <div className={richClass} dangerouslySetInnerHTML={{ __html: sanitiseRichTextHtml(a.body) }} />
      </Card>
    </div>
  );
}

function ArticleEditor({
  a,
  onSaved,
  next,
}: {
  a: KbArticle | null;
  onSaved: (a: KbArticle) => void;
  next: string;
}) {
  const router = useRouter();
  const [tab, setTab] = useState("article");
  return (
    <div className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6" data-testid="kb-editor" data-article={a?.id ?? "new"}>
      <PageHeader
        breadcrumb={
          <Breadcrumbs items={[{ label: "Knowledge Base", href: "/support/kb" }, { label: a ? (a.publicId ?? a.title) : "New Article" }]} />
        }
        title={a ? "Edit Article" : "New Article"}
        subtitle={
          a ? (
            <>
              {a.publicId ? `${a.publicId} · ` : ""}
              {a.author ? `last edited by ${a.author.name} · ` : ""}
              updated <DateText value={a.updatedAt} />
            </>
          ) : (
            "Drafts stay private to staff until you publish them."
          )
        }
      />
      <Tabs
        label="Editor sections"
        value={tab}
        onValueChange={setTab}
        items={[
          {
            value: "article",
            label: "Article",
            content: (
              <ArticleForm
                a={a}
                next={next}
                onSaved={(saved, created) => {
                  onSaved(saved);
                  if (created) router.replace(`/support/kb/${saved.id}`);
                }}
              />
            ),
          },
          { value: "replies", label: "Suggested Replies", content: <CannedResponsesPanel /> },
        ]}
      />
    </div>
  );
}

function ArticleForm({
  a,
  next,
  onSaved,
}: {
  a: KbArticle | null;
  next: string;
  onSaved: (a: KbArticle, created: boolean) => void;
}) {
  const toast = useToast();
  const [title, setTitle] = useState(a?.title ?? "");
  const [slug, setSlug] = useState(a?.slug ?? "");
  const [category, setCategory] = useState(a?.category ?? "");
  const [tags, setTags] = useState(tagsText(a?.tags ?? []));
  const [body, setBody] = useState(a?.body ?? "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [busy, setBusy] = useState<null | "save" | "publish" | "archive">(null);
  const [confirmArchive, setConfirmArchive] = useState(false);

  const original = { title: a?.title ?? "", slug: a?.slug ?? "", category: a?.category ?? "", tags: tagsText(a?.tags ?? []), body: a?.body ?? "" };
  const dirty =
    title !== original.title || slug !== original.slug || category !== original.category || tags !== original.tags || body !== original.body;
  const { dialogProps, requestLeave } = useUnsavedChangesGuard(dirty && busy === null);
  const router = useRouter();

  const validate = (): Record<string, string> => {
    const e: Record<string, string> = {};
    if (title.trim().length < 3) e.title = "Write a title (at least 3 characters).";
    if (slug && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) e.slug = "Use lowercase letters, numbers and single hyphens, like how-to-confirm-delivery.";
    if (category.trim().length < 2) e.category = "Enter a category (at least 2 characters).";
    const t = parseTags(tags);
    if (t.error) e.tags = t.error;
    const text = body.replace(/<[^>]*>/g, "").trim();
    if (text.length < 10) e.body = "Write the article (at least 10 characters).";
    return e;
  };

  /** Saves pending changes; returns the saved article or null on failure. */
  const save = async (): Promise<KbArticle | null> => {
    const e = validate();
    setErrors(e);
    if (Object.keys(e).length) return null;
    setFailure(null);
    const t = parseTags(tags).tags;
    if (!a) {
      const r = await createKbArticle({
        title: title.trim(),
        ...(slug ? { slug } : {}),
        category: category.trim(),
        body,
        tags: t,
      });
      if (r.ok) {
        onSaved(r.data, true);
        return r.data;
      }
      setErrors(fieldErrors(r));
      if (!(r.status === 422 && r.issues.length)) setFailure(r);
      return null;
    }
    if (!dirty) return a;
    const r = await updateKbArticle(a.id, {
      ...(title !== original.title ? { title: title.trim() } : {}),
      ...(slug !== original.slug && slug ? { slug } : {}),
      ...(category !== original.category ? { category: category.trim() } : {}),
      ...(tags !== original.tags ? { tags: t } : {}),
      ...(body !== original.body ? { body } : {}),
    });
    if (r.ok) {
      onSaved(r.data, false);
      return r.data;
    }
    setErrors(fieldErrors(r));
    if (!(r.status === 422 && r.issues.length)) setFailure(r);
    return null;
  };

  const onSave = async (e: FormEvent) => {
    e.preventDefault();
    setBusy("save");
    const saved = await save();
    setBusy(null);
    if (saved) toast.toast({ tone: "success", title: a ? "Article saved" : "Draft created" });
  };
  const onPublish = async () => {
    setBusy("publish");
    const saved = await save();
    if (!saved) return setBusy(null);
    const r = await publishKbArticle(saved.id);
    setBusy(null);
    if (!r.ok) return setFailure(r);
    onSaved(r.data, !a);
    toast.toast({ tone: "success", title: "Article published", description: "It now shows in the Help Center." });
  };
  const onArchive = async () => {
    if (!a) return;
    setBusy("archive");
    const r = await archiveKbArticle(a.id);
    setBusy(null);
    setConfirmArchive(false);
    if (!r.ok) return setFailure(r);
    onSaved(r.data, false);
    toast.toast({ tone: "success", title: "Article archived", description: "It no longer shows in the Help Center." });
  };

  return (
    <Card className="mt-4 flex flex-col gap-5">
      {a ? (
        <p className="flex flex-wrap items-center gap-2">
          <KbStatusBadge status={a.status} />
          {a.publishedAt ? (
            <span className="t-small text-ink-muted">
              Published <DateText value={a.publishedAt} />
            </span>
          ) : null}
        </p>
      ) : null}
      <form noValidate onSubmit={onSave} className="flex flex-col gap-5" data-testid="kb-form">
        <FormField label="Title" required error={errors.title}>
          <Input value={title} maxLength={160} onChange={(e) => setTitle(e.target.value)} invalid={!!errors.title} data-testid="kb-title" />
        </FormField>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FormField label="URL slug" optional hint={a ? `Help Center address: /help/${slug || a.slug}` : "Leave empty to build it from the title."} error={errors.slug}>
            <Input value={slug} maxLength={120} spellCheck={false} onChange={(e) => setSlug(e.target.value.toLowerCase())} invalid={!!errors.slug} data-testid="kb-slug" />
          </FormField>
          <FormField label="Category" required hint="The Help Center section, e.g. Shipping & Delivery." error={errors.category}>
            <Input value={category} maxLength={60} onChange={(e) => setCategory(e.target.value)} invalid={!!errors.category} data-testid="kb-category" />
          </FormField>
        </div>
        <FormField label="Tags" optional hint="Separate with commas. Up to 20, each up to 40 characters." error={errors.tags}>
          <Input value={tags} onChange={(e) => setTags(e.target.value)} invalid={!!errors.tags} data-testid="kb-tags" />
        </FormField>
        <FormField label="Article" required error={errors.body}>
          <RichTextEditor value={body} onChange={setBody} maxLength={50000} invalid={!!errors.body} minHeight={240} />
        </FormField>
        <FormError failure={failure} testId="kb-error" next={next} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-2">
            {a?.helpCenterPath ? (
              <Button asChild variant="outline">
                <a href={a.helpCenterPath} target="_blank" rel="noopener noreferrer" data-testid="kb-preview">
                  <ExternalLink aria-hidden="true" size={16} />
                  Preview in Help Center
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              </Button>
            ) : null}
            {a && a.status !== "archived" ? (
              <Button type="button" variant="outline" onClick={() => setConfirmArchive(true)} disabled={busy !== null} data-testid="kb-archive">
                Archive
              </Button>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="ghost" onClick={() => requestLeave(() => router.push("/support/kb"))}>
              Cancel
            </Button>
            <Button type="submit" variant="secondary" loading={busy === "save"} disabled={busy !== null && busy !== "save"} data-testid="kb-save">
              {a ? "Save Changes" : "Save Draft"}
            </Button>
            {a?.status !== "published" || dirty ? (
              <Button type="button" variant="primary" loading={busy === "publish"} disabled={busy !== null && busy !== "publish"} onClick={() => void onPublish()} data-testid="kb-publish">
                Save & Publish
              </Button>
            ) : null}
          </div>
        </div>
      </form>
      <ConfirmDialog
        open={confirmArchive}
        onOpenChange={setConfirmArchive}
        title={`Archive "${a?.title ?? "this article"}"?`}
        description="It is removed from the Help Center and from suggestions. You can publish it again later."
        confirmLabel="Archive Article"
        tone="danger"
        onConfirm={onArchive}
      />
      <UnsavedChangesDialog {...dialogProps} formName="Article" />
    </Card>
  );
}

// ---- Suggested replies (KB-08…11) ------------------------------------------------------------------------------------

export function CannedResponsesPanel() {
  const toast = useToast();
  const { res, reload } = useResource(() => listCannedResponses({}), []);
  const [editing, setEditing] = useState<CannedResponse | "new" | null>(null);
  const [deleting, setDeleting] = useState<CannedResponse | null>(null);
  const [deleteFailure, setDeleteFailure] = useState<ApiFailure | null>(null);

  return (
    <Card className="mt-4 flex flex-col gap-4" data-testid="canned-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="t-body text-ink-muted">Published replies are offered in the ticket composer under “Insert Suggested Reply”.</p>
        <Button variant="secondary" onClick={() => setEditing("new")} data-testid="canned-new">
          <Plus aria-hidden="true" size={16} />
          New Suggested Reply
        </Button>
      </div>
      <FormError failure={deleteFailure} testId="canned-delete-error" next="/support/kb" />
      {res.state === "loading" ? (
        <ListSkeleton label="Loading suggested replies" columns={3} />
      ) : res.state === "error" ? (
        <LoadFailure failure={res.failure} onRetry={() => void reload()} resource="suggested replies" next="/support/kb" />
      ) : res.data.items.length === 0 ? (
        <div data-testid="canned-empty">
          <EmptyState headingLevel={3} title="No suggested replies yet" description="Write short, reusable answers for common questions." />
        </div>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0" data-testid="canned-list">
          {res.data.items.map((c) => (
            <li key={c.id} className="flex flex-col gap-2 rounded-md border border-line p-4" data-canned={c.id}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="t-body-strong text-ink">{c.title}</h3>
                <span className="flex flex-wrap gap-2">
                  {c.category ? <Badge tone="neutral">{ticketCategoryLabel(c.category)}</Badge> : null}
                  <KbStatusBadge status={c.status} />
                </span>
              </div>
              <p className="t-body line-clamp-3 whitespace-pre-wrap break-words text-ink-muted">{c.body}</p>
              <p className="t-small text-ink-muted">
                Updated <DateText value={c.updatedAt} />
                {c.author ? ` by ${c.author.name}` : ""}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={() => setEditing(c)} data-testid={`canned-edit-${c.id}`}>
                  Edit
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setDeleting(c)} data-testid={`canned-delete-${c.id}`}>
                  Delete
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {editing ? (
        <CannedDialog
          c={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(saved) => {
            setEditing(null);
            toast.toast({ tone: "success", title: `Suggested reply "${saved.title}" saved` });
            void reload({ quiet: true });
          }}
        />
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => {
          if (!o) setDeleting(null);
        }}
        title={`Delete "${deleting?.title ?? ""}"?`}
        description="Agents can no longer insert it. This can't be undone."
        confirmLabel="Delete Reply"
        tone="danger"
        onConfirm={async () => {
          if (!deleting) return;
          setDeleteFailure(null);
          const r = await deleteCannedResponse(deleting.id);
          setDeleting(null);
          if (!r.ok) return setDeleteFailure(r);
          toast.toast({ tone: "success", title: "Suggested reply deleted" });
          void reload({ quiet: true });
        }}
      />
    </Card>
  );
}

function CannedDialog({
  c,
  onClose,
  onSaved,
}: {
  c: CannedResponse | null;
  onClose: () => void;
  onSaved: (c: CannedResponse) => void;
}) {
  const [title, setTitle] = useState(c?.title ?? "");
  const [body, setBody] = useState(c?.body ?? "");
  const [category, setCategory] = useState<string>(c?.category ?? "any");
  const [status, setStatus] = useState<KbStatus>(c?.status ?? "published");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (title.trim().length < 3) errs.title = "Write a title (at least 3 characters).";
    if (!body.trim()) errs.body = "Write the reply text.";
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    setFailure(null);
    const cat = category === "any" ? null : (category as (typeof TICKET_CATEGORIES)[number]);
    const r = c
      ? await updateCannedResponse(c.id, { title: title.trim(), body: body.trim(), category: cat, status })
      : await createCannedResponse({ title: title.trim(), body: body.trim(), category: cat, status: status === "archived" ? "draft" : status });
    setBusy(false);
    if (r.ok) return onSaved(r.data);
    if (r.status === 422 && r.issues.length) return setErrors(fieldErrors(r));
    setFailure(r);
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o && !busy) onClose();
      }}
      title={c ? "Edit suggested reply" : "New suggested reply"}
      description="Agents insert it into a reply and can edit it before sending."
      size="md"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="canned-form" variant="primary" loading={busy} data-testid="canned-save">
            Save Reply
          </Button>
        </>
      }
    >
      <form id="canned-form" noValidate onSubmit={submit} className="flex flex-col gap-4" data-testid="canned-form">
        <FormField label="Title" required error={errors.title}>
          <Input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} invalid={!!errors.title} data-testid="canned-title" />
        </FormField>
        <FormField label="Reply text" required error={errors.body}>
          <Textarea rows={6} maxLength={5000} value={body} onChange={(e) => setBody(e.target.value)} invalid={!!errors.body} data-testid="canned-body" />
        </FormField>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FormField label="Ticket category" optional>
            <Select
              name="category"
              value={category}
              onValueChange={setCategory}
              options={[{ value: "any", label: "Any category" }, ...TICKET_CATEGORIES.map((x) => ({ value: x, label: ticketCategoryLabel(x) }))]}
            />
          </FormField>
          <FormField label="Status">
            <Select
              name="status"
              value={status}
              onValueChange={(v) => setStatus(v as KbStatus)}
              options={[
                { value: "published", label: "Published" },
                { value: "draft", label: "Draft" },
                ...(c ? [{ value: "archived", label: "Archived" }] : []),
              ]}
            />
          </FormField>
        </div>
        <FormError failure={failure} testId="canned-error" next="/support/kb" />
      </form>
    </Dialog>
  );
}
