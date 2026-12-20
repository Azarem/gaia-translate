import clsx from 'clsx';
import { ArrowLeft, Languages, X } from 'lucide-react';
import { Link, useParams } from 'react-router';
import { useCatalog } from '@/lib/catalog.ts';
import { useLanguage } from '@/lib/useLanguage.ts';
import { EmptyState, Spinner } from '@/ui/primitives.tsx';
import { WorkspaceProvider } from '@/workspace/context.tsx';
import { useLanguageChannel } from '@/workspace/realtime.tsx';
import { VariantsPanel } from '@/workspace/VariantsPanel.tsx';
import { LanguageCards } from './LanguageCards.tsx';
import { Sidebar } from './Sidebar.tsx';

/** Game slugs are lowercase (`robotrek`); show them as a title. */
function gameTitle(name: string) {
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function Community({ keyName, closeTo }: { keyName: string; closeTo: { pathname: string; search: string } }) {
  useLanguageChannel();
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="sticky top-0 z-10 hidden items-center border-b border-line bg-surface px-4 py-2 md:flex">
        <span className="text-xs font-semibold uppercase tracking-wide text-muted">Community</span>
        <Link to={closeTo} aria-label="Close community panel" title="Close" className="ml-auto grid size-8 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg">
          <X className="size-4" />
        </Link>
      </div>
      <VariantsPanel keyName={keyName} />
    </div>
  );
}

/**
 * The string browser. Tablet and desktop keep the string sidebar on screen and show every language's chosen variant
 * in the center; Community opens beside it. On a phone the same three steps fill the screen one at a time.
 */
export default function Browser() {
  const { game = '', code, key } = useParams();
  const keyName = key?.toUpperCase();
  const catalog = useCatalog(game);
  const language = useLanguage(game, code);
  const search = window.location.search;

  if (catalog.isPending || (code && language.isPending)) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Spinner className="size-8" />
      </div>
    );
  }
  if (catalog.isError || !catalog.data) return <EmptyState title="Couldn't load this game" />;
  if (code && !language.data) return <EmptyState title="That language doesn't exist" />;

  // Base languages are the ROM text itself, so they have no community panel.
  const communityCode = language.data && !language.data.base ? code : undefined;
  const mobile: 'list' | 'preview' | 'community' = communityCode && keyName ? 'community' : keyName ? 'preview' : 'list';
  const backTo = mobile === 'community' ? `/g/${game}/s/${keyName}` : `/g/${game}`;
  // Closing the panel keeps the language picked in the sidebar.
  const closeParams = new URLSearchParams(search);
  if (communityCode) closeParams.set('lang', communityCode);
  const closeTo = { pathname: `/g/${game}/s/${keyName}`, search: closeParams.toString() };

  const community =
    communityCode && keyName && language.data ? (
      <WorkspaceProvider game={game} language={language.data} catalog={catalog.data}>
        <Community keyName={keyName} closeTo={closeTo} />
      </WorkspaceProvider>
    ) : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-line bg-surface px-3 py-2 md:hidden">
        {mobile !== 'list' ? (
          <Link to={mobile === 'community' ? closeTo : { pathname: backTo, search }} className="flex items-center gap-1 text-sm text-muted">
            <ArrowLeft className="size-4" /> {mobile === 'community' ? keyName : 'Strings'}
          </Link>
        ) : (
          <span className="text-sm font-semibold">{gameTitle(catalog.data.index.game)}</span>
        )}
        <Link to={`/g/${game}/languages`} className="ml-auto grid size-9 place-items-center rounded-lg text-muted hover:bg-surface-2" aria-label="Languages">
          <Languages className="size-5" />
        </Link>
      </div>
      <div className="flex min-h-0 flex-1">
        <aside className={clsx('min-h-0 w-full shrink-0 border-r border-line md:flex md:w-72 xl:w-80', mobile === 'list' ? 'flex' : 'hidden')} aria-label="Strings">
          <Sidebar catalog={catalog.data} game={game} code={communityCode} selectedKey={keyName} />
        </aside>
        <section className={clsx('flex min-h-0 min-w-0 flex-1 flex-col bg-bg md:flex', mobile === 'preview' ? 'flex' : 'hidden')} aria-label="Languages">
          <div className="hidden items-center gap-2 border-b border-line bg-surface px-4 py-2 md:flex">
            <span className="text-sm font-semibold">{gameTitle(catalog.data.index.game)}</span>
            <Link to={`/g/${game}/languages`} className="ml-auto flex items-center gap-1.5 text-sm text-muted hover:text-fg">
              <Languages className="size-4" /> Languages
            </Link>
          </div>
          {keyName ? (
            <LanguageCards game={game} keyName={keyName} catalog={catalog.data} activeCode={communityCode} />
          ) : (
            <EmptyState title="Pick a string">Choose one from the list. Each language's current translation shows up here.</EmptyState>
          )}
        </section>
        {community && (
          <aside className={clsx('min-h-0 w-full shrink-0 overflow-y-auto border-l border-line bg-surface md:block md:w-[22rem] xl:w-[26rem]', mobile === 'community' ? 'block' : 'hidden')} aria-label="Community">
            {community}
          </aside>
        )}
      </div>
    </div>
  );
}
