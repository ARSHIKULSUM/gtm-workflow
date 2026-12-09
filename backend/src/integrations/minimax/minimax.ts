import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';
import { httpRequest } from '../http/client.js';
import { extractJson } from '../../utils/text.js';

const log = logger.child('minimax');

export function isMinimaxAvailable(): boolean {
  return Boolean(env.MINIMAX_API_KEY);
}

/**
 * The chat completion endpoint of a model provider.
 *
 * The base URL and the path are configuration, so the provider can be
 * swapped for any OpenAI compatible service without a code change.
 */
export function chatCompletionUrl(baseUrl: string, path: string): string {
  const base = baseUrl.replace(/\/+$/, '');
  const suffix = path.startsWith('/') ? path : '/' + path;
  return base + suffix;
}

/**
 * The body of a chat completion request.
 *
 * The json mode is a request for a json object back. A provider that does
 * not know it refuses the request, so it can be left out: the answer is
 * still in the text and the parser reads the object out of it.
 */
export function chatRequestBody(input: {
  model: string;
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
  jsonMode: boolean;
}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: input.model,
    messages: [
      { role: 'system', content: input.systemPrompt },
      { role: 'user', content: input.userPrompt },
    ],
    stream: false,
    temperature: input.temperature !== undefined ? input.temperature : 0.2,
    max_tokens: input.maxTokens || 2048,
  };
  if (input.jsonMode) body.response_format = { type: 'json_object' };
  return body;
}

export interface MinimaxUsage {
  totalTokens: number;
  promptTokens: number;
  completionTokens: number;
}

export interface MinimaxResult<T> {
  data: T | null;
  raw: string;
  usage: MinimaxUsage | null;
  model: string;
  error: string | null;
}

/**
 * Call the MiniMax chat completion API and parse a structured JSON response.
 * Never invents data: when the output cannot be parsed the data field is null.
 */
export async function minimaxJson<T>(
  systemPrompt: string,
  userPrompt: string,
  options: { temperature?: number; maxTokens?: number; retries?: number } = {},
): Promise<MinimaxResult<T>> {
  if (!isMinimaxAvailable()) {
    return { data: null, raw: '', usage: null, model: env.MINIMAX_MODEL, error: 'MINIMAX_API_KEY not configured' };
  }
  const model = env.MINIMAX_MODEL;
  const url = chatCompletionUrl(env.MINIMAX_API_BASE_URL, env.MINIMAX_API_PATH);
  const send = async (jsonMode: boolean) =>
    httpRequest({
      provider: 'minimax',
      operation: 'chatcompletion_v2',
      url,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + (env.MINIMAX_API_KEY || ''),
      },
      body: chatRequestBody({
        model,
        systemPrompt,
        userPrompt,
        temperature: options.temperature,
        maxTokens: options.maxTokens,
        jsonMode,
      }),
      timeoutMs: env.MINIMAX_TIMEOUT_MS,
      retries: options.retries !== undefined ? options.retries : env.MINIMAX_MAX_RETRIES,
      respectRobots: false,
    });

  try {
    let res = await send(true);
    // A provider that does not know the json mode refuses the request, but
    // the answer is still in the text. The request is sent again without the
    // json mode, so any provider can be used and not only the ones that
    // implement it.
    if (!res.ok && res.status === 400 && /response_format|json_object|unsupported|not supported/i.test(res.body)) {
      log.info('the provider does not support the json mode, asking again without it');
      res = await send(false);
    }
    if (!res.ok) {
      log.warn('minimax request failed', { status: res.status, body: res.body.slice(0, 300) });
      return { data: null, raw: res.body, usage: null, model: model, error: 'HTTP ' + res.status };
    }
    const payload = JSON.parse(res.body) as {
      choices?: { message?: { content?: string } }[];
      usage?: { total_tokens?: number; prompt_tokens?: number; completion_tokens?: number };
    };
    const raw = (payload.choices && payload.choices[0] && payload.choices[0].message && payload.choices[0].message.content) || '';
    const usage = payload.usage
      ? {
          totalTokens: payload.usage.total_tokens || 0,
          promptTokens: payload.usage.prompt_tokens || 0,
          completionTokens: payload.usage.completion_tokens || 0,
        }
      : null;
    const parsed = extractJson<T>(raw);
    if (!parsed) {
      log.warn('minimax response was not valid json');
      return { data: null, raw: raw, usage: usage, model: model, error: 'unparseable JSON response' };
    }
    return { data: parsed, raw: raw, usage: usage, model: model, error: null };
  } catch (err) {
    log.warn('minimax request error', { err: String(err) });
    return { data: null, raw: '', usage: null, model: model, error: String(err) };
  }
}
