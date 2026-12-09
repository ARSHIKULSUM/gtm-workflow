import { describe, expect, it } from 'vitest';
import { chatCompletionUrl, chatRequestBody } from '../src/integrations/minimax/minimax.js';

describe('the body of a chat completion request', () => {
  it('asks for a json object when the provider supports it', () => {
    const body = chatRequestBody({ model: 'm', systemPrompt: 's', userPrompt: 'u', jsonMode: true });
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.messages).toHaveLength(2);
    expect(body.stream).toBe(false);
  });

  it('leaves the json mode out when the provider does not support it', () => {
    const body = chatRequestBody({ model: 'm', systemPrompt: 's', userPrompt: 'u', jsonMode: false });
    expect(body.response_format).toBeUndefined();
    expect(body.messages).toHaveLength(2);
  });
});

describe('the model endpoint', () => {
  it('points at the MiniMax path by default', () => {
    expect(chatCompletionUrl('https://api.minimax.io/v1', '/text/chatcompletion_v2')).toBe(
      'https://api.minimax.io/v1/text/chatcompletion_v2',
    );
  });

  it('points at the OpenAI compatible path when that is what the provider serves', () => {
    expect(chatCompletionUrl('https://api.example.com/v1', '/chat/completions')).toBe(
      'https://api.example.com/v1/chat/completions',
    );
  });

  it('does not double the slash', () => {
    expect(chatCompletionUrl('https://api.example.com/v1/', '/chat/completions')).toBe(
      'https://api.example.com/v1/chat/completions',
    );
    expect(chatCompletionUrl('https://api.example.com/v1', 'chat/completions')).toBe(
      'https://api.example.com/v1/chat/completions',
    );
  });
});
