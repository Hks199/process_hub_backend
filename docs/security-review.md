# Security review and current limitations

This is a code-level review and test summary, not a penetration test or certification. Server authorization remains authoritative; hiding a control in a client does not grant or revoke access.

## Controls reviewed

- Passwords use bcrypt; account lockout, login throttling, inactive-user checks, session revocation and protected root-MD rules are enforced server-side. Bearer tokens are short-lived, and each request checks its session and user state.
- Case visibility is enforced before reads and mutations, with assignment checks for executives and vendors. Customer documents are limited to admin roles. Installation photos and DCR attachments are available only to MD, PC, AH, OH, OE, VDR and DISCOM within their case visibility. Bank roles and AE cannot fetch those attachments.
- S3 keys are removed from case responses; authorized downloads use short-lived signed URLs. Uploads have size and file-signature checks and fail closed when ClamAV cannot scan. Signature checks are not full file decoding or a substitute for malware scanning.
- JSON and raw upload sizes are bounded. API and login rate limits run before JSON parsing. Request IDs, restricted CORS, Helmet, `no-store` API responses and redacted structured logs are enabled. Rate limits are in-memory and are not shared across instances.
- UTR uniqueness relies on its database index and initialization checks; verified payments require a different user from the submitter. Status changes accept expected versions and idempotency keys; the web and mobile clients use them.
- The web and mobile clients retain bearer tokens in memory and clear session state on logout. They have no refresh token or persistent offline queue. Native device behavior and production session handling still require device testing.

## Outstanding risks and missing features

- The application has a fixed role model rather than customizable permissions; a centralized completion policy, outbox, push notifications, independent department tasks and transactional multi-document workflows are not implemented.
- Distributed rate limiting, production proxy policy, secret rotation, workload identity, encrypted backups, disaster-recovery exercises, S3 lifecycle management and monitoring must be configured and verified in the target infrastructure.
- Dependency audit on 2026-12-03 reported two moderate backend advisories involving `exceljs`/`uuid`, three moderate mobile advisories involving Expo fingerprint/`minimatch`, and no production web advisories. There were no high or critical production advisories in that audit. Automated suggested remediations involved incompatible package changes; review upstream versions before upgrading. Audit results change over time.
- There is no complete OpenAPI contract, comprehensive automated device/E2E suite, formal load test or independent penetration test. The integration suite mocks S3 and antivirus and uses temporary local databases; it does not validate production credentials, real cloud storage or the deployed network.
- The local Compose MongoDB is unauthenticated and intended only for an isolated development host. The production readiness endpoint does not verify required indexes, the scanner or S3.
