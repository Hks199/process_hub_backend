import express from 'express';
import * as handlers from '../controllers/imports.controller.js';

const router = express.Router();
router.get('/api/imports/customers/template', handlers.getApiImportsCustomersTemplate);
router.get('/api/imports/customers/jobs', handlers.getApiImportsCustomersJobs);
router.get('/api/imports/customers/jobs/page', handlers.getApiImportsCustomersJobsPage);
router.get('/api/imports/customers/jobs/:id', handlers.getApiImportsCustomersJobsByid);
router.get('/api/imports/customers/jobs/:id/preview', handlers.getApiImportsCustomersJobsByidPreview);
router.get('/api/imports/customers/jobs/:id/errors.csv', handlers.getApiImportsCustomersJobsByidErrorsCsv);
router.post('/api/imports/customers/preview', express.raw({ type: handlers.workbookContentType, limit: '2mb' }), handlers.postApiImportsCustomersPreview);
router.post('/api/imports/customers/confirm', express.raw({ type: handlers.workbookContentType, limit: '2mb' }), handlers.postApiImportsCustomersConfirm);

export default router;
