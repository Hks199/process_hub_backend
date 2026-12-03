import express from 'express';
import * as handlers from '../controllers/bank.controller.js';

const router = express.Router();
router.put('/api/cases/:id/bank-progress', handlers.putApiCasesByidBankProgress);

export default router;
