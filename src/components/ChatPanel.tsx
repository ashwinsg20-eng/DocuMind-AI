import { AnimatePresence, motion } from 'framer-motion';
import { ArrowDown, BrushCleaning, History, SendHorizontal, Square, TextQuote, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Citation, Conversation, DocumentMeta, Health, Message } from '../../shared/types';
import { scrollBehavior } from '../lib/ui';
import { ChatMessage } from './ChatMessage';
import { IconButton } from './common';
import { DocumentPicker } from './DocumentPicker';

interface Props {
  doc: DocumentMeta | null;
  documents: DocumentMeta[];
  primaryId: string | null;
  /** Further documents to answer from. */
  selected: string[];
  onSelect: (ids: string[]) => void;
  conversation: Conversation | null;
  history: Conversation[];
  reply: Message | null;
  regenerating: boolean;
  error: string;
  health: Health | null;
  suggestions: string[] | 'loading';
  quote: string;
  onClearQuote: () => void;
  onSend: (text: string) => void;
  onStop: () => void;
  onRegenerate: () => void;
  onNew: () => void;
  onOpen: (conversation: Conversation) => void;
  onCite: (citation: Citation) => void;
  onFeedback: (messageId: string, feedback: Message['feedback']) => void;
}

export function ChatPanel(props: Props) {
  const { doc, conversation, reply, quote, health, suggestions } = props;
  const [draft, setDraft] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [pinned, setPinned] = useState(true);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const streaming = reply !== null;
  const names = useMemo(() => Object.fromEntries(props.documents.map((d) => [d.id, d.name])), [props.documents]);
  const several = props.selected.length > 0;
  const prompts = several ? ['Give a combined summary of these documents', 'Compare these documents'] : suggestions;

  let messages = conversation?.messages ?? [];
  if (props.regenerating) {
    const lastQuestion = messages.findLastIndex((m) => m.role === 'user');
    messages = messages.slice(0, lastQuestion + 1);
  }
  const last = messages.at(-1);

  useLayoutEffect(() => setPinned(true), [conversation?.id]);
  // Follow the answer while the reader is at the bottom.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (list && pinned) list.scrollTop = list.scrollHeight;
  }, [messages, reply, pinned, props.error]);

  useEffect(() => {
    if (quote) inputRef.current?.focus();
  }, [quote]);

  useLayoutEffect(() => {
    const input = inputRef.current!;
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 140)}px`;
  }, [draft]);

  const send = (text: string) => {
    if (!text.trim() || streaming || !doc) return;
    setPinned(true);
    setDraft('');
    props.onSend(text.trim());
  };

  return (
    <section aria-label="Chat" className="relative flex h-full min-w-0 flex-col bg-canvas">
      <header className="flex min-h-11 shrink-0 items-center gap-1 px-3">
        <h2 className="sr-only">{conversation?.title ?? 'New conversation'}</h2>
        {props.primaryId && props.documents.length > 1 && (
          <DocumentPicker documents={props.documents} primaryId={props.primaryId} selected={props.selected} disabled={streaming} onChange={props.onSelect} />
        )}
        <IconButton label="Conversation history" className="ml-auto" active={historyOpen} disabled={!doc} onClick={() => setHistoryOpen((o) => !o)}>
          <History size={16} />
        </IconButton>
      </header>

      <AnimatePresence>
        {historyOpen && (
          <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}
            onKeyDown={(e) => e.key === 'Escape' && setHistoryOpen(false)}
            className="absolute top-11 right-3 z-20 max-h-72 w-72 max-w-[calc(100%-1.5rem)] overflow-y-auto rounded-xl border border-line bg-paper p-1.5 shadow-lift">
            {props.history.length === 0 && <p className="p-2 text-xs text-muted">No earlier conversations about this document.</p>}
            {props.history.map((c) => (
              <button key={c.id} type="button" onClick={() => { props.onOpen(c); setHistoryOpen(false); }}
                className={`block w-full rounded-lg px-2.5 py-2 text-left hover:bg-wash ${c.id === conversation?.id ? 'bg-tint' : ''}`}>
                <span className="block truncate text-[13px] font-medium">{c.title}</span>
                <span className="text-[11px] text-muted">{new Date(c.updatedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</span>
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>

      {health && !health.ready && (
        <div role="alert" className="mx-4 mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900">
          <strong className="font-semibold">AI is not connected.</strong> {health.error}
        </div>
      )}

      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-4 [&>*]:mx-auto [&>*]:max-w-3xl"
        onScroll={(e) => {
          const el = e.currentTarget;
          setPinned(el.scrollHeight - el.scrollTop - el.clientHeight < 60);
        }}>
        {messages.length === 0 && !reply ? (
          <motion.div key={doc?.id ?? 'none'} initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex min-h-full flex-col justify-end">
            <div className="flex gap-2.5">
              <img src="/favicon.svg" alt="" className="size-9 shrink-0 rounded-full" />
              <div className="rounded-2xl bg-paper px-4 py-3 text-sm leading-6">
                <h3 className="font-medium">Hello, I am your document assistant.</h3>
                <p className="mt-2">
                  {doc
                    ? 'Ask me anything about your document. Every answer links to the page it came from. You can also select text in the PDF to explain, summarize or rewrite it.'
                    : 'Upload a PDF to start asking questions about it.'}
                </p>
              </div>
            </div>
            {prompts === 'loading' ? (
              <div className="mt-4 space-y-2 pl-11.5" aria-label="Preparing suggested questions">
                {[90, 75, 82].map((w) => <div key={w} className="skeleton h-9" style={{ width: `${w}%` }} />)}
              </div>
            ) : (
              <ul className="mt-4 space-y-2 pl-11.5" aria-label="Suggested questions">
                {prompts.map((s, i) => (
                  <motion.li key={s} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.06 }}>
                    <button type="button" onClick={() => send(s)}
                      className="press rounded-xl border border-line bg-paper px-3 py-2 text-left text-[13px] hover:border-accent">
                      {s}
                    </button>
                  </motion.li>
                ))}
              </ul>
            )}
          </motion.div>
        ) : (
          <ul className="space-y-5">
            {messages.map((m) => (
              <ChatMessage key={m.id} message={m} names={names} canRegenerate={!streaming && m === last && m.role === 'assistant'}
                onCite={props.onCite} onRegenerate={props.onRegenerate} onFeedback={props.onFeedback} />
            ))}
            {reply && (
              <ChatMessage key="reply" message={reply} names={names} streaming onCite={props.onCite} onRegenerate={props.onRegenerate} onFeedback={props.onFeedback} />
            )}
          </ul>
        )}

        {props.error && (
          <div role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs leading-5 text-red-800">
            {props.error}
            {last && (
              <button type="button" onClick={props.onRegenerate} className="ml-2 font-semibold underline">Try again</button>
            )}
          </div>
        )}
      </div>

      <div className="relative flex min-h-[4.5rem] shrink-0 items-center gap-3 bg-paper px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        {!pinned && (
          <button type="button" aria-label="Scroll to latest" title="Scroll to latest"
            onClick={() => listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: scrollBehavior() })}
            className="press absolute -top-11 left-1/2 flex size-8 -translate-x-1/2 items-center justify-center rounded-full border border-line bg-paper shadow-soft">
            <ArrowDown size={15} />
          </button>
        )}
        <button type="button" aria-label="Start a new conversation" title="Start a new conversation" disabled={!doc} onClick={props.onNew}
          className="press flex size-11 shrink-0 items-center justify-center rounded-full bg-brand text-ink shadow-soft hover:bg-brand-strong">
          <BrushCleaning size={19} />
        </button>
        <form onSubmit={(e) => { e.preventDefault(); send(draft); }}
          className="min-w-0 flex-1 rounded-3xl border border-line bg-paper shadow-soft focus-within:border-accent/60">
          {quote && (
            <div className="mx-2 mt-2 flex items-start gap-2 rounded-lg bg-wash px-2.5 py-1.5 text-xs text-muted">
              <TextQuote size={13} className="mt-0.5 shrink-0" />
              <span className="line-clamp-2 flex-1">{quote}</span>
              <button type="button" aria-label="Remove quoted text" onClick={props.onClearQuote}><X size={13} /></button>
            </div>
          )}
          <div className="flex items-end gap-2 p-1.5">
            <textarea ref={inputRef} rows={1} value={draft} maxLength={20000} disabled={!doc}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  send(draft);
                }
              }}
              aria-label="Message" placeholder={!doc ? 'Upload a document first' : several ? `Ask about ${props.selected.length + 1} documents…` : 'Ask any question about your document'}
              className="min-h-9 min-w-0 flex-1 resize-none bg-transparent px-3 py-2 text-sm leading-5 outline-none" />
            {streaming ? (
              <button type="button" onClick={props.onStop} aria-label="Stop generating" title="Stop generating"
                className="press flex size-9 shrink-0 items-center justify-center rounded-full bg-ink text-white">
                <Square size={13} fill="currentColor" />
              </button>
            ) : (
              <button type="submit" disabled={!draft.trim() || !doc} aria-label="Send message" title="Send message"
                className="press flex size-9 shrink-0 items-center justify-center rounded-full bg-accent text-white hover:bg-accent-strong disabled:bg-tint-line disabled:text-ink">
                <SendHorizontal size={16} />
              </button>
            )}
          </div>
        </form>
      </div>
    </section>
  );
}
