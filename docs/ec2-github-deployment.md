# EC2 and GitHub deployment

Target: Ubuntu EC2 `13.238.254.12`, public HTTPS origin `https://processhubmanagement.sunvika.in`. The web app and API are separate GitHub repositories and deploy independently; mobile builds are separate. The server SSH username, host key, DNS, database credentials, S3 permissions and certificates must be verified before running anything on the instance. Do not put credentials, `.env` files, PEM files, or database URLs in source control or this document.

## DNS and AWS prerequisites

1. Create a DNS **A** record for `processhubmanagement.sunvika.in` pointing to `13.238.254.12` and verify it resolves publicly. Attach an Elastic IP or update DNS if the instance address changes.
2. Allow inbound TCP 80 and 443 in the EC2 security group. Permit SSH 22 only from trusted administration networks and the chosen CI delivery path. GitHub-hosted runner IPs change; use a dedicated deployment runner, controlled access solution, or explicitly managed GitHub Actions IP ranges if port 22 is restricted. Never expose MongoDB or TCP 5001 publicly.
3. Use an authenticated, backed-up MongoDB service with separate Process Hub and management databases. The application must have access to the Process Hub database and only the required management collections. Determine database connection string and names from the owners; do not initialize indexes on the wrong database.
4. Attach an EC2 IAM instance profile with least-privilege S3 access to the Process Hub bucket and required read access to the management document bucket. Confirm region and bucket names with the AWS owner. No AWS static keys are needed on GitHub when the instance profile is used. Runtime `.env` is held only on EC2.
5. Confirm the server's SSH ED25519 host fingerprint via EC2 instance **Actions ? Monitor and troubleshoot ? Get system log**. Compare it with the public key you intend to use in `EC2_KNOWN_HOSTS`; do not trust a key scan without that independent check.

## One-time Ubuntu server setup

The following is an operating procedure to perform only after verifying the correct host and inspecting existing services, filesystem paths and firewall rules. It assumes a supported Ubuntu host, Nginx, Certbot, Node.js 22, `curl`, `flock`, `tar`, and `sudo` are installed. The two repositories contain the service and proxy templates under `deploy/ec2/`. Do not use the backend's local-development Docker Compose file in production.

1. Create a dedicated OS account `processhub` for the API. Create `/srv/process-hub/api/releases`, `/srv/process-hub/web/releases` and `/etc/process-hub`. The SSH deployment account must own the two release directories; files must be readable and directories searchable by the `processhub` account and Nginx. Keep `/etc/process-hub` root-owned and not writable by the deployment account.
2. Install the backend's `deploy/ec2/process-hub-api.service` as `/etc/systemd/system/process-hub-api.service`. Verify `/usr/bin/node` is Node 22, run `sudo systemctl daemon-reload` and `sudo systemctl enable process-hub-api.service`. The first deploy creates the `current` symlink; don't start the unit before that.
3. Create `/etc/process-hub/api.env` from `deploy/ec2/api.env.example`. Set real MongoDB URI, database names, an independently generated JWT secret (32+ characters), AWS region and bucket names. Keep `NODE_ENV=production`, `BIND_ADDRESS=127.0.0.1`, `TRUST_PROXY_LOOPBACK=true`, and `CORS_ORIGINS=https://hub.sunvika.in,https://processmanagementhub.sunvika.in`. Make it owned by `root:processhub`, mode `0640`; do not place the file in a release, GitHub repository or build artifact. Confirm the API is only bound to loopback after startup. Protect the file and backups as secrets.
4. Allow the deployment account to run **only** `systemctl restart process-hub-api.service` and `systemctl stop process-hub-api.service` via passwordless sudo, using a root-owned, validated `visudo` configuration. The deploy workflow uses `sudo -n` and otherwise fails. Review the server's existing access policy first.
5. After DNS resolves, configure an HTTP-only Nginx challenge location for `/.well-known/acme-challenge/` rooted at `/var/www/letsencrypt`; allow port 80. Obtain a certificate for `processhubmanagement.sunvika.in` with Certbot's webroot method, then install the web repository's `deploy/ec2/nginx.conf` as the appropriate site after reviewing existing Nginx sites. Test with `sudo nginx -t` before reload. The template redirects HTTP to HTTPS and forwards `/api/` to loopback port 5001. Keep its overwritten `X-Forwarded-For` header together with the API's loopback-only trust setting. Verify certificate auto-renewal and reload Nginx after renewal.
6. Run the database initialization commands from the backend documentation only after confirming the intended empty/target Process Hub database and taking an appropriate backup. Do not run bootstrap, index changes or migrations against an unidentified existing database. Deployments intentionally do not create users or run schema/index commands.

## GitHub Actions settings

In **each** `process_hub_backend` and `process_hub_webApp` repository, open **Settings ? Environments**, create an environment named `production`, and limit deployment branches to `main`. Add the following environment settings:

| Name | Kind | Value |
|---|---|---|
| `EC2_SSH_PRIVATE_KEY` | Secret | Private key for the dedicated deployment account. Never commit it or paste it into source. The supplied PEM can be used only if it is authorized for that account; a dedicated deploy key is preferable. |
| `EC2_USER` | Variable | Verified SSH username on the EC2 instance. |
| `EC2_KNOWN_HOSTS` | Variable | Complete `known_hosts` line for `13.238.254.12` containing the independently verified host public key. |
| `EC2_HOST` | Variable | `13.238.254.12`; optional because the workflow defaults to this address. |
| `PUBLIC_APP_ORIGIN` | Variable, **web repository only** | `https://processhubmanagement.sunvika.in` with no trailing slash; optional because the workflow defaults to this address. |

For Windows, copy the private key to your clipboard locally with `Get-Content -Raw -LiteralPath 'C:\Users\admin\Downloads\sunvika-processhub.pem' | Set-Clipboard`, then paste into the GitHub secret field. Do not send it in chat or use it as a repository variable. Add the full verified known-hosts line, not just its SHA256 fingerprint. Each repository has its own environment settings. Deploy keys must be usable by the named EC2 user; GitHub Actions must be able to reach port 22.

After these files are committed and pushed in **both repositories**, the workflows run tests and deploy a built release on pushes to `main`; they may also be run from Actions with `workflow_dispatch`. They transfer artifacts over SSH with host-key verification. The API release performs a local readiness check and restores the previous release if startup/readiness fails. Old releases are retained; review a cleanup/rollback policy before disk fills. The CI job does not carry the runtime MongoDB/JWT secrets. Restrict who can push to `main` and manage the production environment.

After deployment, check `systemctl status process-hub-api`, Nginx status and certificate, open the HTTPS site, sign in with an authorized account, and verify case access and an approved test upload/download. `/health/ready` checks MongoDB connection only; it does not verify S3, permissions or all database indexes. Check logs without exposing secrets. Do not use real customer files as test data unless explicitly authorized.

## Mobile release

The intended production build variable is `EXPO_PUBLIC_API_URL=https://processhubmanagement.sunvika.in/api/v1`. It is embedded in the app and is public. EC2 hosts the API, not an installable Android/iOS app. Mobile releases need the existing Expo/EAS project, authorized Android/iOS signing credentials and a separate build/distribution decision. The mobile repository includes a checks workflow for its Expo configuration; it does not publish or sign an app. Do not replace signing credentials or invent a new app identifier.
