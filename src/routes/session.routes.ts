import express from 'express';
import * as handlers from '../controllers/session.controller.js';
import { loginLimit } from '../middleware/rate-limit.js';

const router = express.Router();
router.get('/api/me', handlers.getApiMe);
router.post('/api/logout', handlers.postApiLogout);
router.post('/api/logout-all', handlers.postApiLogoutAll);
router.get('/api/sessions', handlers.getApiSessions);
router.delete('/api/sessions/:sessionId', handlers.deleteApiSessionsBysessionId);
router.post('/api/auth/change-password', loginLimit, handlers.postApiAuthChangePassword);

export default router;
