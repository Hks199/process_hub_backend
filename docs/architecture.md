# Process Hub architecture

Process Hub is a separate service and set of clients. It uses its own `process_hub` MongoDB database on the configured cluster; the management application's `sunvika_management` database is a separate read-only source. Process Hub has its own customers, users, sessions, cases and settings. Workbook document links are held with Process Hub customer records, and uploaded attachments use the configured S3 bucket. The deployment can instead set both database names to `process_hub`; copy and verify any required management records first.

```mermaid
flowchart LR
  W[React web app] --> A[Process Hub API]
  M[React Native app] --> A
  A -->|read only| C[Management database]
  A -->|read and write| P[Separate Process Hub database]
  A --> S[S3 attachments and documents]
```

## Boundaries

- `src/server.ts` owns process startup, shutdown and the database connection. `src/app.ts` assembles HTTP middleware and mounts public and protected routers without opening a listening socket. `src/routes/` groups route declarations by feature; `src/controllers/` contains corresponding feature controllers and shared helpers; `src/middleware/auth.ts` authenticates protected requests. `src/middleware/rate-limit.ts` owns the shared API and login limiters.
- `src/process/access.ts` owns the case visibility filter and assignment checks. Every case read or mutation must use the visibility filter; every executive or vendor transition must also check its assignment.
- `src/process/workflow.ts` defines allowed transitions and their required data. `availableTransitions` describes actions to the clients; `validateTransition` remains authoritative on writes.
- `src/process` and `src/models` define the records. Never run automatic migrations or index synchronization on management collections from this service.
- Both clients use the API as the authority for permissions and status transitions. The runnable implementations are in the sibling web and mobile folders listed by `process_hub.code-workspace`. The backend's `apps/` folders are staging copies, not automatically synchronized sources; avoid editing them as independent applications. Consolidating the three projects into a version-controlled monorepo or publishing a versioned shared contract should be planned rather than silently moving existing files.

Status, assignment, material, review, and note history is saved with the case in the same optimistic-concurrency-protected document. A conflicting edit returns HTTP 409. Process Hub document reviews are separate from management document verification. The API uploads files to S3 and creates short-lived download URLs; it does not expose storage credentials to clients.

## Operating the service

`GET /health/live` reports that the process can respond. `GET /health/ready` returns 200 only while the MongoDB connection is ready; use readiness for traffic routing. SIGINT and SIGTERM stop accepting new connections and close MongoDB, with a bounded shutdown time. Configure `JWT_SECRET`, MongoDB, S3, origins and port through the environment; never commit `.env` or print credentials. Automatic collection and index creation is disabled on connection. Bootstrap creates indexes for Process Hub collections explicitly and must not be repeated against an existing MD account.

Application settings are validated on startup. Production requires an explicit list of HTTPS browser origins in `CORS_ORIGINS`. Each HTTP response has a server-generated `X-Request-Id`; API responses are marked `no-store`. Structured logs record request timing and status without URLs, headers, request bodies, exception messages or credentials. Errors include the request ID for investigation. Readiness checks connection state only; it does not verify indexes or external services. Rate limiting uses an in-memory store and requires a shared store and appropriate trusted-proxy configuration for a multi-instance deployment.

`GET /api/cases/page` returns role-scoped cases in stable `updatedAt`/ID order with an opaque continuation cursor. The original `/api/cases` response remains available for existing clients and returns up to 200 cases. The apps load case pages on demand; their search and summary counts cover loaded cases only. Customer search still returns at most 50 matches and needs server-side pagination before relying on broad searches for larger datasets. Updating a case can move it ahead of a previously issued cursor, so refresh to see the latest ordering. The history and pending-upload arrays are embedded and can eventually approach MongoDB's document-size limit; moving them to separate collections requires a planned, backward-compatible migration. Rate limits are in memory and need a shared store if the service runs on multiple instances. Validate access, backups, indexes, resource limits and monitoring in the target deployment before production use.

## Testing

`npm test` runs the build and policy tests without database writes. `tests/http.local.mjs` checks HTTP authorization and workflow against a disposable MongoDB database on `127.0.0.1:27029` and a test API on port 5019. `tests/integration.local.mjs` also tests S3 and expects an explicitly chosen S3 test bucket. Start the API with that bucket in `PROCESS_S3_BUCKET`, then set `PROCESS_HUB_TEST_BUCKET` to the same bucket and `PROCESS_HUB_INTEGRATION_ALLOW_S3=1` when running the test. The test creates and deletes its own temporary S3 objects. Never point either test at production data or a production bucket.

The copied Mongoose schemas are not a replacement for the management application's business rules. Changes to shared fields, access to sensitive documents, new write workflows, and changes to loan or subsidy rules require coordination with the owning application. Client-side hiding is never authorization.

