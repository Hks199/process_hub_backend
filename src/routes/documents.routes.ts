import express from 'express';
import * as handlers from '../controllers/documents.controller.js';
import * as quotation from '../controllers/quotation.controller.js';
import * as quotationManagement from '../controllers/quotation-management.controller.js';

const router = express.Router();
router.get('/api/quotation-config', quotation.getQuotationConfig);
router.get('/api/quotation-subsidy-presets', quotation.getSubsidyPresets);
router.put('/api/quotation-config', quotation.putQuotationConfig);
router.post('/api/cases/:id/quotations', quotation.createQuotation);
router.get('/api/cases/:id/quotations/:documentId', quotationManagement.getQuotationDetails);
router.put('/api/cases/:id/quotations/:documentId', quotationManagement.updateQuotation);
router.delete('/api/cases/:id/quotations/:documentId', quotationManagement.deleteQuotation);
router.get('/api/cases/:id/quotations/:documentId/share', quotation.shareQuotation);
router.get('/api/cases/:id/quotations/:documentId/content', quotation.downloadQuotation);
router.post('/api/cases/:id/ppa', handlers.postApiCasesByidPpa);
router.put('/api/cases/:id/odisha-inspection', express.raw({ type: 'application/pdf', limit: '10mb' }), handlers.putApiCasesByidOdishaInspection);
router.post('/api/cases/:id/cspdcl-application', handlers.postApiCasesByidCspdclApplication);
router.get('/api/cases/:id/documents', handlers.getApiCasesByidDocuments);
router.get('/api/cases/:id/documents/:documentId', handlers.getApiCasesByidDocumentsBydocumentId);
router.put('/api/cases/:id/documents/:type/link', handlers.putApiCasesByidDocumentsBytypeLink);
router.put('/api/cases/:id/documents/:type/content', express.raw({ type: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'], limit: '10mb' }), handlers.putApiCasesByidDocumentsBytypeContent);
router.get('/api/cases/:id/uploads/pending', handlers.getApiCasesByidUploadsPending);
router.post('/api/cases/:id/uploads', handlers.postApiCasesByidUploads);
router.delete('/api/cases/:id/uploads/:uploadId', handlers.deleteApiCasesByidUploadsByuploadId);
router.put('/api/cases/:id/uploads/:uploadId/content', express.raw({ type: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'video/mp4', 'video/quicktime'], limit: '50mb' }), handlers.putApiCasesByidUploadsByuploadIdContent);
router.get('/api/cases/:id/attachments/:attachmentId', handlers.getApiCasesByidAttachmentsByattachmentId);

export default router;
