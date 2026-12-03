# Sunvika Process Hub — Web Application Implementation Brief

## 1. Objective

Build a complete, responsive Process Hub web application using the existing backend and the existing web project at:

```text
D:\sunvika\process_hub\process_hub_webApp
```

Use **React, TypeScript, Vite and Tailwind CSS**. Preserve the current Sunvika branding and use the existing `SUNVIKA_Logo.png` for the application and browser favicon. Use the logo's navy and orange colors consistently, with accessible contrast.

The backend is at:

```text
D:\sunvika\process_hub\process_hub_backend
```

The backend is the source of truth for users, roles, case visibility, available actions, validation, documents and workflow. Integrate it; do not copy its business logic into another backend or create a second copy of its customer database. Preserve existing working features when changing the web application.

Read these backend files before implementation and recheck them whenever contracts change:

- `src/routes/`, `src/controllers/api.controller.ts` and `src/app.ts` — route declarations, handlers, middleware, request/response behavior and authorization.
- `src/process/access.ts` — role and case visibility.
- `src/process/workflow.ts` — allowed transitions and core prerequisites.
- `src/process/process-case.model.ts` — current case fields.
- `docs/api.md`, `docs/security-review.md` and `docs/deployment.md` — boundaries and known limitations.
- `docs/openapi.json` — **partial** OpenAPI contract; it does not describe every endpoint or schema.
- `tests/lifecycle.local.mjs` and other `tests/*.local.mjs` — examples of actual requests and workflow behavior.

If a requirement below needs an API or permission the backend does not currently expose, do not invent an endpoint, fake a successful result, or bypass the backend. Explain the gap and implement a clearly identified backend change only if that change is within the authorized task.

## 2. Existing backend constraints

- The base path is `/api/v1`; `/api` is a compatibility alias. Endpoints return their own JSON shapes, not one universal response envelope.
- Authentication uses a bearer token and a server-side session. The token expires after eight hours and the backend checks the session and active user on authenticated requests.
- There is currently **no refresh-token endpoint**, no custom role/permission API, no push service, no centralized project-completion policy and no independent department-task engine. Do not display those as implemented.
- Process Hub has its own customers and database. The management database is a separate read-only source for the existing-customer search; it is not the default destination for newly created Process Hub customers.
- The backend derives case access from role, assignment and current stage. A frontend route or hidden button is not an authorization boundary.
- Dashboard and report data are scoped to the authenticated user. Search in the current paginated case endpoint is client-side over loaded records; do not label it as a global search.
- The notification feed returns recent items, up to 100, with `hasMore`; it currently has no pagination endpoint. Do not claim a complete history or implement fake push notifications.
- The current case has one primary status plus embedded history; do not infer a formal project-completed state from `SUBSIDY_DONE`.

## 3. Project architecture

Use a feature-oriented structure with small, testable components. Adapt names to the existing project rather than rewriting everything without need:

```text
src/
  app/                 app setup, providers, route configuration
  assets/              logo and static brand assets
  components/          accessible shared UI, forms, tables and layouts
  features/
    auth/ dashboard/ customers/ cases/ users/ admin/ banking/
    materials/ vendors/ operations/ installations/ discom/
    subsidy/ documents/ notifications/ reports/ settings/
  hooks/               shared hooks
  services/            API transport, downloads, upload helpers
  types/               API and domain types
  utils/               safe formatting and validation helpers
  main.tsx
```

Use strict TypeScript. Model backend fields that can be omitted by authorization as optional or as explicit role-specific response types. Do not use `any` to conceal unknown responses. Centralize API calls, loading states, validation, error handling and shared formatting. Keep route guards and role-specific navigation in one place, but rely on backend authorization for enforcement.

Use a routing and query/form approach suitable for the existing codebase. Avoid introducing packages merely for structure; pin and review necessary dependencies, keep the lockfile current, and do not install packages at runtime. Use Tailwind utility classes and reusable components; preserve the existing responsive design and logo.

## 4. Environment and API transport

