# SUNVIKA PROCESS HUB — Full-stack Codex master prompt

## 1. Objective
Act as a senior software architect, backend engineer, React and React Native developer, database architect, DevOps engineer and application security engineer. Build a production-ready solar installation workflow management platform from customer registration through subsidy completion and final loan disbursement. Implement working features, not just scaffolding. Use a modular monolith, SOLID, DRY, strict TypeScript, reusable components, thin controllers, service-layer business logic and centralized authorization.

## 2. Workspace
- Root: `D:\sunvika\process_hub`
- Backend (proposed): `D:\sunvika\process_hub\process_hub_backend`
- Web: `D:\sunvika\process_hub\process_hub_webApp`
- Mobile: `D:\sunvika\process_hub\process_hub_mobileApp`

Inspect existing projects, dependencies and Git changes before editing. Preserve working code and unrelated changes. Create backend only if absent. Maintain `docs/IMPLEMENTATION_PLAN.md` and a progress checklist. Implement incrementally and run tests, lint and type checking after each phase. Ask about business-critical ambiguities rather than silently inventing rules.

## 3. Technology stack
- Backend: Node.js supported LTS, Express, TypeScript strict mode, MongoDB, Mongoose, Joi, JWT, rotating refresh tokens, Argon2id or bcrypt, AWS SDK v3, Pino, Helmet, CORS, rate limiting, Swagger/OpenAPI, ExcelJS, Jest or Vitest and Supertest.
- Infrastructure: Docker, Docker Compose, MongoDB replica set for transactions, Redis and BullMQ where appropriate for queues, caching and distributed rate limiting, ESLint, Prettier.
- Web: React, TypeScript, Vite, Tailwind CSS, React Router, TanStack Query/Table, React Hook Form, Zod, Axios, Zustand, Lucide, Recharts.
- Mobile: React Native and TypeScript; preserve existing Expo or CLI configuration; prefer Expo for a new project. Use appropriate navigation, TanStack Query, Axios, React Hook Form, platform secure storage, camera/gallery, document picker, upload progress and retries, push notification architecture.
- Both clients consume the same versioned REST API.

## 4. Backend structure
```text
process_hub_backend/
  src/
    app.ts
    server.ts
    config/                 # env, database, S3, logger
    constants/
    enums/
    types/
    interfaces/
    middlewares/            # auth, authorization, validation, errors, rate limit, request ID
    modules/
      auth/ users/ roles/ permissions/ departments/
      customers/ assignments/ workflow/ admin-process/
      bank/ disbursement/ materials/ vendors/ operations/
      installation/ discom/ subsidy/ documents/ followups/
      audit/ notifications/ dashboard/ reports/ bulk-import/ master-data/
    shared/                 # errors, database, security, storage, pagination, events
    utils/
    jobs/
    queues/
    seeds/
    routes/
    docs/
  tests/                    # unit, integration, e2e
  scripts/
  .env.example
  .gitignore
  Dockerfile
  docker-compose.yml
  tsconfig.json
  package.json
  README.md
```
Each feature module should contain relevant `*.model.ts`, `*.routes.ts`, `*.controller.ts`, `*.service.ts`, `*.repository.ts`, `*.validation.ts`, `*.types.ts`, and `*.policy.ts`. Avoid empty files and needless abstractions. Routes wire middleware; controllers handle HTTP; services enforce business rules; repositories encapsulate complex queries; models define schemas and indexes.

## 5. Authentication and dynamic RBAC
Implement login by email, mobile or employee ID, logout, logout all devices, password reset/change, account activation/deactivation, failed login tracking, lockout, session/device management and optional MFA architecture for privileged accounts. No public employee registration. Hash passwords and refresh tokens; rotate refresh tokens and detect reuse. Use short-lived access tokens, secure HttpOnly refresh cookies with CSRF protection for web, secure platform storage for mobile. Revoke sessions on relevant account/security changes.

Seed ten roles: MD, PC, AH, AE, BH, BE, OH, OE, VDR, DISCOM. Store roles and permissions separately. MD can create custom roles and configure permissions. Protect the root MD role. Use resource-action permission codes such as `customer.create`, `customer.read`, `customer.update`, `customer.bulk_import`, `customer.export`, `customer.assign`, `customer.read_sensitive`, `workflow.transition`, `bank.assign`, `bank.followup`, `disbursement.submit`, `disbursement.verify`, `disbursement.reject`, `material.update`, `vendor.assign`, `vendor.dispatch`, `installation.update`, `installation.upload_photos`, `dcr.upload`, `discom.update`, `subsidy.update`, `role.create`, `permission.manage`, `master_data.manage`, `audit.read`, `report.export`.

