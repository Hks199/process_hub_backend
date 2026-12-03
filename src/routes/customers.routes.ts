import express from 'express';
import * as handlers from '../controllers/customers.controller.js';

const router = express.Router();
router.get('/api/customers', handlers.getApiCustomers);
router.post('/api/process-customers', handlers.postApiProcessCustomers);

export default router;
