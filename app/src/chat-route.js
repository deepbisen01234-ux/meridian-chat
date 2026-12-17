import express from 'express';
import { streamReply, ProviderError } from './groq.js';
import { createRateLimiter } from './rate-limit.js';
import { requireAccessToken } from './access-token.js';

const VALID_ROLES = new Set(['user', 'assistant']);

export function validateMessages(input, limits) {
  if (!Array.isArray(input)) {
    return { error: 'Body must be a JSON object with a "messages" array.' };
  }
  if (input.length === 0) {
    return { error: 'Send at least one message.' };
  }
  if (input.length > limits.maxMessages) {
    return { error: `A conversation can hold at most ${limits.maxMessages} messages.` };
  }

  const messages = [];
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') {
      return { error: 'Each message must be an object with "role" and "content".' };
    }
    const role = raw.role;
    const content = typeof raw.content === 'string' ? raw.content.trim() : '';
    if (!VALID_ROLES.has(role)) {
      return { error: 'Message role must be "user" or "assistant".' };
    }
    if (!content) {
      return { error: 'Message content cannot be empty.' };
    }
    if (content.length > limits.maxMessageChars) {
      return { error: `A message can be at most ${limits.maxMessageChars} characters.` };
    }
    messages.push({ role, content });
  }

  if (messages[messages.length - 1].role !== 'user') {
    return { error: 'The last message must come from the user.' };
  }

  return { messages };
}

function writeEvent(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export function createChatRouter(config) {
  const router = express.Router();

  const rateLimit = createRateLimiter({
    windowMs: config.security.rateLimit.windowMs,
    max: config.security.rateLimit.max,
  });
  const requireToken = requireAccessToken(config.security.accessToken);

  router.get('/health', (req, res) => {
    res.json({
      ok: true,
      provider: config.provider,
      model: config.model,
      configured: config.isConfigured,
      authRequired: Boolean(config.security.accessToken),
      rateLimit:
        config.security.rateLimit.max > 0
          ? {
              max: config.security.rateLimit.max,
              windowMs: config.security.rateLimit.windowMs,
            }
          : 'disabled',
    });
  });

  router.post('/chat', requireToken, rateLimit, async (req, res) => {
    const { messages, error } = validateMessages(req.body?.messages, config.limits);
    if (error) {
      res.status(400).json({ error: { code: 'INVALID_REQUEST', message: error } });
      return;
    }

    if (!config.isConfigured) {
      res.status(503).json({
        error: {
          code: 'NOT_CONFIGURED',
          message: 'No Groq API key is set on the server. Add GROQ_API_KEY to .env and restart.',
        },
      });
      return;
    }

    res.status(200);
    res.set({
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.flushHeaders?.();

    const controller = new AbortController();
    let clientGone = false;
    // Listen on the response, not the request: the request stream closes as soon
    // as express.json() has read the body, which would abort every reply.
    res.on('close', () => {
      if (res.writableEnded) return;
      clientGone = true;
      controller.abort();
    });

    writeEvent(res, 'open', { provider: config.provider, model: config.model });

    try {
      for await (const delta of streamReply({
        apiKey: config.apiKey,
        model: config.model,
        systemPrompt: config.systemPrompt,
        messages,
        signal: controller.signal,
        maxOutputTokens: config.limits.maxOutputTokens,
      })) {
        if (clientGone) break;
        writeEvent(res, 'delta', { text: delta });
      }

      if (!clientGone) {
        writeEvent(res, 'done', {});
      }
    } catch (caught) {
      if (caught?.name === 'AbortError' || clientGone) {
        res.end();
        return;
      }
      const providerError =
        caught instanceof ProviderError
          ? caught
          : new ProviderError('The model service returned an unexpected error.');
      if (!res.headersSent) {
        res.status(providerError.status).json({
          error: { code: providerError.code, message: providerError.message },
        });
        return;
      }
      writeEvent(res, 'error', {
        code: providerError.code,
        message: providerError.message,
      });
    } finally {
      if (!res.writableEnded) res.end();
    }
  });

  return router;
}