Data scopes: ALL, DEPARTMENT, ASSIGNED, OWN, VENDOR_ASSIGNED, NONE. Every request must check active account, permission, customer scope, current workflow stage, assignment and field-level access. Prevent IDOR/BOLA, mass assignment and privilege escalation. Never rely on frontend authorization.

## 6. Roles and responsibilities
| Role | Responsibilities and access |
|---|---|
| MD — Managing Director | Entire system, users, roles, permissions, dynamic master values, workflow configuration, customers, imports, reports, assignments and audits. Exceptional overrides require reason and audit; no silent audit modification. |
| PC — Process Coordinator | All-stage visibility and explicitly permitted operational processing, customer creation and bulk upload. Cannot manage dynamic values, roles or permissions; cannot bypass financial/document checks. |
| AH — Admin Head | Create/import customers, verify details/documents, assign/reassign AE, portal login, name change and bank loan routing, all-stage tracking, subsidy processing. |
| AE — Admin Executive | Assigned customers only; calls, remarks, follow-ups, manual PM Surya Ghar portal login, login done, name change and bank loan routing. Never store portal passwords or OTPs. |
| BH — Bank Head | Banking queue, assign/reassign BE, verify or reject disbursements and UTRs, acknowledge verified disbursement, handle remaining loan after subsidy. |
| BE — Bank Executive | Assigned banking customers; printed loan documents, bank/customer follow-ups, loan progress, submit disbursement amount, UTR and evidence for BH verification. |
| OH — Operation Head | Eligible customers after verified disbursement; edit material requirements only, assign vendor, send to vendor, monitor dispatch, assign OE after dispatch, generation meter installation. No unrelated identity/banking edits. |
| OE — Operation Executive | Assigned installations, hold with reason, in process, completed with multiple installation photos. |
| VDR — Vendor | Assigned vendor organization customers only; material availability, dispatch or unavailable with remarks and expected date, DCR certificate after installation. No unrelated financial or identity documents. |
| DISCOM | Name change, net metering, generation meter handover, inspection and generation meter ON; access eligible department tasks only. |

## 7. Workflow and departmental transitions
Implement separate departmental states, not a single global status. All transitions are server-validated and audited. Automatically create/close department tasks and notify authorized recipients.

1. MD/PC/AH create customer or import Excel. AH verifies existing customer details and documents, assigns AE.
2. AH/AE complete manual PM Surya Ghar portal login. If name change required, route to DISCOM; after name change completion return to admin (proposed). After login done, move to BANK_LOAN and expose to BH.
3. BH assigns BE. BE prepares and sends printed loan documents, records follow-ups, loan approval/rejection and expected disbursement.
4. BE submits UTR, amount, date, bank, loan reference, remarks, supporting proof where required and partial/full indication. BH verifies or rejects. Only verified payments count.
5. Eligible verified disbursement opens OH task. OH edits material requirements, assigns vendor and marks SEND_TO_VENDOR.
6. Vendor marks MATERIAL_DISPATCHED or MATERIAL_NOT_AVAILABLE; unavailable requires remarks and expected dispatch date. Dispatch notifies OH.
7. OH assigns OE only after dispatch. OE records HOLD, IN_PROCESS or INSTALLATION_DONE. Completion requires multiple valid installation photos in S3; minimum count configurable.
8. Installation completion opens vendor DCR task. Vendor uploads DCR certificate and marks DCR_DONE; opens DISCOM task.
9. DISCOM marks NET_METERING_IN_PROCESS then NET_METERING_DONE, then GENERATION_METER_SEND_TO_OH.
10. OH marks GENERATION_METER_INSTALLED; returns task to DISCOM.
11. DISCOM marks INSPECTION_DONE then GENERATION_METER_ON; opens AH subsidy task.
12. AH marks SEND_FOR_SUBSIDY, then SUBSIDY_DONE with application reference, dates, expected/actual amount and supporting documents where required.
13. If loan remains partially disbursed, open remaining loan task for BH after subsidy. Preserve all completed stages. Complete project only after all applicable requirements and financial settlement are satisfied.

