import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { getConfig } from './src/config.js';
import { createChatRouter } from './src/chat-route.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const config = getConfig();
const app = express();

app.disable('x-powered-by');
// Only trust proxy headers when the deployment actually sits behind one,
// otherwise a client could spoof X-Forwarded-For and dodge the rate limit.
app.set('trust proxy', config.security.trustProxy);
app.use(express.json({ limit: '256kb' }));
app.use('/api', createChatRouter(config));
app.use(express.static(path.join(here, 'public'), { extensions: ['html'] }));

app.use('/api', (req, res) => {
  res.status(404).json({
    error: { code: 'NOT_FOUND', message: `Unknown API route: ${req.method} ${req.originalUrl}` },
  });
});

// eslint-disable-next-line no-unused-vars
app.use((error, req, res, next) => {
  const status = error.status || error.statusCode || 500;
  const isBadJson = error.type === 'entity.parse.failed';
  if (status >= 500) {
    console.error('[server] unhandled error:', error);
  }
  res.status(isBadJson ? 400 : status).json({
    error: {
      code: isBadJson ? 'INVALID_JSON' : 'INTERNAL_ERROR',
      message: isBadJson ? 'Request body was not valid JSON.' : 'Something went wrong on the server.',
    },
  });
});

app.listen(config.port, () => {
  console.log(`[server] listening on http://localhost:${config.port}`);
  console.log(`[server] model: ${config.model}`);
  if (config.security.accessToken) {
    console.log('[server] /api/chat requires an access token');
  }
  if (config.security.rateLimit.max > 0) {
    const seconds = Math.round(config.security.rateLimit.windowMs / 1000);
    console.log(
      `[server] rate limit: ${config.security.rateLimit.max} requests per ${seconds}s per IP`,
    );
  }
  if (!config.isConfigured) {
    console.warn(
      '[server] GEMINI_API_KEY is not set. Copy .env.example to .env, add your key, then restart.',
    );
  }
});
