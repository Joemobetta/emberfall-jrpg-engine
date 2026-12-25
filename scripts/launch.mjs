#!/usr/bin/env node
/**
 * Launcher for the browser build.
 * Builds dist/ if needed, starts the local Node server, and opens the game URL.
 * Pass --editor to open the desktop editor (/editor.html) instead of the game.
 * Pass --build to force a fresh build. Set BROWSER_OPEN=0 in headless sessions.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const forceBuild = args.has('--build');
const openEditor = args.has('--editor');
const indexHtml = path.join(ROOT, 'dist', 'index.html');
const editorHtml = path.join(ROOT, 'dist', 'editor.html');
const viteBin = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');

if (forceBuild || !fs.existsSync(indexHtml) || !fs.existsSync(editorHtml)) {
  console.log('Building the game and editor...');
  const res = spawnSync(process.execPath, [viteBin, 'build'], { cwd: ROOT, stdio: 'inherit' });
  if (res.status !== 0) process.exit(res.status ?? 1);
}

const serverArgs = ['server.mjs'];
if (openEditor) serverArgs.push('--editor');
if (process.env.BROWSER_OPEN !== '0' && !args.has('--no-open')) serverArgs.push('--open');
const child = spawn(process.execPath, serverArgs, { cwd: ROOT, stdio: 'inherit', env: process.env });
child.on('exit', (code) => process.exit(code ?? 0));
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => child.kill(sig));
}
