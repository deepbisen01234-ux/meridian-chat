/**
 * Small in-memory, per-key fixed-window rate limiter.
 *
 * Deliberately dependency-free: it exists to stop one client draining the
 * model quota. It is per-process, so behind several instances each one keeps
 * its own counters.
 */

/**
 * @param {object} options
 * @param {number} options.windowMs  Window length; 0 or a non-positive max disables limiting.
 * @param {number} options.max       Requests allowed per key per window.
 * @param {(req: import('express').Request) => string} [options.keyFn]
 * @returns {import('express').RequestHandler}
 */
export function createRateLimiter({ windowMs, max, keyFn }) {
  if (!(max > 0) || !(windowMs > 0)) {
    return function disabled(req, res, next) {
      next();
    };
  }

  /** @type {Map<string, {count: number, resetAt: number}>} */
  const buckets = new Map();
  let lastSweep = Date.now();
  const keyFor = keyFn || ((req) => req.ip || 'unknown');

  function sweep(now) {
    if (now - lastSweep < windowMs) return;
    lastSweep = now;
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(key);
    }
  }

  return function rateLimit(req, res, next) {
    const now = Date.now();
    sweep(now);

    const key = keyFor(req);
    let bucket = buckets.get(key);

    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;

    const remaining = Math.max(0, max - bucket.count);
    const resetSeconds = Math.ceil((bucket.resetAt - now) / 1000);

    res.set({
      'ratelimit-limit': String(max),
      'ratelimit-remaining': String(remaining),
      'ratelimit-reset': String(resetSeconds),
    });

    if (bucket.count > max) {
      res.set('retry-after', String(resetSeconds));
      res.status(429).json({
        error: {
          code: 'RATE_LIMITED',
          message: `Too many requests. Try again in ${resetSeconds} second${resetSeconds === 1 ? '' : 's'}.`,
        },
      });
      return;
    }

    next();
  };
}
