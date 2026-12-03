# Sunvika Process Hub — Mobile Application Implementation Brief

## 1. Objective

Build a complete, secure, responsive mobile application using the existing Process Hub backend and mobile project:

```text
D:\sunvika\process_hub\process_hub_mobileApp
D:\sunvika\process_hub\process_hub_backend
```

Use **React Native, TypeScript, Expo and Tailwind-style utilities**. Preserve the existing Expo configuration and application identity. Use a React Native-compatible Tailwind solution such as **NativeWind**, after checking its compatibility with the project's installed Expo, React Native, Metro and Tailwind versions. Tailwind CSS for a browser cannot simply be applied to React Native. Install and configure only compatible dependencies, maintain the lockfile, and preserve working features while migrating styles.

Use the existing Sunvika logo:

```text
D:\sunvika\process_hub\process_hub_mobileApp\src\asset\SUNVIKA_Logo.png
```

Use its navy and orange colors with accessible contrast. Support Android and iOS layouts, safe areas, varying screen sizes, readable text and touch targets. Do not create another backend or duplicate customer data into a new database.

## 2. Read the actual backend before implementation

The existing backend is authoritative. Inspect these files and recheck them if the implementation changes:

- `src/routes/`, `src/controllers/api.controller.ts` and `src/app.ts` — routes, handlers, middleware, payloads, responses and authorization.
- `src/process/access.ts` — case visibility and assignments.
- `src/process/workflow.ts` — actual status transitions and prerequisites.
- `src/process/process-case.model.ts` — current fields and history.
- `docs/api.md`, `docs/security-review.md` and `docs/deployment.md`.
- `docs/openapi.json` — a **partial** OpenAPI contract, not the complete API.
- `tests/lifecycle.local.mjs` and the other isolated integration tests.

Also inspect the existing mobile `App.tsx`, `src/api.ts`, `src/types.ts`, `src/transition.ts`, `app.json` and `package.json`. Preserve the working client unless a change is necessary and verified.

Do not invent backend endpoints, permissions, integrations or successful results. If a required feature needs backend support, describe the missing contract and implement a backend change only when it is within the authorized task.

## 3. Existing backend boundaries

- API base path: `/api/v1`; `/api` is a compatibility alias. Responses vary by endpoint; there is no single universal response envelope.
- Separate Process Hub user accounts sign in using email, mobile number or employee ID and password.
- Authentication is a bearer token backed by a server-side session. Tokens currently expire after eight hours. **No refresh-token endpoint exists.**
- The backend has fixed roles and case-scope rules. It does not currently provide custom roles, a permissions API, push delivery, a transactional outbox, independent department tasks or a centralized project-completion policy.
- The notification feed is in-app, limited to 100 recent items and returns `hasMore`; it has no pagination endpoint.
- Newly created customers belong to the Process Hub database. Management-customer search reads a separate existing database; do not copy all management data into the mobile app or a new database.
- The backend stores a primary case status and embedded history. Do not equate `SUBSIDY_DONE` with a formally completed project.
- The current case-list endpoint paginates with a cursor. Mobile search over loaded cases is not global server-side search.

## 4. Architecture and implementation

Use strict TypeScript and separate responsibilities into small, testable features. Adapt the current project rather than blindly rewriting it:

```text
src/
  app/                 app providers and navigation setup
  assets/              static branding assets
  components/          accessible shared components and forms
  features/
    auth/ dashboard/ customers/ cases/ admin/ banking/
    materials/ vendors/ operations/ installation/ discom/
    subsidy/ documents/ notifications/ settings/ profile/
  services/            API, upload and download helpers
  hooks/               reusable hooks
  types/               API and domain types
  utils/               formatting and validation helpers
```

- Configure the Tailwind-compatible library according to the installed SDK's official instructions. Use utility styles or a small reusable design system; do not depend on browser-only CSS or DOM APIs.
- Use React Native navigation and reusable screens appropriate for the existing project. Preserve role-aware navigation, loading, empty, error and retry states.
- Model role-redacted backend fields as optional or as explicit role-specific response types. Do not use `any` to hide uncertain contracts.
- Keep API requests, session handling, error handling, upload logic and formatting centralized. The backend remains responsible for permissions and business rules.
- Prefer dependency versions compatible with the installed Expo SDK. Do not blindly upgrade Expo or use `npm audit fix --force`. Keep native permissions and platform changes limited to features actually used.

## 5. API configuration and transport

