// pdf.js loads fonts, CMaps and image decoders at runtime; serve them from our own origin.
import { cpSync, mkdirSync } from 'node:fs';

mkdirSync('public/pdfjs', { recursive: true });
for (const dir of ['cmaps', 'standard_fonts', 'wasm']) {
  cpSync(`node_modules/pdfjs-dist/${dir}`, `public/pdfjs/${dir}`, { recursive: true });
}
