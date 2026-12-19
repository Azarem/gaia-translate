import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useAuth } from '@/auth/AuthProvider.tsx';
import { api } from '@/lib/api.ts';
import type { StringDetail } from '@/lib/types.ts';
import { useWorkspace } from './context.tsx';

export function detailKey(languageId: string, key: string, userId: string | null) {
  return ['detail', languageId, key, userId] as const;
}

/** Variants, comments and selection state of one string. `userId` is part of the key because my_vote differs per user. */
export function useStringDetail(key: string | undefined) {
  const { language } = useWorkspace();
  const userId = useAuth().profile?.id ?? null;
  return useQuery({
    queryKey: detailKey(language.id, key ?? '', userId),
    enabled: Boolean(key),
    queryFn: () => api.detail(language.id, key!),
    staleTime: 15_000,
  });
}

/** Cache helpers used by mutations and realtime handlers. */
export function useDetailCache(key: string | undefined) {
  const qc = useQueryClient();
  const { language } = useWorkspace();
  const userId = useAuth().profile?.id ?? null;
  const queryKey = detailKey(language.id, key ?? '', userId);
  const queryKeyRef = JSON.stringify(queryKey);
  const patch = useCallback(
    (fn: (d: StringDetail) => StringDetail) => qc.setQueryData<StringDetail>(queryKey, (d) => (d ? fn(d) : d)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [qc, queryKeyRef],
  );
  const invalidate = useCallback(
    () => qc.invalidateQueries({ queryKey }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [qc, queryKeyRef],
  );
  return { patch, invalidate, queryKey };
}
