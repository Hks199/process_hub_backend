import type { Request, RequestHandler } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import mongoose from 'mongoose';
import { caseVisibility, isAssigned } from '../process/access.js';
import { validNewPassword } from '../process/password.js';
import { loginSelector, normalizeEmployeeId, normalizeMobile } from '../process/identity.js';
import { decodeCaseCursor, encodeCaseCursor } from '../process/pagination.js';
import { toPaise, verifiedPaise, loanSummary } from '../process/money.js';
import { bankDocumentReadiness } from '../process/document-readiness.js';
import { CustomerModel } from '../models/customer.model.js';
import { CustomerDocumentModel } from '../models/customer-document.model.js';
import { ProcessCustomerModel } from '../models/process-customer.model.js';
import { ImportJobModel } from '../models/import-job.model.js';
import { ProcessSessionModel } from '../models/process-session.model.js';
import { DOCUMENT_TYPES, customerImportKey, customerTemplate, googleDriveLink, readWorkbook } from '../services/workbook.js';
import { createHash } from 'node:crypto';
import { ProcessUserModel } from '../process/process-user.model.js';
import { ProcessCaseModel } from '../process/process-case.model.js';
import { ProcessSettingModel } from '../process/process-setting.model.js';
import { MasterDataModel, MASTER_CATEGORIES } from '../models/master-data.model.js';
import ExcelJS from 'exceljs';
import { PROCESS_ROLES, canonicalRole, type ProcessRole } from '../process/roles.js';
import { STATUSES, availableTransitions, validateTransition, type ProcessStatus } from '../process/workflow.js';
import { currentDepartments, currentResponsibleRoles } from '../process/tasks.js';
import { BANK_PROGRESS, validBankProgress, type BankProgressStatus } from '../process/bank-progress.js';
import { matchesFileSignature } from '../process/file-signature.js';
import { parseMeteringDetails } from '../process/metering.js';
import { parseSubsidyDetails } from '../process/subsidy.js';
import { appConfig } from '../config/env.config.js';
import { logger, safeErrorFields } from '../config/logger.js';
import { jwtSecret, AuthedRequest, actor, id } from '../controllers/api.shared.js';

export const authenticate: RequestHandler = async (req: AuthedRequest, _res, next) => {
  const bearer = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
  const cookies = (req.headers.cookie || '').split(';').map(part => part.trim());
  const sessionCookies = cookies.filter(part => part.startsWith('process_hub_session='));
  const token = bearer || (sessionCookies.length === 1 ? sessionCookies[0]?.slice('process_hub_session='.length) : undefined);
  if (!bearer && token && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    const origin = req.get('origin') || '';
    if (req.get('x-process-hub-request') !== '1' || !appConfig().corsOrigins.includes(origin)) return next(Object.assign(new Error('Untrusted origin'), { status: 403 }));
  }
  if (!token) return next(Object.assign(new Error('Authentication required'), { status: 401 }));
  let payload: jwt.JwtPayload | string;
  try {
    payload = jwt.verify(token, jwtSecret, { algorithms: ['HS256'], issuer: 'process-hub', audience: 'process-hub-client' });
  } catch {
    return next(Object.assign(new Error('Authentication required'), { status: 401 }));
  }
  if (typeof payload === 'string' || !payload.sub || !/^[a-fA-F0-9]{24}$/.test(payload.sub) || typeof payload.sid !== 'string' || !/^[a-fA-F0-9]{24}$/.test(payload.sid)) return next(Object.assign(new Error('Authentication required'), { status: 401 }));
  // Database failures must reach the error handler rather than masquerading as invalid credentials.
  const [user, session] = await Promise.all([
    ProcessUserModel.findById(payload.sub).select('+tokenVersion'),
    ProcessSessionModel.exists({ _id: payload.sid, user: payload.sub, revokedAt: null, expiresAt: { $gt: new Date() } })
  ]);
  if (!user || !session || !user.isActive || user.tokenVersion !== payload.version) return next(Object.assign(new Error('Session expired'), { status: 401 }));
  if (user.role === 'CUSTOMER') {
    const allowed = (req.method === 'GET' && ['/api/me', '/api/customer-portal'].includes(('/api' + req.path))) || (req.method === 'POST' && (['/api/logout', '/api/auth/change-password'].includes(('/api' + req.path)) || /^\/customer-portal\/notifications\/[a-fA-F0-9]{24}\/read$/.test(req.path)));
    if (!allowed) return next(Object.assign(new Error('Not permitted'), { status: 403 }));
    if (user.mustChangePassword && req.path.startsWith('/customer-portal')) return next(Object.assign(new Error('Password change required'), { status: 403, safeMessage: true }));
  }
  req.actor = { id: user.id, name: user.name, role: canonicalRole(user.role as ProcessRole), sessionId: payload.sid };
  next();
};
