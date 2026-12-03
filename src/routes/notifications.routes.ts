import express from 'express';
import * as handlers from '../controllers/notifications.controller.js';

const router = express.Router();
router.get('/api/notifications', handlers.getApiNotifications);
router.post('/api/cases/:id/notifications/:notificationId/read', handlers.postApiCasesByidNotificationsBynotificationIdRead);

export default router;
