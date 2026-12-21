/** Clients for the local services: Ollama, Qdrant and the cross-encoder reranker. */
import path from 'node:path';

export const OLLAMA_URL = process.env.OLLAMA_URL || 'http://127.0.0.1:11434';
export const QDRANT_URL = process.env.QDRANT_URL || 'http://127.0.0.1:6333';
export const MODEL = process.env.DOCUMIND_MODEL || 'qwen2.5:1.5b';
export const EMBED_MODEL = process.env.DOCUMIND_EMBED_MODEL || 'nomic-embed-text';
export const RERANK_MODEL = 'Xenova/ms-marco-MiniLM-L-6-v2';
export const COLLECTION = process.env.QDRANT_COLLECTION || 'documind';

async function call(base: string, name: string, route: string, init?: RequestInit) {
  const res = await fetch(base + route, init).catch((error: Error) => {
    if (error.name === 'AbortError') throw error;
    throw new Error(`Cannot reach ${name} at ${base}. ${name === 'Ollama' ? 'Start the Ollama app.' : 'Start it with npm run dev.'}`);
  });
  if (!res.ok) {
    // The details can hold local paths, so they stay in the server log.
    console.error(`${name} error ${res.status}: ${(await res.text()).slice(0, 300)}`);
    throw new Error(`${name} returned an error (${res.status}). The server log has the details.`);
  }
  return res;
}

const json = (body: unknown, method = 'POST'): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

// --- Ollama ---

export async function missingModels(): Promise<string[]> {
  const { models } = (await (await call(OLLAMA_URL, 'Ollama', '/api/tags')).json()) as { models: { name: string }[] };
  const have = new Set(models.flatMap((m) => [m.name, m.name.replace(/:latest$/, '')]));
  return [MODEL, EMBED_MODEL].filter((m) => !have.has(m));
}

export async function embed(texts: string[], kind: 'search_document' | 'search_query'): Promise<number[][]> {
  // nomic-embed-text is trained with these task prefixes.
  const input = EMBED_MODEL.startsWith('nomic') ? texts.map((t) => `${kind}: ${t}`) : texts;
  const res = await call(OLLAMA_URL, 'Ollama', '/api/embed', json({ model: EMBED_MODEL, input, keep_alive: '1m' }));
  return ((await res.json()) as { embeddings: number[][] }).embeddings;
}

export interface ChatTurn {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

const chatBody = (messages: ChatTurn[], extra: object) => ({
  model: MODEL,
  messages,
  keep_alive: '5m',
  ...extra,
});

export async function* chat(messages: ChatTurn[], maxTokens: number, signal: AbortSignal) {
  const body = chatBody(messages, { stream: true, options: { num_ctx: 4096, temperature: 0, seed: 7, num_predict: maxTokens } });
  const res = await call(OLLAMA_URL, 'Ollama', '/api/chat', { ...json(body), signal });
  let buffer = '';
  for await (const piece of res.body!.pipeThrough(new TextDecoderStream())) {
    buffer += piece;
    const lines = buffer.split('\n');
    buffer = lines.pop()!;
    for (const line of lines.filter(Boolean)) {
      const event = JSON.parse(line) as { message?: { content: string }; done_reason?: string; error?: string };
      if (event.error) throw new Error(`Ollama: ${event.error}`);
      yield { text: event.message?.content ?? '', reason: event.done_reason };
    }
  }
}

export async function chatJson<T>(messages: ChatTurn[], schema: object): Promise<T> {
  const body = chatBody(messages, { stream: false, format: schema, options: { num_ctx: 4096, temperature: 0, seed: 7, num_predict: 300 } });
  const res = await call(OLLAMA_URL, 'Ollama', '/api/chat', json(body));
  return JSON.parse(((await res.json()) as { message: { content: string } }).message.content) as T;
}

// --- Qdrant ---

const qdrant = (route: string, body?: unknown, method?: string) =>
  call(QDRANT_URL, 'Qdrant', route, body === undefined ? undefined : json(body, method)).then((r) => r.json() as Promise<{ result: any }>);

const points = `/collections/${COLLECTION}/points`;
const match = (key: string, value: string) => ({ key, match: { value } });
// Both must match: a document id alone never reaches another account's passages.
const only = (owner: string, docId: string) => ({ must: [match('ownerId', owner), match('docId', docId)] });

export const pingQdrant = () => qdrant('/collections');

async function hasCollection() {
  return (await qdrant(`/collections/${COLLECTION}/exists`)).result.exists as boolean;
}

export async function upsert(items: { id: string; vector: number[]; payload: { ownerId: string; docId: string; chunk: number; page: number } }[]) {
  if (!(await hasCollection())) {
    await qdrant(`/collections/${COLLECTION}`, { vectors: { size: items[0].vector.length, distance: 'Cosine' } }, 'PUT');
    await qdrant(`/collections/${COLLECTION}/index?wait=true`, { field_name: 'docId', field_schema: 'keyword' }, 'PUT');
  }
  await qdrant(`${points}?wait=true`, { points: items }, 'PUT');
}

export async function countVectors(owner: string, docId: string): Promise<number> {
  if (!(await hasCollection())) return 0;
  return (await qdrant(`${points}/count`, { filter: only(owner, docId), exact: true })).result.count;
}

export async function searchVectors(owner: string, docId: string, vector: number[], limit: number): Promise<number[]> {
  const { result } = await qdrant(`${points}/query`, { query: vector, filter: only(owner, docId), limit, with_payload: true });
  return result.points.map((p: { payload: { chunk: number } }) => p.payload.chunk);
}

export async function deleteVectors(docId: string) {
  if (await hasCollection()) await qdrant(`${points}/delete?wait=true`, { filter: { must: [match('docId', docId)] } });
}

// --- Reranker ---

let reranker: Promise<(query: string, passages: string[]) => Promise<number[]>> | undefined;

async function loadReranker() {
  const { AutoModelForSequenceClassification, AutoTokenizer, env } = await import('@huggingface/transformers');
  env.cacheDir = path.resolve('.models');
  const [tokenizer, model] = await Promise.all([
    AutoTokenizer.from_pretrained(RERANK_MODEL),
    AutoModelForSequenceClassification.from_pretrained(RERANK_MODEL, { dtype: 'q8' }),
  ]);
  return async (query: string, passages: string[]) => {
    const inputs = tokenizer(new Array(passages.length).fill(query), { text_pair: passages, padding: true, truncation: true });
    const { logits } = await model(inputs);
    return Array.from(logits.data as Float32Array);
  };
}

/** Scores each passage against the query with a cross-encoder; higher is more relevant. */
export async function rerank(query: string, passages: string[]) {
  reranker ??= loadReranker().catch((error) => {
    reranker = undefined;
    throw error;
  });
  return (await reranker)(query, passages);
}
