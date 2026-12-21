import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Download, FileArchive, FileCode2, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import type { BundleResult } from '@gaia-translate/shared';
import { api } from '@/lib/api.ts';
import { buildLanguageBundle, downloadBlob, languagePackZip } from '@/lib/bundle.ts';
import { useCatalog } from '@/lib/catalog.ts';
import { downloadFile } from '@/lib/format.ts';
import { Button, Dialog, Field, Input } from '@/ui/primitives.tsx';
import { useToast } from '@/ui/toast.tsx';
import { Panel, type TabProps } from './shared.tsx';

interface ImportItem {
  key: string;
  text: string;
}

function parseImport(raw: string): ImportItem[] {
  const data = JSON.parse(raw) as unknown;
  const list = Array.isArray(data) ? data : (data as { strings?: unknown }).strings;
  if (!Array.isArray(list)) throw new Error('Expected a JSON array or an object with a "strings" array.');
  return list.map((x, i) => {
    const row = x as { key?: unknown; text?: unknown };
    if (typeof row.key !== 'string' || typeof row.text !== 'string') throw new Error(`Entry ${i + 1} needs string "key" and "text" fields.`);
    return { key: row.key, text: row.text };
  });
}

export function ImportExportTab({ language, perms, game }: TabProps) {
  const toast = useToast();
  const qc = useQueryClient();
  const catalog = useCatalog(game);
  const file = useRef<HTMLInputElement>(null);
  const [credit, setCredit] = useState('');
  const [result, setResult] = useState<{ imported: number; errors: { key: string; rule: string }[] } | null>(null);
  const [preview, setPreview] = useState<BundleResult | null>(null);

  const exportJson = useMutation({
    mutationFn: () => api.exportLanguage(language.id),
    onSuccess: (data) => downloadFile(`${game}-${language.code}.json`, JSON.stringify(data, null, 2)),
    onError: (e) => toast.error(e),
  });
  const buildPreview = useMutation({
    mutationFn: async () => {
      if (!catalog.data) throw new Error('The catalog is still loading.');
      return buildLanguageBundle(language, game, catalog.data);
    },
    onSuccess: setPreview,
    onError: (e) => toast.error(e),
  });
  const exportZip = useMutation({
    mutationFn: async () => {
      if (!catalog.data) throw new Error('The catalog is still loading.');
      return buildLanguageBundle(language, game, catalog.data);
    },
    onSuccess: (bundle) => {
      if (bundle.count === 0) toast.show('No string has a selected translation yet, so the pack only changes templates.', 'info');
      downloadBlob(`${game}-${language.code}.zip`, languagePackZip(bundle));
    },
    onError: (e) => toast.error(e),
  });
  const importer = useMutation({
    mutationFn: async (f: File) => api.importVariants(language.id, parseImport(await f.text()), credit.trim() || undefined),
    onSuccess: async (res) => {
      setResult(res);
      toast.show(`Imported ${res.imported} variants.`, res.errors.length ? 'info' : 'success');
      await qc.invalidateQueries({ queryKey: ['overview', language.id] });
      await qc.invalidateQueries({ queryKey: ['detail', language.id] });
    },
    onError: (e) => toast.error(e),
  });

  return (
    <div className="space-y-4">
      <Panel
        title="Export"
        description={
          <>
            Download the currently selected translation of every string, or preview the files that would be published. The language pack (.zip) holds those same
            files: choose it in the folder selection of the{' '}
            <a className="text-brand hover:underline" href="https://robotrek.ing/" target="_blank" rel="noreferrer">
              robotrek.ing
            </a>{' '}
            patcher to try the latest text without publishing.
          </>
        }
      >
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" icon={<FileArchive className="size-4" />} loading={exportZip.isPending} disabled={!catalog.data} onClick={() => exportZip.mutate()}>
            Download language pack (.zip)
          </Button>
          <Button icon={<Download className="size-4" />} loading={exportJson.isPending} onClick={() => exportJson.mutate()}>
            Download JSON
          </Button>
          <Button icon={<FileCode2 className="size-4" />} loading={buildPreview.isPending} onClick={() => buildPreview.mutate()}>
            Preview bundle
          </Button>
        </div>
      </Panel>

      {perms.canManage && (
        <Panel title="Import" description='Add variants in bulk, for example from a spreadsheet or an older translation. Each entry becomes a variant ("Community import") that voters can still rate. Format: [{"key": "05A5B2", "text": "..."}].'>
          <div className="space-y-3">
            <Field label="Credit" htmlFor="imp-credit" hint="Shown as the author, e.g. the name of the original translation team.">
              <Input id="imp-credit" value={credit} maxLength={80} onChange={(e) => setCredit(e.target.value)} />
            </Field>
            <input
              ref={file}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) importer.mutate(f);
                e.target.value = '';
              }}
            />
            <Button icon={<Upload className="size-4" />} loading={importer.isPending} onClick={() => file.current?.click()}>
              Choose JSON file…
            </Button>
            {result && (
              <div className="rounded-lg bg-surface-2 p-3 text-sm">
                <p>
                  Imported <strong>{result.imported}</strong> variants{result.errors.length > 0 && <>, skipped <strong>{result.errors.length}</strong></>}.
                </p>
                {result.errors.length > 0 && (
                  <ul className="mt-2 max-h-48 space-y-0.5 overflow-y-auto font-mono text-xs text-muted">
                    {result.errors.map((e) => (
                      <li key={e.key}>
                        {e.key}: {e.rule}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </Panel>
      )}

      <Dialog open={Boolean(preview)} onOpenChange={(o) => !o && setPreview(null)} title="Bundle preview" description={preview ? `${preview.count} of ${preview.total} strings · hash ${preview.hash.slice(0, 12)}` : undefined} wide>
        <div className="space-y-4">
          {preview?.files.map((f) => (
            <details key={f.path} className="rounded-lg border border-line">
              <summary className="cursor-pointer px-3 py-2 font-mono text-xs">{f.path}</summary>
              <pre className="max-h-72 overflow-auto bg-surface-2 p-3 text-xs">{f.content}</pre>
            </details>
          ))}
        </div>
      </Dialog>
    </div>
  );
}
