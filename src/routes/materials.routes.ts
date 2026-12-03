import express from 'express';
import * as handlers from '../controllers/materials.controller.js';

const router = express.Router();
router.put('/api/cases/:id/materials', handlers.putApiCasesByidMaterials);

export default router;
