import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    setupFiles: ['./tests/setup.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // Every test file shares the same SQLite database and several of them
    // truncate shared tables in their setup. Running the files sequentially
    // removes the race between them.
    fileParallelism: false,
  },
});
