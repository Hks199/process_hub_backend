import express from 'express';
import healthRoutes from './health.routes.js';
import publicAuthRoutes from './public-auth.routes.js';
import sessionRoutes from './session.routes.js';
import userRoutes from './users.routes.js';
import settingRoutes from './settings.routes.js';
import notificationRoutes from './notifications.routes.js';
import masterDataRoutes from './master-data.routes.js';
import reportRoutes from './reports.routes.js';
import customerRoutes from './customers.routes.js';
import importRoutes from './imports.routes.js';
import caseRoutes from './cases.routes.js';
import workflowRoutes from './workflow.routes.js';
import followUpRoutes from './follow-ups.routes.js';
import bankRoutes from './bank.routes.js';
import documentRoutes from './documents.routes.js';
import materialRoutes from './materials.routes.js';

// Only health and login may run without an authenticated Process Hub session.
export const publicRoutes = express.Router();
publicRoutes.use(healthRoutes);
publicRoutes.use(publicAuthRoutes);

export const protectedRoutes = express.Router();
protectedRoutes.use(sessionRoutes);
protectedRoutes.use(userRoutes);
protectedRoutes.use(settingRoutes);
protectedRoutes.use(notificationRoutes);
protectedRoutes.use(masterDataRoutes);
protectedRoutes.use(reportRoutes);
protectedRoutes.use(customerRoutes);
protectedRoutes.use(importRoutes);
protectedRoutes.use(caseRoutes);
protectedRoutes.use(workflowRoutes);
protectedRoutes.use(followUpRoutes);
protectedRoutes.use(bankRoutes);
protectedRoutes.use(documentRoutes);
protectedRoutes.use(materialRoutes);
