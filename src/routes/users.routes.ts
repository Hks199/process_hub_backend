import express from 'express';
import * as handlers from '../controllers/users.controller.js';
import * as bulk from '../controllers/bulk-users.controller.js';

const router = express.Router();
router.get('/api/users/bulk-template', bulk.template);
router.post('/api/users/bulk-preview', express.raw({ type: bulk.contentType, limit: '2mb' }), bulk.preview);
router.post('/api/users/bulk-create', express.raw({ type: bulk.contentType, limit: '2mb' }), bulk.create);
router.get('/api/users', handlers.getApiUsers);
router.post('/api/users', handlers.postApiUsers);
router.get('/api/users/:id/identity-details', handlers.getIdentityDetails);
router.put('/api/users/:id/identity-details', handlers.putIdentityDetails);
router.get('/api/users/:id/identity-documents', handlers.getIdentityDocuments);
router.get('/api/users/:id/identity-documents/:kind', handlers.getIdentityDocument);
router.put('/api/users/:id/identity-documents/:kind', express.raw({ type: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'], limit: '10mb' }), handlers.putIdentityDocument);
router.patch('/api/users/:id', handlers.patchApiUsersByid);
router.post('/api/users/:id/unlock', handlers.postApiUsersByidUnlock);

export default router;
