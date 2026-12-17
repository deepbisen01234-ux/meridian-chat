# Meridian

A small chat app that streams answers from Groq. One column, no bubbles, no chrome —
the conversation is the product.

Node.js + Express, vanilla HTML/CSS/JS, Server-Sent Events, and Groq's
OpenAI-compatible chat API (`openai/gpt-oss-120b` by default).

## What it does

- **Streams** the reply token by token over SSE. Send becomes Stop mid-reply, and
  stopping keeps the partial answer instead of discarding it.
- **Copy** under every finished answer, **Try again** on the newest one.
- **Scroll-aware**: reading back through a reply stops the auto-scroll, and a
  *Jump to latest* control returns you to the newest text and resumes following.
  Finishing a reply never drags you back down.
- **Quiet motion**: the wordmark thickens while the model writes, the hairline
  beside an answer fills as it streams and then settles, and the answer is
  followed by a blinking caret.
- **Responsive**: a 620px reading column on desktop, 20px margins and smaller
  type on phones, safe-area aware.
- **Key stays on the server.** The browser only ever talks to your own `/api/chat`.

## Quick start

Requires Node 18.17 or newer.

```bash
cd app
npm install
# put your key in app/.env after GROQ_API_KEY=
npm run dev        # http://localhost:3000
```

Get a key at <https://console.groq.com/keys>. Copy `app/.env.example` to `app/.env`
first if `.env` is not there. Without a key the page still loads and the composer
reports a clear `NOT_CONFIGURED` error instead of failing silently.

## Configuration

| Variable               | Default               | Purpose                                       |
| ---------------------- | --------------------- | --------------------------------------------- |
| `GROQ_API_KEY`         | —                     | Server-side key. `API_KEY` also accepted.     |
| `GROQ_MODEL`           | `openai/gpt-oss-120b` | Any chat model the key can access.            |
| `PORT`                 | `3000`                | HTTP port.                                    |
| `SYSTEM_PROMPT`        | built in              | Overrides the assistant's instructions.       |
| `ACCESS_TOKEN`         | empty (open)          | Shared token required on `/api/chat`.         |
| `RATE_LIMIT_MAX`       | `20`                  | Requests per IP per window; `0` disables.     |
| `RATE_LIMIT_WINDOW_MS` | `60000`               | Length of the rate-limit window.              |
| `TRUST_PROXY`          | `false`               | Trust `X-Forwarded-For` (only behind a proxy).|

## Protecting the endpoint

By default the API is open, which is fine on `localhost`. Before putting it on a
public URL, set a shared token:

```bash
ACCESS_TOKEN=$(openssl rand -hex 24)
```

Every `POST /api/chat` must then send it as `x-access-token` (or a bearer token).
The page handles this itself: the first reply returns `401 ACCESS_TOKEN_REQUIRED`,
a small token field appears above the composer, and the token is remembered for
that browser tab only. Requests are retried with it automatically.

Rate limiting is on by default at **20 requests per IP per minute**, returning
`429` with `Retry-After`, `RateLimit-Limit`, `RateLimit-Remaining` and
`RateLimit-Reset` headers. Set `RATE_LIMIT_MAX=0` to switch it off.

Two caveats worth knowing:

- Limiting is **per process and in memory**. Run one instance, or accept that
  each replica enforces its own budget (put a shared limiter at the edge if you
  scale out).
- `TRUST_PROXY` stays `false` unless you deploy behind a reverse proxy you
  control. Trusting forwarded headers from the public internet lets a client
  spoof its IP and skip the limit.

The shared token is a convenience gate, not user accounts — anyone with the token
can chat, and it travels in a request header (use HTTPS in production).

Not every model is enabled on every account. To see what yours can use:

```bash
curl -s https://api.groq.com/openai/v1/models -H "Authorization: Bearer $GROQ_API_KEY"
```

## API

`POST /api/chat` takes `{ "messages": [{ "role": "user", "content": "..." }] }` and
answers with `text/event-stream`:

| Event   | Data                            |
| ------- | ------------------------------- |
| `open`  | `{ "provider", "model" }`       |
| `delta` | `{ "text": "..." }`             |
| `done`  | `{}`                            |
| `error` | `{ "code", "message" }`         |

`GET /api/health` returns `{ ok, provider, model, configured, authRequired, rateLimit }`.

Limits: 40 messages per request, 4,000 characters per message, 1,024 output tokens
(`app/src/config.js`).

## Project layout

```
app/
├── server.js              Express: static files + /api routes
├── src/
│   ├── config.js          Env values and request limits
│   ├── chat-route.js      POST /api/chat (SSE) and GET /api/health
│   └── groq.js            Groq streaming client, no SDK
└── public/                index.html, styles.css, app.js
.kombai/canvas/            the screen designs this was built from
```

## Design

The interface comes from a canvas design: a single-column thread where the user's
lines are short, semibold and right-aligned, answers are full-measure prose with a
hairline in the left margin, and only two accent rules and the send key carry
colour. All colours, type sizes, radii and shadows are tokens at the top of
`app/public/styles.css`.

## Notes

- Conversation history lives in the browser tab only — nothing is stored on the
  server, and a reload starts fresh.
- `/api/chat` ships with rate limiting on and an optional shared token. See
  [Protecting the endpoint](#protecting-the-endpoint) before exposing it publicly.
- Swapping providers only means rewriting `app/src/groq.js`; the SSE contract and
  the whole frontend stay unchanged.

## License

MIT — see [LICENSE](./LICENSE).
