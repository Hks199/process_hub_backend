import 'dotenv/config';
import Joi from 'joi';

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  jwtSecret: string;
  corsOrigins: string[];
  logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
}

const appSchema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'test', 'production').default('development'),
  PORT: Joi.number().integer().min(1).max(65535).default(5001),
  JWT_SECRET: Joi.string().min(32).pattern(/\S/).required(),
  CORS_ORIGINS: Joi.string().when('NODE_ENV', { is: 'production', then: Joi.required(), otherwise: Joi.string().default('http://localhost:5173,http://127.0.0.1:5173') }),
  LOG_LEVEL: Joi.string().valid('fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent').default('info')
}).unknown(true);

export function appConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const { value, error } = appSchema.validate(env, { abortEarly: false, convert: true });
  if (error) {
    const fields = [...new Set(error.details.map(detail => detail.path.join('.')))];
    throw new Error(`Invalid configuration: ${fields.join(', ')}`);
  }
  const origins = (value.CORS_ORIGINS as string).split(',').map(origin => origin.trim());
  if (!origins.length || origins.some(origin => {
    try {
      const url = new URL(origin);
      return !['http:', 'https:'].includes(url.protocol) || (value.NODE_ENV === 'production' && url.protocol !== 'https:') ||
        !!url.username || !!url.password || url.origin !== origin || url.pathname !== '/' || !!url.search || !!url.hash;
    } catch { return true; }
  })) throw new Error('Invalid configuration: CORS_ORIGINS');
  return { nodeEnv: value.NODE_ENV, port: value.PORT, jwtSecret: value.JWT_SECRET, corsOrigins: [...new Set(origins)], logLevel: value.LOG_LEVEL };
}

export function managementDatabaseName(env: NodeJS.ProcessEnv = process.env): string {
  const name = env.MANAGEMENT_DATABASE_NAME?.trim() || 'sunvika_management';
  if (/[\\/\. "$\x00]/.test(name)) throw new Error('Invalid MongoDB database name');
  return name;
}

export function databaseConfig(env: NodeJS.ProcessEnv = process.env): { uri: string; maxPoolSize: number; processDatabase: string; managementDatabase: string } {
  const uri = env.MONGODB_URI?.trim();
  if (!uri || !/^mongodb(?:\+srv)?:\/\//i.test(uri)) {
    throw new Error('Set MONGODB_URI to a valid MongoDB connection string');
  }
  const maxPoolSize = Number(env.MONGODB_MAX_POOL_SIZE ?? 10);
  if (!Number.isInteger(maxPoolSize) || maxPoolSize < 1 || maxPoolSize > 200) {
    throw new Error('MONGODB_MAX_POOL_SIZE must be an integer between 1 and 200');
  }
  const databasePath = uri.match(/^mongodb(?:\+srv)?:\/\/[^/?]+\/([^?]*)/i)?.[1];
  let uriDatabase = '';
  try { uriDatabase = databasePath ? decodeURIComponent(databasePath) : ''; }
  catch { throw new Error('Invalid MongoDB database name'); }
  const processDatabase = env.PROCESS_DATABASE_NAME?.trim() || uriDatabase || 'process_hub';
  const managementDatabase = managementDatabaseName(env);
  for (const name of [processDatabase, managementDatabase]) {
    if (!name || /[\\/\. "$\x00]/.test(name)) throw new Error('Invalid MongoDB database name');
  }
  return { uri, maxPoolSize, processDatabase, managementDatabase };
}
