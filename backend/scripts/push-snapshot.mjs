import fs from 'node:fs';
import path from 'node:path';
import { gzip } from 'node:zlib';
import { promisify } from 'node:util';
import { createClient } from '@libsql/client/http';

const gzipAsync = promisify(gzip);

/**
 * Store a database file as the snapshot a deployment starts from.
 *
 * Usage:
 *   DATABASE_SYNC_URL=libsql://<db>.turso.io DATABASE_AUTH_TOKEN=<token>  *     node scripts/push-snapshot.mjs [path/to/database.db]
 *
 * The hosted database holds one row per snapshot, so running this again
 * replaces the snapshot the deployment restores.
 */
const url = process.env.DATABASE_SYNC_URL;
if (!url) {
  process.stderr.write('DATABASE_SYNC_URL is not set.
');
  process.exit(1);
}

// The HTTP transport is used on purpose: the native transport loads a
// platform binary, the HTTP transport needs nothing but JavaScript.
const target = url.startsWith('libsql://') ? 'https://' + url.slice('libsql://'.length) : url;

const file = path.resolve(process.argv[2] ?? 'data/opengtm.db');
if (!fs.existsSync(file)) {
  process.stderr.write('No database file at ' + file + '
');
  process.exit(1);
}

const bytes = fs.readFileSync(file);
if (bytes.length > 10 * 1024 * 1024) {
  process.stderr.write(
    'Warning: the file is ' + Math.round(bytes.length / 1024 / 1024) + ' MB. '
    + 'Every cold start downloads it, so a smaller snapshot stays faster.
',
  );
}

// The deployment reads a packed snapshot, so the bytes that travel are a
// fraction of the size of the database file.
const packed = await gzipAsync(bytes, { level: 6 });

const client = createClient({ url: target, authToken: process.env.DATABASE_AUTH_TOKEN });

const insert = {
  sql:
    'INSERT INTO db_snapshot (name, snapshot, updated_at) VALUES (?, ?, ?)'
    + ' ON CONFLICT(name) DO UPDATE SET snapshot = excluded.snapshot, updated_at = excluded.updated_at',
  args: ['main', packed, new Date().toISOString()],
};

try {
  await client.execute(insert);
} catch (error) {
  // The table only exists once something was stored in it.
  if (!String(error).includes('no such table')) throw error;
  await client.execute(
    'CREATE TABLE IF NOT EXISTS db_snapshot (name TEXT PRIMARY KEY, snapshot BLOB NOT NULL, updated_at TEXT NOT NULL)',
  );
  await client.execute(insert);
}

process.stdout.write(
  'Snapshot stored: ' + bytes.length + ' bytes of database, ' + packed.length + ' bytes sent, from ' + file + '
',
);
process.exit(0);
