import express from 'express';
import * as handlers from '../controllers/master-data.controller.js';

const router = express.Router();
router.get('/api/master-data/categories', handlers.getApiMasterDataCategories);
router.get('/api/master-data', handlers.getApiMasterData);
router.post('/api/master-data', handlers.postApiMasterData);
router.patch('/api/master-data/:id', handlers.patchApiMasterDataByid);

export default router;
