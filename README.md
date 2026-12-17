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

| Variable        | Default               | Purpose                                   |
| --------------- | --------------------- | ----------------------------------------- |
| `GROQ_API_KEY`  | —                     | Server-side key. `API_KEY` also accepted. |
| `GROQ_MODEL`    | `openai/gpt-oss-120b` | Any chat model the key can access.        |
| `PORT`          | `3000`                | HTTP port.                                |
| `SYSTEM_PROMPT` | built in              | Overrides the assistant's instructions.   |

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

`GET /api/health` returns `{ ok, provider, model, configured }`.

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
- `/api/chat` has no authentication or rate limiting. It is meant to run locally;
  add both before exposing it publicly.
- Swapping providers only means rewriting `app/src/groq.js`; the SSE contract and
  the whole frontend stay unchanged.

## License

MIT — see [LICENSE](./LICENSE).