### Status codes
- Admin: CUSTOMER_CREATED, DOCUMENT_VERIFICATION_PENDING, DOCUMENT_VERIFIED, DOCUMENT_CORRECTION_REQUIRED, ASSIGNED_TO_AE, LOGIN_PENDING, LOGIN_DONE, BANK_LOAN.
- Name change: NAME_CHANGE_REQUIRED, NAME_CHANGE_IN_PROCESS, NAME_CHANGE_DONE.
- Bank: BANK_LOAN, ASSIGNED_TO_BE, LOAN_DOCUMENT_PREPARATION, LOAN_DOCUMENT_SENT_TO_BANK, BANK_FOLLOWUP, LOAN_IN_PROCESS, LOAN_APPROVED, LOAN_REJECTED, DISBURSEMENT_PENDING, DISBURSEMENT_SUBMITTED, DISBURSEMENT_VERIFICATION_PENDING, DISBURSEMENT_REJECTED, DISBURSEMENT_DONE.
- Material/operations: OPERATION_PENDING, MATERIAL_REQUIREMENT_PENDING, MATERIAL_REQUIREMENT_READY, SEND_TO_VENDOR, MATERIAL_NOT_AVAILABLE, MATERIAL_DISPATCHED, ASSIGNED_TO_OE.
- Installation: INSTALLATION_HOLD, INSTALLATION_IN_PROCESS, INSTALLATION_DONE.
- DCR: DCR_PENDING, DCR_DONE.
- DISCOM: NET_METERING_PENDING, NET_METERING_IN_PROCESS, NET_METERING_DONE, GENERATION_METER_SEND_TO_OH, GENERATION_METER_INSTALLATION_PENDING, GENERATION_METER_INSTALLED, INSPECTION_DONE, GENERATION_METER_ON.
- Subsidy: SUBSIDY_PENDING, SEND_FOR_SUBSIDY, SUBSIDY_IN_PROCESS, SUBSIDY_DONE.

## 8. Central workflow engine
Create WorkflowService, WorkflowDefinition, CustomerWorkflow, DepartmentTask and WorkflowHistory. Store independent admin, name change, bank, disbursement, material, installation, DCR, net metering, generation meter, inspection and subsidy statuses, derived overall status, active departments and workflow version. Define transitions with from/to status, stage, permissions, required fields/documents, department, prerequisites and notification rules. MD may configure labels and validated transitions, but cannot bypass financial/security invariants. Version published definitions; existing customers retain their version unless explicitly migrated. Prevent invalid cycles and unreachable required stages; allow intentional hold/resume and remaining loan loops.

Use MongoDB transactions, optimistic concurrency, idempotency and transactional outbox for state changes, audit, task creation and notifications. Expose `GET /customers/:id/available-actions` and `POST /customers/:id/workflow/transition` with stage, target status, remarks and expectedVersion. No generic unrestricted status PATCH.

## 9. Financial model
Separate LoanApplication and LoanDisbursement collections. Each loan supports multiple payments. Disbursement fields: customerId, loanApplicationId, amountInPaise, currency, utrNumber, bankId, disbursementDate, disbursementType, verificationStatus, submittedBy/At, verifiedBy/At, rejectionReason, supportingDocumentIds, remarks, timestamps. Verification states: PENDING_VERIFICATION, VERIFIED, REJECTED, REVERSED. Prevent self-approval where separation of duties applies. Prevent duplicate UTR within appropriate banking scope, over-disbursement and concurrent double verification. Use audited reversals/adjustments, never silent deletion.

Store monetary values in integer minor units. Track requested and sanctioned loan, verified and pending amounts, remaining amount = sanctioned minus verified disbursements. Derive NOT_DISBURSED, PARTIALLY_DISBURSED, FULLY_DISBURSED. Do not trust client-provided full/partial status. Example: sanctioned ₹200,000, first verified ₹150,000, remaining ₹50,000 after subsidy. Second verified ₹50,000 completes financial requirements. Proposed release policy: first positive verified disbursement permits operations; MD can configure threshold. Confirm policy before production.

