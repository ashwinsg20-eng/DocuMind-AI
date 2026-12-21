import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import type { Conversation, DocumentMeta, Message, StreamEvent } from '../shared/types';
import type { Engine } from './rag/engine';
import { checkPdf, HttpError, limiter, requireUser, type User, type Verify } from './security';
import type { Store } from './store';

// Keeps indexing time and memory reasonable on a laptop.
export const MAX_UPLOAD_BYTES = 22 * 1024 * 1024;

const now = () => new Date().toISOString();
const found = <T>(value: T | undefined, what: string): T => {
  if (!value) throw new HttpError(404, `${what} not found`);
  return value;
};
const MAX_DOCUMENTS = 100;
const userOf = (res: Response) => res.locals.user as User;

const messageBody = z.object({
  content: z.string().trim().max(20000).default(''),
  quote: z.string().max(20000).optional(),
  regenerate: z.boolean().default(false),
  effort: z.enum(['low', 'medium', 'high']).default('medium'),
});

// Each extra document is another pass through the model.
const extraDocuments = z.array(z.string()).max(4);

const describeError = (error: unknown) => (error instanceof Error ? error.message : String(error));

export interface Auth {
  /** null when sign-in is not configured: every API request is then refused. */
  verify: Verify | null;
  /** The account that receives data saved before accounts existed. */
  ownerEmail?: string;
}

