import { TextLayer, type PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { memo, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import type { Citation } from '../../shared/types';
import { findAll, findPassage, indexItems, itemRanges, type PageIndex, type Span } from '../lib/match';
import { scrollBehavior } from '../lib/ui';

export interface PageSize {
  width: number;
  height: number;
}

interface Props {
  pdf: PDFDocumentProxy;
  number: number;
  size: PageSize;
  scale: number;
  root: RefObject<HTMLDivElement | null>;
  query: string;
  /** Which match on this page is the current search result, or -1. */
  activeMatch: number;
  /** Set only on pages the selected citation covers. */
  citation: Citation | null;
  citationKey: number;
}

interface Mark {
  left: number;
  top: number;
  width: number;
  height: number;
  kind: 'cite' | 'search' | 'search-active';
  /** Which request produced the mark, so a stale one never steals the scroll. */
  request: string;
}

interface Text {
  divs: HTMLElement[];
  index: PageIndex;
}

export const PdfPage = memo(function PdfPage(props: Props) {
  const { pdf, number, size, scale, root, query, activeMatch, citation, citationKey } = props;
  const pageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [painted, setPainted] = useState(false);
  const [text, setText] = useState<Text | null>(null);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [failed, setFailed] = useState(false);
  const scrolledFor = useRef('');

  useEffect(() => {
    const observer = new IntersectionObserver((entries) => setVisible(entries.at(-1)!.isIntersecting), {
      root: root.current,
      rootMargin: '900px 0px',
    });
    observer.observe(pageRef.current!);
    return () => observer.disconnect();
  }, [root]);

  useEffect(() => {
    if (!visible) {
      // Release far-off pages so long documents stay light.
      setPainted(false);
      setText(null);
      textRef.current!.replaceChildren();
      canvasRef.current!.width = 0;
      return;
    }
    let cancelled = false;
    let task: { cancel(): void } | undefined;
    let layer: TextLayer | undefined;
    const container = textRef.current!;
    setText(null);

    (async () => {
      const page = await pdf.getPage(number);
      if (cancelled) return;
      const viewport = page.getViewport({ scale });
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      // Draw offscreen and swap, so zooming does not flash a blank page.
      const buffer = document.createElement('canvas');
      buffer.width = Math.floor(viewport.width * ratio);
      buffer.height = Math.floor(viewport.height * ratio);
      const render = page.render({ canvas: buffer, viewport, transform: [ratio, 0, 0, ratio, 0, 0] });
      task = render;
      await render.promise;
      if (cancelled) return;
      const canvas = canvasRef.current!;
      canvas.width = buffer.width;
      canvas.height = buffer.height;
      canvas.getContext('2d')!.drawImage(buffer, 0, 0);
      setPainted(true);

      const content = await page.getTextContent();
      if (cancelled) return;
      container.replaceChildren();
      layer = new TextLayer({ textContentSource: content, container, viewport });
      await layer.render();
      if (!cancelled) setText({ divs: layer.textDivs, index: indexItems(layer.textContentItemsStr) });
    })().catch((error: Error) => {
      if (!cancelled && error.name !== 'RenderingCancelledException') {
        console.error(error);
        setFailed(true);
      }
    });

    return () => {
      cancelled = true;
      task?.cancel();
      layer?.cancel();
    };
  }, [visible, pdf, number, scale]);

  useLayoutEffect(() => {
    if (!text) return setMarks([]);
    const origin = pageRef.current!.getBoundingClientRect();
    const searchRequest = `search:${query}:${activeMatch}`;
    const rects = (span: Span, kind: Mark['kind']) =>
      itemRanges(text.index, span).flatMap(({ item, from, to }) => {
        const node = text.divs[item]?.firstChild;
        if (!node) return [];
        const range = document.createRange();
        range.setStart(node, from);
        range.setEnd(node, Math.min(to, node.textContent!.length));
        return Array.from(range.getClientRects(), (r) => ({
          left: r.left - origin.left, top: r.top - origin.top, width: r.width, height: r.height, kind,
          request: kind === 'cite' ? `cite:${citationKey}` : searchRequest,
        }));
      });
    setMarks([
      ...findAll(text.index.text, query).flatMap((s, i) => rects(s, i === activeMatch ? 'search-active' : 'search')),
      ...(!citation
        ? []
        : citation.boxes
          ? // OCR pages have no text layer; the server sends the areas instead.
            (number === citation.startPage ? citation.boxes : []).map((b) => ({
              left: b.x * size.width * scale,
              top: b.y * size.height * scale,
              width: b.width * size.width * scale,
              height: b.height * size.height * scale,
              kind: 'cite' as const,
              request: `cite:${citationKey}`,
            }))
          : findPassage(text.index.text, citation.citedText).flatMap((s) => rects(s, 'cite'))),
    ]);
  }, [text, query, activeMatch, citation, citationKey, number, size, scale]);

  // Bring the current search hit or cited passage into view, once per request.
  useEffect(() => {
    const key = activeMatch >= 0 ? `search:${query}:${activeMatch}` : `cite:${citationKey}`;
    const target = marks.find((m) => m.request === key && m.kind !== 'search');
    const scroller = root.current;
    if (!target || !scroller || scrolledFor.current === key) return;
    scrolledFor.current = key;
    const offset = pageRef.current!.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    scroller.scrollTo({ top: scroller.scrollTop + offset + target.top - scroller.clientHeight / 3, behavior: scrollBehavior() });
  }, [marks, activeMatch, citationKey, query, root]);

  const style = {
    width: size.width * scale,
    height: size.height * scale,
    '--total-scale-factor': scale,
    '--scale-round-x': '1px',
    '--scale-round-y': '1px',
  } as CSSProperties;

  return (
    <div ref={pageRef} data-page={number} style={style} aria-label={`Page ${number}`}
      className="relative mx-auto mb-4 bg-white shadow-soft ring-1 ring-line">
      {!painted && !failed && (
        <div className="absolute inset-0 space-y-3 p-[8%]" aria-hidden>
          {[60, 100, 95, 100, 80, 100, 70].map((w, i) => <div key={i} className="skeleton h-[2.2%]" style={{ width: `${w}%` }} />)}
        </div>
      )}
      {failed && <p className="absolute inset-0 p-6 text-sm text-muted">This page could not be rendered.</p>}
      <canvas ref={canvasRef} className="block size-full" />
      {citation && <span key={citationKey} className="page-flash pointer-events-none absolute inset-0" />}
      {marks.map((m, i) => (
        <span key={`${m.kind === 'cite' ? citationKey : 's'}-${i}`} className={`mark mark-${m.kind}`}
          style={{ left: m.left, top: m.top, width: m.width, height: m.height }} />
      ))}
      <div ref={textRef} className="textLayer" />
    </div>
  );
});
