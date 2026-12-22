#!/usr/bin/env bash
set -euo pipefail

# One-time (and safe to repeat) server setup for Vault on the MySpace box.
# Usage: ./deploy/provision.sh
#
# Creates the `vault` system user and folders, the settings file (the two secrets are generated on the server; the
# backup key is printed ONCE so you can keep a copy), the systemd unit (enabled, not started), the nginx site and the
# Let's Encrypt certificate for files.arysociety.com. Existing sites (notes, Commu, MySpace) are not touched.
# It does NOT touch the Storage Box and does NOT start the service: you fill in the Storage Box lines first
# (deploy/SETUP.md steps 3 to 6). Access: the SSH key and "user@host" written by MySpace's deploy/grant-access.sh.

KEY="$HOME/.ssh/myspace_vps"
TARGET="$(cat "$HOME/.ssh/myspace_vps.host")"
DOMAIN="files.arysociety.com"
HERE="$(cd "$(dirname "$0")" && pwd)"
SSH=(ssh -i "$KEY" -o IdentitiesOnly=yes -o IdentityAgent=none -o BatchMode=yes "$TARGET")
SCP=(scp -q -i "$KEY" -o IdentitiesOnly=yes -o IdentityAgent=none)

PUBLIC_IP="${TARGET#*@}"
if ! [[ "$PUBLIC_IP" =~ ^[0-9.]+$ ]]; then
  PUBLIC_IP="$(getent hosts "$PUBLIC_IP" | awk '{print $1; exit}')"
fi

echo "==> Checking that $DOMAIN points at $PUBLIC_IP..."
RESOLVED="$(dig +short "$DOMAIN" A | head -1)"
[[ "$RESOLVED" == "$PUBLIC_IP" ]] || { echo "DNS says '$RESOLVED', expected $PUBLIC_IP. Fix the A record first (SETUP.md step 1)." >&2; exit 1; }

echo "==> Uploading unit, settings template and nginx files..."
"${SSH[@]}" "mkdir -p /root/vault-provision"
"${SCP[@]}" "$HERE/vault.service" "$HERE/vault.env.example" "$HERE/nginx-vault-limits.conf" "$HERE/nginx-site.conf" "$TARGET:/root/vault-provision/"

echo "==> Configuring the server..."
"${SSH[@]}" "DOMAIN=$DOMAIN bash -s" <<'REMOTE'
set -euo pipefail
P=/root/vault-provision

id vault >/dev/null 2>&1 || useradd --system --home-dir /var/lib/vault --shell /usr/sbin/nologin vault
install -d -m 755 -o root -g root /opt/vault
install -d -m 700 -o vault -g vault /var/lib/vault
install -d -m 750 -o root -g vault /etc/vault

NEWKEY=""
if [[ ! -f /etc/vault/vault.env ]]; then
  umask 027
  NEWKEY="$(openssl rand -hex 32)"
  sed -e "s|^VAULT_SECRET=.*|VAULT_SECRET=$(openssl rand -hex 32)|" \
      -e "s|^VAULT_BACKUP_KEY=.*|VAULT_BACKUP_KEY=$NEWKEY|" \
      "$P/vault.env.example" > /etc/vault/vault.env
  chown root:vault /etc/vault/vault.env
  chmod 640 /etc/vault/vault.env
  echo "Settings file written: /etc/vault/vault.env (still has REPLACE values for the Storage Box)."
else
  echo "Settings file already exists; left untouched."
fi

# Makes the light copies of songs and videos in unlocked folders (PROTOCOL 4.8); Vault works without it.
command -v ffmpeg >/dev/null || { apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends ffmpeg >/dev/null; }

install -m 644 "$P/vault.service" /etc/systemd/system/vault.service
systemctl daemon-reload
systemctl enable vault >/dev/null 2>&1

install -m 644 "$P/nginx-vault-limits.conf" /etc/nginx/conf.d/vault.conf
if [[ ! -e /etc/nginx/sites-available/$DOMAIN ]]; then
  install -m 644 "$P/nginx-site.conf" /etc/nginx/sites-available/$DOMAIN
fi
ln -sf /etc/nginx/sites-available/$DOMAIN /etc/nginx/sites-enabled/$DOMAIN
if ! nginx -t 2>/tmp/vault-nginx-test; then
  cat /tmp/vault-nginx-test >&2
  rm -f /etc/nginx/sites-enabled/$DOMAIN /etc/nginx/conf.d/vault.conf
  echo "nginx test failed; the new files were removed again." >&2
  exit 1
fi
systemctl reload nginx

if ! certbot certificates 2>/dev/null | grep -q "Domains: $DOMAIN"; then
  certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos --redirect
fi

# HTTP/2 on nginx 1.24 is a parameter of the listen line certbot wrote.
SITE=/etc/nginx/sites-available/$DOMAIN
cp -p "$SITE" "$SITE.before-http2"
sed -i -E '/^[[:space:]]*listen .*443 ssl/{/http2/!s/443 ssl/443 ssl http2/}' "$SITE"
if ! nginx -t 2>/tmp/vault-nginx-test; then
  cat /tmp/vault-nginx-test >&2
  mv "$SITE.before-http2" "$SITE"
  echo "HTTP/2 edit failed the nginx test; put the previous file back." >&2
  exit 1
fi
rm -f "$SITE.before-http2"
systemctl reload nginx
rm -rf "$P"

if [[ -n "$NEWKEY" ]]; then
  echo
  echo "BACKUP KEY (shown once). Copy it to your password manager now; without it the encrypted database copies"
  echo "on the Storage Box cannot be restored if this server is lost:"
  echo "    $NEWKEY"
fi
echo "PROVISION_OK"
REMOTE
