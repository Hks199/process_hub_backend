import express from 'express';
import * as handlers from '../controllers/settings.controller.js';

const router = express.Router();
router.get('/api/settings', handlers.getApiSettings);
router.put('/api/settings/:key', handlers.putApiSettingsBykey);

export default router;
