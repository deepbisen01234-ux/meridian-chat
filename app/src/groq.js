/**
 * Minimal Groq client. Groq speaks the OpenAI chat-completions shape, so this
 * posts a conversation and yields content deltas as they arrive — no SDK, only
 * global fetch.
 */

const ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';

export class ProviderError extends Error {
  constructor(message, { code = 'UPSTREAM_ERROR', status = 502 } = {}) {
    super(message);
    this.name = 'ProviderError';
    this.code = code;
    this.status = status;
  }
}

function extractMessage(body) {
  try {
    const parsed = typeof body === 'string' ? JSON.parse(body) : body;
    return parsed?.error?.message || '';
  } catch {
    return '';
  }
}

function mapHttpError(status, body) {
  const detail = extractMessage(body);

  if (status === 401 || status === 403 || /invalid api key/i.test(detail)) {
    return new ProviderError('The Groq API key was rejected.', {
      code: 'INVALID_API_KEY',
      status: 502,
    });
  }
  if (status === 400) {
    return new ProviderError(detail || 'The model rejected the request.', {
      code: 'INVALID_REQUEST',
      status: 400,
    });
  }
  if (status === 404) {
    return new ProviderError('That model is not available to this key.', {
      code: 'MODEL_NOT_FOUND',
      status: 502,
    });
  }
  if (status === 413) {
    return new ProviderError('The conversation is too long for the model.', {
      code: 'CONTEXT_TOO_LONG',
      status: 400,
    });
  }
  if (status === 429) {
    return new ProviderError('The model is rate limited. Try again in a moment.', {
      code: 'RATE_LIMITED',
      status: 429,
    });
  }
  return new ProviderError(detail || 'The model service is unavailable.', {
    code: 'UPSTREAM_ERROR',
    status: 502,
  });
}

/**
 * @param {object} options
 * @param {string} options.apiKey
 * @param {string} options.model
 * @param {string} options.systemPrompt
 * @param {Array<{role: 'user'|'assistant', content: string}>} options.messages
 * @param {AbortSignal} [options.signal]
 * @param {number} [options.maxOutputTokens]
 * @returns {AsyncGenerator<string>} text deltas
 */
export async function* streamReply({
  apiKey,
  model,
  systemPrompt,
  messages,
  signal,
  maxOutputTokens = 1024,
}) {
  let response;
  try {
    response = await fetch(ENDPOINT, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        stream: true,
        temperature: 0.7,
        top_p: 0.95,
        max_completion_tokens: maxOutputTokens,
        messages: [{ role: 'system', content: systemPrompt }, ...messages],
      }),
      signal,
    });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new ProviderError('Could not reach the model service.', {
      code: 'NETWORK_ERROR',
    });
  }

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw mapHttpError(response.status, body);
  }
  if (!response.body) {
    throw new ProviderError('The model returned an empty response.');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      let boundary = buffer.indexOf('\n\n');
      while (boundary !== -1) {
        const eventBlock = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);

        for (const line of eventBlock.split('\n')) {
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload) continue;
          if (payload === '[DONE]') return;

          let parsed;
          try {
            parsed = JSON.parse(payload);
          } catch {
            continue;
          }

          if (parsed?.error) {
            throw new ProviderError(parsed.error.message || 'The model stopped responding.', {
              code: 'UPSTREAM_ERROR',
            });
          }

          // Reasoning models may stream a separate "reasoning" field; only the
          // user-visible content is forwarded.
          const text = parsed?.choices?.[0]?.delta?.content;
          if (typeof text === 'string' && text.length > 0) {
            yield text;
          }
        }

        boundary = buffer.indexOf('\n\n');
      }
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}
