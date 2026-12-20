import { useQuery } from '@tanstack/react-query';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { api } from '@/lib/api.ts';

/**
 * The language chosen in the sidebar. A language opened from the list (`/g/:game/:code`) wins, then `?lang=`, then the
 * first base language (North America).
 */
export function useLanguageChoice(game: string) {
  const languages = useQuery({ queryKey: ['languages', game], queryFn: () => api.languages(game) });
  const { code: routeCode, key } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { search } = useLocation();
  const requested = routeCode ?? params.get('lang') ?? '';
  const list = languages.data ?? [];
  const fallback = list.find((l) => l.base) ?? list[0];
  const selected = list.find((l) => l.code === requested) ?? fallback;
  const setCode = (code: string) => {
    if (routeCode) {
      // A language page is open: move to the same string in the chosen language. Base languages (the ROM text) have no
      // community page, so they stay on the plain string page and are remembered in `?lang=`.
      const chosen = list.find((l) => l.code === code);
      const next = new URLSearchParams(search);
      const tail = key ? `/s/${key}` : '';
      if (chosen && !chosen.base) {
        next.delete('lang');
        void navigate({ pathname: `/g/${game}/${chosen.code}${tail}`, search: next.toString() }, { replace: true });
      } else {
        if (code) next.set('lang', code);
        else next.delete('lang');
        void navigate({ pathname: `/g/${game}${tail}`, search: next.toString() }, { replace: true });
      }
      return;
    }
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (code) next.set('lang', code);
        else next.delete('lang');
        return next;
      },
      { replace: true },
    );
  };
  return { list, pending: languages.isPending, selected, setCode };
}
