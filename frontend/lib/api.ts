/**
 * How long a request waits for an API that is still starting.
 *
 * A cold start restores the database from the hosted store before the
 * application answers, and the entrypoint says so with a 503 and "still
 * starting". Waiting for it here keeps every page from showing an error for
 * something that is only a moment of starting up.
 */
const STARTING_TIMEOUT_MS = 150_000;
const STARTING_RETRY_MS = 2_000;

/**
 * Whether the API answered because it is still starting.
 *
 * The backend holds a request that arrives during its start-up, and answers
 * with 503 and "still starting" when it cannot become ready in time. The
 * request never reached the application, so sending it again is safe: a write
 * that was refused this way did not happen.
 */
function isStillStarting(status: number, body: string): boolean {
  return status === 503 && body.includes('still starting');
}

/**
 * A message a person can read.
 *
 * The API answers with JSON, and the raw body would put
 * {"error":"...","startup":{...}} in front of the user.
 */
function errorMessage(body: string, fallback: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: unknown };
    if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) return parsed.error;
  } catch {
    // The body is not JSON, so it is used as it is.
  }
  return body.trim() || fallback;
}

async function request<T>(path: string, method: string, body?: unknown): Promise<T> {
  const deadline = Date.now() + STARTING_TIMEOUT_MS;
  for (;;) {
    const res = await fetch(path, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store',
    });
    const text = await res.text();
    if (res.ok) {
      if (!text) return {} as T;
      try {
        return JSON.parse(text) as T;
      } catch {
        return { result: text } as unknown as T;
      }
    }
    if (isStillStarting(res.status, text) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, STARTING_RETRY_MS));
      continue;
    }
    throw new Error(errorMessage(text, 'Request failed: ' + path));
  }
}

export async function apiGet<T>(path: string): Promise<T> {
  return request<T>(path, 'GET');
}

export async function apiSend<T>(path: string, method: 'POST' | 'PATCH' | 'DELETE', body?: unknown): Promise<T> {
  return request<T>(path, method, body);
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
