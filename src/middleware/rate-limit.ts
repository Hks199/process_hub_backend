import { rateLimit } from 'express-rate-limit';
import type { Request, Response } from 'express';

const rateLimitHandler = (_req: Request, res: Response) => { res.status(429).json({ error: 'Too many requests', code: 'RATE_LIMITED', requestId: res.locals.requestId }); };
export const apiLimit = rateLimit({ windowMs: 15 * 60_000, limit: 600, standardHeaders: 'draft-7', legacyHeaders: false, handler: rateLimitHandler });
export const loginLimit = rateLimit({ windowMs: 15 * 60_000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false, handler: rateLimitHandler });
