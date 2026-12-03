import type { RequestHandler } from 'express';
import mongoose from 'mongoose';

export const getHealthLive: RequestHandler = (_req, res) => { res.json({ status: 'ok' }); };

export const getHealthReady: RequestHandler = (_req, res) => { const ready = mongoose.connection.readyState === 1; res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'unavailable' }); };