- Read the public API base URL from `VITE_API_URL`, for example `http://localhost:5001/api/v1` in local development. A Vite environment variable is included in the browser bundle: **never place a password, JWT secret, AWS credential or private API key in it**.
- Normalize the base URL once. Use HTTPS in deployed environments and allow only the configured backend origin.
- Send `Authorization: Bearer <token>` on authenticated calls. Add JSON content type only for JSON requests; send file bytes with the backend-required content type.
- Handle `204` without trying to parse JSON. Handle invalid/non-JSON errors safely. Preserve the backend's `X-Request-Id` or JSON `requestId` for support without displaying sensitive data.
- On an authenticated `401`, clear the token and all user-specific in-memory state, stop or invalidate in-flight requests where practical, and return to sign-in with a session-expired message. Handle `403`, `404`, `409`, `413`, `422`, `429`, `503` and network failures explicitly.
- A `404` on a previously visible case may mean its stage or assignment changed. Refresh the visible list rather than exposing its prior contents.
- Use cancellation or request sequencing to prevent a slow response for one user, case or filter from overwriting a newer selection. Prevent duplicate submissions while an operation is running.
- Do not log tokens, passwords, UTRs, customer documents, raw workbook rows, signed URLs or full request bodies to the console, analytics or error reporting.

## 5. Authentication and session management

1. Provide a sign-in page using `POST /auth/login` with `identifier` and `password`. Identifier may be a Process Hub email, mobile number or employee ID. These are separate Process Hub accounts.
2. Keep the bearer token in memory. Do not store it in `localStorage`, `sessionStorage`, URLs, query parameters or unprotected persistent storage. A page reload may require sign-in again; do not invent silent refresh.
3. Use `GET /me` when appropriate to obtain current identity. Handle inactive accounts, lockout and `429` generically without revealing whether an account exists.
4. Provide change password, current sessions, sign out current device and sign out all devices using the existing APIs. After logout or password change, clear selected case, notifications, uploads, import previews, reports, form data and all other user-specific cached state.
5. Never request or store a customer's government portal password, OTP or bank credentials. Portal work is a manual process.

## 6. Roles and navigation

Provide one application and a role-aware navigation experience for the ten existing roles:

| Role | Main responsibilities and visibility |
| --- | --- |
| MD | All case stages; manages users, dynamic settings and master values. Root MD is protected by the backend. |
| PC | Tracks all cases and can perform allowed operational actions. Cannot manage MD-only dynamic settings, master values or users. |
| AH | Tracks all cases; verifies customer details/documents, assigns AE and processes admin/subsidy stages. |
| AE | Assigned cases; customer calling, portal login, name change and bank routing as allowed. |
| BH | Bank-stage queue; assigns BE and verifies or rejects submitted disbursements. |
| BE | Assigned eligible bank cases; bank progress, follow-ups and disbursement submission. |
| OH | Eligible operations queue; materials, vendor/OE assignment and generation-meter installation. |
| OE | Assigned installation cases; hold, in-process, completion and installation photos. |
| VDR | Assigned vendor cases; material availability/dispatch and DCR certificate. |
| DISCOM | Eligible name-change, metering and inspection queue. |

Use `GET /cases/:id/available-actions` and the case response's `availableTransitions` to display actions for the selected case. Server-side checks can still reject a transition because prerequisites changed. Do not infer permissions from the role label alone or show controls for API capabilities that do not exist. MD and PC operational actions do not bypass financial, document, assignment or file-security invariants.

## 7. Screens and required behavior

### 7.1 Application shell

Provide a responsive sidebar or mobile navigation, page heading, user identity, notifications, profile and logout. Include appropriate loading, empty, error, retry and permission-denied states. Use semantic HTML, keyboard access, visible focus, associated labels, accessible dialogs, status announcements and sufficient contrast. Avoid relying on color alone for status.

### 7.2 Dashboard and reports

