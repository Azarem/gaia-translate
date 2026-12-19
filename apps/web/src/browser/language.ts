import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { api } from '@/lib/api.ts';

/** The language chosen in the sidebar. Defaults to the first base language (North America). */
export function useLanguageChoice(game: string) {
  const languages = useQuery({ queryKey: ['languages', game], queryFn: () => api.languages(game) });
  const [params, setParams] = useSearchParams();
  const requested = params.get('lang') ?? '';
  const list = languages.data ?? [];
  const fallback = list.find((l) => l.base) ?? list[0];
  const selected = list.find((l) => l.code === requested) ?? fallback;
  const setCode = (code: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (code) next.set('lang', code);
        else next.delete('lang');
        return next;
      },
      { replace: true },
    );
  return { list, pending: languages.isPending, selected, setCode };
}
