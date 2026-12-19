export interface DigestItem {
  type: string;
  payload: Record<string, unknown>;
  created_at: string;
}

export interface DigestUser {
  user_id: string;
  email: string;
  handle: string;
  display_name: string;
  ids: number[];
  items: DigestItem[];
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');

export function describe(item: DigestItem): string {
  const key = str(item.payload.key);
  switch (item.type) {
    case 'variant_selected':
      return `Your variant for ${key || 'a string'} was selected.`;
    case 'variant_hidden':
      return `A maintainer hid your variant for ${key}.`;
    case 'comment':
      return `New comment on your variant for ${key}.`;
    case 'comment_reply':
      return `Someone replied to your comment on ${key}.`;
    case 'language_invite':
      return `You were invited to ${str(item.payload.name) || 'a language'} as ${str(item.payload.role)}.`;
    case 'report_resolved':
      return `Your report was handled (${str(item.payload.action)}).`;
    case 'publish_pr_open':
      return 'Your language was proposed as a pull request.';
    case 'publish_merged':
      return 'Your language was merged into the game repository.';
    case 'publish_failed':
      return `Publishing failed: ${str(item.payload.error) || 'unknown error'}.`;
    default:
      return item.type.replace(/_/g, ' ');
  }
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function renderDigest(user: DigestUser, siteUrl: string): { subject: string; text: string; html: string } {
  const lines = user.items.map(describe);
  const link = `${siteUrl.replace(/\/$/, '')}/notifications`;
  const settings = `${siteUrl.replace(/\/$/, '')}/me`;
  const subject = lines.length === 1 ? lines[0]! : `${lines.length} new notifications on Gaia Translate`;
  const text = [`Hi ${user.display_name},`, '', ...lines.map((l) => `- ${l}`), '', `Open them: ${link}`, '', `Stop these e-mails in your settings: ${settings}`].join('\n');
  const html = `<div style="font-family:system-ui,sans-serif;max-width:32rem">
<p>Hi ${escapeHtml(user.display_name)},</p>
<ul>${lines.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>
<p><a href="${link}">Open your notifications</a></p>
<p style="color:#6b7280;font-size:12px">You get at most one e-mail a day. <a href="${settings}">Change this in your settings</a>.</p>
</div>`;
  return { subject, text, html };
}
