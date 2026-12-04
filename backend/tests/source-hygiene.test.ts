import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(__dirname, '..', '..');
const SCAN_DIRS = ['backend/src', 'backend/tests', 'backend/scripts', 'frontend/app', 'frontend/lib', 'frontend/components', 'database', 'docs', 'workflows'];
const EXTENSIONS = ['.ts', '.tsx', '.js', '.mjs', '.json', '.sql', '.md', '.sh'];
const SKIP = new Set(['node_modules', '.next', 'dist', 'data', '.git']);

function walk(dir: string, out: string[] = []): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (SKIP.has(entry)) continue;
    const full = join(dir, entry);
    let stats;
    try {
      stats = statSync(full);
    } catch {
      continue;
    }
    if (stats.isDirectory()) walk(full, out);
    else if (EXTENSIONS.some((ext) => entry.endsWith(ext))) out.push(full);
  }
  return out;
}

describe('source hygiene', () => {
  it('contains no raw control characters in the source files', () => {
    // A backslash escape that is written as a raw control byte still compiles
    // as a regex, so it fails silently instead of failing loudly. This guards
    // against that happening again.
    const offenders: string[] = [];
    for (const dir of SCAN_DIRS) {
      for (const file of walk(join(ROOT, dir))) {
        const content = readFileSync(file, 'utf8');
        const match = content.match(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/);
        if (match) {
          offenders.push(relative(ROOT, file) + ' contains U+' + match[0]!.codePointAt(0)!.toString(16).padStart(4, '0'));
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('does not import the hosted store client while the module loads', () => {
    // The client is only needed when a hosted store is configured. A static
    // import makes a missing package stop the whole application from
    // starting, even for a local run that never reaches the hosted store.
    const file = join(ROOT, 'backend/src/database/persistence.ts');
    const content = readFileSync(file, 'utf8');
    expect(content).not.toMatch(/^import\s+\{[^}]*createClient[^}]*\}\s+from\s+'@libsql\/client\/http'/m);
    expect(content).toContain("await import('@libsql/client/http')");
  });

  it('keeps the n8n workflow definitions valid JSON', async () => {
    const { readFileSync: read } = await import('node:fs');
    const files = walk(join(ROOT, 'workflows')).filter((file) => file.endsWith('.json'));
    expect(files.length).toBeGreaterThanOrEqual(5);
    for (const file of files) {
      const parsed = JSON.parse(read(file, 'utf8'));
      expect(parsed.name).toBeTruthy();
      expect(Array.isArray(parsed.nodes)).toBe(true);
      expect(Array.isArray(parsed.edges)).toBe(true);
      for (const edge of parsed.edges) {
        const ids = new Set(parsed.nodes.map((node: { id: string }) => node.id));
        expect(ids.has(edge.from)).toBe(true);
        expect(ids.has(edge.to)).toBe(true);
      }
    }
  });
});
