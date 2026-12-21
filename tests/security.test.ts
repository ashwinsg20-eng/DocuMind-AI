// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app';
import type { Engine } from '../server/rag/engine';
import { isSecretKey, supabaseVerifier, type User } from '../server/security';
import { Store } from '../server/store';

const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n' +
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF',
);
const user = (n: string, confirmed = true): User => ({ id: `${n.repeat(8)}-1111-4111-8111-111111111111`, email: `${n}@example.com`, confirmed });
const users: Record<string, User> = { 'token-alice': user('a'), 'token-bobby': user('b') };

const seen: string[][] = [];
const engine: Engine = {
  health: async () => ({ ready: true, model: 'test' }),
  index: async () => 1,
  remove: async () => {},
  suggest: async () => ['q'],
  answer: async (docs, _history, _effort, _signal, emit) => {
    seen.push(docs.map((d) => d.ownerId!));
    emit({ type: 'segment' });
    emit({ type: 'text', text: 'ok' });
    return undefined;
  },
};

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'documind-sec-'));
  seen.length = 0;
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function start(ownerEmail?: string, store = new Store(dir)) {
  const app = createApp(store, engine, { verify: async (t) => users[t] ?? null, ownerEmail });
  const as = (token: string) => request.agent(app).set('Authorization', `Bearer ${token}`);
  return { app, store, alice: as('token-alice'), bobby: as('token-bobby') };
}

describe('authentication', () => {
  it('refuses every API route without a valid token', async () => {
    const { app } = start();
    const routes = [
      ['get', '/api/health'], ['get', '/api/documents'], ['post', '/api/documents'], ['get', '/api/documents/x/file'],
      ['patch', '/api/documents/x'], ['delete', '/api/documents/x'], ['post', '/api/documents/x/suggestions'],
      ['get', '/api/conversations'], ['post', '/api/conversations'], ['patch', '/api/conversations/x'],
      ['delete', '/api/conversations/x'], ['put', '/api/conversations/x/messages/y/feedback'],
      ['post', '/api/conversations/x/messages'], ['get', '/api/eval'], ['get', '/api/nothing'],
    ] as const;
    for (const [method, route] of routes) {
      expect((await request(app)[method](route)).status, route).toBe(401);
      expect((await request(app)[method](route).set('Authorization', 'Bearer forged-token')).status, route).toBe(401);
    }
  });

  it('fails closed when sign-in is not configured, and refuses secret keys', async () => {
    const app = createApp(new Store(dir), engine, { verify: null });
    await request(app).get('/api/documents').set('Authorization', 'Bearer anything-at-all').expect(503);
    expect(supabaseVerifier(undefined, undefined)).toBeNull();
    const jwt = (role: string) => `x.${Buffer.from(JSON.stringify({ role })).toString('base64url')}.y`;
    expect(isSecretKey(jwt('service_role'))).toBe(true);
    expect(isSecretKey('sb_secret_abc')).toBe(true);
    expect(isSecretKey(jwt('anon'))).toBe(false);
  });

  it('asks Supabase about a token and accepts only what it confirms', async () => {
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const good = (init?.headers as Record<string, string>).Authorization === 'Bearer good';
      return new Response(JSON.stringify(good ? { id: user('a').id, email: 'a@example.com' } : {}), { status: good ? 200 : 401 });
    });
    const verify = supabaseVerifier('https://p.supabase.co', 'sb_publishable_x')!;
    expect(await verify('good')).toMatchObject({ id: user('a').id, confirmed: false });
    expect(await verify('bad')).toBeNull();
    await verify('good');
    expect(fetcher).toHaveBeenCalledTimes(2);
    fetcher.mockRestore();
  });
});

