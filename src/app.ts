import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { randomUUID } from 'node:crypto';
import { appConfig } from './config/env.config.js';
import { logger, safeErrorFields } from './config/logger.js';
import { authenticate } from './middleware/auth.js';
import { apiLimit, loginLimit, perimeterLimit, userLimit } from './middleware/rate-limit.js';
import { publicRoutes, protectedRoutes } from './routes/index.js';

const config = appConfig();
const app = express();
app.disable('x-powered-by');
app.disable('etag');
// Enable only behind a local proxy that replaces X-Forwarded-For.
if (process.env.TRUST_PROXY_LOOPBACK === 'true') app.set('trust proxy', 'loopback');
app.use((req, res, next) => {
  const requestId = randomUUID();
  const started = process.hrtime.bigint();
  res.locals.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  if (req.path === '/api' || req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
  res.on('finish', () => {
    const method = /^[A-Z]{1,12}$/.test(req.method) ? req.method : 'OTHER';
    logger.info({ event: 'http_request', requestId, method, statusCode: res.statusCode, durationMs: Number(process.hrtime.bigint() - started) / 1_000_000 }, 'Request completed');
  });
  next();
});
app.use(helmet());
app.use(cors({ origin: (origin, done) => done(null, !origin || config.corsOrigins.includes(origin)), credentials: true, exposedHeaders: ['X-Request-Id', 'Retry-After', 'RateLimit', 'RateLimit-Policy'] }));
// Keep the original /api routes available while clients migrate to /api/v1.
app.use((req, _res, next) => { req.url = req.url.replace(/^\/api\/v1(?=\/|\?|$)/, '/api'); next(); });
app.use('/api', perimeterLimit);
app.use('/api/auth/login', loginLimit);
app.use('/api/auth/login', express.json({ limit: '128kb' }));
app.use(publicRoutes);
app.use('/api', (req, res, next) => {
  // Unauthenticated failures retain the existing per-IP budget; the perimeter
  // also applies to every API request before authentication.
  Promise.resolve(authenticate(req, res, error => {
    if (error) return apiLimit(req, res, () => next(error));
    next();
  })).catch(next);
});
app.use('/api', userLimit);
app.use('/api', express.json({ limit: '128kb' }));
app.use(protectedRoutes);
app.use((_req, res) => { res.status(404).json({ error: 'Not found', code: 'NOT_FOUND', requestId: res.locals.requestId }); });
app.use((err: Error & { status?: number; code?: number; name: string; safeMessage?: boolean; keyPattern?: Record<string, unknown> }, _req: Request, res: Response, _next: NextFunction) => {
  const requestId: string = res.locals.requestId;
  if (err.code === 11000) return res.status(409).json({ error: err.keyPattern?.utrKeys ? 'This UTR is already in use by another case' : 'A record already exists', code: 'CONFLICT', requestId });
  if (err.name === 'VersionError') return res.status(409).json({ error: 'The case changed; reload and try again', code: 'CONFLICT', requestId });
  if (err.name === 'ValidationError' || err.name === 'CastError') return res.status(400).json({ error: 'Invalid data', code: 'INVALID_DATA', requestId });
  const status = err.status && (err.status >= 400 && err.status < 500 || err.status === 503 && err.safeMessage) ? err.status : 500;
  if (status === 500) logger.error({ event: 'request_failed', requestId, ...safeErrorFields(err) }, 'Request failed');
  const code = status === 500 ? 'INTERNAL_ERROR' : status === 401 ? 'UNAUTHENTICATED' : status === 403 ? 'FORBIDDEN' : status === 404 ? 'NOT_FOUND' : status === 413 ? 'PAYLOAD_TOO_LARGE' : status === 429 ? 'RATE_LIMITED' : 'REQUEST_FAILED';
  const message = status === 500 ? 'Internal server error' : err.safeMessage ? err.message : status === 401 ? 'Authentication required' : status === 413 ? 'Request body too large' : 'Invalid request';
  res.status(status).json({ error: message, code, requestId });
});
export { app };