- Read the public API base URL from `EXPO_PUBLIC_API_URL`, for example `http://<development-computer-lan-ip>:5001/api/v1` for an isolated local network. A public Expo environment variable is bundled into the app; it must never contain secrets.
- `localhost` on a phone means the phone itself. Use HTTPS for deployed environments, validate the configured origin, and do not disable TLS certificate validation.
- Send `Authorization: Bearer <token>` on authenticated requests. Add JSON content type only for JSON bodies. Send file bytes using the exact content type expected by the backend.
- Handle `204`, invalid/non-JSON error responses and safe backend `requestId` values. Distinguish `401`, `403`, `404`, `409`, `413`, `422`, `429`, `503`, timeouts and offline/network failures.
- On authenticated `401`, clear session and sensitive cached state and return to sign-in. A case `404` can mean reassignment or a stage change; refresh the accessible queue and remove stale case details.
- Prevent overlapping mutations and stale responses from replacing a newer case or user session. Do not log tokens, passwords, customer documents, UTRs, raw workbook data, signed URLs or full request bodies.

## 6. Authentication and session security

1. Use `POST /auth/login` with `identifier` and `password`. Show a generic failure for invalid credentials or account lockout; handle rate limiting without revealing whether an account exists.
2. Keep the bearer token in memory by default. The existing app requires sign-in again after it closes. Do not store tokens, customer records or document URLs in AsyncStorage, logs, URLs or other unencrypted persistent storage.
3. If persistent sign-in is explicitly required later, first design it around the backend's actual session and expiry model. Use platform-backed secure storage for the minimum credential material, validate it with the backend on restore, and clear it on logout or revocation. Secure storage does not create a refresh-token API or guarantee security on a compromised device.
4. Provide change password, current sessions, sign out current device and sign out all devices using existing APIs. Clear all user-specific state, forms, selected customers, pending upload references, reports and caches on logout, expiry, revocation or account switching.
5. Never request or store a customer's government portal password, OTP or bank credentials. Portal work is manual.
6. Prevent a response from an old request or background operation from restoring sensitive state after logout or a user switch.

## 7. Roles and access

The backend enforces visibility. Use role-aware screens for usability, but never treat hidden controls or local role checks as authorization.

| Role | Main mobile responsibilities |
| --- | --- |
| MD | View all stages; manage users and dynamic values; perform server-authorized operational actions. |
| PC | Track all stages and perform permitted operations; cannot manage MD-only dynamic values or users. |
| AH | Verify customer details/documents, assign AE, track cases and handle subsidy stages. |
| AE | Work assigned cases; call customers, record portal login, name change and bank routing. |
| BH | See eligible bank cases, assign BE and verify/reject submitted disbursements. |
| BE | Work assigned eligible bank cases, follow up and submit UTR/payment details. |
| OH | Manage eligible materials, vendor/OE assignments and generation-meter installation. |
| OE | Work assigned installation cases and provide required photos. |
| VDR | See assigned vendor cases, record material availability/dispatch and upload DCR certificate. |
| DISCOM | Handle eligible name-change, metering and inspection actions. |

MD, PC and AH have all-case visibility; executives and vendors are assigned and stage scoped, and department heads see their eligible queues. Finance data is available only to MD, PC, AH, BH and BE. Customer documents are limited to MD, PC, AH and AE. Installation photos and DCR attachments are restricted to MD, PC, AH, OH, OE, VDR and DISCOM within case scope. The backend can further limit access as a case changes stage.

Use `GET /cases/:id/available-actions` and `availableTransitions` returned by the backend. Treat them as advisory; the server rechecks prerequisites when a transition is submitted.

## 8. Required screens and workflows

### 8.1 Sign-in, profile and sessions

Provide sign-in, session-expired messaging, change password, device/session listing, sign out current device and sign out all devices. Use secure text entry for passwords. Never persist sensitive account-management form values after logout.

### 8.2 Dashboard and cases

- Show role-scoped stage counts, open and overdue follow-ups, case-stage aging, assigned workload and financial totals when returned by `GET /dashboard`. Label workload as current assignments; do not present it as employee performance.
- Support applicable backend report filters. Hide finance filters when not permitted. Clearly explain that `from`/`to` filter case creation dates.
- Load `GET /cases/page` with a bounded page size and load-more control. Label case search and counts as applying only to cases loaded on the device.
- Provide case details, responsible departments/roles, assignments, materials, progress, documents, permitted financial details, follow-ups and activity history. Treat absent or redacted fields as unavailable, not zero.
- MD, PC and AH can create a Process Hub customer using `POST /process-customers` and search the management source with `GET /customers?q=...`; show which source is being used and handle the server's result limits.
- Offer a customer dialer action using a validated phone number and the platform's `tel:` handler. Opening the dialer must not automatically change the case status or record a successful call.

### 8.3 Verification and documents

