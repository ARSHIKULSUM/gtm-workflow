import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { backendRoot, repoRoot, sqlite } from './client.js';
import { logger } from '../utils/logger.js';

const log = logger.child('migrate');

/**
 * Locate the plain SQL migration files.
 *
 * They live in "backend/database/migrations", inside the service root, so the
 * path is static and the bundler can trace the .sql files into the function.
 * The relative path is the same from the source tree ("src/database") and from
 * the compiled output ("dist/database").
 */
export function resolveMigrationsDir(): string {
  const candidates = [
    // From the source tree (src/database) and from the compiled output
    // (dist/src/database) - the two depths the file can sit at.
    fileURLToPath(new URL('../../database/migrations/', import.meta.url)),
    fileURLToPath(new URL('../../../database/migrations/', import.meta.url)),
    path.join(backendRoot, 'database', 'migrations'),
    path.join(repoRoot, 'backend', 'database', 'migrations'),
    path.join(process.cwd(), 'database', 'migrations'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error('Could not locate database/migrations directory');
}

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

export function runMigrations(options: { reset?: boolean } = {}): MigrationResult {
  const result: MigrationResult = { applied: [], skipped: [] };
  if (options.reset) {
    sqlite.exec(`
      DROP TABLE IF EXISTS icp_profiles;
      DROP TABLE IF EXISTS company_icp_evaluations;
      DROP TABLE IF EXISTS enrichment_records;
      DROP TABLE IF EXISTS email_records;
      DROP TABLE IF EXISTS phone_records;
      DROP TABLE IF EXISTS qualification_scores;
      DROP TABLE IF EXISTS company_technologies;
      DROP TABLE IF EXISTS contacts;
      DROP TABLE IF EXISTS companies;
      DROP TABLE IF EXISTS workflow_jobs;
      DROP TABLE IF EXISTS provider_usage;
      DROP TABLE IF EXISTS audit_logs;
      DROP TABLE IF EXISTS suppression_list;
      DROP TABLE IF EXISTS merge_log;
      DROP TABLE IF EXISTS http_cache;
      DROP TABLE IF EXISTS app_settings;
      DROP TABLE IF EXISTS apify_runs;
      DROP TABLE IF EXISTS email_drafts;
      DROP TABLE IF EXISTS buying_signals;
      DROP TABLE IF EXISTS research_sources;
      DROP TABLE IF EXISTS research_reports;
      DROP TABLE IF EXISTS product_profiles;
      DROP TABLE IF EXISTS _migrations;
    `);
    log.info('database reset');
  }

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS _migrations (
      name TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const dir = resolveMigrationsDir();
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  const done = new Set<string>(
    (sqlite.prepare('SELECT name FROM _migrations').all() as { name: string }[]).map((r) => r.name),
  );

  for (const file of files) {
    if (done.has(file)) {
      result.skipped.push(file);
      continue;
    }
    const sqlText = fs.readFileSync(path.join(dir, file), 'utf8');
    const tx = sqlite.transaction(() => {
      sqlite.exec(sqlText);
      sqlite.prepare('INSERT INTO _migrations (name) VALUES (?)').run(file);
    });
    tx();
    result.applied.push(file);
    log.info('migration applied', { file });
  }
  return result;
}
