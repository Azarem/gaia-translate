import clsx from 'clsx';
import { BarChart3, FileText, List, MessageSquareText, Settings, Snowflake } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { useCatalog } from '@/lib/catalog.ts';
import { pct } from '@/lib/format.ts';
import { NotFound } from '@/ui/Shell.tsx';
import { EmptyState, ProgressBar, Spinner } from '@/ui/primitives.tsx';
import { useLanguage } from '@/lib/useLanguage.ts';
import { WorkspaceProvider, useWorkspace } from './context.tsx';
import { StringDetail } from './StringDetail.tsx';
import { StringList, useNeighbours } from './StringList.tsx';
import { VariantsPanel } from './VariantsPanel.tsx';
import { PresenceBar, useAnnounce } from './PresenceBar.tsx';
import { PresenceProvider, useLanguageChannel } from './realtime.tsx';

type Tab = 'strings' | 'text' | 'variants';

function Header() {
  const { language, catalog, overview, perms, game } = useWorkspace();
  const translatable = useMemo(() => catalog.strings.filter((s) => s.kind !== 'system').length, [catalog]);
  const selected = useMemo(() => {
    let n = 0;
    for (const row of overview.values()) if (row.s && catalog.byKey.get(row.k)?.kind !== 'system') n++;
    return n;
  }, [overview, catalog]);
  const base = `/g/${game}/${language.code}`;
  return (
    <div className="flex shrink-0 items-center gap-3 border-b border-line bg-surface px-3 py-2 sm:px-5">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <Link to={`/g/${game}`} className="text-xs text-muted hover:text-fg">
            {catalog.index.game}
          </Link>
          <span className="text-xs text-muted">/</span>
          <h1 className="truncate text-sm font-semibold">{language.name}</h1>
          <span className="rounded bg-surface-2 px-1.5 font-mono text-[11px] text-muted">{language.code}</span>
          {perms.frozen && (
            <span className="flex items-center gap-1 rounded-full bg-warn-soft px-2 py-0.5 text-[11px] font-medium text-warn">
              <Snowflake className="size-3" /> Frozen
            </span>
          )}
        </div>
      </div>
      <div className="ml-auto hidden w-56 items-center gap-2 sm:flex" title={`${selected} of ${translatable} strings have a selected translation`}>
        <ProgressBar className="flex-1" value={selected} total={translatable} tone="good" />
        <span className="w-9 text-right text-xs tabular-nums text-muted">{pct(selected, translatable)}%</span>
      </div>
      <PresenceBar />
      <HeaderLink to={`${base}/progress`} label="Progress and activity">
        <BarChart3 className="size-5" />
      </HeaderLink>
      {perms.signedIn && (
        <HeaderLink to={`${base}/settings`} label="Language settings">
          <Settings className="size-5" />
        </HeaderLink>
      )}
    </div>
  );
}

function HeaderLink({ to, label, children }: { to: string; label: string; children: React.ReactNode }) {
  return (
    <Link to={to} aria-label={label} title={label} className="grid size-9 shrink-0 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg">
      {children}
    </Link>
  );
}

function Panes({ keyName }: { keyName: string | undefined }) {
  const [tab, setTab] = useState<Tab>(keyName ? 'text' : 'strings');
  const { prev, next } = useNeighbours(keyName);
  const { game, language, overview, catalog } = useWorkspace();
  const navigate = useNavigate();
  const { search } = useLocation();
  const to = (k: string) => navigate({ pathname: `/g/${game}/${language.code}/s/${k}`, search });

  useLanguageChannel();
  useAnnounce(keyName);

  // j / k move between strings, like most review tools.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'j' && next) void to(next);
      if (e.key === 'k' && prev) void to(prev);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prev, next, search]);

  const firstOpen = useMemo(() => catalog.strings.find((s) => s.kind !== 'system' && !overview.get(s.key)?.n)?.key, [catalog, overview]);

  const tabs: { id: Tab; label: string; icon: React.ReactNode; disabled?: boolean }[] = [
    { id: 'strings', label: 'Strings', icon: <List className="size-5" /> },
    { id: 'text', label: 'Text', icon: <FileText className="size-5" />, disabled: !keyName },
    { id: 'variants', label: 'Variants', icon: <MessageSquareText className="size-5" />, disabled: !keyName },
  ];

  return (
    <>
      <div className="flex min-h-0 flex-1">
        <aside className={clsx('min-h-0 w-full shrink-0 border-r border-line lg:flex lg:w-[22rem] xl:w-[25rem]', tab === 'strings' ? 'flex' : 'hidden')} aria-label="Strings">
          <div className="min-h-0 w-full">
            <StringList selectedKey={keyName} onPick={() => setTab('text')} />
          </div>
        </aside>
        <section className={clsx('min-h-0 min-w-0 flex-1 overflow-y-auto bg-bg lg:block', tab === 'text' ? 'block' : 'hidden')} aria-label="String details">
          {keyName ? (
            <StringDetail keyName={keyName} />
          ) : (
            <EmptyState icon={<FileText className="size-8" />} title="Pick a string to start">
              Choose one from the list, or jump straight in.
              {firstOpen && (
                <div className="mt-3">
                  <Link className="font-medium text-brand hover:underline" to={{ pathname: `/g/${game}/${language.code}/s/${firstOpen}`, search }}>
                    First string without a variant →
                  </Link>
                </div>
              )}
            </EmptyState>
          )}
        </section>
        <aside className={clsx('min-h-0 w-full shrink-0 overflow-y-auto border-l border-line bg-surface lg:block lg:w-[24rem] xl:w-[28rem]', tab === 'variants' ? 'block' : 'hidden')} aria-label="Variants">
          {keyName ? <VariantsPanel keyName={keyName} /> : <EmptyState title="No string selected">Variants of the selected string appear here.</EmptyState>}
        </aside>
      </div>
      <nav className="grid shrink-0 grid-cols-3 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden" aria-label="Workspace sections">
        {tabs.map((t) => (
          <button
            key={t.id}
            disabled={t.disabled}
            onClick={() => setTab(t.id)}
            aria-current={tab === t.id ? 'page' : undefined}
            className={clsx('flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium disabled:opacity-40', tab === t.id ? 'text-brand' : 'text-muted')}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </nav>
    </>
  );
}

export default function Workspace() {
  const { game = '', code = '', key } = useParams();
  const language = useLanguage(game, code);
  const catalog = useCatalog(game);

  if (language.isPending || catalog.isPending) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Spinner className="size-8" />
      </div>
    );
  }
  if (language.isError || catalog.isError) {
    return <EmptyState title="Couldn't load this language">Check your connection and reload the page.</EmptyState>;
  }
  if (!language.data) return <NotFound />;

  return (
    <WorkspaceProvider game={game} language={language.data} catalog={catalog.data}>
      <PresenceProvider>
        <Header />
        <Panes keyName={key?.toUpperCase()} />
      </PresenceProvider>
    </WorkspaceProvider>
  );
}
