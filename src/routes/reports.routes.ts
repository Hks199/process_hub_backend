import express from 'express';
import * as handlers from '../controllers/reports.controller.js';

const router = express.Router();
router.get('/api/dashboard', handlers.getApiDashboard);
router.get('/api/reports/cases.xlsx', handlers.getApiReportsCasesXlsx);

export default router;
