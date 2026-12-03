import express from 'express';
import * as handlers from '../controllers/workflow.controller.js';

const router = express.Router();
router.get('/api/cases/:id/available-actions', handlers.getApiCasesByidAvailableActions);
router.get('/api/customers/:customerId/available-actions', handlers.getApiCustomersBycustomerIdAvailableActions);
router.get('/api/cases/:id/timeline', handlers.getApiCasesByidTimeline);
router.get('/api/customers/:customerId/timeline', handlers.getApiCustomersBycustomerIdTimeline);
router.post('/api/cases/:id/transition', handlers.transitionCase);
router.post('/api/customers/:customerId/workflow/transition', handlers.postApiCustomersBycustomerIdWorkflowTransition);

export default router;
