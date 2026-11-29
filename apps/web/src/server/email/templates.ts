// Transactional email templates (plain, accessible HTML + text). No tracking pixels, no remote images.

export type EmailTemplate = "verification_otp" | "password_reset" | "notification";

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

export function notificationEmail(p: { title: string; body?: string | null; url?: string | null }): RenderedEmail {
  const subject = p.title;
  const text = [p.title, p.body ?? "", p.url ? `Open: ${p.url}` : ""].filter(Boolean).join("\n\n");
  const html = layout(
    subject,
    `<p style="font-weight:bold">${esc(p.title)}</p>${p.body ? `<p>${esc(p.body)}</p>` : ""}${
      p.url ? `<p><a href="${esc(p.url)}">Open in Tenzen.shop</a></p>` : ""
    }`,
  );
  return { template: "notification", subject, html, text };
}
