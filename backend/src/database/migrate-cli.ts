import { runMigrations } from './migrate.js';

const reset = process.argv.includes('--reset');
const result = runMigrations({ reset });
process.stdout.write(`Migrations applied: ${result.applied.length}, skipped: ${result.skipped.length}\n`);
process.exit(0);