describe('isolation between accounts', () => {
  it('hides another account\'s documents and chats from every route', async () => {
    const { alice, bobby, store } = start();
    const doc = (await alice.post('/api/documents').attach('file', PDF, 'a.pdf').expect(201)).body;
    const chat = (await alice.post('/api/conversations').send({ documentId: doc.id }).expect(201)).body;
    const message = (await alice.post(`/api/conversations/${chat.id}/messages`).send({ content: 'hi there' }).expect(200)).text;
    expect(message).toContain('done');
    const messageId = store.conversation(chat.id)!.messages[1].id;
    expect(store.pdfPath(store.document(doc.id)!)).toContain(path.join('users', user('a').id));

    expect((await bobby.get('/api/documents')).body).toEqual([]);
    expect((await bobby.get('/api/conversations')).body).toEqual([]);
    await bobby.get(`/api/documents/${doc.id}/file`).expect(404);
    await bobby.patch(`/api/documents/${doc.id}`).send({ name: 'mine' }).expect(404);
    await bobby.delete(`/api/documents/${doc.id}`).expect(404);
    await bobby.post(`/api/documents/${doc.id}/suggestions`).expect(404);
    await bobby.post('/api/conversations').send({ documentId: doc.id }).expect(404);
    await bobby.patch(`/api/conversations/${chat.id}`).send({ title: 'mine' }).expect(404);
    await bobby.delete(`/api/conversations/${chat.id}`).expect(404);
    await bobby.put(`/api/conversations/${chat.id}/messages/${messageId}/feedback`).send({ feedback: 'up' }).expect(404);
    await bobby.post(`/api/conversations/${chat.id}/messages`).send({ content: 'leak' }).expect(404);

    // Nor can their document be slipped into one's own chat.
    const own = (await bobby.post('/api/documents').attach('file', PDF, 'b.pdf').expect(201)).body;
    await bobby.post('/api/conversations').send({ documentId: own.id, documentIds: [doc.id] }).expect(404);
    const mine = (await bobby.post('/api/conversations').send({ documentId: own.id }).expect(201)).body;
    await bobby.patch(`/api/conversations/${mine.id}`).send({ documentIds: [doc.id] }).expect(404);
    expect(seen).toEqual([[user('a').id]]);
    expect(store.document(doc.id)!.name).toBe('a.pdf');
  });

  it('gives earlier data only to the confirmed owner address, and moves the files', async () => {
    const store = new Store(dir);
    store.documents.push({ id: 'old', name: 'old.pdf', size: 1, pages: 1, favorite: false, createdAt: '' });
    fs.writeFileSync(path.join(dir, 'uploads', 'old.pdf'), PDF);
    fs.mkdirSync(path.join(dir, 'ocr'));
    fs.writeFileSync(path.join(dir, 'ocr', 'cache.json'), '{}');
    const { alice, bobby } = start('A@example.com', store);

    expect((await bobby.get('/api/documents')).body).toEqual([]);
    expect((await alice.get('/api/documents')).body).toMatchObject([{ id: 'old', ownerId: user('a').id }]);
    await alice.get('/api/documents/old/file').expect(200);
    expect(fs.existsSync(path.join(dir, 'uploads', 'old.pdf'))).toBe(false);
    expect(fs.existsSync(path.join(dir, 'users', user('a').id, 'ocr', 'cache.json'))).toBe(true);
  });

  it('does not hand earlier data to an unconfirmed address', async () => {
    users['token-fresh'] = user('c', false);
    const store = new Store(dir);
    store.documents.push({ id: 'old', name: 'old.pdf', size: 1, pages: 1, favorite: false, createdAt: '' });
    const { app } = start('c@example.com', store);
    expect((await request(app).get('/api/documents').set('Authorization', 'Bearer token-fresh')).body).toEqual([]);
  });
});

describe('uploads and limits', () => {
  it('stores only readable PDFs and limits how often they are sent', async () => {
    const { alice } = start();
    await alice.post('/api/documents').attach('file', Buffer.from('<html>'), 'a.pdf').expect(415);
    await alice.post('/api/documents').attach('file', Buffer.from('%PDF-1.4 nonsense'), 'a.pdf').expect(415);
    for (let i = 0; i < 8; i++) await alice.post('/api/documents').attach('file', PDF, 'a.pdf').expect(201);
    await alice.post('/api/documents').attach('file', PDF, 'a.pdf').expect(429);
  });

  it('slows down repeated bad tokens', async () => {
    const { app } = start();
    let last = 0;
    for (let i = 0; i < 31; i++) last = (await request(app).get('/api/documents').set('Authorization', 'Bearer guess-guess')).status;
    expect(last).toBe(429);
  });
});