- Integrate `GET /dashboard` with the filters actually implemented: `from`, `to`, `status`, `department`, `employee`, `vendor`, `bank`, `district`, `minCapacity`, `maxCapacity`, `loan`, `disbursement`, `installation` and `subsidy`. Use role-appropriate filters and user-friendly selects where possible.
- Display scoped stage counts, open/overdue follow-ups, stage aging, assigned workload and authorized financial summaries. Label workload as current assignments, not employee performance. Do not equate subsidy status with project completion.
- Dates filter case creation date; stage aging uses recorded status history with a fallback for older cases. Treat the dashboard as a current snapshot, not a historical report.
- MD, PC and AH can download `/reports/cases.xlsx`; apply the selected filters, handle the server's 5,000-case limit and show errors. Do not manufacture rows or expose fields the server omitted.

### 7.3 Customer list and case detail

- Load `GET /cases/page` with bounded cursor pagination and a load-more control. Clearly label search and summary counts as applying only to cases loaded in the browser. Refresh resets the cursor.
- MD, PC and AH can create a separate customer using `POST /process-customers`. Validate name, phone, optional address/district and positive capacity; show server errors and open the created case on success.
- Offer the existing management-customer search through `GET /customers?q=...` and `POST /cases` only to permitted roles. Label this source clearly and handle the 50-result limit and duplicate-case errors.
- Case detail should show permitted customer information, current stage, current responsible roles/departments, assignments, materials, bank progress, financial summary, subsidy, documents, attachments, follow-ups and activity history when those fields are returned. Treat redacted or absent fields as unavailable, not zero or an error.
- Use `GET /cases/:id`, `GET /cases/:id/available-actions` and `GET /cases/:id/timeline` as appropriate. Do not expose raw storage keys.

### 7.4 Customer verification and documents

- AH, MD and PC can verify customer details and review current documents using `POST /cases/:id/review`. Verification must happen before AE assignment.
- All six current documents must be verified before bank routing: Aadhaar front, Aadhaar back, PAN, bank passbook, electricity bill and roof photo. Display the backend's `documentReadiness.missing` and `unverified` lists instead of duplicating readiness rules.
- For permitted admin users, list current documents with `GET /cases/:id/documents`; open authorized links using the backend's document URL endpoint. Provide replacement by allowed Google Drive link or file upload through the existing endpoints. The latest document replaces the old Process Hub reference; old Drive files are not deleted by the app. A replacement can require re-verification.
- Safely open URLs returned by the authorized backend. Avoid injecting them into HTML; use `noopener,noreferrer` for new tabs and do not persist or log signed URLs.

### 7.5 Excel import

- Restrict import to MD, PC and AH. Download the template from `GET /imports/customers/template`.
- Upload the workbook as raw XLSX bytes to `POST /imports/customers/preview`. The server applies the authoritative size, row, link and workbook validation; the current raw request limit is 2 MB. Show row errors, duplicate status and document types.
- Confirm only the same previewed workbook by sending its original bytes and the returned `sha256` in `x-workbook-sha256` to `POST /imports/customers/confirm`. Require explicit user confirmation.
- Show imported, duplicate and invalid outcomes. Expose recent import jobs and authorized error CSV downloads. Clearly report failures; do not mark an interrupted request as successful.

### 7.6 Admin and name change

- Provide customer review and AE assignment, login-done and name-change actions where the backend allows them. DISCOM records `NAME_MODIFICATION_DONE`; the case returns to admin for bank routing.
- Provide subsidy actions for AH and other server-authorized roles once the workflow allows them. Treat subsidy application and amount fields according to the backend response and validation; do not use `SUBSIDY_DONE` as a formal completion calculation.

### 7.7 Bank and disbursement

- BH assigns BE at permitted stages. Assigned BE and other server-authorized roles update bank progress and schedule bank follow-ups. Keep bank-specific details hidden when the backend omits them.
- For `DISBURSEMENT_SUBMITTED`, collect the sanctioned loan amount, disbursement amount, UTR and optional disbursement date. Use decimal strings or validated values without client-side floating-point rounding. Show exact paise from `financialSummary` as rupees.
- BH verifies or rejects pending disbursements. The backend requires a different verifying user and requires a rejection reason. It enforces UTR uniqueness and prevents over-disbursement; show its conflict or validation message.
- Show sanctioned, verified, pending and remaining amounts separately. A first verified positive partial payment can release operations. After subsidy, the remaining loan can be submitted and verified without restarting installation.