## 10. Customer and assignment models
Customer fields (proposed until Excel inspected): customerCode, fullName, fatherOrSpouseName, primaryMobile, alternateMobile, email, address, city, district, state, pinCode, electricityConsumerNumber, electricityConnectionName, discomId, solarCapacityKW, systemType, projectCost, customerContribution, loanRequired, bankId, bankBranchId, portalApplicationNumber, customerCategory, source, workflowVersion, createdBy, timestamps. Generate atomic unique codes e.g. SVK-2026-000001. Detect duplicates using reliable identifiers; mobile need not be unique. Support search, filters, pagination, verification, documents, timeline, follow-ups, remarks, export and controlled archival.

CustomerAssignment fields: customerId, departmentId, assignedTo, assignedVendorId, assignedBy, assignmentType, assignedAt, acceptedAt, completedAt, assignmentStatus, reassignmentReason, previousAssignmentId. Preserve history. Reject inactive or ineligible assignees. AH→AE, BH→BE, OH→OE/vendor; DISCOM department queue. MD may reassign with reason. Multiple legitimate active tasks are allowed.

## 11. Excel import
MD, PC and AH only by default. Use ExcelJS. Provide template download, configurable mapping, file/row limits, normalization, required field validation, duplicate detection, preview/dry run, explicit confirmation, batch import, progress, successful/failed/duplicate counts, downloadable error report, import history and idempotent retry. Create BulkImportJob. Protect against malicious spreadsheets, compressed expansion and export formula injection; do not evaluate formulas. Actual Excel columns are pending user input.

## 12. Material management
MD manages MaterialMaster; OH manages customer MaterialRequirement. Items contain materialId, name snapshot, specification, brand, quantity, unit, remarks. Examples: panels, inverter, mounting structure, DC/AC cable, ACDB/DCDB, earthing kit, lightning arrester, connectors, generation meter, accessories. Record old/new values, changed quantities, actor, timestamp, reason and version. Changes after sending to vendor create a revision and notification; after dispatch require explicit amendment rather than silent edits.

## 13. Private S3 files
Use AWS SDK v3, private bucket, encryption, least privilege IAM, short-lived authorized presigned upload/download URLs, unique server-generated keys. Document metadata: customerId, documentType, originalFileName, storageKey, bucket, mimeType, fileSize, checksum, uploadedBy/At, verificationStatus, verifiedBy/At, scanStatus, documentVersion, isArchived. Validate size, MIME and file signature; quarantine until malware scan/verification; verify upload completion and ownership. Support multiple photos, progress, retries, versioning, orphan cleanup and retention. Never trust arbitrary client storage keys or expose permanent public URLs.

Categories: identity, electricity bill, customer photo, loan application, bank documents, disbursement proof, dispatch, installation photos, DCR, net metering, inspection, subsidy, other. Installation categories: panels, inverter, mounting, wiring, earthing, site overview, meter, other. Use keys such as `customers/{customerId}/installation/{documentId}/{fileId}`. Do not log sensitive documents or identifiers.

## 14. Audit and database
Append-only audit logs for customer creation/update, status, assignments, material changes, documents, financial submissions/verification/adjustments, roles, permissions, master data, imports and overrides. Record entityType, entityId, customerId, action, previousValues, newValues, changedFields, performedBy, role/name snapshot, departmentId, reason, remarks, requestId, IP/userAgent where appropriate, createdAt. Mask sensitive values. Restrict database permissions and normal API modification/deletion. Provide unified authorized customer timeline.

Collections: users, roles, permissions, departments, userSessions, customers, customerAssignments, customerWorkflows, workflowDefinitions, workflowHistories, departmentTasks, customerDocuments, customerFollowups, loanApplications, loanDisbursements, financialAudits, banks, bankBranches, vendors, materialMasters, materialRequirements, materialRequirementHistories, materialDispatches, installations, dcrCertificates, discomProcesses, subsidyApplications, notifications, auditLogs, bulkImportJobs, masterData, applicationSettings, outboxEvents, counters.

Index customer codes/identifiers, assignments, vendor, department, status, dates, follow-ups, loan reference, UTR scope, notification recipient and audit entity. Use compound indexes based on query patterns, bounded queries and cursor pagination where appropriate. MongoDB replica set required for transactions.

## 15. API design
Base `/api/v1`. Resource groups: auth, users, roles, permissions, departments, customers, assignments, workflows, bank, disbursements, materials, vendors, operations, installations, discom, subsidies, documents, followups, notifications, audit, dashboard, reports, bulk-import, master-data, settings.

