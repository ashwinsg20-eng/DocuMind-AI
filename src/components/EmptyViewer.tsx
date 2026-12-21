import { motion } from 'framer-motion';
import { ChevronLeft, ChevronRight, FileUp, MoveHorizontal, Search, Upload, ZoomIn, ZoomOut } from 'lucide-react';
import { IconButton } from './common';

/** The viewer as it looks before a PDF is open: same frame, controls disabled, upload in the page. */
export function EmptyViewer({ loading, onUpload }: { loading: boolean; onUpload: () => void }) {
  return (
    <div className="flex h-full min-w-0 flex-col bg-canvas">
      <div className="min-h-0 flex-1 overflow-hidden px-3 py-4">
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
          className="relative mx-auto aspect-[1/1.3] max-h-full w-full max-w-2xl bg-white shadow-soft ring-1 ring-line">
          <div className="h-full space-y-[2.2%] p-[9%]" aria-hidden>
            <div className="skeleton h-[3.5%] w-1/2" />
            {[100, 94, 100, 88, 100, 96, 72, 100, 91, 100, 64].map((w, i) => (
              <div key={i} className="skeleton h-[1.8%]" style={{ width: `${w}%`, animationPlayState: loading ? 'running' : 'paused' }} />
            ))}
          </div>
          {!loading && (
            <div className="absolute inset-0 flex items-center justify-center bg-paper/70 p-6 backdrop-blur-[1px]">
              <button type="button" onClick={onUpload}
                className="press flex w-full max-w-sm flex-col items-center rounded-3xl border border-dashed border-tint-line bg-paper px-6 py-9 text-center shadow-soft hover:bg-tint/50">
                <span className="mb-3 flex size-12 items-center justify-center rounded-2xl bg-tint text-accent"><FileUp size={24} /></span>
                <span className="text-base font-semibold tracking-tight">Add a document</span>
                <span className="mt-1 max-w-xs text-[13px] leading-5 text-muted">
                  Drop a PDF here or browse, then ask questions and jump to the passages behind each answer.
                </span>
                <span className="mt-4 flex items-center gap-2 rounded-xl bg-accent px-4 py-2 text-sm font-medium text-white">
                  <Upload size={15} /> Choose PDF
                </span>
                <span className="mt-2 text-[11px] text-muted">PDF with selectable text, up to 22 MB</span>
              </button>
            </div>
          )}
        </motion.div>
      </div>

      <div className="flex min-h-12 shrink-0 items-center justify-center gap-4 border-t border-line bg-paper px-3 py-1.5">
        <div className="flex items-center gap-0.5">
          <IconButton label="Zoom out" disabled><ZoomOut size={16} /></IconButton>
          <IconButton label="Zoom in" disabled><ZoomIn size={16} /></IconButton>
          <IconButton label="Fit width" disabled><MoveHorizontal size={16} /></IconButton>
          <IconButton label="Search in document" disabled><Search size={16} /></IconButton>
        </div>
        <div className="flex items-center gap-0.5 text-xs text-muted">
          <IconButton label="Previous page" disabled><ChevronLeft size={16} /></IconButton>
          <span className="px-1 font-medium tabular-nums">Page – of –</span>
          <IconButton label="Next page" disabled><ChevronRight size={16} /></IconButton>
        </div>
      </div>
    </div>
  );
}
