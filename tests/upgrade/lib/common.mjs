import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export class MissingFixture extends Error {
  constructor(what) {
    super(`missing fixture: ${what}`);
    this.name = 'MissingFixture';
  }
}

export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Polls until check() returns a truthy value; an error thrown with .fatal stops waiting at once.
export async function waitFor(check, timeoutMs, message) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      if (error?.fatal) throw error;
      last = error;
    }
    await sleep(250);
  }
  throw new Error(`${message}${last ? ` (last error: ${last.message})` : ''}`);
}

export function killTree(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  } else {
    try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill('SIGTERM'); }
  }
}
