# Meridian — a small chat app

A single chat screen that streams answers from Groq (`openai/gpt-oss-120b` by
default). Express serves the page and proxies the model call, so the API key
never reaches the browser.

```
app/
├── server.js              Express app: static files + /api routes
├── src/
│   ├── config.js          Env values, request limits, security settings
│   ├── chat-route.js      POST /api/chat (SSE) and GET /api/health
│   ├── rate-limit.js      In-memory per-IP fixed-window limiter
│   ├── access-token.js    Optional shared-token gate (timing-safe compare)
│   └── groq.js            Groq streaming client (OpenAI-compatible, no SDK)
└── public/
    ├── index.html         Chat shell
    ├── styles.css         Design tokens + layout
    └── app.js             Conversation state, SSE reader, rendering
```

## Run it

Requires Node 18.17 or newer (global `fetch` and streams).

```bash
cd app
npm install
# open .env and paste your key after GROQ_API_KEY=
npm run dev                 # http://localhost:3000
```

Get a key at <https://console.groq.com/keys>.

If `node` is not on your PATH, install Node LTS first (`winget install OpenJS.NodeJS.LTS` —
it needs an admin prompt), or point PATH at any portable Node 18+ folder before running npm.

If `.env` is missing the server still starts: the page loads, and sending a
message returns a clear `NOT_CONFIGURED` error instead of a silent failure.

## Environment

| Variable       | Default                 | Purpose                                    |
| -------------- | ----------------------- | ------------------------------------------ |
| `GROQ_API_KEY` | —                       | Server-side key. `API_KEY` also accepted.  |
| `GROQ_MODEL`   | `openai/gpt-oss-120b`   | Any chat model the key can access.         |
| `PORT`         | `3000`                  | HTTP port.                                 |
| `SYSTEM_PROMPT`| built in                | Overrides the assistant's instructions.    |
| `ACCESS_TOKEN` | empty (open)            | Shared token required on `/api/chat`.      |
| `RATE_LIMIT_MAX` | `20`                  | Requests per IP per window; `0` disables.  |
| `RATE_LIMIT_WINDOW_MS` | `60000`        | Length of the rate-limit window.           |
| `TRUST_PROXY`  | `false`                 | Trust `X-Forwarded-For` (proxy only).      |

Models available to a key can be listed with:

```bash
curl -s https://api.groq.com/openai/v1/models -H "Authorization: Bearer $GROQ_API_KEY"
```

Check what a key can use before pointing `GROQ_MODEL` at a different model — models
such as the Llama family are not enabled on every account.

## API

### `POST /api/chat`

Request:

```json
{ "messages": [{ "role": "user", "content": "Why is my basil dying?" }] }
```

Response: `text/event-stream`, one event per line pair.

| Event   | Data                                 | Meaning                     |
| ------- | ------------------------------------ | --------------------------- |
| `open`  | `{ "provider", "model" }`            | Stream accepted.            |
| `delta` | `{ "text": "..." }`                  | Append this to the reply.   |
| `done`  | `{}`                                 | Reply finished.             |
| `error` | `{ "code", "message" }`              | Provider failed mid-stream. |

Non-streaming failures return JSON: `400 INVALID_REQUEST` (bad body, empty or
oversized message, last message not from the user), `401 ACCESS_TOKEN_REQUIRED`
(when `ACCESS_TOKEN` is set and the request does not carry it), `503 NOT_CONFIGURED`
(missing key), `502 INVALID_API_KEY` / `MODEL_NOT_FOUND` / `UPSTREAM_ERROR`,
`429 RATE_LIMITED`.

Send the shared token as `x-access-token: <token>` or `Authorization: Bearer <token>`.
Rate-limited responses carry `Retry-After`; every response carries
`RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` (seconds).

### `GET /api/health`

```json
{ "ok": true, "provider": "groq", "model": "openai/gpt-oss-120b", "configured": true }
```

## Screen behaviour

- Enter sends, Shift+Enter adds a line; the field grows to five lines, then scrolls.
- Send turns into Stop while a reply streams. Stopping keeps the partial text and offers Try again.
- Scrolling back through a reply stops the auto-scroll; a Jump to latest control returns to the
  newest text and starts following again. Finishing a reply never drags you back down.
- Copy sits under every finished answer; Try again appears on the newest one only.
- The wordmark thickens while the model is writing, and the hairline beside an answer fills its
  height as it streams, then settles to a short tick.
- Resizing (mobile keyboard, rotation) keeps the newest text in view if you were following it.

## Limits

40 messages per request, 4,000 characters per message, 1,024 output tokens.
They live in `src/config.js` under `LIMITS`.

## Notes

- Conversation history is kept in the browser tab only — nothing is stored
  server-side, and a reload starts fresh.
- Rate limiting is per process, in memory. One instance is the intended setup;
  with several replicas each keeps its own counters. Keep `TRUST_PROXY=false`
  unless a proxy you control sets `X-Forwarded-For`, or clients can spoof IPs.
- The shared token is a convenience gate, not accounts. It travels in a header,
  so use HTTPS in production.
- Stopping a reply aborts the upstream request, so tokens the model would have
  produced after the stop are not generated.
- The visual language (single column, no bubbles, hairline beside each answer)
  came from the canvas design; `public/styles.css` holds every colour, size and
  radius as a token at the top.
- Swapping providers means rewriting `src/groq.js` only; the SSE contract in
  `src/chat-route.js` and the whole frontend stay unchanged.