export function createApp(store: Store, engine: Engine, auth: Auth) {
  const app = express();
  app.disable('x-powered-by');
  // Nothing under /api is reached, and no body is read, without a signed-in user.
  const owner = auth.ownerEmail?.trim().toLowerCase();
  app.use('/api', requireUser(auth.verify, (user) => {
    if (owner && user.confirmed && user.email.toLowerCase() === owner) store.claim(user.id);
  }));
  app.use(express.json({ limit: '200kb' }));

  // Someone else's id looks exactly like one that does not exist.
  const ownDocument = (res: Response, id: unknown) => {
    const doc = store.document(String(id));
    return found(doc?.ownerId === userOf(res).id ? doc : undefined, 'Document');
  };
  const ownConversation = (res: Response, id: unknown) => {
    const conversation = store.conversation(String(id));
    return found(conversation?.ownerId === userOf(res).id ? conversation : undefined, 'Conversation');
  };
  const uploads = limiter(10);
  const questions = limiter(20);
  const generations = limiter(10);
  const answering = new Map<string, number>();

  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });
  const busy = new Set<string>();

  app.get('/api/health', async (_req, res) => {
    res.json(await engine.health());
  });

  // Records the exact page count once extraction has run. A failure is retried on the first question.
  const index = (doc: DocumentMeta) =>
    engine
      .index(doc)
      .then((pages) => {
        doc.pages = pages;
        if (store.document(doc.id)) store.save();
      })
      .catch((error) => console.warn(`Indexing ${doc.name} failed: ${describeError(error)}`));

  app.get('/api/documents', (_req, res) => {
    res.json(store.documents.filter((d) => d.ownerId === userOf(res).id));
  });

  const uploadLimit = (_req: Request, res: Response, next: NextFunction) => {
    uploads(userOf(res).id);
    next();
  };

  app.post('/api/documents', uploadLimit, upload.single('file'), async (req, res) => {
    const file = req.file;
    if (!file) throw new HttpError(400, 'No file was uploaded');
    const ownerId = userOf(res).id;
    if (store.documents.filter((d) => d.ownerId === ownerId).length >= MAX_DOCUMENTS) throw new HttpError(409, `You can keep at most ${MAX_DOCUMENTS} documents`);
    const pages = await checkPdf(file.buffer);
    const doc: DocumentMeta = {
      id: randomUUID(),
      ownerId,
      // Multipart filenames arrive as latin1.
      name: path.basename(Buffer.from(file.originalname, 'latin1').toString('utf8')).replace(/[\u0000-\u001f\u007f<>"]/g, '').slice(0, 200) || 'document.pdf',
      size: file.size,
      pages,
      favorite: false,
      createdAt: now(),
    };
    fs.mkdirSync(path.dirname(store.pdfPath(doc)), { recursive: true });
    fs.writeFileSync(store.pdfPath(doc), file.buffer);
    store.documents.unshift(doc);
    store.save();
    void index(doc);
    res.status(201).json(doc);
  });

  app.get('/api/documents/:id/file', (req, res) => {
    const doc = ownDocument(res, req.params.id);
    res.type('application/pdf').sendFile(path.resolve(store.pdfPath(doc)), { dotfiles: 'allow' });
  });

  app.patch('/api/documents/:id', (req, res) => {
    const doc = ownDocument(res, req.params.id);
    Object.assign(doc, z.object({ name: z.string().trim().min(1).max(200), favorite: z.boolean() }).partial().parse(req.body));
    store.save();
    res.json(doc);
  });

  app.delete('/api/documents/:id', async (req, res) => {
    const doc = ownDocument(res, req.params.id);
    store.deleteDocument(doc.id);
    // Orphaned vectors are filtered out by document id, so a stopped database must not block deletion.
    await engine.remove(doc).catch((error) => console.warn(describeError(error)));
    res.status(204).end();
  });

  app.post('/api/documents/:id/suggestions', async (req, res) => {
    const doc = ownDocument(res, req.params.id);
    if (!doc.suggestions?.length) {
      generations(userOf(res).id);
      try {
        doc.suggestions = await engine.suggest(doc);
        store.save();
      } catch (error) {
        throw new HttpError(502, describeError(error));
      }
    }
    res.json({ questions: doc.suggestions });
  });

  app.get('/api/conversations', (_req, res) => {
    res.json(store.conversations.filter((c) => c.ownerId === userOf(res).id));
  });

  app.post('/api/conversations', (req, res) => {
    const { documentId, documentIds } = z.object({ documentId: z.string(), documentIds: extraDocuments.default([]) }).parse(req.body);
    [documentId, ...documentIds].forEach((id) => ownDocument(res, id));
    const conversation: Conversation = {
      id: randomUUID(),
      ownerId: userOf(res).id,
      documentId,
      documentIds: [...new Set(documentIds)].filter((id) => id !== documentId),
      title: 'New conversation',
      favorite: false,
      createdAt: now(),
      updatedAt: now(),
      messages: [],
    };
    store.conversations.unshift(conversation);
    store.save();
    res.status(201).json(conversation);
  });

  app.patch('/api/conversations/:id', (req, res) => {
    const conversation = ownConversation(res, req.params.id);
    const patch = z.object({ title: z.string().trim().min(1).max(120), favorite: z.boolean(), documentIds: extraDocuments }).partial().parse(req.body);
    patch.documentIds?.forEach((id) => ownDocument(res, id));
    if (patch.documentIds) patch.documentIds = [...new Set(patch.documentIds)].filter((id) => id !== conversation.documentId);
    Object.assign(conversation, patch);
    store.save();
    res.json(conversation);
  });

  app.delete('/api/conversations/:id', (req, res) => {
    store.deleteConversation(ownConversation(res, req.params.id).id);
    res.status(204).end();
  });

  app.put('/api/conversations/:id/messages/:messageId/feedback', (req, res) => {
    const conversation = ownConversation(res, req.params.id);
    const message = found(conversation.messages.find((m) => m.id === req.params.messageId), 'Message');
    message.feedback = z.object({ feedback: z.enum(['up', 'down']).nullable() }).parse(req.body).feedback;
    store.save();
    res.json(message);
  });

  app.post('/api/conversations/:id/messages', async (req, res) => {
    const userId = userOf(res).id;
    const conversation = ownConversation(res, req.params.id);
    const doc = ownDocument(res, conversation.documentId);
    const body = messageBody.parse(req.body);
    questions(userId);
    // Checked again here: ownership of every document is what decides what the model may read.
    const docs = [doc, ...(conversation.documentIds ?? []).flatMap((id) => store.document(id) ?? []).filter((d) => d.ownerId === userId)];
    if ((answering.get(userId) ?? 0) >= 2) throw new HttpError(429, 'Wait for your other answers to finish');
    if (busy.has(conversation.id)) throw new HttpError(409, 'An answer is already being generated');

    // Work on a copy so a failed regenerate keeps the previous answer.
    const history = [...conversation.messages];
    let userMessage: Message;
    if (body.regenerate) {
      while (history.at(-1)?.role === 'assistant') history.pop();
      userMessage = found(history.at(-1), 'Question to regenerate');
    } else {
      if (!body.content) throw new HttpError(400, 'Message is empty');
      userMessage = {
        id: randomUUID(),
        role: 'user',
        segments: [{ text: body.content, citations: [] }],
        quote: body.quote,
        createdAt: now(),
      };
      history.push(userMessage);
      if (conversation.messages.length === 0) conversation.title = body.content.slice(0, 60);
      conversation.messages.push(userMessage);
      conversation.updatedAt = now();
      store.save();
    }

    busy.add(conversation.id);
    answering.set(userId, (answering.get(userId) ?? 0) + 1);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    });
    const send = (event: StreamEvent) => res.writableEnded || res.destroyed || res.write(`data: ${JSON.stringify(event)}\n\n`);
    const abort = new AbortController();
    res.on('close', () => abort.abort());
    send({ type: 'start', userMessage, title: conversation.title });

    const reply: Message = { id: randomUUID(), role: 'assistant', segments: [], createdAt: now() };
    const keep = () => {
      if (!reply.segments.some((s) => s.text) || !store.conversation(conversation.id)) return false;
      conversation.messages = [...history, reply];
      conversation.updatedAt = now();
      store.save();
      return true;
    };

    const started = performance.now();
    const stats = { retrievalMs: 0 };
    try {
      reply.note = await engine.answer(docs, history, body.effort, abort.signal, (event) => {
        if (event.type === 'segment') reply.segments.push({ text: '', citations: [] });
        else if (event.type === 'text') reply.segments.at(-1)!.text += event.text;
        else reply.segments.at(-1)!.citations.push(event.citation);
        send(event);
      }, stats);
      reply.metrics = { responseMs: Math.round(performance.now() - started), retrievalMs: Math.round(stats.retrievalMs) || undefined };
      abort.signal.throwIfAborted();
      if (!keep()) throw new Error(reply.note ?? 'The model returned an empty answer.');
      send({ type: 'done', message: reply });
    } catch (error) {
      reply.note = abort.signal.aborted ? 'Stopped before finishing.' : 'The answer was interrupted.';
      const saved = keep();
      if (!abort.signal.aborted) {
        console.error(error);
        send({ type: 'error', error: describeError(error), message: saved ? reply : undefined });
      }
    } finally {
      busy.delete(conversation.id);
      answering.set(userId, answering.get(userId)! - 1);
      res.end();
    }
  });

  // Measurements only: the last benchmark run, and timings recorded with real answers.
  app.get('/api/eval', (_req, res) => {
    const mine = store.conversations.filter((c) => c.ownerId === userOf(res).id);
    const file = path.join(store.dir, 'eval', 'results.json');
    const timed = mine.flatMap((c) => c.messages.flatMap((m) => m.metrics ?? []));
    const mean = (values: number[]) => (values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null);
    const searched = timed.flatMap((m) => m.retrievalMs ?? []);
    res.json({
      benchmark: fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null,
      usage: { answers: timed.length, responseMs: mean(timed.map((m) => m.responseMs)), searched: searched.length, retrievalMs: mean(searched) },
    });
  });

  app.use('/api', (_req, _res) => {
    throw new HttpError(404, 'Not found');
  });

  const dist = path.resolve('dist');
  if (fs.existsSync(dist)) app.use(express.static(dist));

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    let status = 500;
    let message = 'Something went wrong on the server';
    if (error instanceof HttpError) ({ status, message } = error);
    else if (error instanceof multer.MulterError) {
      status = 413;
      message = error.code === 'LIMIT_FILE_SIZE' ? `PDFs must be under ${MAX_UPLOAD_BYTES / 1024 / 1024} MB` : error.message;
    } else if (error instanceof z.ZodError) {
      status = 400;
      message = 'Invalid request';
    } else console.error(error);
    res.status(status).json({ error: message });
  });

  return app;
}
