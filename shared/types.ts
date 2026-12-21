export interface DocumentMeta {
  id: string;
  /** The account it belongs to. Set by the server. */
  ownerId?: string;
  name: string;
  size: number;
  pages: number | null;
  favorite: boolean;
  createdAt: string;
  suggestions?: string[];
}

export interface Citation {
  citedText: string;
  /** 1-indexed, inclusive. */
  startPage: number;
  endPage: number;
  /** Areas of startPage, as fractions of its size. Set for OCR pages, which have no text to search. */
  boxes?: Box[];
  /** Set when the conversation covers several documents. */
  documentId?: string;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** One run of answer text and the citations that support it. */
export interface Segment {
  text: string;
  citations: Citation[];
}

export interface Message {
  id: string;
  role: 'user' | 'assistant';
  segments: Segment[];
  createdAt: string;
  /** Text the user had selected in the document when asking. */
  quote?: string;
  feedback?: 'up' | 'down' | null;
  /** Set when an answer did not finish normally. */
  note?: string;
  /** Measured while the answer was produced. retrievalMs is absent when no search was needed. */
  metrics?: { responseMs: number; retrievalMs?: number };
}

export interface Conversation {
  id: string;
  ownerId?: string;
  documentId: string;
  /** Further documents answered from, besides documentId. */
  documentIds?: string[];
  title: string;
  favorite: boolean;
  createdAt: string;
  updatedAt: string;
  messages: Message[];
}

export type Effort = 'low' | 'medium' | 'high';

export interface Health {
  ready: boolean;
  model: string;
  error?: string;
}

export type StreamEvent =
  | { type: 'start'; userMessage: Message; title: string }
  | { type: 'segment' }
  | { type: 'text'; text: string }
  | { type: 'citation'; citation: Citation }
  | { type: 'done'; message: Message }
  | { type: 'error'; error: string; message?: Message };

export const messageText = (m: Message) => m.segments.map((s) => s.text).join('');

export interface RetrievalScore {
  recall1: number;
  recall3: number;
  recall5: number;
  mrr: number;
  /** Median over the answerable questions. */
  latencyMs: number;
}

/** Written by `npm run eval`. */
export interface Benchmark {
  ranAt: string;
  model: string;
  questions: number;
  chunks: number;
  retrieval: Record<'bm25' | 'vector' | 'hybrid', RetrievalScore>;
  answers: {
    answerable: number;
    unanswerable: number;
    citations: number;
    accuracy: number;
    citationAccuracy: number | null;
    rejectionRate: number;
    responseMs: number;
  } | null;
}

export interface EvalReport {
  benchmark: Benchmark | null;
  usage: { answers: number; responseMs: number | null; searched: number; retrievalMs: number | null };
}