- AH/MD/PC verify customer details and current documents through `POST /cases/:id/review`. Verification is required before AE assignment.
- Show the backend's document-readiness result. Six current documents must be verified before bank routing: Aadhaar front/back, PAN, bank passbook, electricity bill and roof photo.
- Eligible admin users list/open documents and replace them with a permitted Google Drive link or uploaded file. The latest Process Hub reference replaces the old one; an external Drive file is not deleted. A replacement can require re-verification.
- Open only URLs returned by an authorized backend response. Do not persist or log signed URLs. Use platform-safe external linking; do not inject untrusted URLs into a WebView or attach authorization tokens to an unrelated host.

### 8.4 Admin, bank and disbursement

- Support permitted login-done, name-change and `NAME_MODIFICATION_DONE` handoffs, AE/BE assignments, bank progress, notes and admin/bank follow-ups.
- BE submits sanctioned loan amount, disbursement amount, UTR and optional date. Validate input for usability without introducing floating-point rounding; the server enforces exact paise, UTR uniqueness and outstanding balance.
- BH verifies or rejects submitted disbursements. A rejection needs a reason; verification must be performed by a different user. Show sanctioned, verified, pending and remaining amounts separately when the backend authorizes them.
- A verified positive partial payment can release operations. A remaining loan after subsidy must be processed through the bank without restarting installation.

### 8.5 Materials, vendor and installation

- OH updates material requirements and assigns vendor/OE only at eligible stages. Include `expectedVersion` on material edits and a revision reason when required after handoff.
- Vendor reports dispatch or material unavailability with the required remark and expected dispatch date. OH assigns OE after dispatch.
- OE records hold, in-process or installation done when available. A hold requires a reason. Installation completion requires at least the configured number of clean photos, with a minimum of 20; use the server's setting and transition validation.
- Support camera capture and selecting multiple installation photos. Request camera or library permission only when needed; explain denial and provide a usable alternative where the platform supports it.
- Vendor uploads the DCR certificate before `DCR_DONE`. DISCOM and OH then handle the server-provided metering, generation-meter and inspection steps.
- Support subsidy submission and completion for authorized roles. Do not invent a project-completion calculation.

### 8.6 Follow-ups, notifications and settings

- Provide dated admin/bank follow-ups, completion actions, notes and an authorized case timeline. Respect redacted history and role scope.
- Show recent in-app notifications and read/unread state. Mark an accessible notification read using the backend endpoint. Explain the list limit if `hasMore` is true.
- Do not claim push notifications work: the backend has no push delivery or device-registration API. If push is implemented later, design authorized registration, revocation, a reliable outbox, provider credentials and device testing as a coordinated backend/mobile change.
- Expose existing user management, dynamic values and master data only to roles authorized by the backend. MD manages values; PC can view inactive masters. Master category and code are immutable. Material-name and unit masters supplement current settings; other masters do not automatically configure workflow.
- If implementing customer workbook import on mobile, use the actual backend preview/confirm endpoints, send original XLSX bytes with the preview's `x-workbook-sha256`, require confirmation and respect the current 2 MB limit. Do not interpret formulas or store workbook data indefinitely on the device.

## 9. Safe transitions and interrupted requests

1. Fetch the current case, its version (`__v` or available-actions `version`) and available transitions. Do not present a generic unrestricted status editor.
2. Send the exact transition command to `POST /cases/:id/transition`, including `status`, `expectedVersion` and any server-required fields. Generate an `Idempotency-Key` using a cryptographically secure platform API such as the installed Expo Crypto package.
3. If the result is unknown after a network interruption, retry the **same request body with the same key**. Generate a new key for a different intentional command. Do not automatically retry a changed mutation or assume the server did not commit.
4. On `409`, show the safe server error, refresh the case and require the user to review it. A duplicate UTR can also produce a conflict. On loss of case visibility, remove stale details and refresh the queue.
5. Show success only after a confirmed server response. Preserve form input where safe, but clear sensitive data when the user signs out or changes accounts.

## 10. Files, camera and upload retry

### Installation photos and DCR certificates

1. Register with `POST /cases/:id/uploads`, using `INSTALLATION_PHOTO` or `DCR_CERTIFICATE`, the actual content type and a supported photo category.
2. Upload the file bytes to `PUT /cases/:id/uploads/:uploadId/content` using the exact registered content type and bearer token. JPEG, PNG and WebP are supported for photos; DCR also accepts PDF. The backend's individual file limit is 10 MB.
3. The backend checks file signatures and requires a clean malware scan. A client MIME or size check improves usability but does not replace these checks. Do not upload directly to S3 or embed cloud credentials in the app.
4. Show an honest upload state and per-file errors. Retry an uncertain content upload with the **same upload ID and identical bytes**. If images are compressed, produce the final bytes before registration and reuse those bytes for a retry; do not recompress between attempts.
5. Retrieve successfully scanned pending uploads from `/uploads/pending`. Allow a pending upload to be cancelled or removed with `DELETE /uploads/:uploadId`, and report `cleanupPending` honestly. Send only confirmed clean keys in a completion transition.
6. Registration, content upload and deletion change the case version. Refresh it before an optimistic-concurrency transition while preserving safe form input.

