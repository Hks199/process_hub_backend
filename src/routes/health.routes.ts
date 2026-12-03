import express from 'express';
import * as handlers from '../controllers/health.controller.js';

const router = express.Router();
router.get('/health/live', handlers.getHealthLive);
router.get('/health/ready', handlers.getHealthReady);

export default router;
