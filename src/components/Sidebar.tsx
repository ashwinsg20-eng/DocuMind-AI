import { AnimatePresence, motion } from 'framer-motion';
import { BarChart3, CloudUpload, FileText, LogOut, MessageSquare, Pencil, Plus, Search, Settings, Star, Trash2, type LucideIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { messageText, type Conversation, type DocumentMeta } from '../../shared/types';
import { supabase } from '../lib/supabase';
import { formatSize } from '../lib/ui';
import { IconButton } from './common';

export type Item = { kind: 'document'; value: DocumentMeta } | { kind: 'conversation'; value: Conversation };

export type View = 'chats' | 'documents';

interface Props {
  view: View;
  /** Opens the panel on that view, or closes it when it is already showing. */
  onView: (view: View) => void;
  documents: DocumentMeta[];
  conversations: Conversation[];
  activeDocumentId: string | null;
  activeConversationId: string | null;
  loading: boolean;
  collapsed: boolean;
  userName: string;
  onUpload: () => void;
  onNewConversation: () => void;
  onOpenDocument: (id: string) => void;
  onOpenConversation: (conversation: Conversation) => void;
  onFavorite: (item: Item) => void;
  onRename: (item: Item, name: string) => void;
  onDelete: (item: Item) => void;
  onSettings: () => void;
  onEvaluation: () => void;
}

export function Sidebar(props: Props) {
  const { documents, conversations, collapsed, loading } = props;
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();

  // Empty conversations are drafts; they stay out of the history.
  const docs = documents.filter((d) => !q || d.name.toLowerCase().includes(q));
  const chats = conversations
    .filter((c) => c.messages.length > 0)
    .filter((c) => !q || c.title.toLowerCase().includes(q) || c.messages.some((m) => messageText(m).toLowerCase().includes(q)))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const groups = groupByDay(chats);
  const favorites: Item[] =
    props.view === 'documents'
      ? docs.filter((d) => d.favorite).map((value) => ({ kind: 'document', value }))
      : chats.filter((c) => c.favorite).map((value) => ({ kind: 'conversation', value }));

  const row = (item: Item, prefix = '') => <Row key={prefix + item.value.id} item={item} {...props} />;
  const initials = props.userName.trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase() || 'Y';

  const showing = (view: View) => !collapsed && props.view === view;

  return (
    <nav aria-label="Library" className="flex h-full shrink-0">
      <div className="flex w-16 shrink-0 flex-col items-center gap-2 overflow-y-auto bg-accent py-4">
        <img src="/favicon.svg" alt="DocuMind AI" className="mb-4 size-10 shrink-0" />
        <RailButton icon={MessageSquare} label="Conversations" active={showing('chats')} badge={props.conversations.filter((c) => c.messages.length).length} onClick={() => props.onView('chats')} />
        <RailButton icon={FileText} label="Documents" active={showing('documents')} onClick={() => props.onView('documents')} />
        <RailButton icon={CloudUpload} label="Upload document" onClick={props.onUpload} />
        <RailButton icon={BarChart3} label="Evaluation" onClick={props.onEvaluation} />
        <span className="mt-auto" />
        <button type="button" onClick={props.onSettings} aria-label="Profile and settings" title="Profile and settings"
          className="press relative flex size-10 shrink-0 items-center justify-center rounded-full bg-white/90 text-xs font-semibold text-ink focus-visible:outline-white!">
          {initials}
          <Settings size={14} className="absolute -right-1 -bottom-1 rounded-full bg-accent p-0.5 text-white" />
        </button>
        <RailButton icon={LogOut} label="Sign out" onClick={() => void supabase?.auth.signOut()} />
      </div>

      <motion.div className="overflow-hidden border-r border-line bg-paper" initial={false} animate={{ width: collapsed ? 0 : 248 }}
        transition={{ type: 'tween', duration: 0.22, ease: 'easeInOut' }}>
        {!collapsed && (
          <div className="flex h-full w-[247px] flex-col">
            <p className="flex h-16 shrink-0 items-center px-4 text-sm font-semibold tracking-wide uppercase">DocuMind AI</p>
            <div className="space-y-4 px-4">
              <label className="flex items-center gap-2 rounded-lg border border-line px-3 focus-within:border-accent">
                <input value={query} onChange={(e) => setQuery(e.target.value)} type="search" placeholder={props.view === 'chats' ? 'Search for conversation' : 'Search for document'}
                  aria-label={props.view === 'chats' ? 'Search conversations' : 'Search documents'} className="h-10 w-full min-w-0 bg-transparent text-[13px] outline-none" />
                <Search size={16} className="shrink-0" />
              </label>
              {props.view === 'chats' ? (
                <PanelAction label="New conversation" disabled={!props.activeDocumentId} onClick={props.onNewConversation} />
              ) : (
                <PanelAction label="Upload PDF" onClick={props.onUpload} />
              )}
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
              {loading ? (
                <div className="space-y-2 p-2 pt-5" aria-label="Loading library">
                  {[80, 65, 90, 55].map((w) => <div key={w} className="skeleton h-8" style={{ width: `${w}%` }} />)}
                </div>
              ) : (
                <>
                  {favorites.length > 0 && <Section title="Favorites">{favorites.map((i) => row(i, 'fav-'))}</Section>}
                  {props.view === 'documents' ? (
                    <Section title="Documents" empty={q ? 'No matching documents' : 'No documents yet'}>
                      {docs.map((value) => row({ kind: 'document', value }))}
                    </Section>
                  ) : groups.length ? (
                    groups.map(([label, items]) => <Section key={label} title={label}>{items.map((value) => row({ kind: 'conversation', value }))}</Section>)
                  ) : (
                    <Section title="Conversations" empty={q ? 'No matching conversations' : 'Your questions will appear here'}>{[]}</Section>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </motion.div>
    </nav>
  );
}

function RailButton({ icon: Icon, label, active, badge, onClick }: { icon: LucideIcon; label: string; active?: boolean; badge?: number; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} title={label} aria-pressed={active} onClick={onClick}
      className={`press relative flex size-10 shrink-0 items-center justify-center rounded-lg text-white hover:bg-white/15 focus-visible:outline-white! ${active ? 'bg-white/20' : ''}`}>
      <Icon size={20} />
      {badge ? (
        <span aria-hidden className="absolute -top-1 -right-1.5 flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-white px-1 text-[10px] font-semibold text-ink">{badge > 99 ? '99+' : badge}</span>
      ) : null}
    </button>
  );
}

function PanelAction({ label, disabled, onClick }: { label: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick}
      className="press flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-accent text-[13px] font-semibold whitespace-nowrap text-white hover:bg-accent-strong">
      <Plus size={15} /> {label}
    </button>
  );
}

function groupByDay(chats: Conversation[]) {
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const today = startOfDay(new Date());
  const groups = new Map<string, Conversation[]>();
  for (const chat of chats) {
    const age = Math.round((today - startOfDay(new Date(chat.updatedAt))) / 86_400_000);
    const label = age <= 0 ? 'Today' : age === 1 ? 'Yesterday' : age < 7 ? 'Previous 7 days' : 'Earlier';
    groups.set(label, [...(groups.get(label) ?? []), chat]);
  }
  return [...groups];
}

function Section({ title, empty, children }: { title: string; empty?: string; children: ReactNode[] }) {
  return (
    <section className="mt-5">
      <h2 className="mb-1 px-2 text-[11px] font-semibold tracking-wide uppercase">{title}</h2>
      <ul>
        <AnimatePresence initial={false}>{children}</AnimatePresence>
      </ul>
      {!children.length && <p className="px-2 py-1 text-xs text-muted">{empty}</p>}
    </section>
  );
}

function Row({ item, ...props }: Props & { item: Item }) {
  const [editing, setEditing] = useState(false);
  const isDoc = item.kind === 'document';
  const name = item.kind === 'document' ? item.value.name : item.value.title;
  const active = item.value.id === (isDoc ? props.activeDocumentId : props.activeConversationId);
  const detail =
    item.kind === 'document'
      ? [item.value.pages ? `${item.value.pages} ${item.value.pages === 1 ? 'page' : 'pages'}` : null, formatSize(item.value.size)]
          .filter(Boolean)
          .join(' · ')
      : [props.documents.find((d) => d.id === item.value.documentId)?.name, item.value.documentIds?.length ? `+${item.value.documentIds.length}` : ''].filter(Boolean).join(' ');

  const commit = (value: string) => {
    setEditing(false);
    if (value.trim() && value.trim() !== name) props.onRename(item, value.trim());
  };

  return (
    <motion.li layout="position" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
      className={`group relative flex items-center rounded-xl transition-colors ${active ? 'bg-tint' : 'hover:bg-wash'}`}>
      {editing ? (
        <input autoFocus defaultValue={name} aria-label="New name" maxLength={isDoc ? 200 : 120}
          className="m-1 h-8 w-full rounded-lg border border-accent bg-paper px-2 text-[13px] outline-none"
          onBlur={(e) => commit(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit(e.currentTarget.value);
            if (e.key === 'Escape') setEditing(false);
          }} />
      ) : (
        <>
          <button type="button" aria-current={active || undefined} title={name}
            onClick={() => (item.kind === 'document' ? props.onOpenDocument(item.value.id) : props.onOpenConversation(item.value))}
            className="flex min-w-0 flex-1 items-center gap-2.5 px-2 py-1.5 text-left">
            {isDoc && <FileText size={15} className="shrink-0 text-muted" />}
            <span className="min-w-0">
              <span className="block truncate text-[13px] font-medium">{name}</span>
              <span className="block truncate text-[11px] text-muted">{detail}</span>
            </span>
          </button>
          {/* Revealed on hover or keyboard focus; always visible on touch screens. */}
          <span className="hidden shrink-0 pr-1 group-focus-within:flex group-hover:flex pointer-coarse:flex">
            <IconButton label={item.value.favorite ? 'Remove from favorites' : 'Add to favorites'} active={item.value.favorite}
              className="size-7!" onClick={() => props.onFavorite(item)}>
              <Star size={13} fill={item.value.favorite ? 'currentColor' : 'none'} />
            </IconButton>
            <IconButton label="Rename" className="size-7!" onClick={() => setEditing(true)}><Pencil size={13} /></IconButton>
            <IconButton label="Delete" className="size-7!" onClick={() => props.onDelete(item)}><Trash2 size={13} /></IconButton>
          </span>
        </>
      )}
    </motion.li>
  );
}
