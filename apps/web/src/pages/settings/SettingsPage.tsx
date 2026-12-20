import clsx from 'clsx';
import { Link, Navigate, useParams } from 'react-router';
import { useAuth } from '@/auth/AuthProvider.tsx';
import { useLanguage } from '@/lib/useLanguage.ts';
import { NotFound } from '@/ui/Shell.tsx';
import { Button, EmptyState, Spinner } from '@/ui/primitives.tsx';
import { permissionsOf } from '@/workspace/context.tsx';
import { GeneralTab } from './GeneralTab.tsx';
import { GlossaryTab } from './GlossaryTab.tsx';
import { ImportExportTab } from './ImportExportTab.tsx';
import { IntegrationsTab } from './IntegrationsTab.tsx';
import { MembersTab } from './MembersTab.tsx';
import { PolicyTab, StyleTab } from './PolicyTab.tsx';
import { PublishTab } from './PublishTab.tsx';
import { ReportsTab } from './ReportsTab.tsx';
import { TemplatesTab } from './TemplatesTab.tsx';
import type { TabProps } from './shared.tsx';

const TABS = [
  { id: 'general', label: 'General', Component: GeneralTab },
  { id: 'members', label: 'Team', Component: MembersTab },
  { id: 'policy', label: 'Selection', Component: PolicyTab },
  { id: 'style', label: 'Style guide', Component: StyleTab },
  { id: 'glossary', label: 'Glossary', Component: GlossaryTab },
  { id: 'templates', label: 'Templates', Component: TemplatesTab },
  { id: 'reports', label: 'Reports', Component: ReportsTab },
  { id: 'publish', label: 'Publish', Component: PublishTab },
  { id: 'import-export', label: 'Import / export', Component: ImportExportTab },
  { id: 'discord', label: 'Discord', Component: IntegrationsTab },
] as const;

export default function SettingsPage() {
  const { game = '', code = '', tab } = useParams();
  const { profile, status, openSignIn } = useAuth();
  const language = useLanguage(game, code);

  if (status === 'out') {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center">
        <h1 className="text-xl font-semibold">Sign in to open the settings</h1>
        <Button className="mt-4" variant="primary" onClick={() => openSignIn()}>
          Sign in
        </Button>
      </div>
    );
  }
  if (language.isPending || status === 'loading') {
    return (
      <div className="flex justify-center py-24">
        <Spinner className="size-8" />
      </div>
    );
  }
  if (!language.data) return <NotFound />;
  const lang = language.data;
  const perms = permissionsOf(lang, true, profile?.banned ?? false, profile?.role === 'admin');
  const base = `/g/${game}/${code}`;

  if (!perms.canManage) {
    // Contributors may still read the team and glossary; everything else is for maintainers.
    return (
      <EmptyState title="Maintainers only">
        <p>You need to be a maintainer or owner of {lang.name} to change its settings.</p>
        <Link className="mt-3 inline-block text-brand hover:underline" to={base}>
          Back to the language
        </Link>
      </EmptyState>
    );
  }
  if (!tab) return <Navigate to={`${base}/settings/general`} replace />;
  const active = TABS.find((t) => t.id === tab);
  if (!active) return <Navigate to={`${base}/settings/general`} replace />;
  const props: TabProps = { language: lang, perms, game };

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 sm:py-10">
      <div className="mb-5">
        <Link to={base} className="text-sm text-muted hover:text-fg">
          ← {lang.name}
        </Link>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">Language settings</h1>
      </div>
      <div className="grid gap-6 md:grid-cols-[13rem_1fr]">
        <nav aria-label="Settings sections" className="-mx-4 flex gap-1 overflow-x-auto px-4 md:mx-0 md:flex-col md:overflow-visible md:px-0">
          {TABS.map((t) => (
            <Link
              key={t.id}
              to={`${base}/settings/${t.id}`}
              aria-current={t.id === tab ? 'page' : undefined}
              className={clsx('shrink-0 rounded-lg px-3 py-2 text-sm font-medium', t.id === tab ? 'bg-brand-soft text-brand' : 'text-muted hover:bg-surface-2 hover:text-fg')}
            >
              {t.label}
            </Link>
          ))}
        </nav>
        <div className="min-w-0">
          <active.Component {...props} />
        </div>
      </div>
    </div>
  );
}
