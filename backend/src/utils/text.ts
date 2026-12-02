/** Strip legal suffixes and punctuation so company names can be compared. */
export function normalizeCompanyName(name: string | null | undefined): string {
  if (!name) return '';
  return name
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\b(inc|inc\.|llc|l\.l\.c\.|ltd|ltd\.|limited|corp|corp\.|corporation|co|co\.|company|gmbh|plc|plc\.|ag|sa|sas|oy|ab|as|aps|bv|b\.v\.|nv|n\.v\.|pte|pty|sl|oy\.|kk|pte\. ltd\.|private limited|group|holdings|holding)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function normalizePersonName(name: string | null | undefined): string {
  if (!name) return '';
  return name
    .toLowerCase()
    .replace(/[^a-z\s'-]/g, ' ')
    .replace(/\b(mr|mrs|ms|dr|prof|professor|sir|madam)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function splitFullName(fullName: string): { firstName: string; lastName: string } {
  const cleaned = fullName.replace(/\s+/g, ' ').trim();
  const parts = cleaned.split(' ').filter(Boolean);
  if (parts.length === 0) return { firstName: '', lastName: '' };
  if (parts.length === 1) return { firstName: parts[0], lastName: '' };
  return { firstName: parts[0], lastName: parts.slice(1).join(' ') };
}

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function titleCase(value: string): string {
  return value.replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Extract a JSON object from an LLM response that may be wrapped in prose or fences.
 * Returns null when nothing parseable is found - callers must never invent values.
 */
export function extractJson<T = unknown>(raw: string): T | null {
  if (!raw) return null;
  let text = raw.trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence?.[1]) text = fence[1].trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) return null;
  const slice = text.slice(start, end + 1);
  try {
    return JSON.parse(slice) as T;
  } catch {
    // Retry with a lenient repair pass (trailing commas, smart quotes).
    try {
      const repaired = slice.replace(/,\s*([}\]])/g, '$1').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"');
      return JSON.parse(repaired) as T;
    } catch {
      return null;
    }
  }
}

export function truncate(value: string, max = 300): string {
  if (!value) return '';
  return value.length <= max ? value : value.slice(0, max - 1).trimEnd() + '\u2026';
}

export function cleanText(value: string | null | undefined): string {
  if (!value) return '';
  return value.replace(/\s+/g, ' ').trim();
}
