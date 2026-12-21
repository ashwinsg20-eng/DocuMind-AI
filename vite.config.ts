import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const apiPort = Number(process.env.PORT ?? 8787);
const api = { '/api': `http://127.0.0.1:${apiPort}` };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: Number(process.env.WEB_PORT ?? 5175),
    strictPort: true, proxy: api },
  preview: { proxy: api },
});
