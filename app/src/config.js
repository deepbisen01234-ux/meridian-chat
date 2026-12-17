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

export function getConfig() {
  const apiKey = process.env.GROQ_API_KEY || process.env.API_KEY || '';

  return {
    port: Number(process.env.PORT) || 3000,
    provider: 'groq',
    apiKey,
    model: process.env.GROQ_MODEL || 'openai/gpt-oss-120b',
    systemPrompt: process.env.SYSTEM_PROMPT || DEFAULT_SYSTEM_PROMPT,
    limits: LIMITS,
    isConfigured: Boolean(apiKey),
  };
}
