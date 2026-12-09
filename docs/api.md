# API reference and role boundaries

The base path is `/api/v1`; `/api` remains a compatibility alias. API responses contain endpoint-specific JSON rather than a single common envelope. Errors have an `error`, `code` and `requestId`. Authentication uses `Authorization: Bearer <token>`; login is public. `GET /health/live` and `GET /health/ready` are outside the API prefix and public. Readiness checks the MongoDB connection only.

## Roles and visibility

MD, PC and AH can see all cases. AE sees assigned cases. BE sees assigned cases in bank stages. OE and VDR see assigned cases in their operation stages. BH, OH and DISCOM see their respective stage queues. Available actions are server-derived and may require additional documents, payments, assignments or attachments. MD and PC can perform operational transitions, but only MD can manage users and dynamic values. Root MD has additional protections. Finance fields and bank follow-ups are limited to MD, PC, AH, BH and BE; customer documents are available to MD, PC, AH and AE. Installation photos and DCR certificates are restricted to MD, PC, AH, OH, OE, VDR and DISCOM, subject to case visibility.

## Resources

| Resource | Methods and paths | Access and behavior |
| --- | --- | --- |
| Authentication | `POST /auth/login`, `POST /auth/change-password`, `POST /logout`, `POST /logout-all`, `GET /me` | Login accepts `identifier` (email, mobile or employee ID) and password. Password change and logout revoke sessions. |
| Sessions | `GET /sessions`, `DELETE /sessions/:sessionId` | Current user only. |
| Users | `GET /users`, `POST /users`, `PATCH /users/:id`, `POST /users/:id/unlock` | User creation and management are MD-only; team listings are role-filtered. |
| Settings | `GET /settings`, `PUT /settings/:key` | Only MD changes settings. |
| Master data | `GET /master-data/categories`, `GET /master-data`, `POST /master-data`, `PATCH /master-data/:id` | MD manages values; PC can view inactive values. Codes and categories are immutable. |
| Dashboard and reports | `GET /dashboard`, `GET /reports/cases.xlsx` | Dashboard is case-scoped; finance fields require bank access. XLSX export is MD/PC/AH and limited to 5,000 cases. |
| Notifications | `GET /notifications`, `POST /cases/:id/notifications/:notificationId/read` | Recent case-scoped notifications, with per-user read state. The feed returns up to 100 and indicates whether more exist; it is not yet paginated. |
| Customer import | `GET /imports/customers/template`, `POST /imports/customers/preview`, `POST /imports/customers/confirm`, `GET /imports/customers/jobs`, `GET /imports/customers/jobs/:id`, `GET /imports/customers/jobs/:id/errors.csv` | MD/PC/AH. XLSX preview and confirmation accept binary data; confirmation requires the preview's `x-workbook-sha256` header. |
| Customers and cases | `GET /customers`, `POST /process-customers`, `GET /cases`, `GET /cases/page`, `POST /cases`, `GET /cases/:id` | Creation and management-customer search are MD/PC/AH. Case reads enforce role and assignment scope. Cursor pages are bounded. |
| Actions and history | `GET /cases/:id/available-actions`, `GET /customers/:customerId/available-actions`, `GET /cases/:id/timeline`, `GET /customers/:customerId/timeline` | Scope and field filtering apply. The action list is advisory; transitions revalidate all invariants. |
| Transition | `POST /cases/:id/transition`, `POST /customers/:customerId/workflow/transition` | The customer route requires `expectedVersion`, `targetStatus` and `Idempotency-Key`. The case route accepts `status` and supports the same concurrency and idempotency controls. The same key and payload may be retried. |
| Review and assignment | `POST /cases/:id/review`, `POST /cases/:id/assign` | Customer verification is required before AE assignment. Reassignment requires a reason; allowed target roles depend on stage. |
| Follow-ups | `POST /cases/:id/notes`, `POST /cases/:id/follow-ups`, `POST /cases/:id/follow-ups/:followUpId/complete` | Follow-ups are filtered by admin/bank access; open overdue items generate in-app reminders while the server is running. |
| Banking | `PUT /cases/:id/bank-progress` | MD/PC/BH/assigned BE; does not verify a disbursement. |
| Materials | `PUT /cases/:id/materials` | MD/PC/OH at eligible stages. Uses optional `expectedVersion` and requires a reason for revisions after vendor handoff. |
| Customer documents | `GET /cases/:id/documents`, `GET /cases/:id/documents/:documentId`, `PUT /cases/:id/documents/:type/link`, `PUT /cases/:id/documents/:type/content` | Admin roles within scope. Replacements retain only the current reference. Binary content is validated and stored without malware scanning. |
| Installation uploads | `GET /cases/:id/uploads/pending`, `POST /cases/:id/uploads`, `PUT /cases/:id/uploads/:uploadId/content`, `DELETE /cases/:id/uploads/:uploadId`, `GET /cases/:id/attachments/:attachmentId` | Case/role scope applies. Registration precedes a validated binary upload; completed stage transitions consume uploaded keys. Signed download URLs are short-lived. |

## Stage sequence

The actual allowed transitions are defined in `src/process/workflow.ts`. The usual route is admin review → login → optional name change and modification done → bank loan → submitted and verified disbursement → vendor materials and dispatch → installation → DCR → net metering → generation meter → inspection and meter on → subsidy. Verified partial payment can release operations. Remaining loan processing after subsidy returns to subsidy-done after bank verification and does not restart installation. No centralized project-completion policy is currently implemented.

## Limitations

This inventory covers current route groups and important authorization rules. `openapi.json` contains a partial machine-readable contract for core operations; it does not enumerate every endpoint or request/response schema. Consult `src/routes/`, `src/controllers/` and the integration tests for exact validation and the current contract. Custom roles, a refresh-token endpoint and push delivery are not implemented.



Import history pagination: `GET /imports/customers/jobs/page?limit=25&from=YYYY-MM-DD&to=YYYY-MM-DD&cursor=...` returns `{items, nextCursor}`. Dates are inclusive UTC calendar dates. Omit the cursor for the first page; request subsequent pages with the returned cursor and the same filters. The page size is 1?100 and there is no total history cap. MD sees all jobs; PC and AH see only their own. The legacy `/imports/customers/jobs` endpoint remains limited to 50 for compatibility.


Case pagination supports optional `from` and `to` (`YYYY-MM-DD`) on `GET /cases/page`. These filter case creation dates as inclusive UTC calendar dates before pagination and role scoping. Preserve both filters when requesting the next cursor.
