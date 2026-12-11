# Backend-only deployment on EC2

This deploys only the backend from `Hks199/process_hub_backend`. The API hostname is `processhubmanagement.sunvika.in`; the allowed browser origins are `https://hub.sunvika.in` and `https://processmanagementhub.sunvika.in`. No web or mobile application is deployed by this workflow. The configuration is prepared locally; it does not establish that the server, database, bucket or DNS are configured.

## Prerequisites

- Point an A record for `processhubmanagement.sunvika.in` to `13.238.254.12`. Allow TCP 80 and 443 in the EC2 security group and host firewall. Allow SSH only from trusted addresses, taking into account GitHub-hosted runner address ranges or using a trusted self-hosted runner.
- Independently verify the instance SSH host key from the EC2 console system log before first SSH. The observed ED25519 fingerprint is `SHA256:EzDP30iwAEF+RG6DnMVfuqABysMTE5Z9f1fI52hIIYc`. If it does not match, stop and investigate. Once verified, the known-hosts line is `13.238.254.12 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAILznPfCOHUY2wyxz3EUgIaccpS4i+zhNYkd8pC8wrQCR`.
- Inspect the instance before installing anything, including existing applications, ports, storage, `uname -m`, Node and Nginx. The workflow builds production dependencies on an x86-64 GitHub Ubuntu runner; the server must be compatible (normally `x86_64`), including native dependencies. The service expects Node 22 at `/usr/bin/node`.
- Provision MongoDB and the process_hub database with appropriate access, AWS region and both S3 buckets. Before switching an existing installation, copy and verify any required customers and customerdocuments records from sunvika_management while preserving their IDs; otherwise cases referencing them will lose access to those records. Prefer an EC2 IAM role with only the required S3 permissions. Prepare a unique JWT secret and the exact browser origin. Keep credentials out of Git and workflow logs. See `api.env.example` and `deployment.md`. Readiness checks MongoDB connectivity, not S3. Do not run bootstrap or index initialization against an unconfirmed database.

## Prepare the server

These steps assume a clean compatible Ubuntu server and must be adapted to any existing services. After verifying its host key, connect as `ubuntu` using the supplied PEM. Install Node 22, Nginx, Certbot and curl using your approved Ubuntu installation method.

1. Create a system user `processhub` with a matching group and no interactive login. Create `/srv/process-hub/api/releases` and give `ubuntu` ownership of `/srv/process-hub/api` and its releases directory. The service user must be able to read and traverse releases. The workflow generates a private `api.env` inside each release; systemd reads it as root. Release directories must not be writable or readable by untrusted users.
2. Install `deploy/ec2/process-hub-api.service` at `/etc/systemd/system/process-hub-api.service`, run `sudo systemctl daemon-reload`, and enable it. The first deployment creates the `current` symlink; do not start the service before a release exists.
3. Configure a tightly scoped sudoers rule with `visudo` so the deployment SSH user can run `systemctl restart process-hub-api.service` and `systemctl stop process-hub-api.service` without an interactive password. Restrict it to these commands and the actual systemctl path. The workflow uses these for activation and rollback.
4. After DNS resolves and HTTP traffic reaches the instance, configure a temporary HTTP Nginx site for this hostname with `/.well-known/acme-challenge/` rooted at `/var/www/letsencrypt`. Obtain the certificate using `sudo certbot certonly --webroot -w /var/www/letsencrypt -d processhubmanagement.sunvika.in`. Replace the temporary site with `deploy/ec2/nginx-api.conf`, check with `sudo nginx -t`, then reload Nginx. Configure automatic renewal and verify it with `sudo certbot renew --dry-run`. Avoid disrupting any existing Nginx sites.
5. The API listens on loopback port 5001. Nginx exposes only `/api/` over HTTPS. Check any upstream load balancer and firewall rules as appropriate.

## GitHub configuration

In the backend repository, open **Settings ? Environments**, create/select `production`, and add the following environment secret and variables. Repository-level values also work if not overridden by the environment.

| Type | Name | Value |
| --- | --- | --- |
| Secret | `EC2_SSH_PRIVATE_KEY` | Complete private key for the deployment SSH user, including BEGIN/END lines. Prefer a dedicated deployment key; never commit it. |
| Variable | `EC2_HOST` | `13.238.254.12` |
| Variable | `EC2_USER` | `ubuntu` |
| Variable | `EC2_KNOWN_HOSTS` | The full independently verified host-key line above. |

Set GitHub environment secrets `MONGODB_URI` and `JWT_SECRET`. Edit `deploy/ec2/production.json` for non-secret values, including real S3 bucket names and region, and commit those changes. Do not put passwords or access keys in that file. Each deployment combines this file and the secrets into a private release-specific environment file; rollback restores the previous release and its configuration. Changing GitHub secrets alone does not trigger deployment: run the workflow manually or push a commit. An EC2 IAM role can supply temporary AWS credentials. Alternatively, set both `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` as GitHub environment secrets; the workflow includes them in the protected release configuration. Rotate exposed keys and do not commit credentials. The deployment key must be authorized for the selected user. If branch or environment protection requires approval, configure it in GitHub.

Commit and push the backend changes to `main`, or run **Actions ? Deploy api to EC2 ? Run workflow** for a branch containing the workflow. Each run tests the backend, packages it and activates a release. It restarts the service, checks local readiness and attempts to restore the prior release if activation fails. Review the Actions log, then verify HTTPS, login from the allowed frontend, database access and a representative S3 upload/download. Inspect `sudo systemctl status process-hub-api` and `sudo journalctl -u process-hub-api` for failures without exposing secrets. GitHub Actions does not install OS packages, provision MongoDB/S3, configure DNS, or create the TLS certificate.
