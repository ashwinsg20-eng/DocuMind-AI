// Downloads the official Qdrant binary into .qdrant/ (no Docker needed).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const target = { win32: 'x86_64-pc-windows-msvc.zip', linux: 'x86_64-unknown-linux-gnu.tar.gz', darwin: `${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}-apple-darwin.tar.gz` }[process.platform];
const dir = path.resolve('.qdrant');
const exe = path.join(dir, process.platform === 'win32' ? 'qdrant.exe' : 'qdrant');

if (existsSync(exe)) {
  console.log('Qdrant is already installed.');
} else {
  mkdirSync(dir, { recursive: true });
  const res = await fetch(`https://github.com/qdrant/qdrant/releases/latest/download/qdrant-${target}`);
  if (!res.ok) throw new Error(`Download failed: ${res.status}`);
  const archive = path.join(dir, `download-${target}`);
  writeFileSync(archive, Buffer.from(await res.arrayBuffer()));
  // Windows ships bsdtar, which reads zip files. Use it explicitly: Git's tar cannot.
  const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar';
  execFileSync(tar, ['-xf', archive, '-C', dir]);
  rmSync(archive);
  console.log('Qdrant installed.');
}
