# Deployment and recovery

This document describes the current implementation. It is an operating guide, not evidence that a particular production environment is ready.

## Local container setup

`compose.yaml` provides an isolated **development-only** MongoDB replica set and the API. MongoDB has no authentication inside its private Compose network. The API binds to `127.0.0.1:5001`; no management application database or real S3 bucket is attached. Do not use this Compose file on an untrusted host or as a production deployment.

1. Install Docker with Compose and start its daemon. Set `LOCAL_JWT_SECRET` in your shell to a unique random value of at least 32 characters; never commit it. In PowerShell: `$env:LOCAL_JWT_SECRET = '<your-generated-secret>'`.
2. Run `docker compose up --build -d`. The persistent volume is not removed by `docker compose down`. Do not use `down -v` unless you intend to delete this local database.
3. For a new empty local database, set `BOOTSTRAP_MD_NAME`, `BOOTSTRAP_MD_EMAIL`, and `BOOTSTRAP_MD_PASSWORD` in your shell and run `docker compose run --rm -e BOOTSTRAP_MD_NAME -e BOOTSTRAP_MD_EMAIL -e BOOTSTRAP_MD_PASSWORD api npm run bootstrap:md`. Choose a unique password; do not enter credentials in source files. The bootstrap refuses an existing MD.
4. Start the web app with `npm run dev` from `../process_hub_webApp`. Start the mobile app with `npm start` from `../process_hub_mobileApp`; a physical phone requires a reachable API address and an appropriate HTTPS deployment.

The container intentionally has no S3 configuration; uploads require S3 configuration. The mobile app cannot reach the Compose API through `localhost` on a separate device. Redis is not used by the current application; adding a Redis container alone would not make rate limiting distributed.

## Production prerequisites

- Use a supported managed MongoDB deployment with authentication, TLS, private networking and backups. Give the application read/write access only to its Process Hub database and read-only access to the required management collections. Both database names can be set to `process_hub` after required management records have been copied and verified. Never initialize or synchronize indexes on externally owned management collections.
- Provide a unique `JWT_SECRET`, HTTPS `CORS_ORIGINS`, `MONGODB_URI`, S3 bucket and AWS region through a secret manager or runtime environment. Prefer IAM workload identity for S3. The server uses one eight-hour bearer token and revocable sessions; it does not implement refresh tokens.
- Restrict S3 bucket access and block public access. Files are stored without malware scanning. Ensure production has TLS end to end and configure ingress timeouts and size limits consistent with the API.
- Current rate limiting is **per process**, not shared. Do not rely on it as the sole abuse control across instances. Deploy a proven shared gateway limit and trusted proxy configuration before running multiple instances. Avoid blindly enabling `trust proxy`.
- Initialize required indexes using the documented, explicit setup commands only after confirming the database and taking a backup. `npm run initialize:performance` adds nonunique Process Hub case indexes for recent pages, assignments, status and follow-up dates. It is optional and can consume storage, CPU and I/O; review query plans and capacity first. Do not run it against an unconfirmed environment.
- Protect the root MD credentials, monitor session and login activity without logging secrets, restrict administrator access, and test rolling deployments and shutdown. Readiness currently verifies MongoDB connection state only, not indexes, or S3.

## Backup and restore

Arrange encrypted, access-controlled and monitored backups for the Process Hub MongoDB database and the Process Hub S3 bucket. Management data and its bucket are owned and backed up by the management system; do not include or modify them as part of a Process Hub restore. Coordinate a write freeze or use an appropriate point-in-time consistent database backup and corresponding S3 snapshot; this application does not have a cross-service transaction covering both.

Use your managed database provider's documented backup and point-in-time recovery procedure, or an approved `mongodump`/`mongorestore` configuration. Supply credentials through a protected configuration file or secret manager, not command-line arguments or shell history. Test restores to a separate temporary MongoDB database and a separate test bucket with restricted credentials. Verify users, case counts, history, UTR indexes and a representative document before considering recovery successful. Never run a restore against the live database without an independently reviewed recovery plan and an explicit maintenance window.

## Tests and performance

`npm test` builds and runs database-free backend tests. `npm run test:integration` starts two disposable local `mongod` instances on ports 27091 and 27092, runs synthetic-data tests including mocked S3, and removes its own temporary database directories. It refuses to run if either port is occupied. Set `PROCESS_HUB_TEST_MONGOD` to the executable path if `mongod` is not on PATH. It must never be pointed at production. Browser and mobile checks are documented in the main README.

The performance-index integration test checks index creation and a hinted pagination query plan on a small fixture. It is not a load test and does not establish production throughput or latency. Benchmark representative data and monitor working set, document size, aggregation latency and index growth before choosing capacity. The embedded case history and notifications can approach MongoDB's document-size limit; plan migration before that becomes an operational issue.

`Dockerfile` and `compose.yaml` were statically validated using `docker compose config`; building and running them requires an active Docker daemon. `.github/workflows/backend.yml` runs backend unit checks and a high-severity production-dependency audit when a repository is hosted on GitHub. The workflow does not run mobile, browser, MongoDB or S3 integration tests.

## EC2 deployment

For an API-only deployment, see [Backend-only EC2 and GitHub deployment](ec2-backend-deployment.md). The earlier [full-stack guide](ec2-github-deployment.md) is also available.
