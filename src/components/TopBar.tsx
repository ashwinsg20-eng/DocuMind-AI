import { Cpu, Download, Star, Trash2 } from 'lucide-react';
import type { DocumentMeta, Health } from '../../shared/types';
import { downloadDocument } from '../lib/api';
import { formatSize } from '../lib/ui';
import { IconButton } from './common';

interface Props {
  doc: DocumentMeta | null;
  health: Health | null;
  onFavorite: () => void;
  onDelete: () => void;
}

export function TopBar({ doc, health, onFavorite, onDelete }: Props) {
  const status = !health ? 'bg-line' : health.ready ? 'bg-emerald-500' : 'bg-amber-500';
  const detail = doc
    ? [doc.pages ? `${doc.pages} ${doc.pages === 1 ? 'page' : 'pages'}` : null, formatSize(doc.size)].filter(Boolean).join(' · ')
    : 'Upload a PDF to start';

  return (
    <header className="flex min-h-14 shrink-0 items-center gap-3 border-b border-line bg-paper px-4">
      <img src="/favicon.svg" alt="" className="hidden size-9 shrink-0 sm:block" />
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-sm font-semibold" title={doc?.name}>{doc?.name ?? 'No document open'}</h1>
        <p className="truncate text-[11px] text-muted">{detail}</p>
      </div>

      {/* The model is whatever the local Ollama server answers with. */}
      <div role="status" title={health?.ready ? 'Running locally' : (health?.error ?? 'Checking the AI model')}
        className="flex h-8 max-w-40 items-center gap-2 rounded-full border border-line bg-canvas px-3 text-xs font-medium sm:max-w-56">
        <span className={`size-2 shrink-0 rounded-full ${status}`} />
        <Cpu size={13} className="shrink-0 text-muted" />
        <span className="truncate">{health?.model ?? 'Checking…'}</span>
      </div>

      <div className="flex items-center gap-0.5">
        <IconButton label={doc?.favorite ? 'Remove from favorites' : 'Add to favorites'} active={doc?.favorite} disabled={!doc} onClick={onFavorite}>
          <Star size={16} fill={doc?.favorite ? 'currentColor' : 'none'} />
        </IconButton>
        {doc ? (
          <IconButton label="Download PDF" onClick={() => void downloadDocument(doc).catch((e: Error) => alert(e.message))}><Download size={16} /></IconButton>
        ) : (
          <IconButton label="Download PDF" disabled><Download size={16} /></IconButton>
        )}
        <IconButton label="Delete document" disabled={!doc} onClick={onDelete}><Trash2 size={16} /></IconButton>
      </div>
    </header>
  );
}
