#!/usr/bin/env bash
set -euo pipefail
run_id=${1:?Missing run ID}; sha=${2:?Missing commit SHA}
[[ "$run_id" =~ ^[0-9]+-[0-9]+$ && "$sha" =~ ^[0-9a-f]{40}$ ]] || exit 2
base=/srv/process-hub/api
archive="$HOME/.process-hub-incoming/api-${run_id}.tar.gz"
envfile="$HOME/.process-hub-incoming/api-${run_id}.env"
[[ -f "$archive" ]] || { echo "Missing uploaded API archive: $archive" >&2; exit 1; }
[[ -f "$envfile" ]] || { echo "Missing uploaded API configuration: $envfile" >&2; exit 1; }
[[ -d "$base/releases" ]] || { echo "Missing API release directory: $base/releases; provision the server before deploying" >&2; exit 1; }
[[ -w "$base" && -w "$base/releases" ]] || { echo "Deployment user cannot write to $base or $base/releases" >&2; exit 1; }
exec 9>"$base/deploy.lock"; flock -x 9
release="$base/releases/${sha}-${run_id}"
[[ ! -e "$release" ]] || { echo 'Release already exists' >&2; exit 1; }
mkdir -m 755 "$release"
tar -xzf "$archive" -C "$release"
mv "$envfile" "$release/api.env"
chmod 600 "$release/api.env"
rm -f -- "$archive"
# Initialize identity uniqueness before activating the release.  A failed index
# build (for example because existing identities collide) must not switch the
# running service or silently weaken the account creation safeguards.
echo 'Initializing user identity indexes'
if ! (cd "$release" && DOTENV_CONFIG_PATH="$release/api.env" /usr/bin/node dist/initialize-identity-indexes.js); then
  echo 'User identity index initialization failed; current release remains active' >&2
  exit 1
fi
previous=$(readlink "$base/current" || true)
ln -s "$release" "$base/current.next-${run_id}"
mv -Tf "$base/current.next-${run_id}" "$base/current"
if ! sudo -n systemctl restart process-hub-api.service; then
  echo 'API restart failed; restoring previous release' >&2
  if [[ -n "$previous" ]]; then ln -s "$previous" "$base/rollback-${run_id}"; mv -Tf "$base/rollback-${run_id}" "$base/current"; sudo -n systemctl restart process-hub-api.service || true; else rm -f "$base/current"; fi
  exit 1
fi
for attempt in {1..30}; do
  if curl --fail --silent --max-time 2 http://127.0.0.1:5001/health/ready >/dev/null; then echo 'API ready'; exit 0; fi
  sleep 2
done
echo 'API readiness failed; restoring previous release' >&2
if [[ -n "$previous" ]]; then ln -s "$previous" "$base/rollback-${run_id}"; mv -Tf "$base/rollback-${run_id}" "$base/current"; sudo -n systemctl restart process-hub-api.service || true; else sudo -n systemctl stop process-hub-api.service || true; rm -f "$base/current"; fi
exit 1
