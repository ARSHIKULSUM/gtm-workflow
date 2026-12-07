import { describe, expect, it } from 'vitest';
import { mayOverwriteStore } from '../src/database/persistence.js';

/**
 * A local instance must never replace the workspace in the store with a
 * database that holds less work.
 *
 * An instance that restored the snapshot may write over it. An instance that
 * did not restore it has to prove that it holds at least as much work, or an
 * empty local database replaces the stored workspace.
 */
describe('writing over the snapshot in the store', () => {
  it('writes when the store holds nothing', () => {
    expect(mayOverwriteStore(null, null, false)).toBe(true);
  });

  it('writes when the store holds the snapshot this instance restored', () => {
    expect(mayOverwriteStore('2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', false)).toBe(true);
  });

  it('writes when the store is newer and this instance holds as much work', () => {
    expect(mayOverwriteStore('2026-01-02T00:00:00.000Z', '2026-01-01T00:00:00.000Z', true)).toBe(true);
  });

  it('does not write when the store is newer and this instance holds less', () => {
    expect(mayOverwriteStore('2026-01-02T00:00:00.000Z', '2026-01-01T00:00:00.000Z', false)).toBe(false);
  });

  it('does not write when this instance never restored the snapshot and holds less', () => {
    // The case that emptied the workspace: a local database that was never
    // restored, holding no work, writing over the stored one.
    expect(mayOverwriteStore('2026-01-02T00:00:00.000Z', null, false)).toBe(false);
  });
});
