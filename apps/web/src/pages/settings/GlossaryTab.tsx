import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { api } from '@/lib/api.ts';
import type { GlossaryTerm } from '@/lib/types.ts';
import { Button, Field, Input, Spinner } from '@/ui/primitives.tsx';
import { useToast } from '@/ui/toast.tsx';
import { Panel, type TabProps } from './shared.tsx';

export function GlossaryTab({ language, perms }: TabProps) {
  const qc = useQueryClient();
  const toast = useToast();
  const terms = useQuery({ queryKey: ['glossary', language.id], queryFn: () => api.glossary(language.id) });
  const [editing, setEditing] = useState<GlossaryTerm | null>(null);
  const [source, setSource] = useState('');
  const [target, setTarget] = useState('');
  const [note, setNote] = useState('');
  const [cs, setCs] = useState(false);

  const reset = () => {
    setEditing(null);
    setSource('');
    setTarget('');
    setNote('');
    setCs(false);
  };
  const save = useMutation({
    mutationFn: () => api.upsertTerm(language.id, source.trim(), target.trim(), note.trim() || null, cs),
    onSuccess: async () => {
      reset();
      await qc.invalidateQueries({ queryKey: ['glossary', language.id] });
    },
    onError: (e) => toast.error(e),
  });
  const del = useMutation({
    mutationFn: (id: string) => api.deleteTerm(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['glossary', language.id] }),
    onError: (e) => toast.error(e),
  });
  const edit = (t: GlossaryTerm) => {
    setEditing(t);
    setSource(t.source_term);
    setTarget(t.target_term);
    setNote(t.note ?? '');
    setCs(t.case_sensitive);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };

  return (
    <div className="space-y-4">
      <Panel title="Glossary" description="Terms found in the original text are suggested to translators while they write, so names stay consistent.">
        {terms.isPending && <Spinner />}
        {terms.data?.length === 0 && <p className="text-sm text-muted">No terms yet.</p>}
        <ul className="divide-y divide-line">
          {terms.data?.map((t) => (
            <li key={t.id} className="flex items-center gap-3 py-2.5 text-sm">
              <div className="min-w-0 flex-1">
                <span className="font-medium">{t.source_term}</span> <span className="text-muted">→</span> <span className="font-medium">{t.target_term}</span>
                {t.case_sensitive && <span className="ml-2 rounded bg-surface-2 px-1 text-[10px] uppercase text-muted">Aa</span>}
                {t.note && <p className="text-xs text-muted">{t.note}</p>}
              </div>
              {perms.canManage && (
                <>
                  <Button size="sm" variant="ghost" aria-label={`Edit ${t.source_term}`} onClick={() => edit(t)} icon={<Pencil className="size-4" />} />
                  <Button size="sm" variant="ghost" aria-label={`Delete ${t.source_term}`} onClick={() => del.mutate(t.id)} icon={<Trash2 className="size-4" />} />
                </>
              )}
            </li>
          ))}
        </ul>
      </Panel>
      {perms.canManage && (
        <Panel title={editing ? 'Edit term' : 'Add a term'}>
          <form onSubmit={submit} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Original term" htmlFor="gl-src">
                <Input id="gl-src" value={source} required maxLength={80} onChange={(e) => setSource(e.target.value)} />
              </Field>
              <Field label="Use in this language" htmlFor="gl-tgt">
                <Input id="gl-tgt" value={target} required maxLength={80} onChange={(e) => setTarget(e.target.value)} />
              </Field>
            </div>
            <Field label="Note" htmlFor="gl-note">
              <Input id="gl-note" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
            </Field>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={cs} onChange={(e) => setCs(e.target.checked)} /> Case sensitive
            </label>
            <div className="flex gap-2">
              <Button type="submit" variant="primary" loading={save.isPending}>
                {editing ? 'Save term' : 'Add term'}
              </Button>
              {editing && (
                <Button variant="ghost" onClick={reset}>
                  Cancel
                </Button>
              )}
            </div>
          </form>
        </Panel>
      )}
    </div>
  );
}
