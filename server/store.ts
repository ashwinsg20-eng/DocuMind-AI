import fs from 'node:fs';
import path from 'node:path';
import type { Conversation, DocumentMeta } from '../shared/types';

interface Db {
  documents: DocumentMeta[];
  conversations: Conversation[];
}

/** A small JSON-file store. Writes go to a temp file first so a crash cannot truncate the data. */
export class Store {
  private db: Db;
  private readonly file: string;
  readonly uploadDir: string;
  readonly dir: string;

  constructor(dir: string) {
    this.dir = dir;
    this.uploadDir = path.join(dir, 'uploads');
    this.file = path.join(dir, 'db.json');
    fs.mkdirSync(this.uploadDir, { recursive: true });
    this.db = fs.existsSync(this.file)
      ? (JSON.parse(fs.readFileSync(this.file, 'utf8')) as Db)
      : { documents: [], conversations: [] };
  }

  save() {
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.db));
    fs.renameSync(tmp, this.file);
  }

  get documents() {
    return this.db.documents;
  }
  get conversations() {
    return this.db.conversations;
  }

  document(id: string) {
    return this.db.documents.find((d) => d.id === id);
  }
  conversation(id: string) {
    return this.db.conversations.find((c) => c.id === id);
  }
  /** Each account's files, search index and OCR cache live apart. */
  userDir(ownerId?: string) {
    return ownerId ? path.join(this.dir, 'users', ownerId) : this.dir;
  }
  pdfPath({ id, ownerId }: Pick<DocumentMeta, 'id' | 'ownerId'>) {
    return path.join(this.userDir(ownerId), 'uploads', `${id}.pdf`);
  }

  /** Moves data saved before accounts existed to one account. Returns the number of documents. */
  claim(ownerId: string) {
    const documents = this.db.documents.filter((d) => !d.ownerId);
    const conversations = this.db.conversations.filter((c) => !c.ownerId);
    if (!documents.length && !conversations.length) return 0;
    const home = this.userDir(ownerId);
    fs.mkdirSync(path.join(home, 'uploads'), { recursive: true });
    for (const doc of documents) {
      const from = this.pdfPath(doc);
      if (fs.existsSync(from)) fs.renameSync(from, this.pdfPath({ id: doc.id, ownerId }));
      // Rebuilt on first use, with the owner recorded on each vector.
      fs.rmSync(path.join(this.dir, 'index', `${doc.id}.json`), { force: true });
      doc.ownerId = ownerId;
    }
    const ocr = path.join(this.dir, 'ocr');
    if (fs.existsSync(ocr)) {
      // File by file and never over an existing one, so an interrupted run can be repeated.
      fs.mkdirSync(path.join(home, 'ocr'), { recursive: true });
      for (const name of fs.readdirSync(ocr)) {
        const to = path.join(home, 'ocr', name);
        if (!fs.existsSync(to)) fs.renameSync(path.join(ocr, name), to);
      }
    }
    for (const conversation of conversations) conversation.ownerId = ownerId;
    this.save();
    return documents.length;
  }

  deleteDocument(id: string) {
    const doc = this.document(id);
    this.db.documents = this.db.documents.filter((d) => d.id !== id);
    this.db.conversations = this.db.conversations.filter((c) => c.documentId !== id);
    for (const c of this.db.conversations) if (c.documentIds) c.documentIds = c.documentIds.filter((d) => d !== id);
    if (doc) fs.rmSync(this.pdfPath(doc), { force: true });
    this.save();
  }

  deleteConversation(id: string) {
    this.db.conversations = this.db.conversations.filter((c) => c.id !== id);
    this.save();
  }
}
