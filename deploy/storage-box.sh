#!/usr/bin/env bash
set -euo pipefail

# Moves Vault's encrypted files from the server's own disk to the Hetzner Storage Box and switches Vault over.
# Run it from your computer:   ./deploy/storage-box.sh
#
# It asks two things, the Storage Box user name and its password (paste works), and works out the rest:
# host name, port 23, the box's identity (checked against the fingerprints Hetzner publishes), Vault's login key
# (made and installed on the box), the folder, the box's size. Then it stops Vault for the copy, checks every file
# arrived, switches /etc/vault/vault.env (a dated backup is kept), starts Vault and checks it. If anything fails after
# Vault is stopped, the old settings are put back and Vault starts again on the server's disk.
# The password goes to the server inside the SSH connection, is used once to install the key, and is never written.
# Safe to run again. The files on the server's disk are left in place; delete them after a week (command printed).

ENV_FILE=/etc/vault/vault.env
KEY_FILE=/etc/vault/storagebox_ed25519
KNOWN=/etc/vault/known_hosts
PORT=23
# Published by Hetzner (docs.hetzner.com/storage/storage-box/general/): ED25519, RSA, ECDSA. All three are recorded:
# Vault's SSH library asks for ECDSA first and refuses the box ("key mismatch") if only the others are known.
FINGERPRINTS="SHA256:XqONwb1S0zuj5A1CDxpOSuD2hnAArV1A3wKY7Z3sdgM SHA256:EMlfI8GsRIfpVkoW1H2u0zYVpFGKkIMKHFZIRkf2ioI SHA256:oDHZqKXnoMtgvPBjjC57pcuFez28roaEuFcfwyg8O5c"

# ---------------------------------------------------------------------------------------------- on your computer
if [[ "${1:-}" != "--on-server" ]]; then
  KEY="$HOME/.ssh/myspace_vps"
  TARGET="$(cat "$HOME/.ssh/myspace_vps.host")"
  echo "Storage Box user name and password: Hetzner console > Storage Box > your box (or its sub-account)."
  while :; do
    read -r -p "User name (like u746822 or u746822-sub1): " BOX_USER
    [[ "$BOX_USER" =~ ^u[0-9]+(-sub[0-9]+)?$ ]] && break
    echo "  It starts with u and digits, e.g. u746822."
  done
  read -r -s -p "Password (paste works, nothing is shown): " BOX_PASS
  echo
  [[ -n "$BOX_PASS" ]] || { echo "No password." >&2; exit 1; }
  echo "  Got it (${#BOX_PASS} characters)."
  scp -q -i "$KEY" -o IdentitiesOnly=yes -o IdentityAgent=none "$0" "$TARGET:/root/vault-storage-box.sh"
  # The password travels on stdin inside the SSH connection: never on a command line, never in a file.
  printf '%s\n' "$BOX_PASS" | ssh -i "$KEY" -o IdentitiesOnly=yes -o IdentityAgent=none "$TARGET" \
    "bash /root/vault-storage-box.sh --on-server '$BOX_USER'"
  exit
fi

# ------------------------------------------------------------------------------------------------- on the server
[[ $EUID -eq 0 ]] || { echo "Run as root." >&2; exit 1; }
BOX_USER="$2"
[[ "$BOX_USER" =~ ^u[0-9]+(-sub[0-9]+)?$ ]] || { echo "Bad user name." >&2; exit 1; }
IFS= read -r BOX_PASS || true
BOX_HOST="${BOX_USER%%-*}.your-storagebox.de"
DEST="$BOX_USER@$BOX_HOST"

step() { printf '\n==> %s\n' "$*"; }
fail() { printf '\n!!  %s\n' "$*" >&2; exit 1; }
current() { grep -E "^$1=" "$ENV_FILE" | tail -n1 | cut -d= -f2- || true; }
set_env() {
  if grep -qE "^$1=" "$ENV_FILE"; then
    local esc; esc=$(printf '%s' "$2" | sed 's/[&|\\]/\\&/g')
    sed -i "s|^$1=.*|$1=$esc|" "$ENV_FILE"
  else
    printf '%s=%s\n' "$1" "$2" >> "$ENV_FILE"
  fi
}
KEY_OPTS=(-i "$KEY_FILE" -o IdentitiesOnly=yes -o IdentityAgent=none -o UserKnownHostsFile="$KNOWN" -o StrictHostKeyChecking=yes -o BatchMode=yes)
box_sftp() { runuser -u vault -- sftp -P "$PORT" "${KEY_OPTS[@]}" -b "$1" "$DEST"; }

