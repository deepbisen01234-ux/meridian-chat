import { timingSafeEqual } from 'node:crypto';

function safeEqual(a, b) {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function presentedToken(req) {
  const header = req.get('x-access-token');
  if (header) return header.trim();

  const authorization = req.get('authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(authorization);
  return match ? match[1].trim() : '';
}

/**
 * Requires a shared token when ACCESS_TOKEN is configured; otherwise a no-op.
 * The token can arrive as `x-access-token` or as a bearer token.
 *
 * @param {string} expected
 * @returns {import('express').RequestHandler}
 */
export function requireAccessToken(expected) {
  if (!expected) {
    return function open(req, res, next) {
      next();
    };
  }

  return function accessToken(req, res, next) {
    const provided = presentedToken(req);
    if (provided && safeEqual(provided, expected)) {
      next();
      return;
    }

    res.status(401).json({
      error: {
        code: 'ACCESS_TOKEN_REQUIRED',
        message: provided ? 'That access token is not correct.' : 'This server needs an access token.',
      },
    });
  };
}
