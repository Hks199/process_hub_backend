# API route structure

`index.ts` mounts two routers. Health checks and login are public; all other `/api` routes pass through the authentication middleware in `src/app.ts` before reaching `protectedRoutes`. The application also rewrites `/api/v1` to the compatible `/api` paths before routing.

```text
src/
  app.ts                         Middleware, authentication and router mounting
  middleware/auth.ts             Authentication middleware
  middleware/rate-limit.ts       Shared API and login rate limiters
  controllers/                   Feature controllers matching route files
    api.shared.ts                Shared case, authorization and storage helpers
  routes/
    index.ts                     Public and protected router composition
    health.routes.ts             Liveness and readiness
    public-auth.routes.ts        Login
    session.routes.ts            Profile, logout, sessions, password change
    users.routes.ts              User administration
    settings.routes.ts           Dynamic settings
    master-data.routes.ts        Structured master values
    customers.routes.ts          Customer search and creation
    cases.routes.ts              Case list, details, review, assignment
    workflow.routes.ts           Available actions, transitions, timeline
    follow-ups.routes.ts         Notes and follow-ups
    bank.routes.ts               Bank progress
    materials.routes.ts          Material requirements
    documents.routes.ts          Documents, uploads and attachments
    imports.routes.ts            Workbook import and import history
    notifications.routes.ts      Notification feed and read state
    reports.routes.ts            Dashboard and report export
```

The route files declare actual HTTP methods, paths, route-specific middleware and handlers. Each route group delegates to its corresponding feature controller. Cross-feature helpers are in `controllers/api.shared.ts`; authentication middleware is in `middleware/auth.ts`. `tests/routes.test.mjs` checks the route manifest, verifies that only health/login are public, and checks that all protected routes reject unauthenticated requests through both API prefixes. When intentionally changing the API contract, review and update `tests/route-manifest.json` and the API documentation.

