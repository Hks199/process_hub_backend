import express from 'express';
import * as handlers from '../controllers/cases.controller.js';

const router = express.Router();
router.get('/api/cases', handlers.getApiCases);
router.get('/api/cases/page', handlers.getApiCasesPage);
router.get('/api/cases/vendors', handlers.getCaseVendors);
router.get('/api/cases/states', handlers.getCaseStates);
router.get('/api/cases/districts', handlers.getCaseDistricts);
router.post('/api/cases', handlers.postApiCases);
router.get('/api/cases/:id/bank-loan/vendors', handlers.getBankLoanVendors);
router.get('/api/cases/:id', handlers.getApiCasesByid);
router.put('/api/cases/:id/bank-approval-checklist', handlers.putApiCasesByidBankChecklist);
router.post('/api/cases/:id/review', handlers.postApiCasesByidReview);
router.post('/api/cases/:id/documents/verify-pending', handlers.postApiCasesByidVerifyDocuments);
router.post('/api/cases/:id/assign', handlers.postApiCasesByidAssign);

export default router;
