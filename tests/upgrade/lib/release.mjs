// A released revision as a runnable fixture tree: its files exactly as the repository stores them (no line-ending
// conversion, so the bundle is byte for byte what a Linux checkout serves), plus this checkout's loopback-only
// preview wrapper (tests/upgrade/fixture), which older releases predate. startPreview(t, { root }) runs its backend.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './common.mjs';

export const RELEASE_V2_47_1 = 'f279ca474d2661d679de2a7d24b00a8bb33df542';

export function extractRelease(commit, dir) {
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`a release is a full commit SHA: ${commit}`);
  mkdirSync(dir, { recursive: true });
  const archive = `${dir}.tar`;
  const git = spawnSync('git', ['-c', 'core.autocrlf=false', '-c', 'core.eol=lf', 'archive', '--format=tar', '-o', archive, commit],
    { cwd: ROOT, encoding: 'utf8', timeout: 120_000, windowsHide: true });
  if (git.status !== 0) throw new Error(`git archive ${commit}: ${git.stderr || git.error?.message}`);
  // A relative name: the tar of Git Bash takes "C:\..." for a file on a computer called C.
  const tar = spawnSync('tar', ['-xf', `../${path.basename(archive)}`], { cwd: dir, encoding: 'utf8', timeout: 300_000, windowsHide: true });
  rmSync(archive, { force: true });
  if (tar.status !== 0) throw new Error(`extracting ${commit}: ${tar.stderr || tar.error?.message}`);
  if (existsSync(path.join(dir, '.env'))) throw new Error('a release tree must not contain a .env');
  const assets = path.join(dir, 'frontend', 'dist', 'assets');
  for (const name of readdirSync(assets)) {
    const blob = spawnSync('git', ['cat-file', 'blob', `${commit}:frontend/dist/assets/${name}`], { cwd: ROOT, timeout: 30_000, maxBuffer: 64 << 20, windowsHide: true });
    if (blob.status !== 0 || !blob.stdout.equals(readFileSync(path.join(assets, name)))) throw new Error(`${name} differs from the repository's bytes`);
  }
  const fixture = path.join(dir, 'tests', 'upgrade', 'fixture');
  mkdirSync(fixture, { recursive: true });
  for (const file of ['isolated_preview.py', 'egress_guard.py']) cpSync(path.join(ROOT, 'tests', 'upgrade', 'fixture', file), path.join(fixture, file));
  return { root: dir, dist: path.join(dir, 'frontend', 'dist') };
}