### Device privacy and offline behavior

- The existing app keeps an interrupted upload reference in memory while the case screen remains open; it is not a persistent offline queue. Communicate that limitation.
- If a future task requires durable offline upload retry, design a separate encrypted, user-scoped queue with explicit retention, cleanup on logout/account switch, protected file storage, conflict handling and a backend-compatible retry protocol. Do not silently save customer photos, documents, tokens or UTRs in unencrypted AsyncStorage or general shared storage.
- Minimize temporary copies created by camera, picker and sharing APIs. Remove app-owned temporary files when safe, avoid cloud backup of sensitive caches where supported, and document platform limitations. Never delete a user's original gallery file.
- Ask for only the camera, photo-library or file access needed for the selected action. Handle permission denial, limited library access, backgrounding, app termination and low storage without presenting a false success.
- Customer document replacement uses its dedicated endpoint, not the installation/DCR upload endpoint.

## 11. Security requirements

1. **Server authorization:** enforce access in the backend; test manipulated requests, stale sessions, role changes, assignment changes and cross-customer access. Client route guards are only presentation.
2. **Secrets:** no passwords, JWT secrets, AWS credentials or private API keys in source, app configuration, `EXPO_PUBLIC_*`, logs, analytics, crash reports or URLs. Do not store portal passwords or OTPs.
3. **Transport:** HTTPS for deployed APIs and file access; validate the intended API origin, do not bypass certificate checks, and avoid sending bearer tokens to third-party document hosts.
4. **Session isolation:** keep tokens in memory unless a later authorized secure-storage design is implemented. Clear state and cancel or ignore old requests on logout, expiry or user switch. Do not invent refresh-token rotation.
5. **Device and file safety:** minimize sensitive cached data; use OS-protected storage only where needed; avoid unencrypted persistent queues, broad storage permissions, unsafe temporary sharing, untrusted WebViews and logs containing PII or signed URLs.
6. **Input/output:** validate phone numbers, dates, financial values, file type and size for usability; rely on backend checks. Render user data as text and safely handle links and downloaded files.
7. **Dependencies:** install only compatible Expo/React Native packages, lock versions, audit dependencies and review native configuration. The project previously had moderate Expo dependency advisories; re-run the audit and report current results rather than blindly forcing a breaking downgrade.
8. **Release:** use separate development and production configuration and appropriate signing, protect build credentials, remove debug-only behavior and test both platforms. Backend gateway rate limiting, S3 security, malware scanning, monitoring and backup remain infrastructure responsibilities.

These measures reduce risk; they do not replace production security review or guarantee that the application is completely secure.

## 12. Testing and acceptance

Run actual checks and report their results:

- Type-check the mobile app and create Android and iOS development/release builds as the available environment allows. An Expo bundle export is not an installable production build and is not a device test.
- Test sign-in by email/mobile/employee ID, invalid credentials, expiry, session revocation, logout and user switching. Confirm sensitive data is not left in unprotected persistent storage.
- Test all ten roles with synthetic accounts, including restricted screens, backend-denied requests, assignment changes and case visibility after a stage change.
- Test case pagination, customer creation, document review/replacement, follow-ups, bank progress, partial/full disbursement, vendor dispatch, installation, DCR, DISCOM and subsidy behavior.
- Exercise the full lifecycle with a first partial payment, at least 20 photos, subsidy and remaining payment after subsidy. Use disposable databases, synthetic customer data, test storage and an isolated scanner.
- Test `401`/`403`/`404`/`409`/`429`/`503`, duplicate UTR, stale version, interrupted status retry, offline behavior, interrupted upload retry/cancel and app backgrounding.
- On real Android and iOS devices, test camera, multiple image selection, PDF selection, permission denial, dialer, large accessibility text, screen readers, low storage, slow networks and temporary-file cleanup.
- Backend tests using mocked S3 or a fake malware scanner do not establish that production storage, credentials, scanning or network access work. Document any checks that could not run.

## 13. Delivery

Deliver working source in the existing mobile project, including compatible Tailwind-style setup, not just mockups. Document dependency installation, `EXPO_PUBLIC_API_URL`, device connectivity, Android/iOS startup and build steps. Summarize implemented screens, backend assumptions, actual tests and remaining gaps. Keep production database data, live credentials and customer files out of development and test fixtures.
