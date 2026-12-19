import { useEffect } from 'react';
import { Avatar } from '@/ui/people.tsx';
import { usePresence } from './realtime.tsx';

/** Avatars of the other people currently working in this language. */
export function PresenceBar() {
  const { peers } = usePresence();
  if (peers.length === 0) return null;
  const shown = peers.slice(0, 4);
  return (
    <div className="flex items-center -space-x-2" aria-label={`${peers.length} other ${peers.length === 1 ? 'person' : 'people'} online`} title={peers.map((p) => p.name).join(', ')}>
      {shown.map((p) => (
        <span key={p.id} className="rounded-full ring-2 ring-surface">
          <Avatar person={{ handle: p.handle, display_name: p.name, avatar_url: p.avatar }} size={26} />
        </span>
      ))}
      {peers.length > shown.length && <span className="grid size-[26px] place-items-center rounded-full bg-surface-2 text-[10px] font-medium text-muted ring-2 ring-surface">+{peers.length - shown.length}</span>}
    </div>
  );
}

/** Banner shown in the detail panes when somebody else is on the same string. */
export function PeersOnString({ keyName }: { keyName: string }) {
  const { peers } = usePresence();
  const here = peers.filter((p) => p.key === keyName);
  if (here.length === 0) return null;
  const typing = here.filter((p) => p.composing);
  return (
    <p className="flex items-center gap-1.5 text-xs text-muted" role="status">
      <span className="size-2 animate-pulse rounded-full bg-good" />
      {here.map((p) => p.name).slice(0, 2).join(', ')}
      {here.length > 2 ? ` and ${here.length - 2} more` : ''} {here.length === 1 ? 'is' : 'are'} here
      {typing.length > 0 && <span className="text-brand"> · {typing[0]!.name} is writing a variant</span>}
    </p>
  );
}

/** Reports the focused string (and composing state) to other collaborators. */
export function useAnnounce(key: string | undefined, composing = false) {
  const { setFocus } = usePresence();
  useEffect(() => {
    setFocus(key ?? null, composing);
  }, [key, composing, setFocus]);
}
