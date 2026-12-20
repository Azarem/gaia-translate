import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, GitPullRequest, Rocket } from 'lucide-react';
import { useState } from 'react';
import { emitBundle } from '@gaia-translate/shared';
import { useAuth } from '@/auth/AuthProvider.tsx';
import { api } from '@/lib/api.ts';
import { useCatalog } from '@/lib/catalog.ts';
import { pct, timeAgo } from '@/lib/format.ts';
import { supabase } from '@/lib/supabase.ts';
import type { PublishJob } from '@/lib/types.ts';
import { Badge, Button, Card, Dialog, Field, Input, ProgressBar, Spinner, Textarea } from '@/ui/primitives.tsx';
import { useToast } from '@/ui/toast.tsx';
import { Panel, useLanguagePatch, type TabProps } from './shared.tsx';

const ACTIVE: PublishJob['status'][] = ['awaiting_approval', 'queued', 'running'];

const STATUS: Record<PublishJob['status'], { label: string; tone: 'neutral' | 'brand' | 'good' | 'warn' | 'bad' }> = {
  awaiting_approval: { label: 'Waiting for admin approval', tone: 'warn' },
  queued: { label: 'Queued', tone: 'brand' },
  running: { label: 'Publishing…', tone: 'brand' },
  pr_open: { label: 'Pull request open', tone: 'good' },
  merged: { label: 'Merged', tone: 'good' },
  closed: { label: 'Closed', tone: 'neutral' },
  failed: { label: 'Failed', tone: 'bad' },
};

/** Asks the Edge Function to process a queued job now (a cron job retries if this call is lost). */
async function kick(jobId: string) {
  await supabase.functions.invoke('publish-language', { body: { job_id: jobId } });
}

