import { useQueryClient } from '@tanstack/react-query';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAuth } from '@/auth/AuthProvider.tsx';
import { backendConfigured, supabase } from '@/lib/supabase.ts';
import type { CommentDto, OverviewRow, StringDetail, VariantDto } from '@/lib/types.ts';
import { useWorkspace } from './context.tsx';
import { detailKey } from './detail.ts';

interface VariantEvent {
  key: string;
  variant: Omit<VariantDto, 'my_vote'>;
}
interface StateEvent {
  key: string;
  n: number;
  t: number;
  s: string | null;
  m: OverviewRow['m'];
  v: number;
}
interface CommentEvent {
  key: string;
  comment: CommentDto;
}

/** Applies curated broadcasts to the query caches. Missed messages are healed by refetching after a reconnect. */
export function useLanguageChannel() {
  const { language, game, patchRow, perms } = useWorkspace();
  const { profile } = useAuth();
  const qc = useQueryClient();
  const userId = profile?.id ?? null;
  const canSeeHidden = perms.canManage;
  const rolesRef = useRef({ canSeeHidden, userId });
  rolesRef.current = { canSeeHidden, userId };

  useEffect(() => {
    if (!backendConfigured) return;
    let channel: RealtimeChannel | undefined;
    let cancelled = false;
    let needsHeal = false;

    const patchDetail = (key: string, fn: (d: StringDetail) => StringDetail) =>
      qc.setQueryData<StringDetail>(detailKey(language.id, key, userId), (d) => (d ? fn(d) : d));

    void (async () => {
      await supabase.realtime.setAuth();
      if (cancelled) return;
      channel = supabase.channel(`lang:${language.id}`, { config: { private: true } });

      channel.on('broadcast', { event: 'variant' }, ({ payload }) => {
        const { key, variant } = payload as VariantEvent;
        const { canSeeHidden: mgr, userId: me } = rolesRef.current;
        patchDetail(key, (d) => {
          const existing = d.variants.find((v) => v.id === variant.id);
          const visible = variant.status === 'active' || (variant.status === 'hidden' && (mgr || variant.author_id === me));
          if (!visible) return { ...d, variants: d.variants.filter((v) => v.id !== variant.id) };
          const merged: VariantDto = { ...existing, ...variant, text: variant.text ?? existing?.text ?? null, note: variant.note ?? existing?.note ?? null, my_vote: existing?.my_vote ?? null };
          return { ...d, variants: existing ? d.variants.map((v) => (v.id === variant.id ? merged : v)) : [...d.variants, merged] };
        });
      });

      channel.on('broadcast', { event: 'state' }, ({ payload }) => {
        const e = payload as StateEvent;
        patchRow(e.key, { n: e.n, t: e.t, s: e.s, m: e.m, v: e.v });
        patchDetail(e.key, (d) => ({ ...d, state: { selected_variant_id: e.s, mode: e.m, version: e.v, count: e.n } }));
      });

      channel.on('broadcast', { event: 'comment' }, ({ payload }) => {
        const { key, comment } = payload as CommentEvent;
        patchDetail(key, (d) => {
          const has = d.comments.some((c) => c.id === comment.id);
          const merged = has ? d.comments.map((c) => (c.id === comment.id ? { ...c, ...comment } : c)) : [...d.comments, comment];
          return { ...d, comments: merged };
        });
      });

      channel.on('broadcast', { event: 'language' }, () => {
        void qc.invalidateQueries({ queryKey: ['language', game] });
      });
      channel.on('broadcast', { event: 'member' }, ({ payload }) => {
        void qc.invalidateQueries({ queryKey: ['members', language.id] });
        if ((payload as { user_id?: string }).user_id === rolesRef.current.userId) void qc.invalidateQueries({ queryKey: ['language', game] });
      });
      channel.on('broadcast', { event: 'publish' }, () => {
        void qc.invalidateQueries({ queryKey: ['publish', language.id] });
      });

      channel.subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          if (needsHeal) {
            needsHeal = false;
            void qc.invalidateQueries({ queryKey: ['overview', language.id] });
            void qc.invalidateQueries({ queryKey: ['detail', language.id] });
          }
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          needsHeal = true;
        }
      });
    })();

    return () => {
      cancelled = true;
      if (channel) void supabase.removeChannel(channel);
    };
  }, [language.id, game, userId, qc, patchRow]);
}

export interface Peer {
  id: string;
  handle: string;
  name: string;
  avatar: string | null;
  key: string | null;
  composing: boolean;
}

interface PresenceValue {
  peers: Peer[];
  /** Tell others which string I am looking at and whether I am typing a variant. */
  setFocus: (key: string | null, composing?: boolean) => void;
}

const PresenceCtx = createContext<PresenceValue>({ peers: [], setFocus: () => undefined });

export const usePresence = () => useContext(PresenceCtx);

export function PresenceProvider({ children }: { children: ReactNode }) {
  const { language, perms } = useWorkspace();
  const { profile } = useAuth();
  const [peers, setPeers] = useState<Peer[]>([]);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const stateRef = useRef<{ key: string | null; composing: boolean }>({ key: null, composing: false });
  const subscribed = useRef(false);

  const track = useCallback(() => {
    const ch = channelRef.current;
    if (!ch || !subscribed.current || !profile) return;
    void ch.track({
      id: profile.id,
      handle: profile.handle,
      name: profile.display_name,
      avatar: profile.avatar_url,
      key: stateRef.current.key,
      composing: stateRef.current.composing,
    } satisfies Peer);
  }, [profile]);

  useEffect(() => {
    if (!backendConfigured || !profile || !perms.canVote) {
      setPeers([]);
      return;
    }
    let cancelled = false;
    let channel: RealtimeChannel | undefined;
    void (async () => {
      await supabase.realtime.setAuth();
      if (cancelled) return;
      channel = supabase.channel(`lang:${language.id}:presence`, { config: { private: true, presence: { key: profile.id } } });
      channelRef.current = channel;
      channel.on('presence', { event: 'sync' }, () => {
        const state = channel!.presenceState<Peer>();
        const list: Peer[] = [];
        for (const [id, metas] of Object.entries(state)) {
          const latest = metas[metas.length - 1];
          if (latest && id !== profile.id) list.push(latest);
        }
        setPeers(list);
      });
      channel.subscribe((status) => {
        subscribed.current = status === 'SUBSCRIBED';
        if (status === 'SUBSCRIBED') track();
      });
    })();
    return () => {
      cancelled = true;
      subscribed.current = false;
      channelRef.current = null;
      if (channel) void supabase.removeChannel(channel);
      setPeers([]);
    };
  }, [language.id, profile, perms.canVote, track]);

  const setFocus = useCallback(
    (key: string | null, composing = false) => {
      if (stateRef.current.key === key && stateRef.current.composing === composing) return;
      stateRef.current = { key, composing };
      track();
    },
    [track],
  );

  const value = useMemo(() => ({ peers, setFocus }), [peers, setFocus]);
  return <PresenceCtx.Provider value={value}>{children}</PresenceCtx.Provider>;
}
