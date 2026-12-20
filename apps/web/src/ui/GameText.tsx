import clsx from 'clsx';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Fragment, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { boxFor, categoryOf, lineWidth, paginate, parse, settingsFor, type CodeCategory, type CodeTable, type GameSettings, type Token } from '@gaia-translate/shared';
import type { GameFont } from '@/fonts/index.ts';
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

/** Console windows: [PAL:4] is the normal gray, [PAL:8] the blue used for values. */
const consolePalette: Record<string, string> = {
  '8': 'text-[rgb(49,99,173)]',
};

/** Font size of `.gt-box` in index.css. The preview shrinks below it only when its column is too narrow. */
const BOX_FONT = 16;
const MIN_BOX_FONT = 8;

/**
 * Shrinks the text box's font so the whole cell grid fits the frame's width instead of being cut off in narrow columns.
 * The grid is sized in `ch`, so its width follows the font size; the box's padding and border stay fixed.
 */
function useFitFont(cols: number) {
  const frame = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(BOX_FONT);
  useLayoutEffect(() => {
    const f = frame.current;
    const b = box.current;
    const g = grid.current;
    if (!f || !b || !g) return;
    const px = (v: string) => parseFloat(v) || 0;
    const fit = () => {
      const fs = getComputedStyle(f);
      const bs = getComputedStyle(b);
      const avail = f.clientWidth - px(fs.paddingLeft) - px(fs.paddingRight);
      const chrome = px(bs.paddingLeft) + px(bs.paddingRight) + px(bs.borderLeftWidth) + px(bs.borderRightWidth);
      const current = px(bs.fontSize) || BOX_FONT;
      const width = g.offsetWidth;
      if (width <= 0) return;
      const next = Math.max(MIN_BOX_FONT, Math.min(BOX_FONT, Math.floor(((avail - chrome) * current) / width)));
      setSize((prev) => (prev === next ? prev : next));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(f);
    return () => observer.disconnect();
  }, [cols]);
  return { frame, box, grid, style: size === BOX_FONT ? undefined : { fontSize: `${size}px` } };
}

/**
 * Cell-grid preview of the text in the game's window, with paging, drawn with `font` (which also says whether this is
 * a dialogue or a console string). Lines that do not fit are flagged. A box cell is 8 px (half an em).
 */
export function GameBox({ raw, settings: gameSettings, table, font, speaker }: { raw: string; settings: GameSettings; table: CodeTable; font: GameFont; speaker?: string }) {
  const settings = useMemo(() => settingsFor(gameSettings, font.type), [gameSettings, font.type]);
  const isConsole = font.type === 'console';
  const colors = isConsole ? consolePalette : palette;
  const tokens = useMemo(() => parse(raw), [raw]);
  const pages = useMemo(() => paginate(tokens, table), [tokens, table]);
  const box = useMemo(() => boxFor(tokens, settings, table, font.type), [tokens, settings, table, font.type]);
  const [page, setPage] = useState(0);
  const current = Math.min(page, pages.length - 1);
  const lines = pages[current]?.lines ?? [];
  const overflowRows = lines.length > box.rows;
  const fitted = useFitFont(box.cols);

  // Palette state carries across lines and pages.
  const renderLine = (line: Token[], startPal: string) => {
    let pal = startPal;
    const out = line.map((t, i) => {
      if (t.t === 'text') return <span key={i} className={colors[pal] ?? (isConsole ? undefined : 'text-white')}>{t.v}</span>;
      const cat = categoryOf(t, table);
      if (t.name === 'PAL') {
        pal = t.arg ?? '0';
        return null;
      }
      if (cat === 'var') return <span key={i} className={isConsole ? 'opacity-60' : 'text-white/60'}>{'▒'.repeat(settings.varWidth[t.name] ?? 4)}</span>;
      return null;
    });
    return { out, pal };
  };

  let pal = isConsole ? '4' : '0';
  // Palette at the start of the shown page: replay previous pages.
  for (let p = 0; p < current; p++) for (const l of pages[p]!.lines) pal = renderLine(l, pal).pal;

  return (
    <div className="space-y-2">
      <div ref={fitted.frame} className="rounded-xl bg-slate-950 p-3 ring-1 ring-black/20">
        <div
          ref={fitted.box}
          style={fitted.style}
          className={clsx(
            'gt-box inline-block max-w-full overflow-x-auto rounded-md border-2 px-3 py-2 shadow-inner',
            font.className,
            isConsole ? clsx(font.consoleClass, 'border-[var(--gt-console-fg)] bg-[var(--gt-console-bg)] text-[var(--gt-console-fg)]') : 'border-slate-600 bg-slate-900 text-white',
          )}
          aria-label={isConsole ? 'Preview of the game menu window' : 'Preview of the game text box'}
        >
          {speaker && <div className={clsx('mb-1 font-sans text-[11px]', isConsole ? 'opacity-70' : 'text-slate-400')}>{speaker}</div>}
          <div ref={fitted.grid} style={{ width: `${box.cols / 2}em`, minHeight: `${box.rows}em` }}>
            {lines.length === 0 && <div className={isConsole ? 'opacity-60' : 'text-slate-500'}>(empty)</div>}
            {lines.map((line, i) => {
              const w = lineWidth(line, table, settings.varWidth) * font.cellsPerChar;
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
