import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app';
import type { Engine } from '../server/rag/engine';
import { Store } from '../server/store';
import { messageText, type Message, type StreamEvent } from '../shared/types';
import { readEvents } from '../src/lib/api';

const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n' +
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF',
);
const USER = '11111111-1111-4111-8111-111111111111';
const auth = { verify: async () => ({ id: USER, email: 'a@example.com', confirmed: true }) };

let dir: string;
let fail: boolean;
const calls: Message[][] = [];

const engine: Engine = {
  health: async () => ({ ready: true, model: 'test' }),
  index: async () => 1,
  remove: async () => {},
  suggest: async () => [],
  answer: async (_doc, history, _effort, _signal, emit) => {
    calls.push([...history]);
    if (fail) throw new Error('boom');
    emit({ type: 'segment' });
    emit({ type: 'text', text: 'Costs were flat.' });
    emit({ type: 'citation', citation: { citedText: 'Costs stayed flat.', startPage: 2, endPage: 2 } });
    return undefined;
  },
};

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'documind-'));
  fail = false;
  calls.length = 0;
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const events = (text: string) => {
  const out: StreamEvent[] = [];
  readEvents(text, (e) => out.push(e));
  return out;
};

async function setup() {
  const app = createApp(new Store(dir), engine, auth);
  // Every request is made as the same signed-in user.
  const agent = request.agent(app).set('Authorization', 'Bearer test-token');
  const doc = (await agent.post('/api/documents').attach('file', PDF, 'report.pdf').expect(201)).body;
  const chat = (await agent.post('/api/conversations').send({ documentId: doc.id }).expect(201)).body;
  return { app: agent, doc, chat, url: `/api/conversations/${chat.id}/messages` };
}

describe('documents', () => {
  it('stores, serves, updates and deletes a PDF with its conversations', async () => {
    const { app, doc } = await setup();
    expect(doc).toMatchObject({ name: 'report.pdf', pages: 1, favorite: false });
    const file = await app.get(`/api/documents/${doc.id}/file`).expect(200);
    expect(file.headers['content-type']).toBe('application/pdf');
    await app.patch(`/api/documents/${doc.id}`).send({ favorite: true, id: 'other' }).expect(200);
    expect((await app.get('/api/documents')).body[0]).toMatchObject({ id: doc.id, favorite: true });
    await app.delete(`/api/documents/${doc.id}`).expect(204);
    expect((await app.get('/api/conversations')).body).toEqual([]);
  });

  it('rejects files that are not PDFs and unknown ids', async () => {
    const app = request.agent(createApp(new Store(dir), engine, auth)).set('Authorization', 'Bearer test-token');
    await app.post('/api/documents').attach('file', Buffer.from('hello'), 'a.pdf').expect(415);
    await app.get('/api/documents/..%2F..%2Fdb.json/file').expect(404);
  });
});

describe('chat', () => {
  it('streams an answer with page citations, persists it and records feedback', async () => {
    const { app, chat, url } = await setup();
    const res = await app.post(url).send({ content: 'What happened to costs?' }).expect(200);
    const seen = events(res.text);
    expect(seen.map((e) => e.type)).toEqual(['start', 'segment', 'text', 'citation', 'done']);

    const saved = (await app.get('/api/conversations')).body[0];
    expect(saved.title).toBe('What happened to costs?');
    expect(saved.messages[1].segments).toEqual([
      { text: 'Costs were flat.', citations: [{ citedText: 'Costs stayed flat.', startPage: 2, endPage: 2 }] },
    ]);
    await app.put(`${url}/${saved.messages[1].id}/feedback`).send({ feedback: 'up' }).expect(200);
    expect(new Store(dir).conversation(chat.id)!.messages[1].feedback).toBe('up');
  });

  it('includes the quoted selection and regenerates without duplicating turns', async () => {
    const { app, url } = await setup();
    await app.post(url).send({ content: 'Explain this', quote: 'flat costs' }).expect(200);
    await app.post(url).send({ regenerate: true }).expect(200);
    const saved = (await app.get('/api/conversations')).body[0];
    expect(saved.messages.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant']);
    expect(calls[1]).toHaveLength(1);
    expect(calls[1][0]).toMatchObject({ quote: 'flat costs' });
    expect(messageText(calls[1][0])).toBe('Explain this');
  });

  it('keeps the previous answer when regenerating fails', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { app, url } = await setup();
    await app.post(url).send({ content: 'Question' }).expect(200);
    fail = true;
    const res = await app.post(url).send({ regenerate: true }).expect(200);
    expect(events(res.text).at(-1)).toMatchObject({ type: 'error', error: 'boom' });
    expect((await app.get('/api/conversations')).body[0].messages).toHaveLength(2);
    quiet.mockRestore();
  });

  it('rejects an empty message', async () => {
    const { app, url } = await setup();
    await app.post(url).send({ content: '   ' }).expect(400);
  });
});
