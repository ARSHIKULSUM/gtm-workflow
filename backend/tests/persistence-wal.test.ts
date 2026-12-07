import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { clearWriteAheadLogs } from '../src/database/persistence.js';

/**
 * The log beside a restored database.
 *
 * The database runs in write-ahead mode, and the snapshot is taken with the
 * backup API, so the restored file is in write-ahead mode too. A log that was
 * written for another database is replayed over that file when SQLite opens
 * it, and the restored database then reads as the empty database the log
 * belongs to. The restore has to remove the log before it writes the file.
 */

async function makeDatabase(rows: number): Promise<{ file: string; db: Database.Database }> {
  const file = path.join(os.tmpdir(), 'opengtm-wal-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.db');
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.exec('CREATE TABLE companies (id TEXT PRIMARY KEY, name TEXT)');
  const insert = db.prepare('INSERT INTO companies (id, name) VALUES (?, ?)');
  for (let index = 0; index < rows; index += 1) insert.run(String(index), 'Company ' + index);
  return { file, db };
}

function countRows(file: string): number {
  const db = new Database(file);
  try {
    return (db.prepare('SELECT COUNT(*) AS count FROM companies').get() as { count: number }).count;
  } finally {
    db.close();
  }
}

describe('a database that is put back', () => {
  it('is clobbered by a log that was written for another database', async () => {
    const good = await makeDatabase(50);
    const empty = await makeDatabase(0);
    const restored = good.file + '.restored';
    await good.db.backup(restored);
    // The log of the empty database is still beside the path.
    fs.copyFileSync(empty.file + '-wal', restored + '-wal');
    fs.copyFileSync(empty.file + '-shm', restored + '-shm');

    expect(countRows(restored)).toBe(0);
    good.db.close();
    empty.db.close();
  });

  it('keeps its rows when the log beside it is removed', async () => {
    const good = await makeDatabase(50);
    const empty = await makeDatabase(0);
    const restored = good.file + '.restored';
    await good.db.backup(restored);
    fs.copyFileSync(empty.file + '-wal', restored + '-wal');
    fs.copyFileSync(empty.file + '-shm', restored + '-shm');

    clearWriteAheadLogs(restored);
    expect(fs.existsSync(restored + '-wal')).toBe(false);
    expect(fs.existsSync(restored + '-shm')).toBe(false);

    expect(countRows(restored)).toBe(50);
    good.db.close();
    empty.db.close();
  });
});
