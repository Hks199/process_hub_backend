import { appConfig } from '../config/env.config.js';
import bcrypt from 'bcryptjs';
import type { RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { ProcessSessionModel } from '../models/process-session.model.js';
import { loginSelector } from '../process/identity.js';
import { canonicalRole } from '../process/roles.js';
import { ProcessUserModel } from '../process/process-user.model.js';
import { fail,jwtSecret,text } from './api.shared.js';

export const postApiAuthLogin: RequestHandler = async (req, res) => {
  const web = req.get('x-process-hub-web') === '1';
  if (web && !appConfig().corsOrigins.includes(req.get('origin') || '')) return fail(403, 'Untrusted origin');
  const selector = loginSelector(req.body?.identifier ?? req.body?.email);
  const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
  const passwordWithinLimit = Buffer.byteLength(password, 'utf8') <= 72;
  const matches = selector ? await ProcessUserModel.find(selector).limit(2).select('+passwordHash +tokenVersion +failedLoginAttempts +lockedUntil') : [];
  const user = matches.length === 1 ? matches[0] : undefined;
  const valid = await bcrypt.compare(passwordWithinLimit ? password : '', user?.passwordHash ?? dummyHash) && passwordWithinLimit;
  const now = new Date();
  if (!user || !user.isActive) return fail(401, 'Invalid credentials or account temporarily locked');
  const unlocked = { $or: [{ lockedUntil: { $exists: false } }, { lockedUntil: null }, { lockedUntil: { $lte: now } }] };
  if (!valid) {
    const expired = { $and: [{ $ne: [{ $ifNull: ['$lockedUntil', null] }, null] }, { $lte: ['$lockedUntil', now] }] };
    await ProcessUserModel.updateOne({ _id: user._id, passwordHash: user.passwordHash, isActive: true, ...unlocked }, [
      { $set: { failedLoginAttempts: { $add: [{ $cond: [expired, 0, { $ifNull: ['$failedLoginAttempts', 0] }] }, 1] } } },
      { $set: { lockedUntil: { $cond: [{ $gte: ['$failedLoginAttempts', 5] }, new Date(now.getTime() + 15 * 60_000), '$lockedUntil'] } } }
    ], { updatePipeline: true });
    return fail(401, 'Invalid credentials or account temporarily locked');
  }
  const active = await ProcessUserModel.findOneAndUpdate({ _id: user._id, passwordHash: user.passwordHash, isActive: true, ...unlocked }, { $set: { failedLoginAttempts: 0 }, $unset: { lockedUntil: 1 } }, { new: true }).select('+tokenVersion');
  if (!active) return fail(401, 'Invalid credentials or account temporarily locked');
  const session = await ProcessSessionModel.create({ user: active._id, userAgent: text(req.get('user-agent'), 200), expiresAt: new Date(now.getTime() + 8 * 60 * 60_000) });
  const token = jwt.sign({ version: active.tokenVersion, sid: session.id }, jwtSecret, { subject: active.id, issuer: 'process-hub', audience: 'process-hub-client', expiresIn: '8h' });
  if (web) res.cookie('process_hub_session', token, { httpOnly: true, secure: appConfig().nodeEnv === 'production', sameSite: 'strict', path: '/api', maxAge: 8 * 60 * 60_000 });
  res.json({ ...(web ? {} : { token }), user: { id: active.id, name: active.name, role: canonicalRole(active.role), ...(active.role === 'CUSTOMER' ? { mustChangePassword: !!active.mustChangePassword } : {}) } });
};

const dummyHash = bcrypt.hashSync(randomUUID(), 12);
