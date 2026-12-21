// Runs the local Qdrant next to the app, bound to this computer only.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

const exe = path.resolve('.qdrant', process.platform === 'win32' ? 'qdrant.exe' : 'qdrant');
const running = await fetch('http://127.0.0.1:6333/collections').then((r) => r.ok, () => false);

if (running) {
  console.log('Qdrant is already running on 6333.');
  setInterval(() => {}, 1 << 30);
} else if (!existsSync(exe)) {
  console.error('Qdrant is not installed. Run: npm run setup:qdrant');
  process.exit(1);
} else {
  const child = spawn(exe, ['--disable-telemetry'], {
    cwd: path.resolve('.qdrant'),
    stdio: 'inherit',
    env: {
      ...process.env,
      QDRANT__SERVICE__HOST: '127.0.0.1',
      QDRANT__STORAGE__STORAGE_PATH: path.resolve(process.env.DATA_DIR ?? 'data', 'qdrant'),
      QDRANT__LOG_LEVEL: 'WARN',
    },
  });
  child.on('exit', (code) => process.exit(code ?? 0));
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
}
