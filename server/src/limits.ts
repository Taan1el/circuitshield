import type { Request, RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { RateLimitSetting } from './config.js';
import { sendProblem } from './problem.js';

/** A per-client limit for one expensive route. Over the limit the client gets a 429 problem and Retry-After. */
export function limitRequests(name: string, setting: RateLimitSetting): RequestHandler {
  return rateLimit({
    windowMs: setting.windowMs,
    limit: setting.limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (req: Request, res) => {
      const resetTime = (req as Request & { rateLimit?: { resetTime?: Date } }).rateLimit?.resetTime;
      const seconds = Math.max(1, Math.ceil(((resetTime?.getTime() ?? Date.now() + setting.windowMs) - Date.now()) / 1000));
      res.setHeader('Retry-After', String(seconds));
      req.log.warn({ limiter: name, retryAfterSeconds: seconds }, 'Request refused by rate limit');
      sendProblem(req, res, 429, `Too many ${name} requests. Try again in ${seconds} ${seconds === 1 ? 'second' : 'seconds'}.`, { retryAfterSeconds: seconds });
    },
  });
}
