import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Send, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { api } from '@/lib/api.ts';
import { Badge, Button, Field, Input, Spinner } from '@/ui/primitives.tsx';
import { useToast } from '@/ui/toast.tsx';
import { Panel, type TabProps } from './shared.tsx';

export const DISCORD_EVENTS: { id: string; label: string }[] = [
  { id: 'variant_created', label: 'New variants' },
  { id: 'variant_selected', label: 'Winner selected' },
  { id: 'milestone', label: 'Progress milestones (25/50/75/100%)' },
  { id: 'contributor_joined', label: 'New contributors' },
  { id: 'language_public', label: 'Language made public' },
  { id: 'language_frozen', label: 'Language frozen' },
  { id: 'publish_pr_opened', label: 'Pull request opened' },
  { id: 'publish_merged', label: 'Published (PR merged)' },
  { id: 'digest', label: 'Weekly digest' },
];
const DEFAULTS = ['variant_created', 'variant_selected', 'milestone', 'contributor_joined', 'language_public', 'language_frozen', 'publish_pr_opened', 'publish_merged', 'digest'];

export function IntegrationsTab({ language }: TabProps) {
  const qc = useQueryClient();
  const toast = useToast();
  const list = useQuery({ queryKey: ['integrations', language.id], queryFn: () => api.integrations(language.id) });
  const current = list.data?.[0];
  const [webhook, setWebhook] = useState('');
  const [label, setLabel] = useState('');
  const [events, setEvents] = useState<string[] | null>(null);
  const [enabled, setEnabled] = useState<boolean | null>(null);

  const effectiveEvents = events ?? (current?.events.length ? current.events : DEFAULTS);
  const refresh = () => qc.invalidateQueries({ queryKey: ['integrations', language.id] });
  const save = useMutation({
    mutationFn: () =>
      api.setIntegration({ scope: 'language', language: language.id, webhook: webhook.trim() || null, label: label.trim() || current?.label || null, events: effectiveEvents, enabled: enabled ?? current?.enabled ?? true }),
    onSuccess: async () => {
      setWebhook('');
      setEvents(null);
      setEnabled(null);
      toast.show('Discord channel saved.', 'success');
      await refresh();
    },
    onError: (e) => toast.error(e),
  });
  const test = useMutation({
    mutationFn: (id: string) => api.testIntegration(id),
    onSuccess: () => toast.show('Test message queued. It should arrive within a minute.', 'success'),
    onError: (e) => toast.error(e),
  });
  const remove = useMutation({ mutationFn: (id: string) => api.deleteIntegration(id), onSuccess: refresh, onError: (e) => toast.error(e) });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };
  const toggle = (id: string) => setEvents(effectiveEvents.includes(id) ? effectiveEvents.filter((x) => x !== id) : [...effectiveEvents, id]);

  return (
    <Panel
      title="Discord channel"
      description="Post activity to a channel of your Discord server. Create a webhook under Channel settings → Integrations → Webhooks and paste its URL. The URL is stored encrypted and never shown again."
    >
      {list.isPending && <Spinner />}
      {current && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg bg-surface-2 p-3 text-sm">
          <span className="font-medium">{current.label ?? 'Connected channel'}</span>
          <Badge tone={current.enabled ? 'good' : 'neutral'}>{current.enabled ? 'Enabled' : 'Paused'}</Badge>
          {current.last_error && <Badge tone="bad">Last error: {current.last_error}</Badge>}
          <span className="ml-auto flex gap-1">
            <Button size="sm" icon={<Send className="size-4" />} loading={test.isPending} onClick={() => test.mutate(current.id)}>
              Send test
            </Button>
            <Button size="sm" variant="ghost" icon={<Trash2 className="size-4" />} onClick={() => confirm('Disconnect this channel?') && remove.mutate(current.id)}>
              Disconnect
            </Button>
          </span>
        </div>
      )}
      <form onSubmit={submit} className="space-y-4">
        <Field label={current ? 'Replace webhook URL (optional)' : 'Webhook URL'} htmlFor="dc-hook">
          <Input id="dc-hook" type="url" value={webhook} required={!current} placeholder="https://discord.com/api/webhooks/…" autoComplete="off" onChange={(e) => setWebhook(e.target.value)} />
        </Field>
        <Field label="Label" htmlFor="dc-label" hint="Only for you, e.g. “#translation-feed”.">
          <Input id="dc-label" value={label} maxLength={60} placeholder={current?.label ?? ''} onChange={(e) => setLabel(e.target.value)} />
        </Field>
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">Events</legend>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {DISCORD_EVENTS.map((ev) => (
              <label key={ev.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={effectiveEvents.includes(ev.id)} onChange={() => toggle(ev.id)} /> {ev.label}
              </label>
            ))}
          </div>
        </fieldset>
        {current && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={enabled ?? current.enabled} onChange={(e) => setEnabled(e.target.checked)} /> Enabled
          </label>
        )}
        <Button type="submit" variant="primary" loading={save.isPending}>
          {current ? 'Save changes' : 'Connect channel'}
        </Button>
      </form>
    </Panel>
  );
}
