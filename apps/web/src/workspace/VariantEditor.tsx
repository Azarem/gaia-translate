import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { AlertTriangle, BookMarked, CheckCircle2, FilePlus2, Undo2, XCircle } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { fromEditorText, hasErrors, plainText, toEditorText, trigramSimilarity, validateVariant, type CatalogString } from '@gaia-translate/shared';
import { api } from '@/lib/api.ts';
import type { VariantDto } from '@/lib/types.ts';
import { gameFont } from '@/fonts/index.ts';
import { GameBox } from '@/ui/GameText.tsx';
import { Button, Textarea } from '@/ui/primitives.tsx';
import { useToast } from '@/ui/toast.tsx';
import { useWorkspace } from './context.tsx';
import { useDetailCache } from './detail.ts';
import { usePresence } from './realtime.tsx';

const draftKey = (languageId: string, key: string) => `gt.draft.${languageId}.${key}`;

function loadDraft(languageId: string, key: string): { text: string; note: string } | null {
  try {
    const raw = localStorage.getItem(draftKey(languageId, key));
    return raw ? (JSON.parse(raw) as { text: string; note: string }) : null;
  } catch {
    return null;
  }
}

export function GlossaryHits({ original, text }: { original: string; text: string }) {
  const { language } = useWorkspace();
  const terms = useQuery({ queryKey: ['glossary', language.id], queryFn: () => api.glossary(language.id), staleTime: 5 * 60_000 });
  const hits = useMemo(() => {
    const src = plainText(original);
    return (terms.data ?? []).filter((t) => (t.case_sensitive ? src.includes(t.source_term) : src.toLowerCase().includes(t.source_term.toLowerCase())));
  }, [terms.data, original]);
  if (hits.length === 0) return null;
  const body = plainText(text);
  return (
    <div className="rounded-lg border border-line bg-surface-2/60 p-2.5">
      <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
        <BookMarked className="size-3.5" /> Glossary
      </p>
      <ul className="flex flex-wrap gap-1.5">
        {hits.map((t) => {
          const used = t.case_sensitive ? body.includes(t.target_term) : body.toLowerCase().includes(t.target_term.toLowerCase());
          return (
            <li
              key={t.id}
              title={t.note ?? undefined}
              className={clsx('rounded-full border px-2 py-0.5 text-xs', used ? 'border-good/30 bg-good-soft text-good' : 'border-line bg-surface')}
            >
              {t.source_term} → <strong>{t.target_term}</strong>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * Editor for the signed-in user's variant of one string. `mine` is the existing variant (edit) or undefined (create).
 * The textarea shows `[N]` as real line breaks; everything is converted back before validation and submit.
 */
/** Swaps the game's typing replacements (`settings.typing`) into the text. Each swap is one character for one. */
function applyTyping(value: string, typing: Record<string, string> | undefined): string {
  if (!typing) return value;
  let out = value;
  for (const [from, to] of Object.entries(typing)) if (out.includes(from)) out = out.split(from).join(to);
  return out;
}

export function VariantEditor({ s, mine, onDone }: { s: CatalogString; mine?: VariantDto; onDone?: () => void }) {
  const { catalog, language, patchRow, perms } = useWorkspace();
  const settings = catalog.index.settings;
  const qc = useQueryClient();
  const toast = useToast();
  const { invalidate } = useDetailCache(s.key);
  const area = useRef<HTMLTextAreaElement>(null);
  const { setFocus } = usePresence();

  const initial = mine?.text ?? s.us;
  const saved = useMemo(() => loadDraft(language.id, s.key), [language.id, s.key]);
  const [text, setText] = useState(() => toEditorText(saved?.text ?? initial));
  const [note, setNote] = useState(saved?.note ?? mine?.note ?? '');
  const [showNote, setShowNote] = useState(Boolean(saved?.note ?? mine?.note));
  const [restored, setRestored] = useState(Boolean(saved && saved.text !== initial));

  const raw = fromEditorText(text);
  const dirty = raw !== initial || note !== (mine?.note ?? '');

  // Autosave drafts (debounced) so a reload or accidental navigation does not lose work.
  useEffect(() => {
    const id = setTimeout(() => {
      try {
        if (dirty) localStorage.setItem(draftKey(language.id, s.key), JSON.stringify({ text: raw, note }));
        else localStorage.removeItem(draftKey(language.id, s.key));
      } catch {
        /* storage may be full or blocked: drafts are best effort */
      }
    }, 400);
    return () => clearTimeout(id);
  }, [raw, note, dirty, language.id, s.key]);

  const issues = useMemo(() => validateVariant(raw, { settings, reference: s.us, table: catalog.table, type: s.type }), [raw, settings, s.us, catalog.table, s.type]);
  const blocked = hasErrors(issues);
  const resets = Boolean(mine?.text) && trigramSimilarity(mine!.text!, raw) < 0.6 && (mine!.up > 0 || mine!.down > 0);

  const submit = useMutation({
    mutationFn: () => api.submit(language.id, s.key, raw, note.trim() || null),
    onSuccess: async (res) => {
      try {
        localStorage.removeItem(draftKey(language.id, s.key));
      } catch {
        /* ignore */
      }
      await Promise.all([invalidate(), qc.invalidateQueries({ queryKey: ['overview', language.id] })]);
      if (res.created) patchRow(s.key, { mine: true });
      toast.show(res.created ? 'Your variant was added.' : res.votes_reset ? 'Updated. Votes were reset because the text changed a lot.' : 'Updated.', 'success');
      onDone?.();
    },
    onError: (e) => toast.error(e),
  });

  function insert(code: string) {
    const el = area.current;
    if (!el) return setText((t) => t + code);
    const { selectionStart: a, selectionEnd: b } = el;
    const inserted = code === '[N]' ? '\n' : code;
    setText(text.slice(0, a) + inserted + text.slice(b));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(a + inserted.length, a + inserted.length);
    });
  }

  const insertable = settings.codes.filter((c) => c.insertable);

  return (
    <div className="space-y-3">
      {restored && (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-warn-soft px-3 py-2 text-xs text-warn">
          <span>Restored your unsaved draft.</span>
          <button
            className="flex items-center gap-1 font-medium underline"
            onClick={() => {
              setText(toEditorText(initial));
              setNote(mine?.note ?? '');
              setRestored(false);
            }}
          >
            <Undo2 className="size-3.5" /> Discard
          </button>
        </div>
      )}
      {insertable.length > 0 && (
        <div className="flex flex-wrap gap-1" role="toolbar" aria-label="Insert code">
          {insertable.map((c) => (
            <button
              key={c.name}
              type="button"
              title={c.description ?? c.name}
              onClick={() => insert(c.template ?? `[${c.name}]`)}
              className="h-8 rounded-md border border-line bg-surface px-2 font-mono text-xs hover:bg-surface-2"
            >
              {c.template ?? `[${c.name}]`}
            </button>
          ))}
        </div>
      )}
      <Textarea
        ref={area}
        value={text}
        rows={6}
        spellCheck
        aria-label="Your translation"
        aria-invalid={blocked}
        className="font-mono leading-relaxed"
        onFocus={() => setFocus(s.key, true)}
        onBlur={() => setFocus(s.key, false)}
        onChange={(e) => {
          const el = e.target;
          const value = applyTyping(el.value, s.type === 'console' ? undefined : settings.typing);
          setText(value);
          setRestored(false);
          if (value !== el.value) {
            // Same length, so the caret stays where it was once React writes the new value.
            const { selectionStart, selectionEnd } = el;
            requestAnimationFrame(() => el.setSelectionRange(selectionStart, selectionEnd));
          }
        }}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !blocked && dirty && perms.canContribute) submit.mutate();
        }}
      />
      <div className="flex justify-between text-xs text-muted">
        <span>Engine codes like [DEF] or [END] stay as they are in the original.</span>
        <span className={clsx(raw.length > settings.maxLength && 'text-bad')}>
          {raw.length}/{settings.maxLength}
        </span>
      </div>

      <GameBox raw={raw} settings={settings} table={catalog.table} font={gameFont(catalog.index.game, language.locale, s.type)} />

      {issues.length > 0 && (
        <ul className="space-y-1" aria-live="polite">
          {issues.map((i, n) => (
            <li key={`${i.id}-${n}`} className={clsx('flex items-start gap-1.5 text-sm', i.severity === 'error' ? 'text-bad' : 'text-warn')}>
              {i.severity === 'error' ? <XCircle className="mt-0.5 size-4 shrink-0" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0" />}
              <span>
                {i.message}
                {i.detail && i.id !== 'backtick' && i.id !== 'tilde' ? <code className="ml-1 rounded bg-surface-2 px-1">{i.detail}</code> : null}
              </span>
            </li>
          ))}
        </ul>
      )}
      {issues.length === 0 && dirty && (
        <p className="flex items-center gap-1.5 text-sm text-good">
          <CheckCircle2 className="size-4" /> Looks good.
        </p>
      )}
      {resets && (
        <p className="flex items-start gap-1.5 rounded-lg bg-warn-soft px-3 py-2 text-xs text-warn">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" /> This changes the text a lot, so the existing votes on your variant will be reset.
        </p>
      )}

      <GlossaryHits original={s.us} text={raw} />

      {showNote ? (
        <Textarea value={note} rows={2} maxLength={300} placeholder="Note for voters (why this wording?)" aria-label="Note for voters" onChange={(e) => setNote(e.target.value)} />
      ) : (
        <button type="button" className="flex items-center gap-1 text-xs text-brand hover:underline" onClick={() => setShowNote(true)}>
          <FilePlus2 className="size-3.5" /> Add a note for voters
        </button>
      )}

      <div className="flex gap-2">
        <Button variant="primary" className="flex-1" loading={submit.isPending} disabled={blocked || !dirty || !perms.canContribute} onClick={() => submit.mutate()}>
          {mine ? 'Save changes' : 'Submit variant'}
        </Button>
        {onDone && (
          <Button variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        )}
      </div>
    </div>
  );
}