Dedicated commands:
```http
POST /customers/:id/assign
POST /customers/:id/workflow/transition
POST /loan-applications/:id/disbursements
POST /disbursements/:id/verify
POST /disbursements/:id/reject
POST /customers/:id/material-requirements
POST /customers/:id/send-to-vendor
POST /customers/:id/dispatch
POST /customers/:id/installation/complete
POST /customers/:id/dcr/complete
POST /customers/:id/subsidy/complete
GET /customers/:id/timeline
GET /customers/:id/available-actions
```
Success: `{ "success": true, "message": "Operation completed successfully", "data": {} }`. Error: `{ "success": false, "code": "INVALID_STATUS_TRANSITION", "message": "Requested transition is not allowed", "requestId": "..." }`. Include pagination metadata, proper HTTP status codes and complete OpenAPI schemas.

## 16. Security
Follow OWASP API/application security: password hashing, token rotation/revocation, secure cookies, CSRF, strict CORS, Helmet, distributed rate limiting, brute-force protection, body limits, Joi body/query/path validation, NoSQL injection prevention, XSS prevention, field allowlists, object/field authorization, upload security, secure errors, request IDs, redacted structured logs, secret management, TLS, dependency scanning, least privilege, backups, graceful shutdown and health/readiness. Never commit secrets, expose production stack traces or pass req.body directly to database updates. Apply data minimization and retention to identity and financial information.

## 17. Notifications
In-app read/unread notifications and extensible push service. Trigger on assignment/reassignment, name change, bank routing, disbursement submission/verification/rejection, operation eligibility, vendor handoff/unavailability/dispatch, installation assignment/hold/completion, DCR, metering handoffs/completion, subsidy and remaining loan, overdue follow-ups. Authorized recipients only. Outbox and asynchronous jobs with retries/deduplication; external delivery must not block business transactions.

## 18. Web application
Use existing React/Vite/Tailwind project. Structure `src/app`, `assets`, `components/{ui,forms,tables,layout,common}`, `features/{auth,dashboard,customers,users,roles,permissions,admin,banking,materials,vendors,operations,installations,discom,subsidy,reports,audit,settings}`, `hooks`, `layouts`, `pages`, `routes`, `services`, `store`, `types`, `utils`, `validations`, `main.tsx`.

One permission-driven application, not duplicated role-specific apps. Responsive sidebar, top nav, breadcrumbs, global search, notifications, profile, accessible forms, loading/error/empty states, confirmation dialogs, toasts, sortable tables, filters, pagination and status badges. Fetch permissions and available actions from backend.

Pages: login/reset/change password/profile/sessions; MD dashboard; customer list/create/edit/detail, verification, AE assignment, login/name change/bank/subsidy queues, Excel import; BH/BE dashboards, bank applications/follow-ups, disbursement submission/verification/rejection, partial/remaining loan; OH dashboard, material editor, vendor assignment/dispatch, OE assignment, installation photos, generation meter; vendor assigned customers/material/dispatch/DCR; DISCOM name change/net metering/handover/inspection/meter ON; employee/role/permission/department/bank/vendor/material/workflow/master-data settings; reports and audit.

Customer detail tabs: overview, customer information, documents, admin, bank loan, disbursements, materials, vendor dispatch, installation, DCR, DISCOM, subsidy, follow-ups, assignment history, activity timeline. Display permitted fields/tabs, progress, active department, assignee, next actions, financial summary and timestamps.

## 19. Mobile application
Use existing React Native project. Secure login, role dashboard, assigned customer list/search/detail, device dialer, follow-up scheduling, remarks, permitted status updates, bank follow-up/disbursement, material dispatch, installation progress, multiple camera/gallery photos, compression where appropriate, documents and DCR upload, DISCOM tasks, push notifications, profile/logout. Support poor connectivity and upload retry. No permanent unsecured sensitive storage. Confirm server success before showing completed transitions. Shared API client with single-flight token refresh; clear sensitive caches on logout.

## 20. Dynamic master data and reports
MD manages departments, banks/branches, vendors, material categories/names/brands/units, solar capacity, customer categories, document/follow-up types, rejection/hold reasons, labels, districts/cities, DISCOM organizations, photo requirements, release policy, notification rules and workflow configuration. Fields: category, code, label, description, sortOrder, isActive, metadata, createdBy, updatedBy, timestamps. Stable codes, controlled deactivation, no deletion of referenced history. PC reads but cannot manage dynamic values.