### 7.8 Operations, vendor and installation

- OH edits materials only in eligible stages, enters positive quantities and optional unit/specification/brand/remarks, assigns the vendor, and sends materials to the vendor. Send the case `expectedVersion` on material updates and require a reason for revisions after handoff.
- Vendor records material dispatch or `MATERIAL_NOT_AVAILABLE`, including the required remark and expected dispatch date when unavailable. OH assigns OE after dispatch.
- OE can record hold, in-process and installation done when authorized. Hold requires a reason. Installation done requires at least the configured number of clean photos, with a minimum of 20; read the configured value from `/settings` and show server validation failures.
- Vendor uploads a DCR certificate before `DCR_DONE`. After DCR, show DISCOM's metering/inspection actions; show OH's generation-meter installation action at the appropriate stage.
- Use the backend-provided transitions and stage-specific fields for all steps. Do not offer a generic unrestricted status edit.

### 7.9 Follow-ups and history

Allow eligible admin/bank users to create dated follow-ups and complete their own permitted types. Provide case notes and a readable activity timeline with actor, role, time, stage, remark and authorized before/after details. Do not expose bank-only history to roles for which the backend redacts it.

### 7.10 Notifications, users and dynamic values

- Show recent in-app notifications and read/unread state. Mark an accessible notification as read using the case notification endpoint. Clearly indicate that the list is limited when `hasMore` is true.
- MD manages users and account activation, password reset, unlock and existing role changes through the backend. Respect root-MD protections and show the server's rejection.
- MD manages existing dynamic settings and structured master values; PC can view inactive master data but cannot edit. Master category and code are immutable; support label/description/order/active state where the API permits. Material name and unit masters supplement existing settings. Other master categories do not automatically reconfigure workflow.

## 8. Status changes, concurrency and retries

For each case transition:

1. Read the current case and its version (`__v`, or `version` from available-actions) and display the available server-provided target stages.
2. Build the exact command including `expectedVersion`, required stage-specific fields and confirmed upload keys. Send it to `POST /cases/:id/transition` with `status` and a fresh cryptographically random `Idempotency-Key`.
3. Keep the same key **and identical request body** if a network failure leaves the result unknown and the user retries the same command. Generate a new key only for a different intentional command. Do not automatically retry a mutation with a changed body.
4. On `409`, distinguish the backend's conflict where possible, reload the case, explain that the user must review the latest state, and avoid silent resubmission. A duplicate UTR is also a conflict; show the actual safe error message.
5. Update the UI only after a server response confirms success. If access is lost after the stage changes, refresh the role-scoped list. Do not assume a failed network response means the server did not commit.

## 9. Upload handling

- For installation photos and DCR certificates, register an upload using `POST /cases/:id/uploads` with `kind`, `contentType` and, for installation photos, a supported `category`. Upload the original bytes to `PUT /cases/:id/uploads/:uploadId/content` using the exact registered content type and bearer token.
- Supported photo types are JPEG, PNG and WebP; DCR also accepts PDF. The backend limits individual uploads to 10 MB, verifies file signatures and requires a clean malware scan. Client-side checks improve feedback but cannot replace server validation.
- Show per-file progress or an honest uploading state, errors and a way to retry or cancel. Retrying an uncertain content upload must reuse the same upload ID and identical bytes. Do not claim an unconfirmed upload succeeded.
- Retrieve successfully scanned pending uploads through `GET /cases/:id/uploads/pending` and allow removal with `DELETE /cases/:id/uploads/:uploadId`. Handle `cleanupPending` without concealing it. Send only confirmed uploaded keys in the transition.
- Upload registration/content and deletion change the case version. Refresh the case version after these operations before submitting an optimistic-concurrency transition. Preserve user-entered form data where safe.
- For customer-document replacement, use the dedicated document content endpoint; do not confuse it with the installation/DCR upload flow. Do not send files directly to S3 using browser credentials.

