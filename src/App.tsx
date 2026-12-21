import { AnimatePresence, motion, MotionConfig } from 'framer-motion';
import { FileUp, Menu, Upload, X } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type PointerEvent } from 'react';
import { messageText, type Citation, type Conversation, type DocumentMeta, type Health, type Message } from '../shared/types';
import { ChatPanel } from './components/ChatPanel';
import { Dashboard } from './components/Dashboard';
import { IconButton, Logo, Modal } from './components/common';
import { EmptyViewer } from './components/EmptyViewer';
import { TopBar } from './components/TopBar';
import type { Highlight, SelectionAction } from './components/PdfViewer';
import { SettingsDialog } from './components/SettingsDialog';
import { Sidebar, type Item, type View } from './components/Sidebar';
import { api, streamMessage, uploadDocument } from './lib/api';
import { useMediaQuery, useStored, type Settings } from './lib/ui';

// pdf.js is large, so it loads with the first document.
const PdfViewer = lazy(() => import('./components/PdfViewer').then((m) => ({ default: m.PdfViewer })));

const ACTION_PROMPTS = {
  explain: 'Explain the selected passage in plain language.',
  summarize: 'Summarize the selected passage.',
  rewrite: 'Rewrite the selected passage so it is clearer, keeping its meaning.',
};

interface Live {
  reply: Message;
  regenerating: boolean;
}

const emptyReply = (): Message => ({ id: 'streaming', role: 'assistant', segments: [], createdAt: new Date().toISOString() });
const CHAT_MIN = 320;
const CHAT_MAX = 680;
/** Margin around the workspace on large screens, as in the p-3 class below. */
const FRAME = 12;

