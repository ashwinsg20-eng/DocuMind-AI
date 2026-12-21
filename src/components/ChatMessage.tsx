import { motion } from 'framer-motion';
import { Check, Copy, FileText, RotateCcw, ThumbsDown, ThumbsUp } from 'lucide-react';
import { memo } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { messageText, type Citation, type Message } from '../../shared/types';
import { pageLabel, toMarkdown } from '../lib/answer';
import { useCopy } from '../lib/ui';
import { IconButton } from './common';

interface Props {
  message: Message;
  /** Document names by id, to label sources when a conversation covers several. */
  names: Record<string, string>;
  streaming?: boolean;
  canRegenerate?: boolean;
  onCite: (citation: Citation) => void;
  onRegenerate: () => void;
  onFeedback: (messageId: string, feedback: Message['feedback']) => void;
}

const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

export const ChatMessage = memo(function ChatMessage({ message, names, streaming, canRegenerate, onCite, onRegenerate, onFeedback }: Props) {
  const [copied, copy] = useCopy();

  if (message.role === 'user') {
    return (
      <motion.li initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="flex flex-col items-end gap-1">
        {message.quote && (
          <blockquote className="line-clamp-3 max-w-[85%] border-r-2 border-tint-line pr-2.5 text-right text-xs text-muted">
            {message.quote}
          </blockquote>
        )}
        <p className="max-w-[85%] rounded-2xl rounded-br-md bg-accent px-3.5 py-2 text-sm break-words whitespace-pre-wrap text-white shadow-soft">
          {messageText(message)}
        </p>
        <span className="text-[10px] text-muted">{time(message.createdAt)}</span>
      </motion.li>
    );
  }

  const { markdown, sources } = toMarkdown(message.segments);
  const where = (c: Citation) => [c.documentId && names[c.documentId], pageLabel(c)].filter(Boolean).join(', ');

  return (
    <motion.li initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="flex gap-2.5">
      <img src="/favicon.svg" alt="DocuMind" className="mt-0.5 size-7 shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="rounded-2xl rounded-tl-md border border-line bg-paper px-3.5 py-3 shadow-soft">
          {!markdown && streaming ? (
            <div role="status" className="flex items-center gap-1.5 py-1">
              <span className="sr-only">DocuMind is thinking</span>
              {[0, 1, 2].map((i) => <span key={i} className="thinking-dot" style={{ animationDelay: `${i * 0.15}s` }} />)}
              <span className="ml-2 text-xs text-muted">Reading the document…</span>
            </div>
          ) : (
            <div className="prose-chat">
              <Markdown
                remarkPlugins={[remarkGfm]}
                components={{
                  a: ({ href, children }) => {
                    const source = href?.startsWith('#cite-') ? sources[Number(href.slice(6)) - 1] : undefined;
                    return source ? (
                      <button type="button" onClick={() => onCite(source)} title={`${where(source)}: ${source.citedText.trim()}`}
                        aria-label={`Source ${String(children)}, ${where(source)}`}
                        className="press mx-px inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-md bg-tint px-1 align-text-top text-[10px] font-semibold text-accent hover:bg-tint-line">
                        {children}
                      </button>
                    ) : (
                      // A link in an answer can only have come from a file or the model: show it as text.
                      <span>{children} {href?.startsWith('#') ? '' : `(${href})`}</span>
                    );
                  },
                  // The model's output must not make the browser fetch remote images.
                  img: ({ alt }) => <span>{alt}</span>,
                }}
              >
                {markdown}
              </Markdown>
            </div>
          )}

          {sources.length > 0 && (
            <ul className="mt-3 space-y-1.5 border-t border-line pt-3" aria-label="Sources">
              {sources.map((source, i) => (
                <motion.li key={`${source.documentId}-${source.startPage}-${source.citedText}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                  <button type="button" onClick={() => onCite(source)}
                    className="press flex w-full items-center gap-2 rounded-xl border border-line bg-canvas px-2.5 py-1.5 text-left text-xs hover:border-tint-line hover:bg-tint">
                    <span className="flex size-4.5 shrink-0 items-center justify-center rounded-md bg-tint text-[10px] font-semibold text-accent">{i + 1}</span>
                    <span className="min-w-0 flex-1 truncate text-muted">{source.citedText.trim()}</span>
                    <span className="flex max-w-[45%] shrink-0 items-center gap-1 font-medium">
                      <FileText size={11} className="shrink-0" /> <span className="truncate">{where(source)}</span>
                    </span>
                  </button>
                </motion.li>
              ))}
            </ul>
          )}

          {message.note && <p className="mt-2 text-xs text-amber-700">{message.note}</p>}
        </div>

        {!streaming && (
          <div className="mt-1 flex items-center justify-between pl-1">
            <span className="text-[10px] text-muted">{time(message.createdAt)}</span>
            <div className="flex items-center gap-0.5">
              <IconButton label={copied ? 'Copied' : 'Copy answer'} onClick={() => void copy(messageText(message))}>
                {copied ? <Check size={14} /> : <Copy size={14} />}
              </IconButton>
              {canRegenerate && <IconButton label="Regenerate answer" onClick={onRegenerate}><RotateCcw size={14} /></IconButton>}
              <IconButton label="Good answer" active={message.feedback === 'up'}
                onClick={() => onFeedback(message.id, message.feedback === 'up' ? null : 'up')}>
                <ThumbsUp size={14} />
              </IconButton>
              <IconButton label="Poor answer" active={message.feedback === 'down'}
                onClick={() => onFeedback(message.id, message.feedback === 'down' ? null : 'down')}>
                <ThumbsDown size={14} />
              </IconButton>
            </div>
          </div>
        )}
      </div>
    </motion.li>
  );
});
