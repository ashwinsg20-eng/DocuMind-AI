import type { Conversation, DocumentMeta, Effort, EvalReport, Health, Message, StreamEvent } from '../../shared/types';

import { authHeaders, sessionEnded } from './supabase';

async function request<T>(url: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: { ...(await authHeaders()), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => {
    throw new Error('Cannot reach the DocuMind server');
  });
  if (res.status === 401) sessionEnded();
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `Request failed (${res.status})`);
  return (res.status === 204 ? undefined : await res.json()) as T;
}

export const api = {
  health: () => request<Health>('/api/health'),
  documents: () => request<DocumentMeta[]>('/api/documents'),
  updateDocument: (id: string, patch: Partial<DocumentMeta>) => request<DocumentMeta>(`/api/documents/${id}`, 'PATCH', patch),
  deleteDocument: (id: string) => request<void>(`/api/documents/${id}`, 'DELETE'),
  suggestions: (id: string) => request<{ questions: string[] }>(`/api/documents/${id}/suggestions`, 'POST'),
  conversations: () => request<Conversation[]>('/api/conversations'),
  createConversation: (documentId: string, documentIds: string[] = []) => request<Conversation>('/api/conversations', 'POST', { documentId, documentIds }),
  evaluation: () => request<EvalReport>('/api/eval'),
  updateConversation: (id: string, patch: { title?: string; favorite?: boolean; documentIds?: string[] }) =>
    request<Conversation>(`/api/conversations/${id}`, 'PATCH', patch),
  deleteConversation: (id: string) => request<void>(`/api/conversations/${id}`, 'DELETE'),
  feedback: (conversationId: string, messageId: string, feedback: Message['feedback']) =>
    request<Message>(`/api/conversations/${conversationId}/messages/${messageId}/feedback`, 'PUT', { feedback }),
};

/** A link cannot send the sign-in header, so the file is fetched and then saved. */
export async function downloadDocument(doc: DocumentMeta) {
  const res = await fetch(`/api/documents/${doc.id}/file`, { headers: await authHeaders() });
  if (!res.ok) throw new Error('The download failed');
  const url = URL.createObjectURL(await res.blob());
  Object.assign(document.createElement('a'), { href: url, download: doc.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** XHR rather than fetch, because only XHR reports upload progress. */
export async function uploadDocument(file: File, onProgress: (fraction: number) => void) {
  const headers = await authHeaders();
  return new Promise<DocumentMeta>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/documents');
    xhr.responseType = 'json';
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () =>
      xhr.status === 201 ? resolve(xhr.response) : reject(new Error(xhr.response?.error ?? `Upload failed (${xhr.status})`));
    xhr.onerror = () => reject(new Error('Upload failed: cannot reach the server'));
    const form = new FormData();
    form.append('file', file);
    xhr.send(form);
  });
}

/** Parses complete server-sent events and returns the unfinished remainder. */
export function readEvents(buffer: string, emit: (event: StreamEvent) => void) {
  const parts = buffer.split('\n\n');
  const rest = parts.pop()!;
  for (const part of parts) if (part.startsWith('data: ')) emit(JSON.parse(part.slice(6)));
  return rest;
}

export async function streamMessage(
  conversationId: string,
  body: { content?: string; quote?: string; regenerate?: boolean; effort: Effort },
  signal: AbortSignal,
  emit: (event: StreamEvent) => void,
) {
  const res = await fetch(`/api/conversations/${conversationId}/messages`, {
    method: 'POST',
    headers: { ...(await authHeaders()), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (res.status === 401) sessionEnded();
  if (!res.ok || !res.body) {
    throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'The server did not respond');
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  let finished = false;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer = readEvents(buffer + value, (event) => {
      finished ||= event.type === 'done' || event.type === 'error';
      emit(event);
    });
  }
  if (!finished) throw new Error('The connection closed before the answer finished');
}
