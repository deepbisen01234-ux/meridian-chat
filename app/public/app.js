/**
 * Chat client: keeps the conversation in memory, streams replies from
 * POST /api/chat over Server-Sent Events and renders them into the thread.
 */

const els = {
  thread: document.getElementById('thread'),
  turns: document.getElementById('turns'),
  empty: document.getElementById('empty'),
  composer: document.getElementById('composer'),
  input: document.getElementById('message'),
  send: document.getElementById('send'),
  newChat: document.getElementById('new-chat'),
  notice: document.getElementById('notice'),
  jump: document.getElementById('jump'),
  brand: document.querySelector('.brand'),
  tokenGate: document.getElementById('token-gate'),
  tokenInput: document.getElementById('access-token'),
};

/** @type {Array<{role: 'user'|'assistant', content: string}>} */
let messages = [];
let activeRequest = null;

/**
 * How far from the bottom still counts as following the reply. One threshold
 * for both "keep scrolling" and "show Jump to latest", so a burst of tokens can
 * never strand the view mid-thread with the control appearing on its own.
 */
const FOLLOW_DISTANCE = 240;

/** Shared access token, only used when the server asks for one. */
const TOKEN_STORAGE_KEY = 'meridian:access-token';

function readStoredToken() {
  try {
    return window.sessionStorage.getItem(TOKEN_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

let accessToken = readStoredToken();

/* Scrolling -------------------------------------------------------------- */

function distanceFromBottom() {
  return els.thread.scrollHeight - els.thread.scrollTop - els.thread.clientHeight;
}

function scrollToLatest() {
  els.thread.scrollTop = els.thread.scrollHeight;
}

let following = true;

function syncJump() {
  following = distanceFromBottom() < FOLLOW_DISTANCE;
  els.jump.hidden = following;
}

/* Rendering -------------------------------------------------------------- */

function ensureSessionRule() {
  if (!els.turns.querySelector('.session-rule')) {
    const rule = document.createElement('div');
    rule.className = 'session-rule';
    els.turns.prepend(rule);
  }
}

function hideEmptyState() {
  if (els.empty) els.empty.hidden = true;
  els.turns.dataset.state = 'chat';
}

function addUserTurn(text) {
  hideEmptyState();
  ensureSessionRule();

  const turn = document.createElement('div');
  turn.className = 'turn turn-user';
  turn.textContent = text;
  els.turns.append(turn);
  scrollToLatest();
  // Sending always means "show me the answer", even if you were reading back.
  following = true;
  els.jump.hidden = true;
}

function addAssistantTurn() {
  hideEmptyState();
  ensureSessionRule();

  // Only the newest answer keeps a "Try again" affordance.
  els.turns.querySelectorAll('.action-retry').forEach((button) => button.remove());

  const turn = document.createElement('div');
  turn.className = 'turn turn-assistant';

  const tick = document.createElement('span');
  tick.className = 'tick tick--streaming';

  const body = document.createElement('p');
  body.className = 'said';

  const dots = document.createElement('span');
  dots.className = 'dots';
  dots.setAttribute('aria-hidden', 'true');
  dots.innerHTML = '<i></i><i></i><i></i>';

  const caret = document.createElement('span');
  caret.className = 'caret';
  caret.setAttribute('aria-hidden', 'true');

  turn.append(tick, body, dots, caret);
  els.turns.append(turn);
  scrollToLatest();
  syncJump();

  return { turn, body, dots, caret, tick };
}

function settleTurn(turn) {
  turn.dots.remove();
  turn.caret.remove();
  turn.tick.classList.remove('tick--streaming');
  syncJump();
}

function addAnswerActions(turn, text) {
  if (turn.turn.querySelector('.actions')) return;

  const actions = document.createElement('div');
  actions.className = 'actions';

  const copy = document.createElement('button');
  copy.type = 'button';
  copy.textContent = 'Copy';
  copy.addEventListener('click', async () => {
    const original = copy.textContent;
    try {
      await navigator.clipboard.writeText(text);
      copy.textContent = 'Copied';
    } catch {
      copy.textContent = 'Press Ctrl+C';
    }
    window.setTimeout(() => {
      copy.textContent = original;
    }, 1600);
  });
  actions.append(copy);

  if (turn.turn === els.turns.querySelector('.turn-assistant:last-child')) {
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'action-retry';
    retry.textContent = 'Try again';
    retry.addEventListener('click', retryLatest);
    actions.append(retry);
  }

  turn.turn.append(actions);
  syncJump();
}

/* Notice line ------------------------------------------------------------ */

function showNotice(message, { tone = 'error', action } = {}) {
  els.notice.textContent = message;
  els.notice.dataset.tone = tone;
  els.notice.hidden = false;

  if (action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = action.label;
    button.addEventListener('click', action.onClick);
    els.notice.append(button);
  }
}

function clearNotice() {
  els.notice.hidden = true;
  els.notice.textContent = '';
  delete els.notice.dataset.tone;
}

/** Shown only when the server is configured with ACCESS_TOKEN. */
function revealTokenGate(message) {
  els.tokenGate.hidden = false;
  els.tokenInput.value = '';
  els.tokenInput.focus();
  if (message) showNotice(message, { tone: 'neutral' });
}

/* Composer --------------------------------------------------------------- */

function resizeInput() {
  els.input.style.height = 'auto';
  els.input.style.height = `${els.input.scrollHeight}px`;
}

function syncSendState() {
  if (activeRequest) {
    els.send.textContent = 'Stop';
    els.send.dataset.mode = 'stop';
    els.send.disabled = false;
    return;
  }
  delete els.send.dataset.mode;
  els.send.textContent = 'Send';
  els.send.disabled = els.input.value.trim().length === 0;
}

/* Streaming -------------------------------------------------------------- */

async function* readEvents(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let boundary = buffer.indexOf('\n\n');
    while (boundary !== -1) {
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);

      let event = 'message';
      let data = '';
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data += line.slice(5).trim();
      }

      if (data) {
        try {
          yield { event, payload: JSON.parse(data) };
        } catch {
          // Ignore malformed keep-alive fragments.
        }
      }

      boundary = buffer.indexOf('\n\n');
    }
  }
}

