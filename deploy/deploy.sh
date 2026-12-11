#!/usr/bin/env bash
set -euo pipefail

# Deploys Vault to the MySpace box (the same server as Commu).
# Usage: ./deploy/deploy.sh              test, build, back up, upload, swap, restart, check
#        ./deploy/deploy.sh --rollback   put the previous binary back
#
# Settings live on the server in /etc/vault/vault.env. The database is /var/lib/vault/vault.db (SQLite); every
# deploy first saves a consistent copy to /var/lib/vault/backups on the server. The files themselves are on the
# Hetzner Storage Box and are not touched by a deploy. Run ./deploy/provision.sh once before the first deploy.

KEY="$HOME/.ssh/myspace_vps"
TARGET="$(cat "$HOME/.ssh/myspace_vps.host")"
SITE_URL="https://files.arysociety.com"
REMOTE_BIN="/opt/vault"

remote() { ssh -i "$KEY" -o IdentitiesOnly=yes -o IdentityAgent=none -o BatchMode=yes "$TARGET" "$@"; }

check_site() {
  echo "==> Checking $SITE_URL..."
  for _ in $(seq 1 20); do
    if curl -fsS -m 5 "$SITE_URL/healthz" | grep -q '^ok$'; then
      echo "    The site answers."
      return 0
    fi
    sleep 1
  done
  echo "    The site does not answer. Last log lines:" >&2
  remote "journalctl -u vault -n 30 --no-pager" >&2
  return 1
}

if [[ "${1:-}" == "--rollback" ]]; then
  echo "==> Putting the previous binary back..."
  remote "cd $REMOTE_BIN && test -f vault.old && mv vault vault.failed && mv vault.old vault && systemctl restart vault"
  check_site
  exit
fi

cd "$(dirname "$0")/.."

echo "==> Checking the server is set up..."
remote "test -f /etc/vault/vault.env" || { echo "No /etc/vault/vault.env: run ./deploy/provision.sh first." >&2; exit 1; }
if remote "grep -Eq '^[A-Z_]+=.*REPLACE' /etc/vault/vault.env"; then
  echo "/etc/vault/vault.env still has REPLACE values (storage user and host): fill them in first (deploy/SETUP.md step 6)." >&2
  exit 1
fi

echo "==> Testing..."
make test

echo "==> Building (linux/amd64, static)..."
make build-linux

STAMP="$(date +%Y%m%d-%H%M%S)"
echo "==> Backing up the database on the server..."
remote "set -e; install -d -m 700 -o vault -g vault /var/lib/vault/backups; \
if [ -f /var/lib/vault/vault.db ]; then \
  if command -v sqlite3 >/dev/null 2>&1; then runuser -u vault -- sqlite3 /var/lib/vault/vault.db \".backup '/var/lib/vault/backups/vault-$STAMP.db'\"; \
  else echo '    (sqlite3 is not installed: skipping; the nightly encrypted copy on the Storage Box still exists)'; fi; \
else echo '    (no database yet)'; fi; \
ls -1t /var/lib/vault/backups | tail -n +15 | sed 's|^|/var/lib/vault/backups/|' | xargs -r rm -f"

echo "==> Uploading the binary..."
scp -q -C -i "$KEY" -o IdentitiesOnly=yes -o IdentityAgent=none ./vault-linux-amd64 "$TARGET:$REMOTE_BIN/vault.new"

echo "==> Installing the service unit..."
scp -q -i "$KEY" -o IdentitiesOnly=yes -o IdentityAgent=none ./deploy/vault.service "$TARGET:/etc/systemd/system/vault.service"
remote "systemctl daemon-reload"

echo "==> Swapping the binary and restarting..."
remote "cd $REMOTE_BIN && chmod 755 vault.new && { [ -f vault ] && cp -p vault vault.old || true; } && mv vault.new vault && systemctl restart vault"

check_site || { echo "Deploy failed. Roll back with: ./deploy/deploy.sh --rollback" >&2; exit 1; }
remote "journalctl -u vault -n 8 --no-pager | grep -iE 'listening|error|fatal' || true"
echo "==> Deploy complete."
