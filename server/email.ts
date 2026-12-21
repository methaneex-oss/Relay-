export interface EmailSendResult {
  configured: boolean;
  sent: boolean;
  messageId?: string;
  error?: string;
}

export function isResendConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.trim() && process.env.EMAIL_FROM?.trim());
}

export function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function sendTransactionalEmail(params: {
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<EmailSendResult> {
  const apiKey = process.env.RESEND_API_KEY?.trim() || '';
  const from = process.env.EMAIL_FROM?.trim() || '';
  if (!apiKey || !from) {
    return {
      configured: false,
      sent: false,
      error: 'Email delivery is not configured (RESEND_API_KEY / EMAIL_FROM missing).',
    };
  }

  try {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [params.to],
        subject: params.subject,
        html: params.html,
        text: params.text,
      }),
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      return {
        configured: true,
        sent: false,
        error: `Resend rejected message (${resp.status})${errText ? `: ${errText.slice(0, 180)}` : ''}`,
      };
    }

    const body = (await resp.json().catch(() => ({}))) as { id?: string };
    return { configured: true, sent: true, messageId: body.id };
  } catch (err) {
    return {
      configured: true,
      sent: false,
      error: err instanceof Error ? err.message : 'Unable to reach Resend API.',
    };
  }
}

export async function sendPasswordResetEmail(params: {
  to: string;
  appName: string;
  code: string;
}): Promise<EmailSendResult> {
  const safeApp = escapeHtml(params.appName);
  const safeCode = escapeHtml(params.code);
  return sendTransactionalEmail({
    to: params.to,
    subject: `${params.appName}: Password reset verification code`,
    text: [
      `We received a request to reset the password for your ${params.appName} account.`,
      '',
      `Verification code: ${params.code}`,
      '',
      'This code expires in 15 minutes. If you did not request a reset, ignore this email.',
    ].join('\n'),
    html: [
      `<div style="font-family:system-ui,-apple-system,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#18181b;">`,
      `<h2 style="margin:0 0 12px;font-size:18px;">${safeApp} Password Reset</h2>`,
      `<p style="margin:0 0 16px;font-size:14px;line-height:1.5;color:#3f3f46;">Use the verification code below to set a new password. It expires in 15 minutes.</p>`,
      `<div style="padding:14px 18px;background:#f4f4f5;border:1px solid #e4e4e7;border-radius:8px;font-family:monospace;font-size:20px;font-weight:700;letter-spacing:0.15em;text-align:center;">${safeCode}</div>`,
      `<p style="margin:16px 0 0;font-size:12px;color:#71717a;">If you did not request this reset, you can safely ignore this email.</p>`,
      `</div>`,
    ].join(''),
  });
}

export async function sendLoginCodeEmail(params: {
  to: string;
  appName: string;
  code: string;
}): Promise<EmailSendResult> {
  const safeApp = escapeHtml(params.appName);
  const safeCode = escapeHtml(params.code);
  return sendTransactionalEmail({
    to: params.to,
    subject: `${params.appName}: Your 1-time sign-in code`,
    text: [
      `Use this one-time verification code to sign in to ${params.appName}:`,
      '',
      `Sign-in code: ${params.code}`,
      '',
      'This code expires in 15 minutes. If you did not request to sign in, ignore this email.',
    ].join('\n'),
    html: [
      `<div style="font-family:system-ui,-apple-system,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#18181b;">`,
      `<h2 style="margin:0 0 12px;font-size:18px;">${safeApp} Sign-In Code</h2>`,
      `<p style="margin:0 0 16px;font-size:14px;line-height:1.5;color:#3f3f46;">Enter the 1-time code below to sign in to your workspace. It expires in 15 minutes.</p>`,
      `<div style="padding:14px 18px;background:#f4f4f5;border:1px solid #e4e4e7;border-radius:8px;font-family:monospace;font-size:20px;font-weight:700;letter-spacing:0.15em;text-align:center;">${safeCode}</div>`,
      `<p style="margin:16px 0 0;font-size:12px;color:#71717a;">If you did not request this code, you can safely ignore this email.</p>`,
      `</div>`,
    ].join(''),
  });
}

export async function sendWorkspaceInviteEmail(params: {
  to: string;
  appName: string;
  workspaceName: string;
  inviterName: string;
  role: string;
  inviteUrl: string;
}): Promise<EmailSendResult> {
  const safeApp = escapeHtml(params.appName);
  const safeWs = escapeHtml(params.workspaceName);
  const safeInviter = escapeHtml(params.inviterName);
  const safeRole = escapeHtml(params.role);
  const safeUrl = escapeHtml(params.inviteUrl);
  return sendTransactionalEmail({
    to: params.to,
    subject: `${params.inviterName} invited you to ${params.workspaceName} on ${params.appName}`,
    text: [
      `${params.inviterName} invited you to join the "${params.workspaceName}" workspace on ${params.appName} as ${params.role}.`,
      '',
      `Accept invite: ${params.inviteUrl}`,
      '',
      'This invitation expires in 7 days.',
    ].join('\n'),
    html: [
      `<div style="font-family:system-ui,-apple-system,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#18181b;">`,
      `<h2 style="margin:0 0 12px;font-size:18px;">Join ${safeWs} on ${safeApp}</h2>`,
      `<p style="margin:0 0 16px;font-size:14px;line-height:1.5;color:#3f3f46;">${safeInviter} invited you to collaborate as <strong>${safeRole}</strong>.</p>`,
      `<p style="margin:0 0 20px;"><a href="${safeUrl}" style="display:inline-block;padding:10px 18px;background:#18181b;color:#ffffff;text-decoration:none;border-radius:8px;font-size:14px;font-weight:600;">Accept invitation</a></p>`,
      `<p style="margin:0;font-size:12px;color:#71717a;word-break:break-all;">Or open: ${safeUrl}</p>`,
      `</div>`,
    ].join(''),
  });
}
