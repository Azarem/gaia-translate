import clsx from 'clsx';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Fragment, useMemo, useState } from 'react';
import { categoryOf, headerOf, lineWidth, paginate, parse, type BoxGeometry, type CodeCategory, type CodeTable, type GameSettings, type Token } from '@gaia-translate/shared';
import { IconButton } from './primitives.tsx';

const chipTone: Record<CodeCategory, string> = {
  header: 'bg-brand-soft text-brand',
  end: 'bg-surface-2 text-muted',
  line: 'bg-transparent text-muted/70',
  page: 'bg-good-soft text-good',
  style: 'bg-warn-soft text-warn',
  timing: 'bg-surface-2 text-muted',
  var: 'bg-bad-soft text-bad',
  struct: 'bg-surface-2 text-muted',
};

/** Raw game text with control codes shown as small chips. Line breaks render as a visible mark plus a real break. */
export function RawText({ raw, table, className }: { raw: string; table: CodeTable; className?: string }) {
  const tokens = useMemo(() => parse(raw), [raw]);
  return (
    <span className={clsx('whitespace-pre-wrap break-words text-sm leading-relaxed', className)}>
      {tokens.map((t, i) => {
        if (t.t === 'text') return <Fragment key={i}>{t.v}</Fragment>;
        const cat = categoryOf(t, table);
        if (cat === 'line')
          return (
            <Fragment key={i}>
              <span className="mx-0.5 select-none text-muted/60" title="[N] new line" aria-label="new line">
                ↵
              </span>
              <wbr />
            </Fragment>
          );
        const desc = table.get(t.name)?.description;
        return (
          <span
            key={i}
            title={desc ? `[${t.body}] ${desc}` : `[${t.body}]`}
            className={clsx('mx-px inline-block rounded px-1 align-baseline font-mono text-[0.7rem] leading-5', chipTone[cat])}
          >
            {t.body}
          </span>
        );
      })}
    </span>
  );
}

const palette: Record<string, string> = {
  '0': 'text-white',
  '1': 'text-sky-300',
  '2': 'text-yellow-300',
  '3': 'text-pink-300',
  '4': 'text-emerald-300',
};

function boxFor(tokens: readonly Token[], settings: GameSettings, table: CodeTable): BoxGeometry {
  for (const h of headerOf(tokens, table)) {
    const geo = settings.box.byHeader?.[h.split(':')[0]!];
    if (geo) return geo;
  }
  return settings.box.default;
}

/** Cell-grid preview of the text in the game's dialogue box, with paging. Lines that do not fit are flagged. */
export function GameBox({ raw, settings, table, speaker }: { raw: string; settings: GameSettings; table: CodeTable; speaker?: string }) {
  const tokens = useMemo(() => parse(raw), [raw]);
  const pages = useMemo(() => paginate(tokens, table), [tokens, table]);
  const box = useMemo(() => boxFor(tokens, settings, table), [tokens, settings, table]);
  const [page, setPage] = useState(0);
  const current = Math.min(page, pages.length - 1);
  const lines = pages[current]?.lines ?? [];
  const overflowRows = lines.length > box.rows;

  // Palette state carries across lines and pages.
  const renderLine = (line: Token[], startPal: string) => {
    let pal = startPal;
    const out = line.map((t, i) => {
      if (t.t === 'text') return <span key={i} className={palette[pal] ?? 'text-white'}>{t.v}</span>;
      const cat = categoryOf(t, table);
      if (t.name === 'PAL') {
        pal = t.arg ?? '0';
        return null;
      }
      if (cat === 'var') return <span key={i} className="text-white/60">{'▒'.repeat(settings.varWidth[t.name] ?? 4)}</span>;
      return null;
    });
    return { out, pal };
  };

  let pal = '0';
  // Palette at the start of the shown page: replay previous pages.
  for (let p = 0; p < current; p++) for (const l of pages[p]!.lines) pal = renderLine(l, pal).pal;

  return (
    <div className="space-y-2">
      <div className="rounded-xl bg-slate-950 p-3 ring-1 ring-black/20">
        <div className="gt-box inline-block max-w-full overflow-x-auto rounded-md border-2 border-slate-600 bg-slate-900 px-3 py-2 text-white shadow-inner" aria-label="Preview of the game text box">
          {speaker && <div className="mb-1 font-sans text-[11px] text-slate-400">{speaker}</div>}
          <div style={{ width: `${box.cols}ch`, minHeight: `${box.rows}em` }}>
            {lines.length === 0 && <div className="text-slate-500">(empty)</div>}
            {lines.map((line, i) => {
              const w = lineWidth(line, table, settings.varWidth);
              const rendered = renderLine(line, pal);
              pal = rendered.pal;
              return (
                <div key={i} className={clsx('whitespace-pre', w > box.cols && 'rounded-sm bg-red-500/25 underline decoration-red-400 decoration-wavy', i >= box.rows && 'bg-red-500/25')}>
                  {rendered.out}
                  {w === 0 && '\u00a0'}
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {(pages.length > 1 || overflowRows) && (
        <div className="flex items-center justify-end gap-2 text-xs text-muted">
          {overflowRows && <span className="font-medium text-bad">too many lines on this page</span>}
          {pages.length > 1 && <span className="flex items-center gap-1">
            <IconButton label="Previous page" className="size-7" disabled={current === 0} onClick={() => setPage(current - 1)}>
              <ChevronLeft className="size-4" />
            </IconButton>
            Page {current + 1} / {pages.length}
            <IconButton label="Next page" className="size-7" disabled={current >= pages.length - 1} onClick={() => setPage(current + 1)}>
              <ChevronRight className="size-4" />
            </IconButton>
          </span>}
        </div>
      )}
    </div>
  );
}
