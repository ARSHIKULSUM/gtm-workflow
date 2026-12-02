import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';
import { httpRequest } from '../http/client.js';
import { extractJson } from '../../utils/text.js';

const log = logger.child('minimax');

export function isMinimaxAvailable(): boolean {
  return Boolean(env.MINIMAX_API_KEY);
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
  const url = env.MINIMAX_API_BASE_URL.replace(/\/$/, '') + '/text/chatcompletion_v2';
  const body = {
    model: model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    stream: false,
    temperature: options.temperature !== undefined ? options.temperature : 0.2,
    max_tokens: options.maxTokens || 2048,
    response_format: { type: 'json_object' },
  };

  try {
    const res = await httpRequest({
      provider: 'minimax',
      operation: 'chatcompletion_v2',
      url,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + (env.MINIMAX_API_KEY || ''),
      },
      body,
      timeoutMs: env.MINIMAX_TIMEOUT_MS,
      retries: options.retries !== undefined ? options.retries : env.MINIMAX_MAX_RETRIES,
      respectRobots: false,
    });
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
