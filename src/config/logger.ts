import pino from 'pino';

// Do not log request bodies, query strings, headers, credentials, or document URLs.
// Redaction is defense in depth if future callers accidentally include them.
const requestedLevel = process.env.LOG_LEVEL || 'info';
const level = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'].includes(requestedLevel) ? requestedLevel : 'info';
export const logger = pino({
  level,
  redact: {
    paths: ['req.headers.authorization', 'req.headers.cookie', 'req.body', 'req.query', 'password', 'passwordHash', 'token', 'authorization', 'cookie', 'jwtSecret', 'mongodbUri'],
    remove: true
  }
});

export function safeErrorFields(error: unknown): { errorName: string; errorCode?: string | number } {
  const value = error as { name?: unknown; code?: unknown } | null;
  const errorName = typeof value?.name === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,59}$/.test(value.name) ? value.name : 'Error';
  const code = value?.code;
  if (typeof code === 'number' && Number.isSafeInteger(code)) return { errorName, errorCode: code };
  if (typeof code === 'string' && /^[A-Z0-9_]{1,40}$/.test(code)) return { errorName, errorCode: code };
  return { errorName };
}