Dashboard/report filters: date, department, employee, vendor, bank, district, status, capacity, loan/disbursement/installation/subsidy state. Show counts at every stage, pending tasks, completed projects, sanctioned/verified/remaining amounts, aging, bottlenecks, employee/vendor performance and overdue tasks. Efficient aggregations; enforce data scope and field permissions in exports. Excel export excludes sensitive fields unless authorized.

## 21. Completion policy
Centralized completion check: applicable admin/name change complete, materials fulfilled, installation complete with required photos, DCR uploaded, net metering complete, generation meter installed, inspection complete, meter ON, subsidy complete where applicable, loan fully disbursed or formally settled, no mandatory open tasks. Exceptional closure requires explicit authorization, reason and audit. Never restart completed installation stages for remaining loan.

## 22. Tests
Unit, integration and end-to-end tests for authentication, refresh rotation, inactive users, permission and scope checks, assignment, IDOR, invalid transitions, name change, banking, duplicate UTR, partial/full/over-disbursement, concurrent verification, material revisions, vendor isolation, photo and DCR prerequisites, DISCOM, subsidy, remaining loan, Excel validation/duplicates, unauthorized S3 access, audit and completion. Include full lifecycle E2E with partial first payment and remaining payment after subsidy. Test web/mobile integration and report actual results; do not claim tests passed without running them.

## 23. Deployment
Provide Dockerfile, Compose, MongoDB replica set, Redis, environment validation, seed scripts for MD/roles/permissions/workflows, sample development data, OpenAPI, deployment and backup/restore instructions, index initialization and CI checks. No production secrets or default production passwords. Prefer IAM workload identity over long-lived AWS keys.

`.env.example`: NODE_ENV, PORT, MONGODB_URI, REDIS_URL, JWT_ACCESS_SECRET, JWT_REFRESH_SECRET (if used), JWT_ACCESS_EXPIRES_IN, JWT_REFRESH_EXPIRES_IN, CORS_ORIGINS, AWS_REGION, AWS_S3_BUCKET, AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY (local development only if needed), LOG_LEVEL. Scripts: dev, build, start, lint, typecheck, test, test:integration, seed.

Web startup:
```powershell
cd D:\sunvika\process_hub\process_hub_webApp
npm run dev
```
Document backend and mobile startup based on actual project configuration.

## 24. Implementation phases
1. Workspace inspection, architecture, backend configuration, database, logging and security.
2. Authentication, users, roles, permissions, departments and policies.
3. Customers, documents, Excel import and assignments.
4. Workflow engine, department tasks, audit and history.
5. Admin, name change and bank processing.
6. Disbursement verification and partial loan handling.
7. Materials, vendor assignment and dispatch.
8. OE assignment, installation and photos.
9. DCR, DISCOM, net metering, generation meter and inspection.
10. Subsidy and remaining loan.
11. Notifications, dashboards, reports and master data.
12. Web integration.
13. Mobile integration.
14. Security review, testing, performance and deployment documentation.

## 25. Assumptions and unresolved requirements
- Actual Excel sheet and existing workspace have not been inspected. Finalize customer schema and import mapping after inspection.
- Backend directory is proposed; preserve any existing backend.
- Name change completion returns to AH/AE (proposed).
- First positive verified partial payment releases operations (proposed configurable rule).
- PC has all-stage visibility and explicitly granted operational actions, not unrestricted overrides.
- Vendor access is restricted to assigned vendor organization; DISCOM uses eligible department queue.
- Minimum installation photo count is configurable; confirm actual minimum.
- Confirm cash/no-loan customer workflow, rejected loan retry/alternate bank/cancellation and financial settlement exceptions before enabling them.
- Redis, BullMQ, workflow versioning, outbox and financial safeguards are proposed architectural additions.
- No official government portal integration has been provided; use manual status recording, not invented APIs.

## 26. Final deliverables and quality gates
Deliver actual working backend, web and mobile code, final folder structure, implemented features, database schema, role/permission matrix, workflow transition matrix, API documentation, environment and run instructions, actual test results, security findings and outstanding dependencies. Use descriptive names, strict typing, no fake APIs, no production mock data, no duplicated business logic, no suppressed errors and no frontend-only authorization. Document all assumptions. Begin by inspecting the workspace, writing the implementation plan and then implementing actual features.
