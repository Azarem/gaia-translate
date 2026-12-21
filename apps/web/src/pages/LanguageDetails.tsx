import { useMutation, useQuery } from '@tanstack/react-query';
import { BarChart3, Crown, Download, FileJson, Lock, PenLine, Rocket, Settings } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { useAuth } from '@/auth/AuthProvider.tsx';
import { api } from '@/lib/api.ts';
import { useExportPack } from '@/lib/bundle.ts';
import { downloadFile, pct, timeAgo } from '@/lib/format.ts';
import { useLanguage } from '@/lib/useLanguage.ts';
import { Avatar } from '@/ui/people.tsx';
import { Badge, Button, Card, ProgressBar, Spinner } from '@/ui/primitives.tsx';
import { NotFound } from '@/ui/Shell.tsx';
import { useToast } from '@/ui/toast.tsx';
import { permissionsOf } from '@/workspace/context.tsx';
import { MembersTab } from './settings/MembersTab.tsx';

/**
 * A language pack at a glance: what it is, who runs it, how far it is, and what you can do with it (open, export,
 * publish, manage the team). Owners manage the team here; everyone else sees it and can leave.
 */
export default function LanguageDetails() {
  const { game = '', code = '' } = useParams();
  const { profile, status } = useAuth();
  const toast = useToast();
  const language = useLanguage(game, code);
  const lang = language.data;
  const id = lang?.id;
  const progress = useQuery({ queryKey: ['progress', id], enabled: Boolean(id), queryFn: () => api.progress(id!) });
  const exportPack = useExportPack();
  const exportJson = useMutation({
    mutationFn: () => api.exportLanguage(id!),
    onSuccess: (data) => downloadFile(`${game}-${code}.json`, JSON.stringify(data, null, 2)),
    onError: (e) => toast.error(e),
  });

  if (language.isPending || status === 'loading') {
    return (
      <div className="flex justify-center py-24">
        <Spinner className="size-8" />
      </div>
    );
  }
  if (!lang) return <NotFound />;
  const perms = permissionsOf(lang, status === 'in', profile?.banned ?? false, profile?.role === 'admin');
  const base = `/g/${game}/${lang.code}`;
  const p = progress.data;

  const facts: [string, ReactNode][] = [
    ['Code', <span className="font-mono">{lang.code}</span>],
    ['Language', <span className="font-mono">{lang.locale}</span>],
    ['Status', lang.status],
    ['Visibility', lang.visibility],
    ['Published to', lang.base ? 'Never (original ROM text)' : lang.publish_target ? <span className="font-mono">modules/{lang.publish_target}</span> : 'Publishing is off'],
    ['Last published', lang.last_published_at ? timeAgo(lang.last_published_at) : 'Not yet'],
    ['Created', timeAgo(lang.created_at)],
    ['Updated', timeAgo(lang.updated_at)],
  ];

  return (
    <div className="mx-auto max-w-5xl space-y-4 px-4 py-6 sm:px-6 sm:py-10">
      <div>
        <Link to={`/g/${game}/languages`} className="text-sm text-muted hover:text-fg">
          ← All languages
        </Link>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-bold tracking-tight">{lang.name}</h1>
          {lang.native_name && lang.native_name !== lang.name && <span className="text-lg text-muted">{lang.native_name}</span>}
          {lang.base && (
            <Badge>
              <Lock className="size-3" /> ROM
            </Badge>
          )}
          {lang.my_role && <Badge tone="brand">{lang.my_role}</Badge>}
        </div>
        {lang.description && <p className="mt-2 max-w-3xl text-muted">{lang.description}</p>}
      </div>

      <div className="flex flex-wrap gap-2">
        <Link to={base}>
          <Button variant="primary" icon={<PenLine className="size-4" />}>
            {perms.canContribute ? 'Open and translate' : 'Open'}
          </Button>
        </Link>
        {!lang.base && (
          <Button icon={<Download className="size-4" />} loading={exportPack.isPending} onClick={() => exportPack.mutate({ game, code: lang.code })}>
            Export language pack (.zip)
          </Button>
        )}
        {!lang.base && (
          <Button variant="ghost" icon={<FileJson className="size-4" />} loading={exportJson.isPending} onClick={() => exportJson.mutate()}>
            JSON
          </Button>
        )}
        <Link to={`${base}/progress`}>
          <Button variant="ghost" icon={<BarChart3 className="size-4" />}>
            Progress
          </Button>
        </Link>
        {perms.canManage && (
          <>
            <Link to={`${base}/settings/publish`}>
              <Button variant="ghost" icon={<Rocket className="size-4" />}>
                Publish
              </Button>
            </Link>
            <Link to={`${base}/settings`}>
              <Button variant="ghost" icon={<Settings className="size-4" />}>
                Settings
              </Button>
            </Link>
          </>
        )}
      </div>
      {!lang.base && (
        <p className="text-sm text-muted">
          The language pack holds the files a publish would write. Choose it in the folder selection of the{' '}
          <a className="text-brand hover:underline" href="https://robotrek.ing/" target="_blank" rel="noreferrer">
            robotrek.ing
          </a>{' '}
          patcher to play the latest text before it is published.
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
        <Card className="p-4">
          <h2 className="mb-3 font-semibold">Progress</h2>
          {!p ? (
            <Spinner />
          ) : (
            <div className="space-y-3">
              <div>
                <div className="mb-1 flex justify-between text-sm">
                  <span>
                    {p.selected} of {p.total} strings have a selected translation
                  </span>
                  <span className="text-muted">{pct(p.selected, p.total)}%</span>
                </div>
                <ProgressBar value={p.selected} total={p.total} tone="good" />
              </div>
              <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                {[
                  ['With variants', p.with_variants],
                  ['Variants', p.variants],
                  ['Contributors', p.contributors],
                  ['Locked', p.locked],
                ].map(([label, value]) => (
                  <div key={label}>
                    <div className="text-xs text-muted">{label}</div>
                    <div className="text-lg font-semibold tabular-nums">{value}</div>
                  </div>
                ))}
              </div>
              {p.top_contributors.length > 0 && (
                <div>
                  <div className="mb-1.5 text-xs text-muted">Top contributors</div>
                  <div className="flex flex-wrap gap-2">
                    {p.top_contributors.slice(0, 8).map((c) => (
                      <Link key={c.handle} to={`/u/${c.handle}`} className="flex items-center gap-1.5 rounded-full border border-line py-0.5 pl-0.5 pr-2.5 text-xs hover:bg-surface-2">
                        <Avatar person={c} size={20} /> {c.display_name}
                        <span className="text-muted">· {c.variants}</span>
                      </Link>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </Card>
        <Card className="p-4">
          <h2 className="mb-3 font-semibold">About</h2>
          <dl className="space-y-1.5 text-sm">
            {facts.map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3">
                <dt className="text-muted">{k}</dt>
                <dd className="truncate text-right">{v}</dd>
              </div>
            ))}
          </dl>
        </Card>
      </div>

      {lang.style_guide.trim() && (
        <Card className="p-4">
          <h2 className="mb-2 font-semibold">Style guide</h2>
          <p className="whitespace-pre-wrap text-sm">{lang.style_guide}</p>
        </Card>
      )}

      {lang.base ? (
        <Card className="p-4 text-sm text-muted">
          <Crown className="mr-1 inline size-4" /> Original ROM text has no team: it cannot be edited or published.
        </Card>
      ) : (
        <MembersTab language={lang} perms={perms} game={game} />
      )}
    </div>
  );
}
