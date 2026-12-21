import { createApp } from './app';
import { supabaseVerifier } from './security';
import { RagEngine } from './rag/engine';
import { Store } from './store';

const port = Number(process.env.PORT ?? 8787);
const dataDir = process.env.DATA_DIR ?? 'data';
const store = new Store(dataDir);
const verify = supabaseVerifier(process.env.VITE_SUPABASE_URL, process.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? process.env.VITE_SUPABASE_ANON_KEY);
if (!verify) console.warn('Sign-in is not configured (see .env.example): every API request will be refused.');
else if (!process.env.DOCUMIND_OWNER_EMAIL && store.documents.some((d) => !d.ownerId)) console.warn('Set DOCUMIND_OWNER_EMAIL to claim the documents saved before accounts existed.');
const app = createApp(store, new RagEngine(store), { verify, ownerEmail: process.env.DOCUMIND_OWNER_EMAIL });

// Loopback only: there is no authentication, so do not expose this on a network.
app.listen(port, '127.0.0.1', (error?: Error) => {
  if (error) throw error;
  console.log(`DocuMind API on http://127.0.0.1:${port}`);
});
