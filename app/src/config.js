/**
 * Every knob the app reads from the environment, in one place.
 */
const DEFAULT_SYSTEM_PROMPT = [
  'You are Meridian, a concise, helpful assistant.',
  'Answer in plain language using short paragraphs. Prefer concrete specifics over general advice.',
  'Write plain prose: no markdown, no asterisks, headings, tables or bullet characters.',
  'When you are unsure, say what you do not know instead of guessing.',
].join(' ');

export const LIMITS = Object.freeze({
  maxMessages: 40,
  maxMessageChars: 4000,
  maxOutputTokens: 1024,
});

const DEFAULT_RATE_LIMIT_MAX = 20;
const DEFAULT_RATE_LIMIT_WINDOW_MS = 60_000;

function readNumber(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function getConfig() {
  const apiKey = process.env.GROQ_API_KEY || process.env.API_KEY || '';

  return {
    port: readNumber(process.env.PORT, 3000),
    provider: 'groq',
    apiKey,
    model: process.env.GROQ_MODEL || 'openai/gpt-oss-120b',
    systemPrompt: process.env.SYSTEM_PROMPT || DEFAULT_SYSTEM_PROMPT,
    limits: LIMITS,
    isConfigured: Boolean(apiKey),
    security: {
      // Empty means the chat API is open, as before.
      accessToken: (process.env.ACCESS_TOKEN || '').trim(),
      // Only enable behind a proxy you control; otherwise clients can spoof IPs.
      trustProxy: /^(1|true|yes|on)$/i.test(process.env.TRUST_PROXY || ''),
      rateLimit: {
        max: readNumber(process.env.RATE_LIMIT_MAX, DEFAULT_RATE_LIMIT_MAX),
        windowMs: readNumber(process.env.RATE_LIMIT_WINDOW_MS, DEFAULT_RATE_LIMIT_WINDOW_MS),
      },
    },
  };
}
