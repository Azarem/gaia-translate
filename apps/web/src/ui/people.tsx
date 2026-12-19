import clsx from 'clsx';
import { Link } from 'react-router';
import { levelOf } from '@gaia-translate/shared';
import type { PersonRef } from '@/lib/types.ts';

const hues = [210, 262, 330, 20, 150, 190, 45, 290];

function hueOf(seed: string) {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return hues[h % hues.length]!;
}

export function Avatar({ person, size = 28 }: { person: Pick<PersonRef, 'handle' | 'display_name' | 'avatar_url'> | null; size?: number }) {
  const style = { width: size, height: size, fontSize: Math.max(10, size * 0.4) };
  if (!person) return <span className="inline-grid shrink-0 place-items-center rounded-full bg-surface-2 text-muted" style={style} aria-hidden>?</span>;
  if (person.avatar_url) {
    return <img src={person.avatar_url} alt="" referrerPolicy="no-referrer" loading="lazy" className="shrink-0 rounded-full bg-surface-2 object-cover" style={style} />;
  }
  const hue = hueOf(person.handle);
  return (
    <span className="inline-grid shrink-0 place-items-center rounded-full font-semibold text-white" style={{ ...style, background: `hsl(${hue} 55% 45%)` }} aria-hidden>
      {(person.display_name || person.handle).slice(0, 1).toUpperCase()}
    </span>
  );
}

export function Level({ xp, className }: { xp: number; className?: string }) {
  const { level } = levelOf(xp);
  return (
    <span className={clsx('rounded bg-warn-soft px-1 text-[10px] font-semibold uppercase tracking-wide text-gold', className)} title={`${xp} XP`}>
      Lv {level}
    </span>
  );
}

export function PersonLink({ person, credit, showLevel = true, className }: { person: PersonRef | null; credit?: string | null; showLevel?: boolean; className?: string }) {
  if (!person) {
    return (
      <span className={clsx('inline-flex items-center gap-1.5 text-sm text-muted', className)}>
        <Avatar person={null} size={22} />
        {credit ?? 'Community import'}
      </span>
    );
  }
  if (person.deleted) {
    return (
      <span className={clsx('inline-flex items-center gap-1.5 text-sm text-muted', className)}>
        <Avatar person={null} size={22} />
        Former contributor
      </span>
    );
  }
  return (
    <Link to={`/u/${person.handle}`} className={clsx('inline-flex min-w-0 items-center gap-1.5 text-sm hover:underline', className)}>
      <Avatar person={person} size={22} />
      <span className="truncate font-medium">{person.display_name}</span>
      {showLevel && person.xp !== undefined && <Level xp={person.xp} />}
    </Link>
  );
}