async function streamAssistantReply() {
  const turn = addAssistantTurn();

  const controller = new AbortController();
  activeRequest = controller;
  syncSendState();
  clearNotice();
  els.brand.classList.add('is-streaming');

  const request = { controller, turn };
  let received = '';

  try {
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(accessToken ? { 'x-access-token': accessToken } : {}),
      },
      body: JSON.stringify({ messages }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const payload = await response.json().catch(() => null);

      if (response.status === 401 && payload?.error?.code === 'ACCESS_TOKEN_REQUIRED') {
        turn.turn.remove();
        revealTokenGate(payload.error.message);
        return;
      }

      throw new Error(
        payload?.error?.message || `The server answered with status ${response.status}.`,
      );
    }
    if (!response.body) {
      throw new Error('This browser cannot read streamed responses.');
    }

    for await (const { event, payload } of readEvents(response)) {
      if (event === 'delta' && typeof payload.text === 'string') {
        if (received === '') turn.dots.remove();
        received += payload.text;
        turn.body.textContent = received;
        // `following` is maintained by scroll events, so scrolling back through
        // a reply stops the view from being pulled down again.
        if (following) scrollToLatest();
        else syncJump();
      } else if (event === 'error') {
        throw new Error(payload?.message || 'The model stopped responding.');
      }
    }

    if (!received.trim()) {
      throw new Error('The model returned an empty reply.');
    }

    messages.push({ role: 'assistant', content: received });
    settleTurn(turn);
    addAnswerActions(turn, received);
    // Finishing must not drag the view down if the reader scrolled back.
    if (following) scrollToLatest();
    else syncJump();
  } catch (error) {
    settleTurn(turn);

    if (error.name === 'AbortError') {
      if (received.trim()) {
        messages.push({ role: 'assistant', content: received });
        addAnswerActions(turn, received);
      } else {
        turn.turn.remove();
      }
      showNotice('Response stopped.', { tone: 'neutral', action: noticeRetryAction() });
    } else if (received.trim()) {
      addAnswerActions(turn, received);
      showNotice('The reply was cut short.', { action: noticeRetryAction() });
    } else {
      turn.turn.remove();
      showNotice(friendlyError(error), { action: noticeRetryAction() });
    }
  } finally {
    if (activeRequest === request.controller) {
      activeRequest = null;
    }
    els.brand.classList.remove('is-streaming');
    syncSendState();
    syncJump();
    if (els.tokenGate.hidden) {
      els.input.focus({ preventScroll: true });
    }
  }
}

