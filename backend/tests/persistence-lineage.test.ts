import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { databaseHoldsAtLeastAsMuch } from '../src/database/persistence.js';

const TABLES = ['companies', 'contacts', 'enrichment_records', 'buying_signals'];

function makeDatabase(rows: number): string {
  const file = path.join(os.tmpdir(), 'opengtm-lineage-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.db');
  const db = new Database(file);
  for (const table of TABLES) {
    db.exec('CREATE TABLE ' + table + ' (id TEXT PRIMARY KEY)');
    const insert = db.prepare('INSERT INTO ' + table + ' (id) VALUES (?)');
    for (let index = 0; index < rows; index += 1) insert.run(table + '-' + index);
  }
  db.close();
  return file;
}

describe('comparing the work of two databases', () => {
  it('says a database that holds as much is not behind', () => {
    const local = makeDatabase(5);
    const stored = makeDatabase(5);
    const bytes = fs.readFileSync(stored);
    expect(databaseHoldsAtLeastAsMuch(local, bytes)).toBe(true);
    fs.rmSync(local, { force: true });
    fs.rmSync(stored, { force: true });
  });

  it('says a database that holds more is not behind', () => {
    const local = makeDatabase(9);
    const stored = makeDatabase(5);
    const bytes = fs.readFileSync(stored);
    expect(databaseHoldsAtLeastAsMuch(local, bytes)).toBe(true);
    fs.rmSync(local, { force: true });
    fs.rmSync(stored, { force: true });
  });

  it('says a database that holds less is behind', () => {
    const local = makeDatabase(2);
    const stored = makeDatabase(5);
    const bytes = fs.readFileSync(stored);
    expect(databaseHoldsAtLeastAsMuch(local, bytes)).toBe(false);
    fs.rmSync(local, { force: true });
    fs.rmSync(stored, { force: true });
  });

  it('says it cannot tell when the snapshot is not a database', () => {
    const local = makeDatabase(5);
    expect(databaseHoldsAtLeastAsMuch(local, Buffer.from('not a database'))).toBe(false);
    fs.rmSync(local, { force: true });
  });
});
