import { AnimatePresence, motion } from 'framer-motion';
import { Files } from 'lucide-react';
import { useState } from 'react';
import type { DocumentMeta } from '../../shared/types';

const MAX_EXTRA = 4;

interface Props {
  documents: DocumentMeta[];
  /** The conversation's own document, always included. */
  primaryId: string;
  selected: string[];
  disabled: boolean;
  onChange: (ids: string[]) => void;
}

export function DocumentPicker({ documents, primaryId, selected, disabled, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const count = selected.length + 1;
  return (
    <div className="relative shrink-0 border-b border-line px-4 py-1.5" onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}>
      <button type="button" aria-expanded={open} disabled={disabled} onClick={() => setOpen((o) => !o)}
        className={`press flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium hover:bg-wash ${count > 1 ? 'bg-tint text-accent' : 'text-muted'}`}>
        <Files size={13} />
        {count > 1 ? `Asking ${count} documents` : 'Add documents to compare'}
      </button>
      <AnimatePresence>
        {open && (
          <motion.ul aria-label="Documents to ask" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}
            className="absolute top-full left-3 z-20 max-h-64 w-72 max-w-[calc(100%-1.5rem)] overflow-y-auto rounded-xl border border-line bg-paper p-1.5 shadow-lift">
            {documents.map((d) => {
              const checked = d.id === primaryId || selected.includes(d.id);
              return (
                <li key={d.id}>
                  <label className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] hover:bg-wash">
                    <input type="checkbox" className="accent-accent" checked={checked}
                      disabled={disabled || d.id === primaryId || (!checked && selected.length >= MAX_EXTRA)}
                      onChange={() => onChange(checked ? selected.filter((id) => id !== d.id) : [...selected, d.id])} />
                    <span className="truncate">{d.name}</span>
                  </label>
                </li>
              );
            })}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
}
