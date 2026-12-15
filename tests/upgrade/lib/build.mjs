// Builds the checked-out frontend into a temporary folder (never frontend/dist) and describes the output.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { MissingFixture, ROOT } from './common.mjs';

export function describeBuild(dir) {
  const html = readFileSync(path.join(dir, 'index.html'), 'utf8');
  const attr = (pattern) => [...html.matchAll(pattern)].map(match => match[1]);
  const files = readdirSync(path.join(dir, 'assets')).sort().map(name => {
    const bytes = readFileSync(path.join(dir, 'assets', name));
    return { path: `/assets/${name}`, bytes: bytes.length, gzip9: gzipSync(bytes, { level: 9 }).length };
  });
  const manifestFile = path.join(dir, '.vite', 'manifest.json');
  return {
    dir,
    html,
    entry: attr(/<script\b[^>]*\btype="module"[^>]*\bsrc="([^"]+)"/g)[0] ?? null,
    styles: attr(/<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"/g),
    preloads: attr(/<link\b[^>]*\brel="modulepreload"[^>]*\bhref="([^"]+)"/g),
    files,
    manifest: existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, 'utf8')) : null,
  };
}

/** One build per runner process and label; the folder is removed when the runner exits. */
export function buildFrontend(t, { label = 'current' } = {}) {
  const key = `build:${label}`;
  if (t.shared[key]) return t.shared[key];
  const vite = path.join(ROOT, 'frontend', 'node_modules', 'vite', 'bin', 'vite.js');
  if (!existsSync(vite)) throw new MissingFixture('frontend/node_modules (npm --prefix frontend ci)');
  const outDir = mkdtempSync(path.join(os.tmpdir(), `verify-dist-${label}-`));
  process.on('exit', () => rmSync(outDir, { recursive: true, force: true }));
  const result = spawnSync(process.execPath, [vite, 'build', '--outDir', outDir, '--emptyOutDir', '--manifest'], {
    cwd: path.join(ROOT, 'frontend'), encoding: 'utf8', windowsHide: true,
  });
  if (result.status !== 0) throw new Error(`vite build failed:\n${(result.stderr || result.stdout || '').slice(-2000)}`);
  const build = describeBuild(outDir);
  t.shared[key] = build;
  return build;
}
