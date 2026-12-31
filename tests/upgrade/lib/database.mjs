// The preview's database seen from outside: the temporary SQLite file of tests/browser/preview-server.py.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { waitFor } from './common.mjs';

/** The database file of a preview, from the line its fixture prints. */
export async function databaseOf(preview) {
  const folder = await waitFor(() => readFileSync(preview.logFile, 'utf8').match(/^ISOLATED_PREVIEW_DATA=(.+)$/m)?.[1].trim(), 15_000,
    'the preview did not print ISOLATED_PREVIEW_DATA');
  return path.join(folder, 'preview.db');
}

export function withDb(file, fn) {
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA busy_timeout = 10000');
    return fn(db);
  } finally {
    db.close();
  }
}

/** Every table and index as it was made, and the rows of every table: what one release left, to compare with another. */
export const contentsOf = file => withDb(file, db => Object.fromEntries(
  db.prepare("SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all().map(({ type, name, sql }) =>
    [name, { sql, rows: type === 'table' ? db.prepare(`SELECT * FROM "${name}"`).all().map(row => JSON.stringify(row)).sort() : null }])));
