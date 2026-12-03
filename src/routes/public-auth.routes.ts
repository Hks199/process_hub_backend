import express from 'express';
import * as handlers from '../controllers/public-auth.controller.js';

const router = express.Router();
router.post('/api/auth/login', handlers.postApiAuthLogin);

export default router;
