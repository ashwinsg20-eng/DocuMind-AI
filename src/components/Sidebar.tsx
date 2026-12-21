import { AnimatePresence, motion } from 'framer-motion';
import { BarChart3, FileText, MessageSquare, PanelLeftClose, PanelLeftOpen, Pencil, Plus, Search, Settings2, Star, Trash2, Upload } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { messageText, type Conversation, type DocumentMeta } from '../../shared/types';
import { formatSize } from '../lib/ui';
import { IconButton, Logo } from './common';

export type Item = { kind: 'document'; value: DocumentMeta } | { kind: 'conversation'; value: Conversation };

interface Props {
  documents: DocumentMeta[];
  conversations: Conversation[];
  activeDocumentId: string | null;
  activeConversationId: string | null;
  loading: boolean;
  collapsed: boolean;
  userName: string;
  onToggle: () => void;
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
  const favorites: Item[] = [
    ...docs.filter((d) => d.favorite).map((value): Item => ({ kind: 'document', value })),
    ...chats.filter((c) => c.favorite).map((value): Item => ({ kind: 'conversation', value })),
  ];

  const row = (item: Item, prefix = '') => <Row key={prefix + item.value.id} item={item} {...props} />;
  const initials = props.userName.trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase() || 'Y';

  return (
    <motion.nav
      aria-label="Library"
      className="flex h-full shrink-0 flex-col overflow-hidden border-r border-line bg-paper"
      initial={false}
      animate={{ width: collapsed ? 64 : 256 }}
      transition={{ type: 'tween', duration: 0.22, ease: 'easeInOut' }}
    >
      <div className={`flex h-14 shrink-0 items-center gap-2 px-3 ${collapsed ? 'justify-center' : 'justify-between'}`}>
        {!collapsed && <Logo />}
        <IconButton label={collapsed ? 'Expand navigation' : 'Collapse navigation'} onClick={props.onToggle}>
          {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
        </IconButton>
      </div>

      <div className="space-y-2 px-3">
        <button type="button" onClick={props.onNewConversation} disabled={!props.activeDocumentId} aria-label="New conversation" title="New conversation"
          className="press flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-accent text-sm font-medium whitespace-nowrap text-white shadow-soft hover:bg-accent-strong">
          <Plus size={16} />
          {!collapsed && 'New conversation'}
        </button>
        <button type="button" onClick={props.onUpload} aria-label="Upload document" title="Upload document"
          className="press flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-line text-sm font-medium whitespace-nowrap hover:bg-tint">
          <Upload size={16} />
          {!collapsed && 'Upload document'}
        </button>
      </div>

      {collapsed ? (
        <div className="mt-3 flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto">
          {documents.map((d) => (
            <IconButton key={d.id} label={d.name} active={d.id === props.activeDocumentId} onClick={() => props.onOpenDocument(d.id)}>
              <FileText size={17} />
            </IconButton>
          ))}
        </div>
      ) : (
        <motion.div className="flex min-h-0 w-[255px] flex-1 flex-col" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
          <label className="mx-3 mt-3 flex items-center gap-2 rounded-xl bg-wash px-3 focus-within:ring-2 focus-within:ring-accent/40">
            <Search size={15} className="text-muted" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} type="search" placeholder="Search chats and files"
              aria-label="Search conversations and documents" className="h-9 w-full bg-transparent text-[13px] outline-none" />
          </label>

          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
            {loading ? (
              <div className="space-y-2 p-2 pt-5" aria-label="Loading library">
                {[80, 65, 90, 55].map((w) => <div key={w} className="skeleton h-8" style={{ width: `${w}%` }} />)}
              </div>
            ) : (
              <>
                {favorites.length > 0 && <Section title="Favorites">{favorites.map((i) => row(i, 'fav-'))}</Section>}
                <Section title="Documents" empty={q ? 'No matching documents' : 'No documents yet'}>
                  {docs.map((value) => row({ kind: 'document', value }))}
                </Section>
                {groups.length ? (
                  groups.map(([label, items]) => <Section key={label} title={label}>{items.map((value) => row({ kind: 'conversation', value }))}</Section>)
                ) : (
                  <Section title="Conversations" empty={q ? 'No matching conversations' : 'Your questions will appear here'}>{[]}</Section>
                )}
              </>
            )}
          </div>
        </motion.div>
      )}

      <button type="button" onClick={props.onEvaluation} aria-label="Evaluation" title="Evaluation"
        className={`mt-auto flex shrink-0 items-center gap-2.5 border-t border-line px-4 py-2.5 text-left text-[13px] font-medium transition-colors hover:bg-wash ${collapsed ? 'justify-center' : ''}`}>
        <BarChart3 size={16} className="text-muted" />
        {!collapsed && 'Evaluation'}
      </button>

      <button type="button" onClick={props.onSettings} aria-label="Profile and settings" title="Profile and settings"
        className={`flex shrink-0 items-center gap-2.5 border-t border-line p-3 text-left transition-colors hover:bg-wash ${collapsed ? 'justify-center' : ''}`}>
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-tint text-xs font-semibold text-accent">{initials}</span>
        {!collapsed && (
          <>
            <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{props.userName || 'Your profile'}</span>
            <Settings2 size={16} className="text-muted" />
          </>
        )}
      </button>
    </motion.nav>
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
    <section className="mt-4">
      <h2 className="mb-1 px-2 text-[11px] font-semibold tracking-wide text-muted uppercase">{title}</h2>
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
  const Icon = isDoc ? FileText : MessageSquare;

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
            <Icon size={15} className={`shrink-0 ${active ? 'text-accent' : 'text-muted'}`} />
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
