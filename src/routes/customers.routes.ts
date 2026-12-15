import express from 'express';
import * as handlers from '../controllers/customers.controller.js';
import { createCustomerAccount, resetCustomerAccount, getCustomerPortal, markCustomerNotificationRead } from '../controllers/customer-portal.controller.js';

const router = express.Router();
router.post('/api/cases/:id/customer-account', createCustomerAccount);
router.post('/api/cases/:id/customer-account/reset', resetCustomerAccount);
router.get('/api/customer-portal', getCustomerPortal);
router.post('/api/customer-portal/notifications/:notificationId/read', markCustomerNotificationRead);
router.get('/api/customers', handlers.getApiCustomers);
router.post('/api/process-customers', handlers.postApiProcessCustomers);
router.patch('/api/cases/:id/customer', handlers.patchApiCasesByidCustomer);

export default router;
