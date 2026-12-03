import express from 'express';
import * as handlers from '../controllers/follow-ups.controller.js';

const router = express.Router();
router.post('/api/cases/:id/notes', handlers.postApiCasesByidNotes);
router.post('/api/cases/:id/follow-ups', handlers.postApiCasesByidFollowUps);
router.post('/api/cases/:id/follow-ups/:followUpId/complete', handlers.postApiCasesByidFollowUpsByfollowUpIdComplete);

export default router;
