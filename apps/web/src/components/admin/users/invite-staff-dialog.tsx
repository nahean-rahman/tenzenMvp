"use client";
// WF-059 "Invite Staff" (AUSR-09, M-8): name, work email and one or more staff roles. Client validation uses the
// shared staffInvitationCreateSchema; the server validates again and answers 409 when the person is already staff or
// an invitation is pending.
import { useId, useRef, useState } from "react";
import { STAFF_ROLES, roleLabel, staffInvitationCreateSchema, type StaffRole } from "@tenzen/shared";
import { Button, Checkbox, Dialog, FormField, Input, useToast } from "@tenzen/ui";
import { ErrorSummary } from "@/components/auth/error-summary";
import { describeFailure, fieldErrors, inviteStaff } from "../common/api";

const ROLE_HINT: Record<StaffRole, string> = {
  super_admin: "Full access, staff management and exports.",
  verification: "Supplier verification and flagging rules.",
  moderator: "Product moderation and categories.",
  operations: "Orders, shipments and account suspension.",
  finance: "Invoices, payments and settlements.",
  disputes: "Disputes and their outcomes.",
  support: "Tickets, customer lookup and read-only view-as.",
};

type Errors = Partial<Record<"name" | "email" | "roles", string>>;

export function InviteStaffDialog({
  open,
  onOpenChange,
  onInvited,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onInvited: () => void;
}) {
  const toast = useToast();
  const formId = useId();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [roles, setRoles] = useState<StaffRole[]>([]);
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const rolesRef = useRef<HTMLFieldSetElement>(null);

  const close = () => {
    setName("");
    setEmail("");
    setRoles([]);
    setErrors({});
    setFormError(null);
    setBusy(false);
    onOpenChange(false);
  };

  const toggle = (r: StaffRole, on: boolean) =>
    setRoles((cur) => (on ? [...cur.filter((x) => x !== r), r] : cur.filter((x) => x !== r)));

  const submit = async () => {
    setFormError(null);
    const parsed = staffInvitationCreateSchema.safeParse({ name, email: email.trim(), roles });
    if (!parsed.success) {
      const e: Errors = {};
      for (const i of parsed.error.issues) {
        const k = String(i.path[0] ?? "") as keyof Errors;
        if (k === "name") e.name ??= "Enter the person's name.";
        if (k === "email") e.email ??= "Enter a valid email address, like name@company.com.";
        if (k === "roles") e.roles ??= "Choose at least one role.";
      }
      setErrors(e);
      (e.name ? nameRef.current : e.email ? emailRef.current : rolesRef.current?.querySelector("button"))?.focus();
      return;
    }
    setErrors({});
    setBusy(true);
    const r = await inviteStaff(parsed.data);
    setBusy(false);
    if (!r.ok) {
      const f = fieldErrors(r);
      if (f.email || f.name || f.roles) {
        setErrors({
          ...(f.name ? { name: f.name } : {}),
          ...(f.email ? { email: f.email } : {}),
          ...(f.roles ? { roles: f.roles } : {}),
        });
      } else setFormError(describeFailure(r));
      return;
    }
    toast.toast({
      tone: "success",
      title: `Invitation sent to ${r.data.email}`,
      description: "It expires in 7 days. You can resend or revoke it from Staff Invites.",
    });
    close();
    onInvited();
  };

  const summary = [
    ...(errors.name ? [{ key: "name", label: "Full name", focus: () => nameRef.current?.focus() }] : []),
    ...(errors.email ? [{ key: "email", label: "Work email", focus: () => emailRef.current?.focus() }] : []),
    ...(errors.roles
      ? [
          {
            key: "roles",
            label: "Roles",
            focus: () => rolesRef.current?.querySelector<HTMLButtonElement>("button")?.focus(),
          },
        ]
      : []),
  ];

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (busy) return;
        if (o) onOpenChange(true);
        else close();
      }}
      title="Invite Staff"
      description="The invitee sets a password and enrols 2FA before their first sign-in."
      size="md"
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={busy} data-testid="invite-submit">
            Send Invitation
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        className="flex flex-col gap-4"
        data-testid="invite-staff-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <ErrorSummary items={summary} />
        <FormField label="Full name" required error={errors.name}>
          <Input
            ref={nameRef}
            value={name}
            maxLength={120}
            autoComplete="off"
            onChange={(e) => setName(e.target.value)}
            data-testid="invite-name"
          />
        </FormField>
        <FormField label="Work email" required error={errors.email}>
          <Input
            ref={emailRef}
            type="email"
            value={email}
            autoComplete="off"
            onChange={(e) => setEmail(e.target.value)}
            data-testid="invite-email"
          />
        </FormField>
        <fieldset
          ref={rolesRef}
          className="flex flex-col gap-2"
          aria-describedby={errors.roles ? `${formId}-roles-error` : undefined}
          data-testid="invite-roles"
        >
          <legend className="t-body-strong mb-1 text-ink">
            Roles{" "}
            <span aria-hidden="true" className="text-error-strong">
              *
            </span>
          </legend>
          {STAFF_ROLES.map((r) => (
            <Checkbox
              key={r}
              label={roleLabel(r)}
              hint={ROLE_HINT[r]}
              checked={roles.includes(r)}
              onCheckedChange={(c) => toggle(r, c === true)}
              value={r}
            />
          ))}
          {errors.roles ? (
            <p id={`${formId}-roles-error`} role="alert" className="t-small text-error-strong">
              {errors.roles}
            </p>
          ) : null}
        </fieldset>
        {formError ? (
          <p role="alert" className="t-body text-error-strong" data-testid="invite-error">
            {formError}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}