export default function App({ email }: { email: string }) {
  const [documents, setDocuments] = useState<DocumentMeta[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [health, setHealth] = useState<Health | null>(null);
  const [documentId, setDocumentId] = useStored<string | null>('documind.document', null);
  const [conversationId, setConversationId] = useStored<string | null>('documind.conversation', null);
  const [settings, setSettings] = useStored<Settings>('documind.settings', { name: '', effort: 'medium', reduceMotion: false });
  const [collapsed, setCollapsed] = useStored('documind.collapsed', false);
  const [chatWidth, setChatWidth] = useStored('documind.chatWidth', 420);
  const [live, setLive] = useState<Record<string, Live>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [suggesting, setSuggesting] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<Highlight | null>(null);
  const [quote, setQuote] = useState('');
  const [upload, setUpload] = useState<{ name: string; progress: number } | null>(null);
  const [toast, setToast] = useState('');
  const [dragging, setDragging] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [deleting, setDeleting] = useState<Item | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [tab, setTab] = useState<'document' | 'chat'>('document');
  /** Extra documents picked before the conversation exists. */
  const [picked, setPicked] = useState<string[]>([]);
  const [evaluating, setEvaluating] = useState(false);
  const [view, setView] = useState<View>('chats');
  const [showDoc, setShowDoc] = useState(true);

  const mobile = useMediaQuery('(max-width: 767px)');
  const desktop = useMediaQuery('(min-width: 1180px)');
  const fileInput = useRef<HTMLInputElement>(null);
  const aborts = useRef(new Map<string, AbortController>());
  const pages = useRef(new Map<string, number>());
  const suggestionTried = useRef(new Set<string>());

  const doc = documents.find((d) => d.id === documentId) ?? null;
  // A conversation over several documents stays open while any one of them is being viewed.
  const covers = (c: Conversation, id: string) => c.documentId === id || Boolean(c.documentIds?.includes(id));
  const conversation = conversations.find((c) => c.id === conversationId && doc && covers(c, doc.id)) ?? null;
  const primaryId = conversation?.documentId ?? doc?.id ?? null;
  const selected = (conversation ? (conversation.documentIds ?? []) : picked).filter((id) => id !== primaryId && documents.some((d) => d.id === id));
  const active = conversation ? live[conversation.id] : undefined;

  const fail = useCallback((error: unknown) => setToast(error instanceof Error ? error.message : String(error)), []);
  const putConversation = useCallback(
    (next: Conversation) => setConversations((all) => (all.some((c) => c.id === next.id) ? all.map((c) => (c.id === next.id ? next : c)) : [next, ...all])),
    [],
  );
  const editConversation = useCallback(
    (id: string, change: (c: Conversation) => Conversation) => setConversations((all) => all.map((c) => (c.id === id ? change(c) : c))),
    [],
  );

  useEffect(() => {
    Promise.all([api.documents(), api.conversations()])
      .then(([docs, chats]) => {
        setDocuments(docs);
        setConversations(chats);
        setDocumentId((id) => (docs.some((d) => d.id === id) ? id : (docs[0]?.id ?? null)));
      })
      .catch(fail)
      .finally(() => setLoading(false));
    api.health().then(setHealth).catch(fail);
  }, [fail, setDocumentId]);

  useEffect(() => {
    document.documentElement.classList.toggle('reduce-motion', settings.reduceMotion);
  }, [settings.reduceMotion]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 6000);
    return () => clearTimeout(timer);
  }, [toast]);

  // Suggested questions are written by the model from the document, once per document.
  const showingEmptyChat = !conversation?.messages.length;
  useEffect(() => {
    if (!doc || !health?.ready || !showingEmptyChat || doc.suggestions?.length || suggestionTried.current.has(doc.id)) return;
    suggestionTried.current.add(doc.id);
    setSuggesting(doc.id);
    api
      .suggestions(doc.id)
      .then(({ questions }) => setDocuments((all) => all.map((d) => (d.id === doc.id ? { ...d, suggestions: questions } : d))))
      .catch(fail)
      .finally(() => setSuggesting((id) => (id === doc.id ? null : id)));
  }, [doc, health?.ready, showingEmptyChat, fail]);

  const openDocument = (id: string) => {
    if (id !== documentId) {
      setPicked([]);
      setDocumentId(id);
      const recent = conversations
        .filter((c) => c.documentId === id && c.messages.length)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
      setConversationId(recent?.id ?? null);
      setHighlight(null);
      setQuote('');
    }
    setDrawer(false);
    setShowDoc(true);
    setTab('document');
  };

  const openConversation = (c: Conversation) => {
    if (c.documentId !== documentId) setHighlight(null);
    setDocumentId(c.documentId);
    setConversationId(c.id);
    setQuote('');
    setDrawer(false);
    setTab('chat');
  };

  const newConversation = () => {
    setPicked(selected);
    setConversationId(null);
    setQuote('');
    setDrawer(false);
    setTab('chat');
  };

  const addFiles = async (files: Iterable<File>) => {
    for (const file of files) {
      if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
        fail(`"${file.name}" is not a PDF`);
        continue;
      }
      setUpload({ name: file.name, progress: 0 });
      try {
        const added = await uploadDocument(file, (progress) => setUpload({ name: file.name, progress }));
        setDocuments((all) => [added, ...all]);
        setDocumentId(added.id);
        setConversationId(null);
        setHighlight(null);
        setQuote('');
        setDrawer(false);
        setShowDoc(true);
        setTab('document');
      } catch (error) {
        fail(error);
      }
    }
    setUpload(null);
  };

  const patchReply = (id: string, change: (m: Message) => Message) =>
    setLive((all) => (all[id] ? { ...all, [id]: { ...all[id], reply: change(all[id].reply) } } : all));

  const endReply = (id: string) => {
    aborts.current.delete(id);
    setLive(({ [id]: _, ...rest }) => rest);
  };

  const finish = (id: string, message: Message) =>
    editConversation(id, (c) => {
      const lastQuestion = c.messages.findLastIndex((m) => m.role === 'user');
      return { ...c, updatedAt: new Date().toISOString(), messages: [...c.messages.slice(0, lastQuestion + 1), message] };
    });

  const run = async (id: string, body: { content?: string; quote?: string; regenerate?: boolean }) => {
    const controller = new AbortController();
    aborts.current.set(id, controller);
    setErrors((e) => ({ ...e, [id]: '' }));
    setLive((all) => ({ ...all, [id]: { reply: emptyReply(), regenerating: Boolean(body.regenerate) } }));
    try {
      await streamMessage(id, { ...body, effort: settings.effort }, controller.signal, (event) => {
        switch (event.type) {
          case 'start':
            if (!body.regenerate) editConversation(id, (c) => ({ ...c, title: event.title, messages: [...c.messages, event.userMessage] }));
            break;
          case 'segment':
            patchReply(id, (m) => ({ ...m, segments: [...m.segments, { text: '', citations: [] }] }));
            break;
          case 'text':
          case 'citation':
            patchReply(id, (m) => {
              const last = m.segments.at(-1)!;
              const next =
                event.type === 'text'
                  ? { ...last, text: last.text + event.text }
                  : { ...last, citations: [...last.citations, event.citation] };
              return { ...m, segments: [...m.segments.slice(0, -1), next] };
            });
            break;
          case 'done':
            finish(id, event.message);
            break;
          case 'error':
            if (event.message) finish(id, event.message);
            setErrors((e) => ({ ...e, [id]: event.error }));
            break;
        }
      });
      endReply(id);
    } catch (error) {
      if (controller.signal.aborted) {
        // The server keeps the partial answer; pick up its saved copy before clearing ours.
        await new Promise((resolve) => setTimeout(resolve, 400));
        const all = await api.conversations().catch(() => null);
        const saved = all?.find((c) => c.id === id);
        if (saved) putConversation(saved);
      } else {
        setErrors((e) => ({ ...e, [id]: error instanceof Error ? error.message : String(error) }));
      }
      endReply(id);
    }
  };

  const send = async (content: string, attached = quote) => {
    if (!doc || (conversation && live[conversation.id])) return;
    try {
      let target = conversation;
      if (!target) {
        target = await api.createConversation(doc.id, selected);
        putConversation(target);
        setConversationId(target.id);
      }
      setQuote('');
      await run(target.id, { content, quote: attached || undefined });
    } catch (error) {
      fail(error);
    }
  };

  const onSelection = (action: SelectionAction, text: string) => {
    setTab('chat');
    if (action === 'ask' || (conversation && live[conversation.id])) setQuote(text);
    else void send(ACTION_PROMPTS[action], text);
  };

  const selectDocuments = (documentIds: string[]) => {
    if (!conversation) return setPicked(documentIds);
    api
      .updateConversation(conversation.id, { documentIds })
      .then(() => editConversation(conversation.id, (c) => ({ ...c, documentIds })))
      .catch(fail);
    // Do not stay on a document that was just taken out of the conversation.
    if (doc && doc.id !== conversation.documentId && !documentIds.includes(doc.id)) setDocumentId(conversation.documentId);
  };

  const cite = useCallback((citation: Citation) => {
    setTab('document');
    setShowDoc(true);
    if (citation.documentId) setDocumentId(citation.documentId);
    setHighlight({ citation, key: Date.now() });
  }, [setDocumentId]);

  const feedback = useCallback(
    (messageId: string, value: Message['feedback']) => {
      if (!conversationId) return;
      api
        .feedback(conversationId, messageId, value)
        .then((saved) =>
          editConversation(conversationId, (c) => ({ ...c, messages: c.messages.map((m) => (m.id === messageId ? saved : m)) })),
        )
        .catch(fail);
    },
    [conversationId, editConversation, fail],
  );

  const regenerate = useRef(() => {});
  regenerate.current = () => {
    if (conversation && !live[conversation.id]) void run(conversation.id, { regenerate: true });
  };
  const onRegenerate = useCallback(() => regenerate.current(), []);

  const favorite = (item: Item) => {
    const patch = { favorite: !item.value.favorite };
    if (item.kind === 'document') {
      api.updateDocument(item.value.id, patch).then((d) => setDocuments((all) => all.map((x) => (x.id === d.id ? d : x)))).catch(fail);
    } else {
      // Merge only the changed field: the local copy may be mid-stream.
      api.updateConversation(item.value.id, patch).then(() => editConversation(item.value.id, (c) => ({ ...c, ...patch }))).catch(fail);
    }
  };

  const rename = (item: Item, name: string) => {
    if (item.kind === 'document') {
      api.updateDocument(item.value.id, { name }).then((d) => setDocuments((all) => all.map((x) => (x.id === d.id ? d : x)))).catch(fail);
    } else {
      api.updateConversation(item.value.id, { title: name }).then(() => editConversation(item.value.id, (c) => ({ ...c, title: name }))).catch(fail);
    }
  };

  const remove = async () => {
    const item = deleting!;
    setDeleting(null);
    const id = item.value.id;
    const affected = item.kind === 'conversation' ? [id] : conversations.filter((c) => c.documentId === id).map((c) => c.id);
    affected.forEach((c) => aborts.current.get(c)?.abort());
    try {
      if (item.kind === 'document') {
        await api.deleteDocument(id);
        const rest = documents.filter((d) => d.id !== id);
        setDocuments(rest);
        setConversations((all) => all.filter((c) => c.documentId !== id).map((c) => ({ ...c, documentIds: c.documentIds?.filter((d) => d !== id) })));
        if (documentId === id) {
          setDocumentId(rest[0]?.id ?? null);
          setConversationId(null);
          setHighlight(null);
          setQuote('');
        }
      } else {
        await api.deleteConversation(id);
        setConversations((all) => all.filter((c) => c.id !== id));
        if (conversationId === id) setConversationId(null);
      }
    } catch (error) {
      fail(error);
    }
  };

  const clampChat = (width: number) =>
    Math.round(Math.min(Math.max(width, CHAT_MIN), Math.min(CHAT_MAX, window.innerWidth - (desktop ? (collapsed ? 64 : 312) + 2 * FRAME : 64) - 360)));

  const resize = (e: PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) setChatWidth(clampChat(window.innerWidth - (desktop ? FRAME : 0) - e.clientX));
  };
  const resizeKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      setChatWidth((w) => clampChat(w + (e.key === 'ArrowLeft' ? 24 : -24)));
    }
  };

  const drag = {
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes('Files')) return;
      e.preventDefault();
      setDragging(true);
    },
    onDragLeave: (e: DragEvent) => !e.currentTarget.contains(e.relatedTarget as Node) && setDragging(false),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      setDragging(false);
      void addFiles(Array.from(e.dataTransfer.files));
    },
  };

  const useDrawer = !desktop;
  const pickView = (next: View) => {
    setView(next);
    if (desktop) setCollapsed(!collapsed && view === next);
    else setDrawer(!drawer || view !== next);
  };
  const sidebar = (isCollapsed: boolean) => (
    <Sidebar documents={documents} conversations={conversations} activeDocumentId={doc?.id ?? null}
      activeConversationId={conversation?.id ?? null} loading={loading} collapsed={isCollapsed} userName={settings.name}
      view={view} onView={pickView} onUpload={() => fileInput.current?.click()} onNewConversation={newConversation}
      onOpenDocument={openDocument} onOpenConversation={openConversation} onFavorite={favorite} onRename={rename}
      onDelete={setDeleting} onSettings={() => setSettingsOpen(true)} onEvaluation={() => setEvaluating(true)} />
  );

  const viewer = doc ? (
    <Suspense fallback={<div className="p-6"><div className="skeleton h-40" /></div>}>
      <motion.div key={doc.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="h-full">
        <PdfViewer doc={doc} highlight={highlight} initialPage={pages.current.get(doc.id) ?? 1}
          onPage={(page) => pages.current.set(doc.id, page)} onSelection={onSelection} />
      </motion.div>
    </Suspense>
  ) : (
    <EmptyViewer loading={loading} onUpload={() => fileInput.current?.click()} />
  );

  const topBar = (
    <TopBar doc={doc} health={health} viewing={mobile ? undefined : showDoc} onViewing={() => setShowDoc((v) => !v)}
      onDocuments={() => pickView('documents')} onFavorite={() => doc && favorite({ kind: 'document', value: doc })}
      onDelete={() => doc && setDeleting({ kind: 'document', value: doc })} />
  );

  const chat = (
    <ChatPanel
      key={primaryId ?? 'none'}
      doc={doc}
      documents={documents}
      primaryId={primaryId}
      selected={selected}
      onSelect={selectDocuments}
      conversation={conversation}
      history={conversations.filter((c) => doc && covers(c, doc.id) && c.messages.length).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))}
      reply={active?.reply ?? null}
      regenerating={active?.regenerating ?? false}
      error={(conversation && errors[conversation.id]) || ''}
      health={health}
      suggestions={doc && suggesting === doc.id ? 'loading' : (doc?.suggestions ?? [])}
      quote={quote}
      onClearQuote={() => setQuote('')}
      onSend={(text) => void send(text)}
      onStop={() => conversation && aborts.current.get(conversation.id)?.abort()}
      onRegenerate={onRegenerate}
      onNew={newConversation}
      onOpen={openConversation}
      onCite={cite}
      onFeedback={feedback}
    />
  );

  return (
    <MotionConfig reducedMotion={settings.reduceMotion ? 'always' : 'user'}>
      <div className={`h-dvh ${desktop ? 'bg-frame p-3' : ''}`} {...drag}>
      <div className={`flex h-full overflow-hidden bg-paper ${desktop ? 'rounded-3xl shadow-soft' : ''}`}>
        <input ref={fileInput} type="file" accept="application/pdf,.pdf" multiple hidden
          onChange={(e) => {
            void addFiles(Array.from(e.target.files ?? []));
            e.target.value = '';
          }} />

        {!mobile && sidebar(desktop ? collapsed : true)}

        <AnimatePresence>
          {useDrawer && drawer && (
            <motion.div className="fixed inset-0 z-40 bg-ink/20" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              onPointerDown={(e) => e.target === e.currentTarget && setDrawer(false)}
              onKeyDown={(e) => e.key === 'Escape' && setDrawer(false)}>
              <motion.div className="h-full w-fit shadow-lift" initial={{ x: -320 }} animate={{ x: 0 }} exit={{ x: -320 }}
                transition={{ type: 'tween', duration: 0.22 }}>
                {sidebar(false)}
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {mobile ? (
          <main className="flex min-w-0 flex-1 flex-col">
            <header className="flex h-13 shrink-0 items-center gap-2 border-b border-line bg-paper px-3">
              <IconButton label="Open navigation" onClick={() => setDrawer(true)}><Menu size={19} /></IconButton>
              <Logo />
              <div role="tablist" className="ml-auto flex rounded-xl bg-wash p-1">
                {(['document', 'chat'] as const).map((t) => (
                  <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
                    className={`relative rounded-lg px-3 py-1 text-xs font-medium capitalize ${tab === t ? 'text-accent' : 'text-muted'}`}>
                    {tab === t && <motion.span layoutId="tab" className="absolute inset-0 rounded-lg bg-paper shadow-soft" />}
                    <span className="relative">{t}</span>
                  </button>
                ))}
              </div>
            </header>
            {topBar}
            {/* Both stay mounted so scroll position and drafts survive switching. */}
            <div className={`min-h-0 flex-1 ${tab === 'document' ? '' : 'hidden'}`}>{viewer}</div>
            <div className={`min-h-0 flex-1 ${tab === 'chat' ? '' : 'hidden'}`}>{chat}</div>
          </main>
        ) : (
          <main className="flex min-w-0 flex-1 flex-col">
            {topBar}
            <div className="flex min-h-0 flex-1">
              <div className={`min-w-0 flex-1 ${showDoc ? '' : 'hidden'}`}>{viewer}</div>
              <div role="separator" hidden={!showDoc} aria-orientation="vertical" aria-label="Resize chat panel" tabIndex={0}
                aria-valuenow={chatWidth} aria-valuemin={CHAT_MIN} aria-valuemax={CHAT_MAX}
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.currentTarget.setPointerCapture(e.pointerId);
                }}
                onPointerMove={resize}
                onKeyDown={resizeKey}
                onDoubleClick={() => setChatWidth(clampChat(420))}
                className="group relative z-10 w-px shrink-0 cursor-col-resize touch-none bg-line">
                <span className="absolute inset-y-0 -left-1.5 w-3" />
                <span className="absolute inset-y-0 -left-px w-[3px] bg-accent opacity-0 transition-opacity group-hover:opacity-60 group-focus-visible:opacity-100 group-active:opacity-100" />
              </div>
            <div className={showDoc ? 'shrink-0' : 'min-w-0 flex-1'} style={showDoc ? { width: chatWidth, maxWidth: desktop ? '50%' : '46%' } : undefined}>{chat}</div>
            </div>
          </main>
        )}

      </div>
        <div className="pointer-events-none fixed bottom-4 left-4 z-50 flex w-72 max-w-[calc(100%-2rem)] flex-col gap-2" aria-live="polite">
          <AnimatePresence>
            {upload && (
              <motion.div key="upload" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                className="rounded-2xl border border-line bg-paper p-3 shadow-lift">
                <p className="truncate text-[13px] font-medium">{upload.name}</p>
                <div role="progressbar" aria-label="Upload progress" aria-valuenow={Math.round(upload.progress * 100)}
                  className="mt-2 h-1.5 overflow-hidden rounded-full bg-wash">
                  <motion.div className="h-full rounded-full bg-accent" animate={{ width: `${upload.progress * 100}%` }} />
                </div>
                <p className="mt-1 text-[11px] text-muted">{upload.progress < 1 ? `Uploading ${Math.round(upload.progress * 100)}%` : 'Processing…'}</p>
              </motion.div>
            )}
            {toast && (
              <motion.div key="toast" role="alert" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                className="pointer-events-auto flex items-start gap-2 rounded-2xl border border-red-200 bg-paper p-3 text-[13px] shadow-lift">
                <span className="flex-1">{toast}</span>
                <button type="button" aria-label="Dismiss" onClick={() => setToast('')}><X size={14} /></button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <AnimatePresence>
          {dragging && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="pointer-events-none fixed inset-3 z-50 flex items-center justify-center rounded-3xl border-2 border-dashed border-accent bg-tint/90 text-sm font-semibold text-accent">
              Drop your PDF to upload
            </motion.div>
          )}
        </AnimatePresence>

        <Dashboard open={evaluating} onClose={() => setEvaluating(false)} />
        <SettingsDialog open={settingsOpen} email={email} settings={settings} health={health} onChange={setSettings} onClose={() => setSettingsOpen(false)} />

        <Modal open={deleting !== null} title={`Delete ${deleting?.kind ?? ''}?`} onClose={() => setDeleting(null)}>
          <p className="text-[13px] leading-5 text-muted">
            <strong className="font-medium break-words text-ink">
              {deleting && (deleting.kind === 'document' ? deleting.value.name : deleting.value.title || messageText(deleting.value.messages[0]))}
            </strong>{' '}
            {deleting?.kind === 'document' ? 'and all of its conversations will be permanently removed.' : 'will be permanently removed.'}
          </p>
          <div className="mt-4 flex justify-end gap-2">
            <button type="button" onClick={() => setDeleting(null)} className="press rounded-lg border border-line px-3 py-1.5 text-sm font-medium">
              Cancel
            </button>
            <button type="button" onClick={() => void remove()} className="press rounded-lg bg-red-600 px-3 py-1.5 text-sm font-medium text-white">
              Delete
            </button>
          </div>
        </Modal>
      </div>
    </MotionConfig>
  );
}
