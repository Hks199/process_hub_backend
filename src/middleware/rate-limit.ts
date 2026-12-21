import { rateLimit } from 'express-rate-limit';
import type { Request, Response } from 'express';
import type { AuthedRequest } from '../controllers/api.shared.js';

const rateLimitHandler = (_req: Request, res: Response) => { res.status(429).json({ error: 'Too many requests', code: 'RATE_LIMITED', requestId: res.locals.requestId }); };
type RateLimits = { windowMs: number; perimeter: number; unauthenticated: number; user: number; login: number };
/** Independent stores separate shared-network and individual budgets. */
export function createRateLimits(limits: RateLimits) {
  const options = { windowMs: limits.windowMs, standardHeaders: 'draft-7' as const, legacyHeaders: false, handler: rateLimitHandler };
  return {
    perimeterLimit: rateLimit({ ...options, limit: limits.perimeter }),
    apiLimit: rateLimit({ ...options, limit: limits.unauthenticated }),
    userLimit: rateLimit({ ...options, limit: limits.user, keyGenerator: req => `user:${(req as AuthedRequest).actor!.id}` }),
    loginLimit: rateLimit({ ...options, limit: limits.login })
  };
}
export const { perimeterLimit, apiLimit, userLimit, loginLimit } = createRateLimits({ windowMs: 15 * 60_000, perimeter: 3000, unauthenticated: 600, user: 1000, login: 20 });
