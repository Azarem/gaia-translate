import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';
import { useAuth } from '@/auth/AuthProvider.tsx';
import { api } from '@/lib/api.ts';
import type { Catalog } from '@/lib/catalog.ts';
import type { Language, OverviewRow, Role } from '@/lib/types.ts';

export interface Permissions {
  signedIn: boolean;
  role: Role | null;
  canContribute: boolean;
  canVote: boolean;
  canManage: boolean;
  isOwner: boolean;
  isAdmin: boolean;
  /** Owner or site admin: may change availability, publishing target and grant the owner and maintainer roles. */
  canOwn: boolean;
  frozen: boolean;
}

export function permissionsOf(lang: Language, signedIn: boolean, banned: boolean, isAdmin: boolean): Permissions {
  const role = lang.my_role;
  const open = lang.visibility !== 'private';
  const participant = role === 'owner' || role === 'maintainer' || role === 'contributor' || (open && role !== 'viewer');
  const live = signedIn && !banned && participant && !lang.base;
  return {
    signedIn,
    role,
    canContribute: live && (lang.status === 'draft' || lang.status === 'active'),
    canVote: live && lang.status !== 'archived',
    canManage: signedIn && !lang.base && (role === 'owner' || role === 'maintainer' || isAdmin),
    isOwner: role === 'owner',
    isAdmin,
    canOwn: signedIn && !lang.base && (role === 'owner' || isAdmin),
    frozen: lang.status === 'frozen',
  };
}

export interface WorkspaceValue {
  game: string;
  language: Language;
  catalog: Catalog;
  overview: Map<string, OverviewRow>;
  perms: Permissions;
  /** Merges a partial row into the cached overview (realtime and optimistic updates). */
  patchRow: (key: string, patch: Partial<OverviewRow>) => void;
  refetchOverview: () => Promise<unknown>;
}

const Ctx = createContext<WorkspaceValue | null>(null);

export function useWorkspace(): WorkspaceValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useWorkspace outside WorkspaceProvider');
  return v;
}

export function WorkspaceProvider({ game, language, catalog, children }: { game: string; language: Language; catalog: Catalog; children: ReactNode }) {
  const qc = useQueryClient();
  const { profile, status } = useAuth();
  const userKey = profile?.id ?? null;
  const overviewKey = useMemo(() => ['overview', language.id, userKey] as const, [language.id, userKey]);
  const query = useQuery({ queryKey: overviewKey, queryFn: () => api.overview(language.id), staleTime: 60_000 });

  const overview = useMemo(() => new Map((query.data ?? []).map((r) => [r.k, r])), [query.data]);

  const patchRow = useCallback(
    (key: string, patch: Partial<OverviewRow>) => {
      qc.setQueryData<OverviewRow[]>(overviewKey, (rows) => {
        if (!rows) return rows;
        const i = rows.findIndex((r) => r.k === key);
        if (i === -1) return [...rows, { k: key, n: 0, t: 0, s: null, m: 'auto', v: 0, ...patch }];
        const next = rows.slice();
        next[i] = { ...rows[i]!, ...patch };
        return next;
      });
    },
    [qc, overviewKey],
  );

  const perms = useMemo(
    () => permissionsOf(language, status === 'in', profile?.banned ?? false, profile?.role === 'admin'),
    [language, status, profile?.banned, profile?.role],
  );

  const value = useMemo<WorkspaceValue>(
    () => ({ game, language, catalog, overview, perms, patchRow, refetchOverview: query.refetch }),
    [game, language, catalog, overview, perms, patchRow, query.refetch],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
