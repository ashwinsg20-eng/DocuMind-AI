import { Cpu, Download, PanelLeft, Star, Trash2 } from 'lucide-react';
import type { DocumentMeta, Health } from '../../shared/types';
import { downloadDocument } from '../lib/api';
import { IconButton } from './common';

interface Props {
  doc: DocumentMeta | null;
  health: Health | null;
  /** Undefined where the document and chat are separate tabs. */
  viewing?: boolean;
  onViewing: () => void;
  onDocuments: () => void;
  onFavorite: () => void;
  onDelete: () => void;
}

export function TopBar({ doc, health, viewing, onViewing, onDocuments, onFavorite, onDelete }: Props) {
  const status = !health ? 'bg-line' : health.ready ? 'bg-emerald-500' : 'bg-amber-500';

  return (
    <div className="shrink-0">
      <header className="flex min-h-16 items-center gap-3 bg-paper px-4 sm:px-5">
        <span className="relative hidden shrink-0 sm:block">
          <img src="/favicon.svg" alt="" className="size-10 rounded-full" />
          <span className={`absolute right-0 bottom-0 size-2.5 rounded-full ring-2 ring-paper ${status}`} />
        </span>
        <div className="hidden leading-tight sm:block">
          <p className="text-sm font-semibold whitespace-nowrap">DocuMind AI</p>
          <p className="text-xs text-muted">Assistant</p>
        </div>

        {/* The model is whatever the local Ollama server answers with. */}
        <div className="min-w-0 rounded-xl bg-wash p-1 sm:ml-2">
          <div role="status" title={health?.ready ? 'Running locally' : (health?.error ?? 'Checking the AI model')}
            className="flex h-7 items-center gap-1.5 rounded-lg bg-paper px-3 text-xs font-medium shadow-soft">
            <Cpu size={13} className="shrink-0" />
            <span className="truncate">{health?.model ?? 'Checking…'}</span>
          </div>
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          <IconButton label={doc?.favorite ? 'Remove from favorites' : 'Add to favorites'} active={doc?.favorite} disabled={!doc} onClick={onFavorite}>
            <Star size={16} fill={doc?.favorite ? 'currentColor' : 'none'} />
          </IconButton>
          <IconButton label="Download PDF" disabled={!doc} onClick={() => doc && void downloadDocument(doc).catch((e: Error) => alert(e.message))}>
            <Download size={16} />
          </IconButton>
          <IconButton label="Delete document" disabled={!doc} onClick={onDelete}><Trash2 size={16} /></IconButton>
          <button type="button" onClick={onDocuments} aria-label="Documents"
            className="press ml-2 flex h-9 items-center gap-2 rounded-lg border border-tint-line px-3 text-[13px] font-medium hover:bg-wash">
            <PanelLeft size={16} /> <span className="hidden sm:inline">Documents</span>
          </button>
        </div>
      </header>

      <div className="flex min-h-9 items-center justify-center gap-1.5 bg-[#e7e9ee] px-4 text-[13px]">
        {doc ? (
          <>
            <h1 className="min-w-0 truncate" title={doc.name}>Ask me about <span className="font-medium" data-document>{doc.name}</span></h1>
            {viewing !== undefined && (
              <button type="button" onClick={onViewing} className="shrink-0 font-semibold underline underline-offset-2">{viewing ? 'Hide doc' : 'View doc'}</button>
            )}
          </>
        ) : (
          <h1>Upload a PDF to start</h1>
        )}
      </div>
    </div>
  );
}