function friendlyError(error) {
  if (error instanceof TypeError) {
    return 'Cannot reach the server. Is it running?';
  }
  return error.message || 'Something went wrong.';
}

function noticeRetryAction() {
  return { label: 'Try again', onClick: retryLatest };
}

/** Re-asks the last question, dropping the failed or partial answer first. */
function retryLatest() {
  if (activeRequest) return;
  clearNotice();

  const lastTurn = els.turns.querySelector('.turn-assistant:last-child');
  if (lastTurn) lastTurn.remove();
  if (messages[messages.length - 1]?.role === 'assistant') messages.pop();

  if (messages.length > 0) streamAssistantReply();
}

/* Sending ---------------------------------------------------------------- */

function sendMessage(text) {
  const trimmed = text.trim();
  if (!trimmed || activeRequest) return;

  messages.push({ role: 'user', content: trimmed });
  addUserTurn(trimmed);

  els.input.value = '';
  resizeInput();
  syncSendState();

  streamAssistantReply();
}

function stopResponse() {
  if (activeRequest) activeRequest.abort();
}

function startNewChat() {
  if (activeRequest) activeRequest.abort();
  messages = [];
  els.turns.replaceChildren();
  clearNotice();

  const empty = document.createElement('p');
  empty.className = 'empty';
  empty.textContent = 'Nothing here yet.';
  els.turns.append(empty);
  els.turns.dataset.state = 'empty';
  els.empty = empty;

  syncSendState();
  syncJump();
  els.jump.hidden = true;
  els.input.focus();
}

/* Wiring ----------------------------------------------------------------- */

els.composer.addEventListener('submit', (event) => {
  event.preventDefault();
  if (activeRequest) {
    stopResponse();
    return;
  }
  sendMessage(els.input.value);
});

els.input.addEventListener('input', () => {
  resizeInput();
  syncSendState();
});

els.input.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    if (activeRequest) return;
    sendMessage(els.input.value);
  }
});

els.newChat.addEventListener('click', startNewChat);

els.tokenGate.addEventListener('submit', (event) => {
  event.preventDefault();
  const value = els.tokenInput.value.trim();
  if (!value) return;

  accessToken = value;
  try {
    window.sessionStorage.setItem(TOKEN_STORAGE_KEY, value);
  } catch {
    // Storage can be blocked; the token still works for this page load.
  }

  els.tokenGate.hidden = true;
  els.tokenInput.value = '';
  clearNotice();
  retryLatest();
});

els.thread.addEventListener('scroll', syncJump, { passive: true });

els.jump.addEventListener('click', () => {
  // Jumping back means "follow the reply again", even if it is still growing.
  following = true;
  scrollToLatest();
  els.jump.hidden = true;
  window.requestAnimationFrame(syncJump);
});

// Resizing (mobile keyboard, rotation) should keep the newest text in view.
window.addEventListener('resize', () => {
  if (following) scrollToLatest();
  syncJump();
});

els.turns.dataset.state = 'empty';
resizeInput();
syncSendState();
