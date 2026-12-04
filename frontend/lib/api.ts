/**
 * How long a request waits for an API that is still starting.
 *
 * A cold start restores the database from the hosted store before the
 * application answers, and the entrypoint says so with a 503 and "still
 * starting". Waiting for it here keeps every page from showing an error for
 * something that is only a moment of starting up.
 */
const STARTING_TIMEOUT_MS = 90_000;
const STARTING_RETRY_MS = 2_000;

export async function apiGet<T>(path: string): Promise<T> {
  const deadline = Date.now() + STARTING_TIMEOUT_MS;
  for (;;) {
    const res = await fetch(path, { cache: 'no-store' });
    const text = await res.text();
    if (res.ok) {
      return (text ? JSON.parse(text) : {}) as T;
    }
    if (res.status === 503 && text.includes('still starting') && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, STARTING_RETRY_MS));
      continue;
    }
    throw new Error(text || ('Request failed: ' + path));
  }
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

/**
 * Split a comma separated text field into a list.
 *
 * The list fields of the ICP profile and the product profile are arrays
 * everywhere else: in the API, in the database and in the type definitions.
 * The form keeps them in one text field, so this turns "VP of Sales, Head of
 * Sales" back into ["VP of Sales", "Head of Sales"] before it is sent.
 */
export function splitCsv(value: string): string[] {
  return value.split(',').map((item) => item.trim()).filter(Boolean);
}
