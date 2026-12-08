import express from 'express';
import * as handlers from '../controllers/session.controller.js';
import { loginLimit } from '../middleware/rate-limit.js';

const router = express.Router();
router.get('/api/me', handlers.getApiMe);
router.get('/api/me/profile', handlers.getProfile);
router.patch('/api/me/profile', handlers.updateProfile);
router.get('/api/me/photo', handlers.getProfilePhoto);
router.put('/api/me/photo', express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '2mb' }), handlers.putProfilePhoto);
router.delete('/api/me/photo', handlers.deleteProfilePhoto);
router.post('/api/logout', handlers.postApiLogout);
router.post('/api/logout-all', handlers.postApiLogoutAll);
router.get('/api/sessions', handlers.getApiSessions);
router.delete('/api/sessions/:sessionId', handlers.deleteApiSessionsBysessionId);
router.post('/api/auth/change-password', loginLimit, handlers.postApiAuthChangePassword);

export default router;
