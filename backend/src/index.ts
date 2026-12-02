import { buildApp } from './app.js';
import { env } from './config/env.js';
import { runMigrations } from './database/migrate.js';
import { startWorker } from './workers/worker.js';
import { logger } from './utils/logger.js';

const log = logger.child('server');

async function main(): Promise<void> {
  const migrations = runMigrations();
  log.info('database ready', { applied: migrations.applied.length, skipped: migrations.skipped.length });
  const app = await buildApp();
  if (env.WORKER_ENABLED) startWorker();
  await app.listen({ port: env.PORT, host: env.HOST });
  log.info('OpenGTM API listening', { url: 'http://' + env.HOST + ':' + env.PORT });
}

main().catch((err: unknown) => {
  log.error('fatal startup error', { err: String(err) });
  process.exit(1);
});
