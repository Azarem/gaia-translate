import type { ActivityDto, NotificationDto } from './types.ts';

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Human sentence and link target of a notification. */
export function describeNotification(n: NotificationDto): { text: string; href: string | null } {
  const lang = n.language;
  const base = lang ? `/g/${lang.game}/${lang.code}` : null;
  const key = str(n.payload.key);
  const where = base && key ? `${base}/s/${key}` : base;
  const name = lang?.name ?? 'a language';
  switch (n.type) {
    case 'variant_selected':
      return { text: `Your variant for ${key || 'a string'} was selected in ${name}.`, href: where };
    case 'variant_hidden':
      return { text: `A maintainer hid your variant for ${key}.${str(n.payload.reason) ? ` Reason: ${str(n.payload.reason)}` : ''}`, href: where };
    case 'comment':
      return { text: `New comment on your variant for ${key} in ${name}.`, href: where };
    case 'comment_reply':
      return { text: `Someone replied to your comment on ${key} in ${name}.`, href: where };
    case 'language_added':
      return { text: `An admin added you to ${str(n.payload.name) || name} as ${str(n.payload.role)}.`, href: base ?? '/' };
    case 'language_invite':
      return { text: `You were invited to ${str(n.payload.name) || name} as ${str(n.payload.role)}.`, href: '/' };
    case 'report_resolved':
      return { text: `Your report in ${name} was handled (${str(n.payload.action)}).`, href: base };
    case 'publish_pr_open':
      return { text: `The pull request for ${name} is open.`, href: str(n.payload.pr_url) || base };
    case 'publish_merged':
      return { text: `${name} was merged into the game repository.`, href: str(n.payload.pr_url) || base };
    case 'publish_failed':
      return { text: `Publishing ${name} failed: ${str(n.payload.error) || 'unknown error'}.`, href: base ? `${base}/settings/publish` : null };
    case 'level_up':
      return { text: `You reached level ${String(n.payload.level ?? '')}!`, href: null };
    default:
      return { text: n.type.replace(/_/g, ' '), href: base };
  }
}

export function describeActivity(a: ActivityDto): string {
  const who = a.actor ? a.actor.display_name : 'Someone';
  const key = str(a.payload.key);
  switch (a.type) {
    case 'variant_created':
      return `${who} proposed a variant for ${key}.`;
    case 'variant_selected':
      return `A variant was selected for ${key}.`;
    case 'variant_hidden':
      return `${who} hid a variant for ${key}.`;
    case 'variant_restored':
      return `${who} restored a variant for ${key}.`;
    case 'variants_imported':
      return `${who} imported ${String(a.payload.count ?? 0)} variants.`;
    case 'contributor_joined':
      return `${who} joined the contributors.`;
    case 'member_joined':
      return `${who} joined the team.`;
    case 'milestone':
      return `Milestone: ${String(a.payload.pct ?? '')}% of strings have a winner.`;
    case 'language_created':
      return `${who} created ${str(a.payload.name)}.`;
    case 'language_public':
      return `${str(a.payload.name)} is now public.`;
    case 'language_frozen':
      return `${str(a.payload.name)} was frozen for publishing.`;
    case 'publish_requested':
      return `${who} requested a publish (${String(a.payload.count ?? '?')} strings).`;
    case 'report_created':
      return `A ${str(a.payload.target_type)} was reported.`;
    default:
      return a.type.replace(/_/g, ' ');
  }
}
