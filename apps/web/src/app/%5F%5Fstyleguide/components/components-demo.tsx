"use client";
import {
  Avatar,
  Badge,
  Breadcrumbs,
  Button,
  Card,
  CardHeader,
  Checkbox,
  Chip,
  Combobox,
  ConfirmDialog,
  CursorPagination,
  DatePicker,
  Dialog,
  Drawer,
  FileUpload,
  FormField,
  IconButton,
  InlineAlert,
  Input,
  Pagination,
  RadioGroup,
  STATUS_DOMAIN_LABELS,
  STATUS_DOMAINS,
  STATUS_MAP,
  Select,
  Stepper,
  StatusBadge,
  Switch,
  Tabs,
  Textarea,
  UnsavedChangesDialog,
  VerificationBadge,
  useToast,
  useUnsavedChangesGuard,
  type UploadContext,
} from "@tenzen/ui";
import { Download, Plus, Search, Trash2 } from "lucide-react";
import { useState } from "react";
import { DemoSection, SubHeading } from "../section";

const COUNTRIES = [
  { value: "US", label: "United States" },
  { value: "DE", label: "Germany" },
  { value: "GB", label: "United Kingdom" },
  { value: "FR", label: "France" },
  { value: "IT", label: "Italy" },
  { value: "JP", label: "Japan" },
  { value: "CA", label: "Canada" },
  { value: "AU", label: "Australia" },
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function ComponentsDemo() {
  return (
    <>
      <Showcase />
      <ToastsAndAlerts />
      <ConfirmDemo />
      <UnsavedDemo />
      <UploadDemo />
      <DrawerDemo />
    </>
  );
}

/* ------------------------------------------------------------------ WF-126 */
function Showcase() {
  const [country, setCountry] = useState<string | null>(null);
  const [date, setDate] = useState("2026-12-12");
  const [page, setPage] = useState(3);
  const [qty, setQty] = useState("500");
  const [emailTouched, setEmailTouched] = useState(false);
  const [email, setEmail] = useState("buyer@");
  const emailError =
    emailTouched && !/^\S+@\S+\.\S+$/.test(email)
      ? "Enter an email like name@company.com."
      : undefined;

  return (
    <DemoSection
      id="wf-126"
      title="Buttons, inputs, selects and date pickers"
      intro="One primary (orange) button per view region. Labels are verbs. Every control has a visible label and a keyboard focus ring."
    >
      <Card>
        <CardHeader title="Buttons" subtitle="Variants, sizes and states" />
        <div className="flex flex-col gap-4">
          <div
            className="flex flex-wrap items-center gap-3"
            aria-label="Button variants"
            role="group"
          >
            <Button variant="primary">Submit RFQ</Button>
            <Button variant="secondary">Request for Quote</Button>
            <Button variant="outline">Save as Draft</Button>
            <Button variant="ghost">View All</Button>
            <Button variant="info">Filter Results</Button>
            <Button variant="danger">Reject Order</Button>
            <Button variant="link">Read Buyer Guide</Button>
          </div>
          <div className="flex flex-wrap items-center gap-3" aria-label="Button sizes" role="group">
            <Button variant="outline" size="sm">
              Small
            </Button>
            <Button variant="outline" size="md">
              Medium
            </Button>
            <Button variant="outline" size="lg">
              Large
            </Button>
            <IconButton label="Search suppliers" icon={<Search size={16} />} variant="outline" />
            <IconButton label="Download price list" icon={<Download size={16} />} variant="ghost" />
          </div>
          <div
            className="flex flex-wrap items-center gap-3"
            aria-label="Button states"
            role="group"
          >
            <Button variant="primary" loading>
              Sending inquiry
            </Button>
            <Button variant="outline" disabled>
              Disabled
            </Button>
            <Button variant="primary" disabledReason="Add at least one product before you publish.">
              Publish Listing
            </Button>
            <Button variant="outline" iconLeft={<Plus aria-hidden="true" size={16} />}>
              Add Product
            </Button>
            <Button variant="outline" iconLeft={<Trash2 aria-hidden="true" size={16} />}>
              Delete Draft
            </Button>
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Inputs"
          subtitle="Label, hint and error are linked to the control with aria-describedby"
        />
        <div className="grid gap-5 md:grid-cols-2">
          <FormField label="Company name" required hint="As shown on your trade licence.">
            <Input name="company" defaultValue="Hamburg Home GmbH" autoComplete="organization" />
          </FormField>
          <FormField label="Work email" required error={emailError} hint="We send quotations here.">
            <Input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onBlur={() => setEmailTouched(true)}
              autoComplete="email"
            />
          </FormField>
          <FormField label="Target price per piece" optional>
            <Input inputMode="decimal" prefix="$" defaultValue="2.80" />
          </FormField>
          <FormField
            label="Quantity"
            hint="Minimum order quantity is 1,000 pieces."
            error={Number(qty) < 1000 ? "Quantity is below the MOQ of 1,000 Pieces." : undefined}
          >
            <Input
              inputMode="numeric"
              value={qty}
              onChange={(e) => setQty(e.target.value.replace(/\D/g, ""))}
            />
          </FormField>
          <FormField label="Archived reference" optional>
            <Input disabled defaultValue="RFQ-8821" />
          </FormField>
          <FormField
            label="Message to supplier"
            optional
            hint="Share packaging, print and delivery needs."
          >
            <Textarea
              maxLength={500}
              showCount
              defaultValue="Please quote for 5,000 jute tote bags with a 2-colour print."
            />
          </FormField>
        </div>
      </Card>

      <Card>
        <CardHeader title="Selects, choices and date picker" />
        <div className="grid gap-5 md:grid-cols-2">
          <FormField label="Incoterm">
            <Select
              name="incoterm"
              defaultValue="FOB"
              options={[
                { value: "EXW", label: "EXW Ex Works" },
                { value: "FOB", label: "FOB Free on Board" },
                { value: "CIF", label: "CIF Cost, Insurance and Freight" },
                { value: "DDP", label: "DDP Delivered Duty Paid", disabled: true },
              ]}
            />
          </FormField>
          <FormField label="Destination country" hint="Type to search.">
            <Combobox
              options={COUNTRIES}
              value={country}
              onValueChange={setCountry}
              placeholder="Search countries"
            />
          </FormField>
          <FormField label="Required by">
            <DatePicker value={date} onValueChange={setDate} min="2026-11-29" />
          </FormField>
          <FormField label="Shipping method">
            <RadioGroup
              name="ship"
              defaultValue="sea"
              options={[
                { value: "sea", label: "Sea freight (FCL)", hint: "Best for full containers" },
                { value: "air", label: "Air freight" },
              ]}
            />
          </FormField>
          <div className="flex flex-col gap-3">
            <Checkbox label="Share my company profile with this supplier" defaultChecked />
            <Checkbox label="Send me quotation updates" hint="Email only" />
            <Switch label="Auto-reply when I am away" />
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader title="Navigation and progress" />
        <div className="flex flex-col gap-6">
          <Breadcrumbs
            items={[
              { label: "Home", href: "/__styleguide" },
              { label: "Products", href: "/__styleguide/components" },
              { label: "Jute", href: "/__styleguide/components" },
              { label: "Eco Tote" },
            ]}
          />
          <Tabs
            label="Supplier sections"
            items={[
              {
                value: "overview",
                label: "Overview",
                content: (
                  <p className="t-body text-ink">
                    Rupsha Jute Mills Ltd. is a Khulna manufacturer and exporter since 1998.
                  </p>
                ),
              },
              {
                value: "products",
                label: "Products",
                content: (
                  <p className="t-body text-ink">Jute totes, hessian cloth and jute yarn.</p>
                ),
              },
              {
                value: "docs",
                label: "Documents",
                content: (
                  <p className="t-body text-ink">
                    Trade licence and export registration certificate are on file.
                  </p>
                ),
              },
            ]}
          />
          <Stepper
            current={1}
            steps={[
              { id: "details", label: "RFQ details" },
              { id: "shipping", label: "Shipping" },
              { id: "review", label: "Review" },
            ]}
          />
          <Pagination page={page} pageCount={12} onPageChange={setPage} />
          <CursorPagination
            hasPrev
            hasNext
            onPrev={() => undefined}
            onNext={() => undefined}
            summary="Showing 21 to 40 of 134"
          />
        </div>
      </Card>

      <Card>
        <CardHeader title="Badges, chips and avatars" />
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="neutral">Draft</Badge>
            <Badge tone="info">Submitted</Badge>
            <Badge tone="action">Needs your action</Badge>
            <Badge tone="warning">Expiring</Badge>
            <Badge tone="success">Approved</Badge>
            <Badge tone="error">Rejected</Badge>
            <VerificationBadge level="verified" />
            <VerificationBadge level="verified_exporter" />
            <VerificationBadge level="audited" />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Chip>Jute</Chip>
            <Chip selected>eco tote</Chip>
            <Chip onRemove={() => undefined}>Verified Exporter</Chip>
            <Avatar name="Rupsha Jute Mills" />
            <Avatar name="Ananta Apparels" size={40} />
          </div>
        </div>
      </Card>

      <Card id="status-map">
        <CardHeader
          title="Status badges for every status machine"
          subtitle="Labels from spec 08, enum keys from spec 09"
        />
        <div className="flex flex-col gap-4">
          {STATUS_DOMAINS.map((d) => (
            <div key={d} className="flex flex-col gap-2" data-domain={d}>
              <SubHeading>{STATUS_DOMAIN_LABELS[d]}</SubHeading>
              <ul className="flex flex-wrap gap-2">
                {Object.keys(STATUS_MAP[d]).map((s) => (
                  <li key={s}>
                    <StatusBadge domain={d} status={s} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </Card>
    </DemoSection>
  );
}

/* ------------------------------------------------------------------ WF-117 */
function ToastsAndAlerts() {
  const { toast } = useToast();
  const [alerts, setAlerts] = useState({ info: true });
  return (
    <DemoSection
      id="wf-117"
      title="Toasts and inline alerts"
      intro="Toasts stack bottom-right on desktop and top on mobile: max 3 visible, 5 s, pause on hover or focus. Inline alerts stay until resolved."
    >
      <div className="flex flex-col gap-3">
        <SubHeading>Inline alerts</SubHeading>
        <InlineAlert tone="warning" title="Document expiring">
          Your bank certificate expires on 31 Dec 2026.
        </InlineAlert>
        {alerts.info ? (
          <InlineAlert tone="info" onDismiss={() => setAlerts({ info: false })}>
            Payment is arranged off-platform in V1.
          </InlineAlert>
        ) : null}
        <InlineAlert tone="success">Profile saved.</InlineAlert>
        <InlineAlert tone="error">Quantity is below the MOQ of 1,000 Pieces.</InlineAlert>
      </div>
      <div className="flex flex-col gap-3">
        <SubHeading>Toast queue</SubHeading>
        <div className="flex flex-wrap gap-3">
          <Button
            variant="outline"
            onClick={() =>
              toast({ tone: "success", title: "RFQ-8821 submitted. Suppliers can now quote." })
            }
          >
            Show success toast
          </Button>
          <Button
            variant="outline"
            onClick={() =>
              toast({
                tone: "error",
                title: "Couldn't save the draft. Check your connection and try again.",
                action: {
                  label: "Retry",
                  onAction: () => toast({ tone: "success", title: "Draft saved." }),
                },
              })
            }
          >
            Show error toast
          </Button>
          <Button
            variant="outline"
            onClick={() =>
              toast({
                tone: "info",
                title: "Order ORD-24031 sent to Rupsha Jute Mills.",
                action: { label: "View", onAction: () => undefined },
              })
            }
          >
            Show info toast
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              for (let i = 1; i <= 5; i += 1)
                toast({ tone: "info", title: `Queued notification ${i}` });
            }}
          >
            Fire 5 toasts
          </Button>
        </div>
        <table className="t-body max-w-xl border-collapse text-left">
          <caption className="sr-only">Toast rules</caption>
          <thead>
            <tr className="border-b border-line">
              <th scope="col" className="py-2 pr-6">
                Type
              </th>
              <th scope="col" className="py-2">
                Use
              </th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-line">
              <td className="py-2 pr-6">Success</td>
              <td>Action completed</td>
            </tr>
            <tr className="border-b border-line">
              <td className="py-2 pr-6">Error</td>
              <td>Action failed, offer Retry</td>
            </tr>
            <tr>
              <td className="py-2 pr-6">Info</td>
              <td>Background event, offer View</td>
            </tr>
          </tbody>
        </table>
      </div>
    </DemoSection>
  );
}

/* ------------------------------------------------------------------ WF-118 */
function ConfirmDemo() {
  const { toast } = useToast();
  const [open, setOpen] = useState<null | "reject" | "accept" | "delete">(null);
  return (
    <DemoSection
      id="wf-118"
      title="Universal confirm modal"
      intro="One confirm pattern for delete, cancel and accept. The destructive action names the object and the button is verb-first."
    >
      <div className="flex flex-wrap gap-3">
        <Button variant="danger" onClick={() => setOpen("reject")}>
          Reject order ORD-24031
        </Button>
        <Button variant="outline" onClick={() => setOpen("accept")}>
          Accept order ORD-24031
        </Button>
        <Button variant="outline" onClick={() => setOpen("delete")}>
          Delete draft PRD-4463
        </Button>
        <DialogSelectDemo />
      </div>
      <ConfirmDialog
        open={open === "reject"}
        onOpenChange={(o) => !o && setOpen(null)}
        title="Reject order ORD-24031?"
        description="The buyer will be notified and the order moves to Rejected. This can't be undone."
        cancelLabel="Keep Order"
        confirmLabel="Reject Order"
        tone="danger"
        onConfirm={async () => {
          await sleep(300);
          toast({ tone: "success", title: "Order ORD-24031 rejected." });
        }}
      />
      <ConfirmDialog
        open={open === "accept"}
        onOpenChange={(o) => !o && setOpen(null)}
        title="Accept order ORD-24031?"
        description="You commit to ship 5,000 pieces within 25 to 30 days. Your bank details will be shared with the buyer."
        confirmLabel="Accept Order"
        onConfirm={async () => {
          await sleep(300);
          toast({ tone: "success", title: "Order ORD-24031 accepted." });
        }}
      />
      <ConfirmDialog
        open={open === "delete"}
        onOpenChange={(o) => !o && setOpen(null)}
        title="Delete draft PRD-4463?"
        description="“Jute Table Runner” and its photos will be deleted permanently."
        confirmLabel="Delete Draft"
        tone="danger"
        requireTyped="PRD-4463"
        onConfirm={async () => {
          await sleep(300);
          toast({ tone: "success", title: "Draft PRD-4463 deleted." });
        }}
      />
    </DemoSection>
  );
}

/** A Select inside a Dialog: its menu must open above the modal overlay and stay clickable (layer scale). */
function DialogSelectDemo() {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [incoterm, setIncoterm] = useState("FOB");
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Change incoterm for QT-1040
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="Change incoterm for QT-1040"
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                setOpen(false);
                toast({ tone: "success", title: `Incoterm set to ${incoterm}.` });
              }}
            >
              Save Incoterm
            </Button>
          </>
        }
      >
        <FormField label="Incoterm">
          <Select
            value={incoterm}
            onValueChange={setIncoterm}
            options={[
              { value: "EXW", label: "EXW Ex Works" },
              { value: "FOB", label: "FOB Free on Board" },
              { value: "CIF", label: "CIF Cost, Insurance and Freight" },
            ]}
          />
        </FormField>
      </Dialog>
    </>
  );
}

/* ------------------------------------------------------------------ WF-119 */
function UnsavedDemo() {
  const { toast } = useToast();
  const [title, setTitle] = useState("");
  const [qty, setQty] = useState("");
  const [notes, setNotes] = useState("");
  const changed = [title, qty, notes].filter(Boolean).length;
  const dirty = changed > 0;
  const guard = useUnsavedChangesGuard(dirty);
  return (
    <DemoSection
      id="wf-119"
      title="Unsaved changes warning"
      intro="Leaving a dirty form shows this dialog. Focus starts on the safe option. Try typing, then follow the link or reload the page."
    >
      <Card className="max-w-xl">
        <CardHeader title="Create RFQ" subtitle={dirty ? "Unsaved changes" : "No changes"} />
        <div className="flex flex-col gap-4">
          <FormField label="RFQ title" required>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="5,000 jute tote bags"
            />
          </FormField>
          <FormField label="Quantity">
            <Input value={qty} onChange={(e) => setQty(e.target.value)} inputMode="numeric" />
          </FormField>
          <FormField label="Notes" optional>
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} />
          </FormField>
          <div className="flex flex-wrap items-center gap-3">
            <a
              href="/__styleguide"
              className="t-body-strong inline-flex min-h-10 items-center text-brand-orange-ink underline underline-offset-2 focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
            >
              Leave to Tokens page
            </a>
          </div>
        </div>
      </Card>
      <UnsavedChangesDialog
        {...guard.dialogProps}
        formName="Create RFQ"
        changedCount={changed}
        onSaveDraft={async () => {
          await sleep(200);
          setTitle("");
          setQty("");
          setNotes("");
          guard.dialogProps.onKeepEditing();
          toast({ tone: "success", title: "Draft saved." });
        }}
      />
    </DemoSection>
  );
}

