import express from 'express';
import * as handlers from '../controllers/users.controller.js';

const router = express.Router();
router.get('/api/users', handlers.getApiUsers);
router.post('/api/users', handlers.postApiUsers);
router.patch('/api/users/:id', handlers.patchApiUsersByid);
router.post('/api/users/:id/unlock', handlers.postApiUsersByidUnlock);

export default router;
