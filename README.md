# DocuMind AI

Ask questions about your PDFs and jump from each answer to the passage that supports it. Documents, search and the language model stay on your computer; only sign-in uses an online service.

![Comparing a text PDF with a scanned one](docs/screenshot.png)

*The documents shown are fictional.*

## Features

- **Cited answers.** Each citation opens the right file and page and highlights the passage, on scanned pages too.
- **Answers checked against the text.** Sentences the document does not support are removed before they reach the screen.
- **Hybrid retrieval.** BM25 and vector search are fused, then reranked by a cross-encoder.
- **Tables and forms.** Fields such as totals, dates and names are read directly, without the language model.
- **Local OCR.** Pages without selectable text are read with Tesseract and cached.
- **Several documents.** Ask up to five PDFs at once, or compare amounts, durations, dates and names.
- **Accounts.** Sign-up, login, password reset and separate storage for each user, with Supabase Auth.
- **Evaluation dashboard.** Shows results from a benchmark you can run yourself.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI["React app<br/>PDF viewer and chat"]
  end
  Auth["Supabase Auth<br/>(online)"]
  subgraph Computer["Your computer, loopback only"]
    API["Express API :8787<br/>token check, ownership, rate limits"]
    subgraph Pipeline["RAG pipeline"]
      Extract["Text and layout extraction<br/>pdf.js"]
      OCR["OCR for scanned pages<br/>Tesseract"]
      Fields["Fields and tables"]
      Search["BM25 + vectors<br/>rank fusion, reranking"]
      Verify["Verification<br/>and citations"]
    end
    Ollama["Ollama :11434<br/>qwen2.5:1.5b, nomic-embed-text"]
    Qdrant[("Qdrant :6333<br/>vectors by owner and document")]
    Files[("data/users/&lt;id&gt;<br/>PDFs, index, OCR cache")]
  end
  UI -- "sign in, refresh" --> Auth
  UI -- "bearer token" --> API
  API -- "validate token" --> Auth
  API --> Extract
  Extract -. "no text found" .-> OCR
  Extract --> Fields
  Extract --> Search
  OCR --> Fields
  OCR --> Search
  Search <--> Qdrant
  Search -- "embeddings" --> Ollama
  Search -- "passages" --> Ollama
  Ollama -- "draft answer" --> Verify
  Fields -- "direct answer" --> Verify
  Verify -- "streamed answer" --> UI
  API --> Files
```

1. **Extract.** Text is read with its position, so table rows and label/value pairs stay together. Pages without text go through OCR.
2. **Index.** Pages are split into overlapping passages that never cross a page, then embedded and stored in Qdrant.
3. **Retrieve.** BM25 and vector results are merged with Reciprocal Rank Fusion and reranked by `ms-marco-MiniLM-L-6-v2`.
4. **Answer.** Questions that a field or table settles are answered from it. The rest go to the local model.
5. **Verify.** Figures, names, negations and wording are compared with the source. Quoted text is copied from the PDF, not from the model.

With several documents, each one is answered on its own and code does the comparing, so facts from one file are not attributed to another.

## Setup

You need [Node.js](https://nodejs.org) 22 or later, [Ollama](https://ollama.com), about 3 GB of disk space and a free [Supabase](https://supabase.com) project. Tested on Windows 11 on a 16 GB laptop without a dedicated GPU; other systems are untested.

1. Install the packages, Qdrant and the models:

   ```bash
   npm install
   npm run setup:qdrant
   ollama pull qwen2.5:1.5b
   ollama pull nomic-embed-text
   ```

2. In Supabase, open **Authentication > URL Configuration**. Set the site URL and a redirect URL to `http://localhost:5175`. Keep email confirmation on.

3. Copy `.env.example` to `.env` and add the project URL and the **publishable** key. Never use a secret or `service_role` key; the server refuses to start with one.

4. Start the app:

   - **Windows:** double-click `start-documind.bat`. It checks the requirements, starts Ollama if needed and opens the browser.
   - **Any system:** start Ollama, then run `npm run dev`.

Open http://localhost:5175. The reranker and OCR models (about 30 MB) download on first use.

## Benchmark

`npm run eval` measures retrieval and answers on labeled questions about fictional documents. The app's own data is not used.

Retrieval on the main set (24 answerable questions, 25 passages):

| Method | Recall@1 | Recall@3 | Recall@5 | MRR | Median latency |
| --- | --- | --- | --- | --- | --- |
| BM25 | 62.5% | 85.4% | 89.6% | 0.765 | 3 ms |
| Vector | 87.5% | 100.0% | 100.0% | 0.958 | 48 ms |
| Hybrid + rerank | 91.7% | 100.0% | 100.0% | 0.979 | 171 ms |

Answers with `qwen2.5:1.5b`, measured on 2026-12-21:

| | Main set | Held-out set |
| --- | --- | --- |
| Questions (answerable / unanswerable) | 24 / 8 | 12 / 8 |
| Answer accuracy | 95.8% | 83.3% |
| Citations to the correct page | 100.0% | 100.0% |
| Unanswerable questions rejected | 100.0% | 87.5% |
| Median response time | 2.9 s | 2.2 s |

The app was tuned while looking at the main set, so the held-out set is the better guide to new documents. It is not fully independent either: one of its early failures led to a verification rule. Both sets are small and synthetic, and results vary slightly between runs.

`npm run eval -- --set holdout` runs the held-out set and `npm run eval -- --retrieval` skips the answers.

## Security

- Every API route needs a valid Supabase session. Another user's document or chat looks like one that does not exist.
- PDFs, indexes and OCR results are stored per user, and vector searches filter by user and document.
- Uploads must be readable PDFs of at most 22 MB and 300 pages. Uploads, questions and failed sign-ins are rate limited.
- Text from PDFs is passed to the model as untrusted data, and links in answers are not clickable.
- All services listen on this computer only. Do not expose them: this setup has no HTTPS, and Ollama and Qdrant have no password.

## Limitations

- **Small model.** It sometimes refuses questions the document answers, and paraphrases can be clumsy. Check the cited passage for anything important.
- **Rule-based verification.** It can miss a wrong claim that closely resembles the source.
- **Comparisons only across documents.** It compares one value per file and cannot reason freely across them.
- **OCR.** English only, and characters can be misread.
- **Long documents.** Summaries read passages sampled from the file, not all of it.
- **Prompt injection.** The risk from hostile PDFs is reduced, not removed.
- **Storage.** Files are not encrypted on disk. A revoked session can work for up to 30 seconds.

## Development

| Command | Purpose |
| --- | --- |
| `npm run dev` | Qdrant, API and web app with reload |
| `npm test` | All tests. Those that need Ollama and Qdrant are skipped when these are not running |
| `npm run eval` | Benchmark |
| `npm run typecheck` | TypeScript check |
| `npm run build` | Production build in `dist/` |
| `npm start` | API and built app together on port 8787 |

| Folder | Contents |
| --- | --- |
| `server/` | API, authentication and storage |
| `server/rag/` | Extraction, OCR, retrieval, answering and verification |
| `src/` | React interface |
| `shared/` | Types used by both sides |
| `eval/` | Labeled questions and the benchmark |
| `scripts/` | Setup and startup |
| `data/` | Your documents and chats. Created at run time and never committed |

`DOCUMIND_OWNER_EMAIL` in `.env` is only needed when upgrading from a version without accounts: documents saved back then move to that confirmed address.
