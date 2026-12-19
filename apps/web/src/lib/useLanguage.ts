import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/auth/AuthProvider.tsx';
import { api } from './api.ts';

/** The language row (with my role) addressed by game slug and code. The query key includes the user because `my_role` differs. */
export function useLanguage(game: string, code: string | undefined) {
  const { profile } = useAuth();
  return useQuery({
    queryKey: ['language', game, code, profile?.id ?? null],
    queryFn: () => api.language(game, code!),
    enabled: Boolean(code),
  });
}
