"use client";
import { usePathname } from "next/navigation";
import { useState, type FormEvent } from "react";
import { phoneSchema, type MeUpdateInput } from "@tenzen/shared";
import {
  Avatar,
  Card,
  CardHeader,
  FormField,
  InlineAlert,
  Input,
  UnsavedChangesDialog,
  useToast,
  useUnsavedChangesGuard,
} from "@tenzen/ui";
import { ErrorSummary } from "@/components/auth/error-summary";
import { useForm } from "@/components/auth/use-form";
import {
  describeFailure,
  getMe,
  issuesByPath,
  updateMe,
  type ApiFailure,
  type MeUser,
} from "./api";
import { PanelLoadFailure, PanelSkeleton, SessionExpired, useResource } from "./states";
import { UnsavedBar } from "./unsaved-bar";

/** Sign-in return path: the page this panel is on (WF-029 buyer, WF-055 supplier reuse it). */
function useNext(): string {
  return usePathname() || "/buyer/settings/profile";
}
type Key = "name" | "phone";
const LABELS: Record<Key, string> = { name: "Full name", phone: "Phone" };

/** Phone numbers are typed with spaces or dashes; the API takes E.164 (`+4940…`). */
export const normalisePhone = (v: string) => v.replace(/[\s().-]/g, "");

/** WF-029 "My Details" (spec 04 §13 Personal profile): ME-01 read, ME-03 save. Every signed-in buyer edits their own. */
export function ProfileSettings() {
  const NEXT = useNext();
  const me = useResource(getMe);
  if (me.res.state === "loading") return <PanelSkeleton label="Loading your details" />;
  if (me.res.state === "error") {
    return (
      <PanelLoadFailure
        failure={me.res.failure}
        onRetry={() => void me.reload()}
        resource="your details"
        next={NEXT}
      />
    );
  }
  const data = me.res.data;
  const user = data.user;
  // Re-mount the form after a save or reload so its initial values (and dirty state) follow the server.
  return (
    <ProfileForm
      key={`${user.name}|${user.phone ?? ""}`}
      user={user}
      onSaved={(u) => me.set({ ...data, user: u })}
    />
  );
}

function ProfileForm({ user, onSaved }: { user: MeUser; onSaved: (u: MeUser) => void }) {
  const NEXT = useNext();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const form = useForm<Key>(
    { name: user.name, phone: user.phone ?? "" },
    {
      name: (v) =>
        !v.trim()
          ? "Enter your full name."
          : v.trim().length > 120
            ? "Use 120 characters or fewer."
            : null,
      phone: (v) =>
        v.trim() && !phoneSchema.safeParse(normalisePhone(v)).success
          ? "Enter the number with its country code, e.g. +49 40 3009 1122."
          : null,
    },
  );
  const { dialogProps } = useUnsavedChangesGuard(form.dirty && !busy);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFailure(null);
    if (!form.submitAttempt()) return;
    const body: MeUpdateInput = {};
    if (form.values.name.trim() !== user.name) body.name = form.values.name.trim();
    const phone = normalisePhone(form.values.phone.trim());
    if (phone !== (user.phone ?? "")) body.phone = phone || null;
    if (Object.keys(body).length === 0) {
      toast.toast({
        tone: "info",
        title: "Nothing to save",
        description: "You haven't changed anything yet.",
      });
      return;
    }
    setBusy(true);
    const r = await updateMe(body);
    setBusy(false);
    if (r.ok) {
      toast.toast({ tone: "success", title: "Your details were saved" });
      onSaved(r.data);
      return;
    }
    if (r.status === 422 && r.issues.length && form.setServerErrors(issuesByPath(r.issues)) > 0)
      return;
    setFailure(r);
  };

  return (
    <form
      {...form.formProps}
      noValidate
      onSubmit={submit}
      className="flex flex-col gap-6"
      data-testid="profile-settings"
    >
      {failure ? (
        <div data-testid="profile-error">
          {failure.status === 401 ? (
            <SessionExpired next={NEXT} />
          ) : (
            <InlineAlert tone="error" title="Your changes weren't saved">
              {describeFailure(failure)}
            </InlineAlert>
          )}
        </div>
      ) : null}
      <ErrorSummary items={form.summary(LABELS)} />
      <Card as="section" aria-labelledby="profile-title" className="flex flex-col gap-5">
        <CardHeader
          title={<span id="profile-title">My Details</span>}
          subtitle="How your team and suppliers see you."
        />
        <div className="flex items-center gap-3">
          <Avatar name={form.values.name.trim() || user.name} size={48} />
          <div className="min-w-0">
            <p className="t-body-strong truncate text-ink">{user.name}</p>
            <p className="t-small truncate text-ink-muted">{user.email}</p>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-5 @2xl:grid-cols-2">
          <FormField label="Full name" error={form.error("name")} required>
            <Input autoComplete="name" {...form.input("name")} data-testid="profile-name" />
          </FormField>
          <FormField
            label="Work email"
            hint="This is your sign-in email. It can't be changed here."
          >
            <Input
              type="email"
              value={user.email}
              readOnly
              aria-readonly="true"
              data-testid="profile-email"
            />
          </FormField>
          <FormField
            label="Phone"
            optional
            hint="With country code, e.g. +49 40 3009 1122"
            error={form.error("phone")}
          >
            <Input
              type="tel"
              autoComplete="tel"
              {...form.input("phone")}
              data-testid="profile-phone"
            />
          </FormField>
        </div>
      </Card>
      <UnsavedBar
        dirty={form.dirty}
        busy={busy}
        testId="profile"
        onDiscard={() => {
          form.set("name", user.name);
          form.set("phone", user.phone ?? "");
        }}
      />
      <UnsavedChangesDialog {...dialogProps} formName="My Details" />
    </form>
  );
}
