import { AnimatePresence, motion } from 'framer-motion';
import {
  ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Lightbulb, ListCollapse, MessageSquarePlus, MoveHorizontal, Search, Sparkles, X, ZoomIn, ZoomOut,
} from 'lucide-react';
import { authHeaders } from '../lib/supabase';
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Citation, DocumentMeta } from '../../shared/types';
import { findAll, indexItems } from '../lib/match';
import { scrollBehavior } from '../lib/ui';
import { IconButton } from './common';
import { PdfPage, type PageSize } from './PdfPage';

GlobalWorkerOptions.workerSrc = workerUrl;

export type SelectionAction = 'explain' | 'summarize' | 'rewrite' | 'ask';

export interface Highlight {
  citation: Citation;
  key: number;
}

interface Props {
  doc: DocumentMeta;
  highlight: Highlight | null;
  initialPage: number;
  onPage: (page: number) => void;
  onSelection: (action: SelectionAction, text: string) => void;
}

const ZOOM_STEPS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];

export function PdfViewer({ doc, highlight, initialPage, onPage, onSelection }: Props) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [sizes, setSizes] = useState<PageSize[]>([]);
  const [error, setError] = useState('');
  const [zoom, setZoom] = useState<number | 'fit'>('fit');
  const [width, setWidth] = useState(0);
  const [page, setPage] = useState(1);
  /** What the reader is typing; null means the box follows the scroll position. */
  const [draft, setDraft] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [pageTexts, setPageTexts] = useState<string[] | null>(null);
  const [match, setMatch] = useState(0);
  const [selection, setSelection] = useState<{ text: string; x: number; y: number } | null>(null);

  const wrapRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const position = useRef(0);
  const restored = useRef(false);
  const startPage = useRef(initialPage);

  useEffect(() => {
    let cancelled = false;
    let task: ReturnType<typeof getDocument> | undefined;
    authHeaders()
      .then((httpHeaders) => {
        if (cancelled) return;
        task = getDocument({
          url: `/api/documents/${doc.id}/file`,
          httpHeaders,
          cMapUrl: '/pdfjs/cmaps/',
          cMapPacked: true,
          standardFontDataUrl: '/pdfjs/standard_fonts/',
          wasmUrl: '/pdfjs/wasm/',
        });
        return task.promise;
      })
      .then(async (loaded) => {
        if (!loaded) return;
        const all = await Promise.all(
          Array.from({ length: loaded.numPages }, async (_, i) => {
            const { width, height } = (await loaded.getPage(i + 1)).getViewport({ scale: 1 });
            return { width, height };
          }),
        );
        if (cancelled) return;
        setSizes(all);
        setPdf(loaded);
      })
      .catch((e: Error) => {
        if (!cancelled) setError(e.name === 'PasswordException' ? 'This PDF is password protected.' : 'This PDF could not be opened.');
      });
    return () => {
      cancelled = true;
      void task?.destroy();
    };
  }, [doc.id]);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      // A hidden panel reports zero width; keep the last real one.
      if (entry.contentRect.width > 0) setWidth(entry.contentRect.width);
    });
    observer.observe(scrollRef.current!);
    return () => observer.disconnect();
  }, []);

  const widest = useMemo(() => Math.max(...sizes.map((s) => s.width), 1), [sizes]);
  const scale = zoom === 'fit' ? Math.min(Math.max((width - 8) / widest, 0.2), 2) : zoom;
  const ready = Boolean(pdf && width);

  const goTo = useCallback((target: number) => {
    const scroller = scrollRef.current;
    const element = scroller?.querySelector<HTMLElement>(`[data-page="${target}"]`);
    if (!scroller || !element) return;
    const top = scroller.scrollTop + element.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 12;
    const far = Math.abs(top - scroller.scrollTop) > scroller.clientHeight * 4;
    scroller.scrollTo({ top, behavior: far ? 'auto' : scrollBehavior() });
  }, []);

  // Keep the reading position when the zoom level or panel width changes.
  useLayoutEffect(() => {
    const scroller = scrollRef.current!;
    if (!ready) return;
    if (!restored.current) {
      restored.current = true;
      if (startPage.current > 1) goTo(startPage.current);
    } else scroller.scrollTop = position.current * scroller.scrollHeight;
  }, [scale, ready, goTo]);

  const onScroll = () => {
    const scroller = scrollRef.current!;
    position.current = scroller.scrollTop / scroller.scrollHeight;
    const line = scroller.getBoundingClientRect().top + scroller.clientHeight / 3;
    let current = 1;
    for (const el of scroller.querySelectorAll<HTMLElement>('[data-page]')) {
      if (el.getBoundingClientRect().top > line) break;
      current = Number(el.dataset.page);
    }
    if (current !== page) {
      setPage(current);
      onPage(current);
    }
    setSelection(null);
  };

  useEffect(() => {
    if (highlight && ready) goTo(highlight.citation.startPage);
  }, [highlight, ready, goTo]);

  // Text of every page, extracted the first time search is used.
  useEffect(() => {
    if (!searchOpen || !pdf || pageTexts) return;
    let cancelled = false;
    void Promise.all(
      Array.from({ length: pdf.numPages }, async (_, i) => {
        const content = await (await pdf.getPage(i + 1)).getTextContent();
        return indexItems(content.items.map((item) => ('str' in item ? item.str : ''))).text;
      }),
    ).then((texts) => !cancelled && setPageTexts(texts));
    return () => {
      cancelled = true;
    };
  }, [searchOpen, pdf, pageTexts]);

  const matches = useMemo(() => {
    if (!searchOpen || !pageTexts) return [];
    return pageTexts.flatMap((text, i) => findAll(text, query).map((_, n) => ({ page: i + 1, n })));
  }, [searchOpen, pageTexts, query]);
  const current = matches.length ? matches[match % matches.length] : undefined;

  useEffect(() => setMatch(0), [query]);
  useEffect(() => {
    // The page scrolls itself to the exact hit; this only brings a far page into range.
    if (current && !scrollRef.current?.querySelector(`[data-page="${current.page}"] .mark-search-active`)) goTo(current.page);
  }, [current?.page, current?.n, goTo]);

  const openSearch = () => {
    setSearchOpen(true);
    requestAnimationFrame(() => searchRef.current?.select());
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && wrapRef.current?.offsetParent) {
        e.preventDefault();
        openSearch();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Offer actions on text selected inside the pages.
  useEffect(() => {
    let timer = 0;
    let pressing = false;
    const read = () => {
      const sel = window.getSelection();
      const scroller = scrollRef.current;
      const text = sel?.toString().trim() ?? '';
      if (!sel?.rangeCount || !scroller || text.length < 2 || !scroller.contains(sel.anchorNode) || !scroller.contains(sel.focusNode)) {
        return setSelection(null);
      }
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      const wrap = wrapRef.current!.getBoundingClientRect();
      const half = 160;
      const x = Math.min(Math.max(rect.left + rect.width / 2 - wrap.left, half), Math.max(wrap.width - half, half));
      const above = rect.top - wrap.top - 48;
      const y = Math.min(above > 56 ? above : rect.bottom - wrap.top + 10, wrap.height - 48);
      setSelection({ text: text.slice(0, 8000), x, y });
    };
    const schedule = () => {
      window.clearTimeout(timer);
      if (!pressing) timer = window.setTimeout(read, 180);
    };
    const down = (e: PointerEvent) => {
      if (!(e.target as Element).closest('[data-selection-bar]')) pressing = e.pointerType === 'mouse';
    };
    const up = () => {
      pressing = false;
      schedule();
    };
    document.addEventListener('selectionchange', schedule);
    document.addEventListener('pointerdown', down);
    document.addEventListener('pointerup', up);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('selectionchange', schedule);
      document.removeEventListener('pointerdown', down);
      document.removeEventListener('pointerup', up);
    };
  }, []);

  const act = (action: SelectionAction) => {
    onSelection(action, selection!.text);
    window.getSelection()?.removeAllRanges();
    setSelection(null);
  };

  const step = (direction: 1 | -1) => {
    const next = direction > 0 ? ZOOM_STEPS.find((z) => z > scale + 0.005) : [...ZOOM_STEPS].reverse().find((z) => z < scale - 0.005);
    if (next) setZoom(next);
  };

  const jump = () => {
    if (draft === null) return;
    const target = Math.min(Math.max(Number(draft) || page, 1), sizes.length || 1);
    setDraft(null);
    goTo(target);
  };

  return (
    <div ref={wrapRef} className="relative flex h-full min-w-0 flex-col bg-canvas">
      <AnimatePresence initial={false}>
        {searchOpen && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
            className="shrink-0 overflow-hidden border-b border-line bg-paper">
            <div className="flex items-center gap-1 px-3 py-2">
              <input ref={searchRef} autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find in document"
                aria-label="Find in document"
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setSearchOpen(false);
                  if (e.key === 'Enter' && matches.length) setMatch((m) => (m + (e.shiftKey ? matches.length - 1 : 1)) % matches.length);
                }}
                className="h-8 min-w-0 flex-1 rounded-lg bg-wash px-3 text-[13px] outline-none focus:ring-2 focus:ring-accent/40" />
              <span className="min-w-16 text-center text-xs text-muted tabular-nums" role="status">
                {!query.trim() ? '' : !pageTexts ? 'Reading…' : matches.length ? `${(match % matches.length) + 1} of ${matches.length}` : 'No results'}
              </span>
              <IconButton label="Previous result" disabled={!matches.length} onClick={() => setMatch((m) => (m + matches.length - 1) % matches.length)}>
                <ChevronUp size={16} />
              </IconButton>
              <IconButton label="Next result" disabled={!matches.length} onClick={() => setMatch((m) => (m + 1) % matches.length)}>
                <ChevronDown size={16} />
              </IconButton>
              <IconButton label="Close search" onClick={() => setSearchOpen(false)}><X size={16} /></IconButton>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div ref={scrollRef} onScroll={onScroll} tabIndex={0} aria-label="Document pages"
        className="min-h-0 flex-1 overflow-auto px-3 py-3 [scrollbar-gutter:stable]">
        {error ? (
          <p role="alert" className="mx-auto mt-16 max-w-xs text-center text-sm text-muted">{error}</p>
        ) : !ready ? (
          <div className="mx-auto max-w-xl space-y-3 pt-4" aria-label="Loading document">
            <div className="skeleton h-8 w-2/3" />
            {[100, 96, 100, 88, 100, 93, 70, 100, 97, 60].map((w, i) => <div key={i} className="skeleton h-4" style={{ width: `${w}%` }} />)}
          </div>
        ) : (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="w-max min-w-full">
            {sizes.map((size, i) => {
              const number = i + 1;
              const cited = highlight && number >= highlight.citation.startPage && number <= highlight.citation.endPage;
              return (
                <PdfPage key={number} pdf={pdf!} number={number} size={size} scale={scale} root={scrollRef}
                  query={searchOpen ? query : ''} activeMatch={current?.page === number ? current.n : -1}
                  citation={cited ? highlight.citation : null} citationKey={highlight?.key ?? 0} />
              );
            })}
          </motion.div>
        )}
      </div>

      <div className="flex min-h-12 shrink-0 flex-wrap items-center justify-center gap-x-4 gap-y-1 border-t border-line bg-paper px-3 py-1.5">
        <div className="flex items-center gap-0.5">
          <IconButton label="Zoom out" disabled={scale <= ZOOM_STEPS[0]} onClick={() => step(-1)}><ZoomOut size={16} /></IconButton>
          <span className="w-10 text-center text-xs text-muted tabular-nums">{ready ? `${Math.round(scale * 100)}%` : '–'}</span>
          <IconButton label="Zoom in" disabled={scale >= ZOOM_STEPS.at(-1)!} onClick={() => step(1)}><ZoomIn size={16} /></IconButton>
          <IconButton label="Fit width" active={zoom === 'fit'} onClick={() => setZoom('fit')}><MoveHorizontal size={16} /></IconButton>
          <IconButton label="Search in document" active={searchOpen} onClick={() => (searchOpen ? setSearchOpen(false) : openSearch())}>
            <Search size={16} />
          </IconButton>
        </div>
        <div className="flex items-center gap-0.5 text-xs text-muted">
          <IconButton label="Previous page" disabled={page <= 1} onClick={() => goTo(page - 1)}><ChevronLeft size={16} /></IconButton>
          <span className="font-medium">Page</span>
          <input value={draft ?? String(page)} onChange={(e) => setDraft(e.target.value.replace(/\D/g, ''))} onBlur={jump}
            onKeyDown={(e) => e.key === 'Enter' && jump()} aria-label="Page number" inputMode="numeric"
            className="mx-1 h-7 w-10 rounded-md border border-line text-center text-xs text-ink tabular-nums" />
          <span className="font-medium tabular-nums">of {sizes.length || '–'}</span>
          <IconButton label="Next page" disabled={page >= sizes.length} onClick={() => goTo(page + 1)}><ChevronRight size={16} /></IconButton>
        </div>
      </div>

      <AnimatePresence>
        {selection && (
          <motion.div data-selection-bar role="toolbar" aria-label="Selected text actions"
            initial={{ opacity: 0, y: 4, x: '-50%' }} animate={{ opacity: 1, y: 0, x: '-50%' }} exit={{ opacity: 0, x: '-50%' }}
            onPointerDown={(e) => e.preventDefault()}
            style={{ left: selection.x, top: selection.y }}
            className="absolute z-20 flex gap-0.5 rounded-xl border border-line bg-paper p-1 whitespace-nowrap shadow-lift">
            {([
              ['explain', 'Explain', Lightbulb],
              ['summarize', 'Summarize', ListCollapse],
              ['rewrite', 'Rewrite', Sparkles],
              ['ask', 'Ask', MessageSquarePlus],
            ] as const).map(([action, label, Icon]) => (
              <button key={action} type="button" onClick={() => act(action)}
                className="press flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium hover:bg-tint">
                <Icon size={13} className="text-accent" /> {label}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
