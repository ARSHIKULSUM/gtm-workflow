export async function apiGet<T>(path: string): Promise<T> {
  const res = await fetch(path, { cache: 'no-store' });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(detail || ('Request failed: ' + path));
  }
  return (await res.json()) as T;
}

export async function apiSend<T>(path: string, method: 'POST' | 'PATCH' | 'DELETE', body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(detail || ('Request failed: ' + path));
  }
  const text = await res.text();
  if (!text) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    return { result: text } as unknown as T;
  }
}

export function listToCsv(values: string[]): string {
  return values.map((value) => value.trim()).filter(Boolean).join(', ');
}