NOW_STORAGE="$(current VAULT_STORAGE)"
[[ "$NOW_STORAGE" == sftp://* ]] && { echo "Vault already uses a Storage Box ($NOW_STORAGE). Nothing to do."; exit 0; }
DATA_DIR="$(current VAULT_DATA_DIR)"; DATA_DIR="${DATA_DIR:-/var/lib/vault}"
LOCAL_DIR="${NOW_STORAGE#dir:}"; [[ -n "$NOW_STORAGE" ]] || LOCAL_DIR="$DATA_DIR/files"
[[ -d "$LOCAL_DIR" ]] || fail "The folder $LOCAL_DIR does not exist; check VAULT_STORAGE in $ENV_FILE."

# ---- the box's identity, checked against Hetzner's published fingerprints
step "Checking the box is really Hetzner's ($BOX_HOST)"
SCAN=$(mktemp)
for try in 1 2 3 4 5 6; do
  ssh-keyscan -T 10 -p "$PORT" -t ed25519,ecdsa,rsa "$BOX_HOST" 2>/dev/null > "$SCAN" || true
  [[ -s "$SCAN" ]] && break
  # After a few wrong passwords the box turns this server away for a little while.
  (( try == 1 )) && echo "    No answer yet; trying again for a minute (the box pauses a server after wrong passwords)..."
  sleep 10
done
[[ -s "$SCAN" ]] || fail "No answer from $BOX_HOST on port $PORT. Check SSH support is on for the box, wait 10 minutes (it blocks a server for a while after wrong passwords), and run the script again."
SEEN=$(ssh-keygen -lf "$SCAN" | awk '{print $2}')
for fp in $SEEN; do
  [[ " $FINGERPRINTS " == *" $fp "* ]] || { rm -f "$SCAN"; fail "The box shows a key Hetzner does not publish ($fp). Stopped: nothing was changed."; }
done
install -m 640 -o root -g vault "$SCAN" "$KNOWN"
rm -f "$SCAN"
echo "    It is."

# ---- Vault's login key, installed with the password once
step "Giving Vault its own key to the box"
if [[ ! -f "$KEY_FILE" ]]; then ssh-keygen -q -t ed25519 -N '' -C 'vault@files.arysociety.com' -f "$KEY_FILE"; fi
chown vault:vault "$KEY_FILE" "$KEY_FILE.pub"
chmod 600 "$KEY_FILE"
if box_sftp - <<<"pwd" >/dev/null 2>&1; then
  echo "    The box already knows it."
else
  [[ -n "$BOX_PASS" ]] || fail "No password received."
  # ssh reads the password from this helper (it prints the variable it is given); nothing is written to disk.
  ASKPASS=$(mktemp); chmod 700 "$ASKPASS"
  printf '#!/bin/sh\nprintf "%%s\\n" "$VAULT_BOX_PASS"\n' > "$ASKPASS"
  if ! VAULT_BOX_PASS="$BOX_PASS" SSH_ASKPASS="$ASKPASS" SSH_ASKPASS_REQUIRE=force DISPLAY=none \
    ssh -p "$PORT" -o IdentitiesOnly=yes -o IdentityAgent=none -o PubkeyAuthentication=no -o NumberOfPasswordPrompts=1 \
      -o UserKnownHostsFile="$KNOWN" -o StrictHostKeyChecking=yes "$DEST" install-ssh-key < "$KEY_FILE.pub" >/dev/null; then
    rm -f "$ASKPASS"
    fail "The box refused the user name or password. Check both in Hetzner's console (you can reset the password there) and that SSH support is on. After several wrong passwords the box blocks this server for a while: wait 10 minutes before trying again."
  fi
  rm -f "$ASKPASS"
  box_sftp - <<<"pwd" >/dev/null 2>&1 || fail "The key was sent but the box does not accept it yet. Wait a minute and run the script again."
  echo "    Done."
fi
unset BOX_PASS

# ---- where on the box, and how big it is
BOX_HOME=$(box_sftp - <<<"pwd" 2>/dev/null | sed -n 's/^Remote working directory: //p')
BOX_HOME="${BOX_HOME:-/home}"
BOX_BASE="${BOX_HOME%/}/vault"
BOX_GB=$(ssh -p "$PORT" "${KEY_OPTS[@]}" "$DEST" df 2>/dev/null </dev/null | awk 'NR==2 {printf "%d", $2/1000/1000}' || true)
case "${BOX_GB:-0}" in
  0) BOX_GB=1000 ;;
esac
# Round to the box sizes Hetzner sells; the price is only shown on the admin page (cost per member).
if   (( BOX_GB <= 1500 ));  then BOX_GB=1000;  BOX_KIND=BX11; BOX_PRICE=3.40
elif (( BOX_GB <= 7500 ));  then BOX_GB=5000;  BOX_KIND=BX21; BOX_PRICE=10.90
elif (( BOX_GB <= 15000 )); then BOX_GB=10000; BOX_KIND=BX31; BOX_PRICE=""
else                             BOX_GB=20000; BOX_KIND=BX41; BOX_PRICE=""
fi
MAX_GB=$(( BOX_GB * 9 / 10 ))
echo "    $BOX_KIND ($BOX_GB GB). Vault keeps its files in $BOX_BASE and stops taking new ones at $MAX_GB GB."

# ---- copy, with Vault stopped
LOCAL_COUNT=$(find "$LOCAL_DIR" -type f ! -name '*.tmp-*' | wc -l)
LOCAL_BYTES=$(find "$LOCAL_DIR" -type f ! -name '*.tmp-*' -printf '%s\n' | awk '{s+=$1} END {print s+0}')
step "Copying $LOCAL_COUNT files ($(numfmt --to=iec "$LOCAL_BYTES")B); Vault is paused meanwhile"
ENV_BACKUP="$ENV_FILE.bak-$(date +%Y%m%d-%H%M%S)"
cp -p "$ENV_FILE" "$ENV_BACKUP"
restore() {
  echo "!!  Putting the old settings back; Vault starts again on the server's disk." >&2
  cp -p "$ENV_BACKUP" "$ENV_FILE"
  systemctl start vault || true
  journalctl -u vault -n 15 --no-pager >&2 || true
}
trap restore ERR
systemctl stop vault

BATCH=$(mktemp); chmod 644 "$BATCH"
{
  echo "-mkdir \"$BOX_BASE\""
  find "$LOCAL_DIR" -mindepth 1 -type d -printf '%P\n' | sort | while read -r d; do echo "-mkdir \"$BOX_BASE/$d\""; done
  find "$LOCAL_DIR" -type f ! -name '*.tmp-*' -printf '%P\n' | while read -r f; do echo "put -p \"$LOCAL_DIR/$f\" \"$BOX_BASE/$f\""; done
} > "$BATCH"
box_sftp "$BATCH" >/dev/null
{ echo "ls -ln \"$BOX_BASE\""; find "$LOCAL_DIR" -mindepth 1 -type d -printf '%P\n' | while read -r d; do echo "ls -ln \"$BOX_BASE/$d\""; done; } > "$BATCH"
read -r BOX_COUNT BOX_BYTES < <(box_sftp "$BATCH" 2>/dev/null | awk '$1 ~ /^-/ && $NF !~ /\.tmp-/ {n++; s+=$5} END {print n+0, s+0}')
rm -f "$BATCH"
if (( BOX_COUNT < LOCAL_COUNT || BOX_BYTES < LOCAL_BYTES )); then
  echo "!!  The box has $BOX_COUNT files ($BOX_BYTES bytes), the server $LOCAL_COUNT ($LOCAL_BYTES)." >&2
  false
fi
echo "    All $BOX_COUNT files are on the box."

# ---- switch
step "Switching Vault to the box"
set_env VAULT_STORAGE "sftp://$BOX_USER@$BOX_HOST:$PORT$BOX_BASE"
set_env VAULT_SFTP_KEY "$KEY_FILE"
set_env VAULT_SFTP_KNOWN_HOSTS "$KNOWN"
set_env VAULT_BOX_KIND "$BOX_KIND"
set_env VAULT_BOX_TOTAL_GB "$BOX_GB"
[[ -z "$BOX_PRICE" ]] || set_env VAULT_BOX_PRICE_MONTH "$BOX_PRICE"
set_env VAULT_MAX_TOTAL_GB "$MAX_GB"
systemctl start vault
ADDR="$(current VAULT_ADDR)"; ADDR="${ADDR:-127.0.0.1:8091}"
ok=""
for _ in $(seq 1 20); do
  if curl -fsS -m 3 "http://$ADDR/healthz" 2>/dev/null | grep -q '^ok$'; then ok=1; break; fi
  sleep 1
done
[[ -n "$ok" ]] || { echo "!!  Vault does not answer." >&2; false; }
journalctl -u vault -n 30 --no-pager | grep -q 'storage=sftp' || { echo "!!  Vault did not start on the box." >&2; false; }
trap - ERR

cat <<EOF

Done: Vault keeps its files on the Storage Box now.
  Check in the browser: open an old photo, add a small file, look at the Admin page.
  To go back:   cp -p $ENV_BACKUP $ENV_FILE && systemctl restart vault
  After a week without problems, free the server's disk:   rm -rf -- "$LOCAL_DIR"
EOF