## 10. Security requirements

Apply practical security controls across the application and its deployment:

1. **Authorization:** never trust role or permission values supplied by the browser. Backend responses and checks decide case access and actions. Test URL manipulation, cross-role access, reassignment and stale tabs.
2. **Secrets and privacy:** no embedded credentials, API secrets, S3 keys or private tokens in code, `VITE_*` variables, logs, URLs or browser storage. Mask sensitive financial and identity data where it is not needed. Do not retain signed URLs or customer files beyond the user's workflow.
3. **XSS and links:** render user data as text. Avoid `dangerouslySetInnerHTML`, unsafe HTML renderers and untrusted script injection. Treat external and signed URLs as untrusted input and open them safely. Never evaluate workbook formulas in the browser.
4. **Transport and headers:** use HTTPS for deployed web/API endpoints. Configure restrictive CORS, CSP, `frame-ancestors`, HSTS, `X-Content-Type-Options` and referrer policy at the server or trusted gateway, accounting for the actual Vite build and authorized document origins. Do not weaken CSP with broad wildcards merely to silence errors.
5. **CSRF:** the current API uses explicit bearer tokens, not cookie authentication. Do not invent cookie/CSRF flows. If cookie authentication is introduced later, design server-side CSRF protection, cookie flags and origin checks together.
6. **Input and output:** validate forms for usability, but rely on server validation. Respect file and workbook limits, safe MIME handling and export permissions. Display API errors safely as text.
7. **Session isolation:** clear sensitive state on logout, expiry, account change or revocation; prevent a previous user's in-flight response from repopulating state after logout.
8. **Dependencies and deployment:** use `npm ci`, maintain the lockfile, audit dependencies, avoid unnecessary packages and test updates. Do not use `npm audit fix --force` as a blind upgrade. Review known backend/mobile advisories separately.
9. **Infrastructure limits:** backend rate limiting is currently in memory and not distributed. Production gateway limits, trusted proxy configuration, secret management, private S3, malware scanning, backups and monitoring are infrastructure responsibilities; the frontend cannot provide those controls.

Do not describe an application as completely secure without independent review and production verification.

## 11. Verification and acceptance criteria

Run and report the actual commands and outcomes. Do not claim a check passed unless it ran.

- Run the web application's TypeScript/Vite production build and any existing lint or test commands.
- Test sign-in by email/mobile/employee ID, invalid login, session expiry, logout and account switching. Verify no token or sensitive case data remains in browser storage or caches after logout.
- Test MD, PC, AH, AE, BH, BE, OH, OE, VDR and DISCOM views using synthetic accounts. Verify backend-denied requests remain denied even if the UI is manipulated.
- Test case pagination, role-scoped data, customer creation, document verification and replacement, import preview/confirm, duplicate/error reporting and authorized exports.
- Test a full lifecycle including name modification, first partial payment, BH verification, vendor dispatch, 20 installation photos, DCR, DISCOM stages, subsidy and remaining-loan verification. Use only an isolated test environment and synthetic data.
- Test stale case versions, duplicate submission, interrupted transition retry with the same key/body, `401`/`403`/`404`/`409`/`429`/`503`, slow networks and upload retry/cancel. Never use real customer documents or a production bucket for these tests.
- Test keyboard navigation, screen reader labels, responsive desktop/tablet/mobile layouts, visible focus, empty/loading/error states and safe external-link handling.
- Use the backend's isolated integration test runner where available. S3/scanner mocks do not prove a real bucket or scanner is correctly configured. Separately document any real integration or device checks not performed.

## 12. Delivery

Deliver working source in the existing web project, not just mockups. Document how to configure `VITE_API_URL`, install dependencies and start/build the app. Summarize implemented screens, backend assumptions, exact checks run, known limitations and any backend changes needed. Do not deploy, expose production data, modify MongoDB collections, or change live credentials as part of frontend implementation unless separately authorized.
