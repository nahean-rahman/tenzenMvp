// Transactional email templates (plain, accessible HTML + text). No tracking pixels, no remote images.

export type EmailTemplate =
  | "verification_otp"
  | "password_reset"
  | "account_locked"
  | "notification"
  | "invitation";

export interface RenderedEmail {
  template: EmailTemplate;
  subject: string;
  html: string;
  text: string;
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function layout(title: string, bodyHtml: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title></head>
<body style="margin:0;padding:24px;background:#f6f7f9;font-family:Arial,Helvetica,sans-serif;color:#1f2933">
<table role="presentation" width="100%" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:8px;padding:24px">
<tr><td><p style="font-size:18px;font-weight:bold;margin:0 0 16px">Tenzen.shop</p>${bodyHtml}
<p style="font-size:12px;color:#5f6b7a;margin-top:24px">You received this email because of activity on your Tenzen.shop account.</p>
</td></tr></table></body></html>`;
}

export function verificationOtpEmail(p: { otp: string; minutes: number }): RenderedEmail {
  const subject = `Your Tenzen.shop verification code: ${p.otp}`;
  const text = `Your verification code is ${p.otp}.\n\nIt expires in ${p.minutes} minutes. If you didn't create a Tenzen.shop account, ignore this email.`;
  const html = layout(
    subject,
    `<p>Your verification code is:</p>
<p style="font-size:28px;letter-spacing:6px;font-weight:bold;margin:8px 0 16px">${esc(p.otp)}</p>
<p>It expires in ${p.minutes} minutes. If you didn't create a Tenzen.shop account, ignore this email.</p>`,
  );
  return { template: "verification_otp", subject, html, text };
}

export function passwordResetEmail(p: { name: string; url: string; minutes: number }): RenderedEmail {
  const subject = "Reset your Tenzen.shop password";
  const text = `Hi ${p.name},\n\nUse this link to set a new password (valid for ${p.minutes} minutes):\n${p.url}\n\nIf you didn't ask for this, ignore this email; your password stays the same.`;
  const html = layout(
    subject,
    `<p>Hi ${esc(p.name)},</p>
<p>Use the button below to set a new password. The link is valid for ${p.minutes} minutes.</p>
<p><a href="${esc(p.url)}" style="display:inline-block;background:#0f4c5c;color:#ffffff;padding:10px 16px;border-radius:6px;text-decoration:none">Reset password</a></p>
<p style="font-size:12px;word-break:break-all">${esc(p.url)}</p>
<p>If you didn't ask for this, ignore this email; your password stays the same.</p>`,
  );
  return { template: "password_reset", subject, html, text };
}

/**
 * BR-AUTH-07 lock notice (security review M-2/S4): sent to the account owner once per lock, with the way back in.
 * `url` is the "Forgot password" page; a completed password reset clears the lock.
 */
export function accountLockedEmail(p: { name: string; url: string }): RenderedEmail {
  const subject = "Sign-in to your Tenzen.shop account is paused";
  const text = `Hi ${p.name},\n\nAfter several unsuccessful sign-in attempts we paused sign-in to your Tenzen.shop account to protect it.\n\nTo get back in, reset your password:\n${p.url}\n\nIf these attempts were not you, resetting your password is still the right step; the failed attempts did not sign anyone in.`;
  const html = layout(
    subject,
    `<p>Hi ${esc(p.name)},</p>
<p>After several unsuccessful sign-in attempts we paused sign-in to your Tenzen.shop account to protect it.</p>
<p>To get back in, reset your password:</p>
<p><a href="${esc(p.url)}" style="display:inline-block;background:#0f4c5c;color:#ffffff;padding:10px 16px;border-radius:6px;text-decoration:none">Reset password</a></p>
<p style="font-size:12px;word-break:break-all">${esc(p.url)}</p>
<p>If these attempts were not you, resetting your password is still the right step; the failed attempts did not sign anyone in.</p>`,
  );
  return { template: "account_locked", subject, html, text };
}

/**
 * In-app notification mirrored by email. The subject is the notification title, which the registry keeps to fixed text
 * and public IDs (security review M2 L-2); control characters are still stripped from it here as a second line of
 * defence. Body lines (user text arrives quoted and labelled) become separate paragraphs.
 */
export function notificationEmail(p: { title: string; body?: string | null; url?: string | null }): RenderedEmail {
  // eslint-disable-next-line no-control-regex
  const subject = p.title.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").trim();
  const lines = (p.body ?? "").split("\n").filter((l) => l.trim());
  const text = [subject, lines.join("\n"), p.url ? `Open: ${p.url}` : ""].filter(Boolean).join("\n\n");
  const html = layout(
    subject,
    `<p style="font-weight:bold">${esc(subject)}</p>${lines.map((l) => `<p>${esc(l)}</p>`).join("")}${
      p.url ? `<p><a href="${esc(p.url)}">Open in Tenzen.shop</a></p>` : ""
    }`,
  );
  return { template: "notification", subject, html, text };
}

/**
 * Team or staff invitation (TEAM-02, TEAM-07, AUSR-09, AUSR-12). The link carries the single-use token; it opens
 * `/auth/invite/{token}` (TEAM-08 lookup, then TEAM-09 or TEAM-06).
 */
export function invitationEmail(p: {
  inviterName: string;
  /** Company name for team invitations; null for staff invitations. */
  companyName: string | null;
  roleLabel: string;
  url: string;
  days: number;
}): RenderedEmail {
  const where = p.companyName ? `${p.companyName} on Tenzen.shop` : "the Tenzen.shop staff team";
  const subject = `${p.inviterName} invited you to join ${where}`;
  const text = `${p.inviterName} invited you to join ${where} as ${p.roleLabel}.\n\nAccept the invitation (the link works once and expires in ${p.days} days):\n${p.url}\n\nIf you weren't expecting this, ignore this email.`;
  const html = layout(
    subject,
    `<p>${esc(p.inviterName)} invited you to join ${esc(where)} as <strong>${esc(p.roleLabel)}</strong>.</p>
<p><a href="${esc(p.url)}" style="display:inline-block;background:#0f4c5c;color:#ffffff;padding:10px 16px;border-radius:6px;text-decoration:none">Accept invitation</a></p>
<p style="font-size:12px;word-break:break-all">${esc(p.url)}</p>
<p>The link works once and expires in ${p.days} days. If you weren't expecting this, ignore this email.</p>`,
  );
  return { template: "invitation", subject, html, text };
}