export function PublishTab({ language, perms, game }: TabProps) {
  const qc = useQueryClient();
  const toast = useToast();
  const { profile } = useAuth();
  const catalog = useCatalog(game);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const games = useQuery({ queryKey: ['games'], queryFn: api.games });
  const repo = games.data?.find((g) => g.slug === game)?.repo;

  const progress = useQuery({ queryKey: ['progress', language.id], queryFn: () => api.progress(language.id) });
  const jobs = useQuery({
    queryKey: ['publish', language.id],
    queryFn: () => api.publishJobs(language.id),
    refetchInterval: (q) => (q.state.data?.some((j) => ACTIVE.includes(j.status) || j.status === 'pr_open') ? 6000 : false),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['publish', language.id] });

  const preview = useMutation({
    mutationFn: async () => {
      const data = await api.exportLanguage(language.id);
      return emitBundle(
        { code: language.code, name: language.name, nativeName: language.native_name ?? undefined, game },
        catalog.data!.strings,
        data.strings.map((s) => ({ key: s.key, text: s.text, author: s.credit ?? undefined })),
        catalog.data!.index.settings.templates && language.templates_effective?.length
          ? { spec: catalog.data!.index.settings.templates, texts: language.templates_effective }
          : undefined,
      );
    },
    onError: (e) => toast.error(e),
  });

  const request = useMutation({
    mutationFn: async () => {
      const id = await api.requestPublish(language.id, note.trim() || undefined);
      await kick(id).catch(() => undefined);
      return id;
    },
    onSuccess: async () => {
      setOpen(false);
      setNote('');
      toast.show('Publishing started.', 'success');
      await refresh();
    },
    onError: (e) => toast.error(e),
  });
  const cancel = useMutation({ mutationFn: (id: string) => api.cancelPublish(id), onSuccess: refresh, onError: (e) => toast.error(e) });
  const approve = useMutation({
    mutationFn: async (id: string) => {
      await api.approvePublish(id);
      await kick(id).catch(() => undefined);
    },
    onSuccess: refresh,
    onError: (e) => toast.error(e),
  });
  const retry = useMutation({ mutationFn: kick, onSuccess: refresh, onError: (e) => toast.error(e) });

  const p = progress.data;
  const busy = jobs.data?.some((j) => ACTIVE.includes(j.status));
  const modulePath = language.publish_target ?? `lang-${language.code}`;

  return (
    <div className="space-y-4">
      <Panel
        title="Publish to the game repository"
        description={
          repo ? (
            <>
              Selected translations are bundled into <code>modules/{modulePath}</code> and proposed as a pull request to{' '}
              <a className="text-brand hover:underline" href={`https://github.com/${repo}`} target="_blank" rel="noreferrer">
                {repo}
              </a>
              . Nothing is merged without a review there.
            </>
          ) : undefined
        }
      >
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
            <p className="text-sm text-muted">Strings without a selected variant are not included: the game keeps using its normal text for them. You can publish again at any time.</p>
            {language.status === 'active' && <p className="rounded-lg bg-surface-2 p-3 text-xs text-muted">Tip: freeze the language (General tab) while the pull request is under review so the published snapshot stays comparable.</p>}
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" icon={<Rocket className="size-4" />} disabled={p.selected === 0 || Boolean(busy) || !language.publish_target} onClick={() => setOpen(true)}>
                Publish selected translations
              </Button>
              <Button loading={preview.isPending} onClick={() => preview.mutate()} disabled={!catalog.data}>
                Preview files
              </Button>
            </div>
            {!language.publish_target && !(perms.isOwner || profile?.role === 'admin') && (
              <p className="text-sm text-bad">Publishing is turned off for this language. Ask its owner or a site admin to turn it on.</p>
            )}
          </div>
        )}
      </Panel>

      {(perms.isOwner || profile?.role === 'admin') && <TargetPanel key={language.publish_target ?? ''} language={language} perms={perms} game={game} isAdmin={profile?.role === 'admin'} />}

      <Panel title="History">
        {jobs.isPending && <Spinner />}
        {jobs.data?.length === 0 && <p className="text-sm text-muted">Nothing published yet.</p>}
        <div className="space-y-2">
          {jobs.data?.map((j) => {
            const st = STATUS[j.status];
            return (
              <Card key={j.id} className="space-y-2 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={st.tone}>{st.label}</Badge>
                  <span className="text-xs text-muted">
                    {j.stats.count ?? '?'} strings · {timeAgo(j.created_at)}
                  </span>
                  {j.pr_url && (
                    <a className="ml-auto flex items-center gap-1 text-sm text-brand hover:underline" href={j.pr_url} target="_blank" rel="noreferrer">
                      <GitPullRequest className="size-4" /> #{j.pr_number} <ExternalLink className="size-3" />
                    </a>
                  )}
                </div>
                {j.stats.note && <p className="text-sm">“{j.stats.note}”</p>}
                {j.error && j.status !== 'closed' && <p className="rounded-lg bg-bad-soft p-2 text-xs text-bad">{j.error}</p>}
                {j.status === 'closed' && j.error === 'no_changes' && <p className="text-xs text-muted">Nothing changed compared to the repository.</p>}
                {j.status === 'closed' && j.error === 'pr_closed' && <p className="text-xs text-muted">The pull request was closed without merging.</p>}
                <div className="flex gap-2">
                  {(j.status === 'awaiting_approval' || j.status === 'queued') && (
                    <Button size="sm" variant="ghost" onClick={() => cancel.mutate(j.id)}>
                      Cancel
                    </Button>
                  )}
                  {j.status === 'awaiting_approval' && profile?.role === 'admin' && (
                    <Button size="sm" variant="primary" loading={approve.isPending} onClick={() => approve.mutate(j.id)}>
                      Approve
                    </Button>
                  )}
                  {j.status === 'queued' && (
                    <Button size="sm" loading={retry.isPending} onClick={() => retry.mutate(j.id)}>
                      Run now
                    </Button>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      </Panel>

      <Dialog open={open} onOpenChange={setOpen} title="Publish selected translations" description={`${p?.selected ?? 0} strings will be proposed as a pull request.`}>
        <div className="space-y-3">
          <Field label="Note for reviewers" htmlFor="pub-note" hint="Shown in the pull request description.">
            <Textarea id="pub-note" rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <Button variant="primary" className="w-full" loading={request.isPending} onClick={() => request.mutate()}>
            Create pull request
          </Button>
        </div>
      </Dialog>

      <Dialog open={Boolean(preview.data)} onOpenChange={(o) => !o && preview.reset()} title="Files in this bundle" description={preview.data ? `${preview.data.count} strings · ${preview.data.credits.length} credited contributors` : undefined} wide>
        <div className="space-y-3">
          {preview.data?.files.map((f) => (
            <details key={f.path} className="rounded-lg border border-line">
              <summary className="cursor-pointer px-3 py-2 font-mono text-xs">modules/{f.path}</summary>
              <pre className="max-h-72 overflow-auto bg-surface-2 p-3 text-xs">{f.content}</pre>
            </details>
          ))}
        </div>
      </Dialog>
    </div>
  );
}

/**
 * Turns publishing on or off and picks the module folder in the game repository. Owners can only use the default
 * `lang-<code>` folder; site admins can choose any folder name (the database enforces the same rule).
 */
function TargetPanel({ language, isAdmin }: TabProps & { isAdmin: boolean }) {
  const patch = useLanguagePatch(language);
  const fallback = `lang-${language.code}`;
  const [target, setTarget] = useState(language.publish_target ?? fallback);
  const valid = /^[a-z0-9][a-z0-9_-]{1,40}$/.test(target);
  const enabled = Boolean(language.publish_target);

  return (
    <Panel
      title="Publishing target"
      description={
        enabled ? (
          <>
            Publishing is on. Bundles go to <code>modules/{language.publish_target}</code>.
          </>
        ) : (
          'Publishing is off for this language. Turn it on to propose its translations to the game repository.'
        )
      }
    >
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          patch.mutate({ publish_target: isAdmin ? target : fallback });
        }}
      >
        {isAdmin ? (
          <Field label="Module folder" htmlFor="pub-target" hint="Lowercase letters, digits, - and _. Only site admins can use a name other than the default. Never point this at the base module: publishing replaces the whole folder.">
            <Input id="pub-target" className="font-mono" value={target} maxLength={41} onChange={(e) => setTarget(e.target.value.trim().toLowerCase())} />
          </Field>
        ) : (
          !enabled && (
            <p className="text-sm text-muted">
              Bundles will go to <code>modules/{fallback}</code>.
            </p>
          )
        )}
        <div className="flex flex-wrap gap-2">
          {(isAdmin || !enabled) && (
            <Button type="submit" variant="primary" loading={patch.isPending} disabled={isAdmin && (!valid || target === language.publish_target)}>
              {enabled ? 'Save target' : 'Turn on publishing'}
            </Button>
          )}
          {enabled && (
            <Button type="button" variant="ghost" loading={patch.isPending} onClick={() => patch.mutate({ publish_target: '' })}>
              Turn off publishing
            </Button>
          )}
        </div>
      </form>
    </Panel>
  );
}
