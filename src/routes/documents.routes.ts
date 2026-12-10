import express from 'express';
import * as handlers from '../controllers/documents.controller.js';

const router = express.Router();
router.post('/api/cases/:id/ppa', handlers.postApiCasesByidPpa);
router.post('/api/cases/:id/cspdcl-application', handlers.postApiCasesByidCspdclApplication);
router.get('/api/cases/:id/documents', handlers.getApiCasesByidDocuments);
router.get('/api/cases/:id/documents/:documentId', handlers.getApiCasesByidDocumentsBydocumentId);
router.put('/api/cases/:id/documents/:type/link', handlers.putApiCasesByidDocumentsBytypeLink);
router.put('/api/cases/:id/documents/:type/content', express.raw({ type: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'], limit: '10mb' }), handlers.putApiCasesByidDocumentsBytypeContent);
router.get('/api/cases/:id/uploads/pending', handlers.getApiCasesByidUploadsPending);
router.post('/api/cases/:id/uploads', handlers.postApiCasesByidUploads);
router.delete('/api/cases/:id/uploads/:uploadId', handlers.deleteApiCasesByidUploadsByuploadId);
router.put('/api/cases/:id/uploads/:uploadId/content', express.raw({ type: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'], limit: '10mb' }), handlers.putApiCasesByidUploadsByuploadIdContent);
router.get('/api/cases/:id/attachments/:attachmentId', handlers.getApiCasesByidAttachmentsByattachmentId);

export default router;
