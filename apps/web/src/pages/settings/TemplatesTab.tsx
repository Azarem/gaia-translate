import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { MAX_TEMPLATES, hasErrors, validateTemplate } from '@gaia-translate/shared';
import { api } from '@/lib/api.ts';
import { useCatalog } from '@/lib/catalog.ts';
import { isConflict } from '@/lib/errors.ts';
import { Badge, Button, Input } from '@/ui/primitives.tsx';
import { useToast } from '@/ui/toast.tsx';
import { Panel, type TabProps } from './shared.tsx';

const hex = (i: number) => i.toString(16).toUpperCase().padStart(2, '0');

/**
 * The set's speaker and window templates: `[TPL:n]` in any string reads entry n. The set owns the whole list; the
 * published bundle rewrites the game's list from it (templates.patch.asm).
 */
export function TemplatesTab({ language, perms, game }: TabProps) {
  const qc = useQueryClient();
  const toast = useToast();
  const catalog = useCatalog(game);
  const effective = useMemo(() => language.templates ?? language.templates_effective ?? catalog.data?.index.templates?.na ?? [], [language, catalog.data]);
  const [rows, setRows] = useState<string[]>(effective);
  useEffect(() => setRows(effective), [effective]);

  const original = catalog.data?.index.templates?.na ?? [];
  const japanese = catalog.data?.index.templates?.jp ?? [];
  const settings = catalog.data?.index.settings;
  const issues = useMemo(() => (settings ? rows.map((r) => validateTemplate(r, settings, catalog.data?.table)) : []), [rows, settings, catalog.data]);
  const invalid = issues.some(hasErrors);
  const dirty = rows.length !== effective.length || rows.some((r, i) => r !== effective[i]);
  const editable = perms.canManage;

  const save = useMutation({
    mutationFn: (templates: string[] | null) => api.updateTemplates(language.id, templates, language.version),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['language'] });
      toast.show('Templates saved.', 'success');
    },
    onError: async (e) => {
      toast.error(e);
      if (isConflict(e)) await qc.invalidateQueries({ queryKey: ['language'] });
    },
  });

  return (
    <div className="space-y-6">
      <Panel
        title="Templates"
        description={
          <>
            Speaker names and window layouts that strings insert with <code>[TPL:n]</code>: <code>[TPL:2]</code> writes entry 02. This set owns
            the whole list, and publishing rewrites the game's list from it. Entries past {hex(original.length - 1 || 0)} are new to this set.
          </>
        }
      >
        <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
          {language.templates ? <Badge tone="brand">Own list</Badge> : <Badge>Original list</Badge>}
          <span className="text-muted">{rows.length} entries</span>
        </div>
        <ol className="space-y-2">
          {rows.map((text, i) => {
            const errs = issues[i] ?? [];
            return (
              <li key={i} className="grid grid-cols-[3rem_1fr] items-start gap-2">
                <code className="pt-2 text-right text-xs text-muted">{hex(i)}</code>
                <div>
                  <Input
                    aria-label={`Template ${hex(i)}`}
                    value={text}
                    readOnly={!editable}
                    className="font-mono text-sm"
                    placeholder={i < original.length ? original[i] || '(empty)' : '(empty)'}
                    onChange={(e) => setRows((prev) => prev.map((r, j) => (j === i ? e.target.value.replace(/[\r\n]/g, '') : r)))}
                  />
                  {i < original.length && original[i] !== text && <p className="mt-0.5 font-mono text-xs text-muted">Original: {original[i] || '(empty)'}</p>}
                  {errs.map((issue) => (
                    <p key={issue.id} className={`mt-0.5 text-xs ${issue.severity === 'error' ? 'text-bad' : 'text-warn'}`}>
                      {issue.message}
                    </p>
                  ))}
                </div>
              </li>
            );
          })}
        </ol>
        {editable && (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button variant="secondary" disabled={rows.length >= MAX_TEMPLATES} onClick={() => setRows((r) => [...r, ''])}>
              Add entry {hex(rows.length)}
            </Button>
            <Button variant="ghost" disabled={rows.length <= 1} onClick={() => setRows((r) => r.slice(0, -1))}>
              Remove last entry
            </Button>
            <span className="flex-1" />
            {language.templates && (
              <Button variant="ghost" loading={save.isPending && save.variables === null} onClick={() => save.mutate(null)}>
                Reset to the original list
              </Button>
            )}
            <Button variant="primary" disabled={!dirty || invalid} loading={save.isPending && save.variables !== null} onClick={() => save.mutate(rows)}>
              Save templates
            </Button>
          </div>
        )}
      </Panel>
      {japanese.length > 0 && (
        <Panel title="Japanese ROM templates" description="Slap Stick's own list (string_list_06F318), for reference. Its entries and order differ from the North American list.">
          <ol className="space-y-1 font-mono text-sm">
            {japanese.map((text, i) => (
              <li key={i} className="grid grid-cols-[3rem_1fr] gap-2">
                <span className="text-right text-xs text-muted">{hex(i)}</span>
                <span>{text || <span className="text-muted">(empty)</span>}</span>
              </li>
            ))}
          </ol>
        </Panel>
      )}
    </div>
  );
}