/* ------------------------------------------------------------------ WF-120 */
/** Demo uploader: simulates progress locally. Real screens pass an onUpload that talks to the upload API. */
async function fakeUpload(file: File, ctx: UploadContext) {
  for (let p = 0; p <= 100; p += 20) {
    if (ctx.signal.aborted) return;
    ctx.onProgress(p);
    await sleep(60);
  }
  if (file.name.startsWith("fail"))
    throw new Error("The server could not store this file. Try again.");
  return { id: `FILE-${file.name}` };
}

function UploadDemo() {
  return (
    <DemoSection
      id="wf-120"
      title="File upload library"
      intro="Images up to 10 MB (JPG, PNG, WebP) and documents up to 20 MB (PDF). Files are validated here for fast feedback and again on the server."
    >
      <FileUpload onUpload={fakeUpload} />
    </DemoSection>
  );
}

/* ------------------------------------------------------------------ WF-121 */
function DrawerDemo() {
  const [open, setOpen] = useState(false);
  const { toast } = useToast();
  return (
    <DemoSection
      id="wf-121"
      title="Right-side drawer"
      intro="For detail previews and quick actions. Focus is trapped, Esc closes and focus returns to the trigger."
    >
      <div>
        <Button variant="outline" onClick={() => setOpen(true)}>
          Quick reply to INQ-31220
        </Button>
      </div>
      <Drawer
        open={open}
        onOpenChange={setOpen}
        title="Quick Reply"
        description="Inquiry INQ-31220"
        footer={
          <>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Open Full Composer
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                setOpen(false);
                toast({ tone: "success", title: "Quotation sent to Hamburg Home GmbH." });
              }}
            >
              Send Quote
            </Button>
          </>
        }
      >
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
          <dt className="t-small text-ink-muted">Inquiry</dt>
          <dd className="t-mono-id text-ink">INQ-31220</dd>
          <dt className="t-small text-ink-muted">Buyer</dt>
          <dd className="t-body text-ink">Hamburg Home GmbH</dd>
          <dt className="t-small text-ink-muted">Product</dt>
          <dd className="t-mono-id text-ink">PRD-4401</dd>
          <dt className="t-small text-ink-muted">Qty</dt>
          <dd className="t-body text-ink">5,000 Pieces</dd>
        </dl>
        <div className="mt-6">
          <FormField label="Your reply">
            <Textarea
              rows={5}
              defaultValue="Thank you for your inquiry. We can supply 5,000 pieces in 25 to 30 days."
            />
          </FormField>
        </div>
      </Drawer>
    </DemoSection>
  );
}
