# Vault in production

Will run at **https://files.arysociety.com** on the same server as MySpace and Commu. Nothing in this folder has been
run yet: it is the written-down setup. Every value written like `<THIS>` or `REPLACE…` is for you to fill in.

## Layout

| What | Where |
|---|---|
| Binary | `/opt/vault/vault` (previous version `vault.old`) |
| Settings | `/etc/vault/vault.env` (mode 640, root:vault). Holds the two generated secrets and the Storage Box line. |
| Storage Box SSH key and host key | `/etc/vault/storagebox_ed25519` (owner vault, mode 600), `/etc/vault/known_hosts` |
| Database, thumbnails, disk cache | `/var/lib/vault/` (`vault.db`, `thumbs/`, `cache/`), owner vault, mode 700 |
| Local backups | `/var/lib/vault/backups/vault-<stamp>.db`, one per deploy, the newest 14 are kept |
| Encrypted files | on the Hetzner Storage Box, under the folder in `VAULT_STORAGE` (default `/vault`) |
| Nightly database copy | on the Storage Box, `backups/<date>.db.enc` (AES-256-GCM with `VAULT_BACKUP_KEY`), newest 14 kept |
| Service | systemd unit `vault`, user `vault`, hardened (can write only `/var/lib/vault`) |
| Light copies | `ffmpeg` (Ubuntu's package), started by Vault for unlocked folders only, boxed in by the kernel (PROTOCOL 4.8). Needs Linux 6.7 or later. Off: `VAULT_FFMPEG=off`, or uninstall it |
| Web | nginx site `files.arysociety.com` -> `127.0.0.1:8091`, certificate by certbot (auto-renewed) |

## First-time setup, in order

### 1. DNS

`arysociety.com` is at GoDaddy and has a wildcard record to the server (Commu needed no DNS change), so
`files.arysociety.com` probably already resolves. Check: `dig +short files.arysociety.com A` must print the server's
address. If not, add an `A` record `files` pointing at it. The domain stays **out of** Cloudflare's proxy.

### 2. Provision the server (nginx, certificate, user, settings, unit)

```bash
./deploy/provision.sh
```

It checks DNS, creates the `vault` user and folders, writes `/etc/vault/vault.env` with a generated `VAULT_SECRET` and
`VAULT_BACKUP_KEY`, installs the unit (enabled, **not started**), installs the nginx site and gets the certificate with
certbot, then adds HTTP/2 to the TLS `listen` lines. The script ends by printing the **backup key once**.

**Copy the backup key into your password manager now.** The server keeps a copy in `vault.env`, but if the server is
lost that copy is gone and the encrypted database backups on the Storage Box can no longer be restored.

It is safe to run again: it leaves the settings file and an existing site file untouched.

### 3. The Storage Box (you do this in Hetzner's console)

You need a Storage Box (the plan is a **BX21, 5 TB**). In its page in Hetzner's console:

1. Turn on **SSH support** for the box (Hetzner keeps SFTP/SSH access off until you enable it).
2. Optional but recommended: create a **sub-account** for Vault with its own folder (for example `/vault`) and SSH
   enabled, so the key below cannot reach anything else on the box. Note its user name (looks like `u123456-sub1`).
3. Note the host name (looks like `u123456.your-storagebox.de`) and the SFTP port. Hetzner has served SFTP on **port
   23**; confirm on their current Storage Box SSH page, and use that number below.

**Shortcut for steps 4 to 6:** `./deploy/storage-box.sh`, run from your computer, asks for the box's details and does
these steps one by one, asking before each change. It also moves files Vault already keeps on the server's own disk
to the box and switches Vault over (checking, and putting the old settings back if anything fails).

### 4. A key for Vault to log in to the box

On the server, as root (replace nothing here, this makes the key):

```bash
ssh-keygen -t ed25519 -N '' -C 'vault@files.arysociety.com' -f /etc/vault/storagebox_ed25519
chown vault:vault /etc/vault/storagebox_ed25519 /etc/vault/storagebox_ed25519.pub
chmod 600 /etc/vault/storagebox_ed25519
cat /etc/vault/storagebox_ed25519.pub
```

Install the printed **public** key on the Storage Box (or sub-account) by one of the two methods Hetzner documents:
paste it into the SSH keys field of the box's page in the console, or use their `install-ssh-key` command:

```bash
# from the server; asks for the box password once. <USER> and <HOST> are from step 3.
cat /etc/vault/storagebox_ed25519.pub | ssh -p 23 <USER>@<HOST> install-ssh-key
```

Then test (this only lists the folder; it is the first and only thing you run against the box by hand):

```bash
sftp -P 23 -i /etc/vault/storagebox_ed25519 -o IdentitiesOnly=yes <USER>@<HOST>   # type: ls, then: exit
```

### 5. Record the box's host key, and check it by eye

Vault refuses a Storage Box whose host key it has not been told about. On the server:

```bash
ssh-keyscan -p 23 -t ed25519,rsa <HOST> > /etc/vault/known_hosts
ssh-keygen -lf /etc/vault/known_hosts          # prints the fingerprints
chown root:vault /etc/vault/known_hosts && chmod 640 /etc/vault/known_hosts
```

Compare each printed fingerprint with the ones Hetzner **publishes in its documentation** for Storage Boxes (search
"Storage Box SSH host key fingerprints" in their docs). Do not skip this: it is what stops somebody on the network
from impersonating the box. If they differ, delete `/etc/vault/known_hosts` and stop.

### 6. Fill in the settings

```bash
nano /etc/vault/vault.env
```

Set `VAULT_STORAGE=sftp://<USER>@<HOST>:23/vault` (the `REPLACE` words go away). Check the other lines against
`deploy/vault.env.example` (box size and price, `VAULT_MAX_TOTAL_GB`). `./deploy/deploy.sh` refuses to run while a
`REPLACE` value is left.

### 7. First deploy

```bash
./deploy/deploy.sh
```

It runs the tests, builds, backs up the database (nothing yet on the first run), uploads, installs the unit, swaps the
binary, restarts and checks `https://files.arysociety.com/healthz`. If the check fails it prints the last log lines
and tells you how to roll back.

### 8. The first account (the admin)

The first account is the admin and has no space limit. It is made with a code printed on the server (this only works
while no account exists):

```bash
runuser -u vault -- env $(grep -E '^VAULT_(DATA_DIR|PUBLIC_HOST)=' /etc/vault/vault.env | xargs) /opt/vault/vault invite
```

Open the link it prints in your browser, choose a name and a very strong password (16 characters or more; 4 or 5
unusual words with spaces work well), tick the "nobody can reset it" box. After that the admin page makes every invite.

### 9. Daily snapshots on the Storage Box (Hetzner does these, not Vault)

In the Storage Box's page in Hetzner's console, open **Snapshots**, switch on **automatic snapshots**, set **daily**
and keep **7**. A BX21 allows up to 20 automatic snapshots. They are free, use box space only for what changed, and
protect against a mistake (a bad cleanup, a bug that deletes). They live on the same box, so they are not a second
copy. If the console shows slightly different wording, the setting you want is "daily, keep 7".

### 10. What to check at the end

- `systemctl status vault` is active and `journalctl -u vault -n 30 --no-pager` shows it listening.
- In the admin page: members 1, the Storage Box line shows BX21, the cache card shows 100 GB.
- Add a small file, open it, then look at the Storage Box (`sftp ... ls vault/v1`): only unreadable objects with random
  names, no file names.
- `/etc/nginx/conf.d/vault.conf` and `/etc/nginx/sites-available/files.arysociety.com` exist; `nginx -t` is clean.

## Everyday

```bash
./deploy/deploy.sh              # test, build, back up, upload, swap, restart, check
./deploy/deploy.sh --rollback   # previous binary
ssh ... 'journalctl -u vault -n 50 --no-pager'
ssh ... 'systemctl status vault'
# an encrypted database copy to the box now (the nightly one runs after 03:00 by itself)
ssh ... 'runuser -u vault -- env $(grep -v "^#" /etc/vault/vault.env | xargs) /opt/vault/vault backup'
```

## If the server is lost (restore)

The Storage Box keeps the files and the 14 newest encrypted database copies (`backups/YYYY-MM-DD.db.enc`). With the
backup key (`VAULT_BACKUP_KEY`, kept in your password manager) a new server gets everything back; members sign in
with their usual passwords. The end-to-end test `e2e/tests/restore-drill.spec.ts` runs exactly these steps.

1. Set up the new server (steps 1 to 6 above), with the same `VAULT_BACKUP_KEY` and the same Storage Box settings.
2. With Vault stopped, fetch the newest copy from the box (`sftp ... get vault/backups/<newest>.db.enc /root/`) and:
   ```bash
   VAULT_BACKUP_KEY=<the key> /opt/vault/vault restore-backup /root/<newest>.db.enc /var/lib/vault/vault.db
   chown vault:vault /var/lib/vault/vault.db && systemctl start vault
   ```
3. Sign in and open a few files. Thumbnails are rebuilt by themselves as members browse.

Brute-force lockouts work as in Commu: wrong sign-ins and invite codes are counted per IP (and per name for sign-in) in
the database, and logged with the IP: `journalctl -u vault | grep -E 'auth failure|locked after'`. nginx passes the
real address (`VAULT_TRUSTED_PROXY=true`); if you ever see only `127.0.0.1` there, the nginx header line is missing.
To lift a lock by hand (for example a member who locked their own name):

```bash
systemctl stop vault
sqlite3 /var/lib/vault/vault.db "DELETE FROM auth_failures WHERE key = 'user:<name>';"   # or 'ip:<address>'
systemctl start vault
```

Logs: the app logs counts and ids, never file names (it has none) and never bodies. nginx's access log
(`/var/log/nginx/vault.access.log`) strips the query of `/api/kdf`; nginx's **error** log can still print a full
request line when something fails, so treat `/var/log/nginx/error.log` as sensitive and let logrotate age it out.

## Backups and restoring

Two copies of the database exist, and neither contains a readable file name or a file:

| Copy | Where | Made | Readable with |
|---|---|---|---|
| Before each deploy | `/var/lib/vault/backups/vault-<stamp>.db` (needs `sqlite3` on the server; skipped with a note if missing) | every deploy | nothing special |
| Nightly, encrypted | Storage Box `backups/<date>.db.enc` | every night at 03:00 server time | `VAULT_BACKUP_KEY` |

The database holds every file's wrapped key, so **without the database no file can be opened**. Restore a nightly copy:

```bash
# 1. fetch the file from the box (sftp ... get backups/<date>.db.enc /tmp/restore.db.enc)
# 2. decrypt it (the key is in /etc/vault/vault.env, or your password manager copy):
runuser -u vault -- env VAULT_BACKUP_KEY=<KEY> /opt/vault/vault restore-backup /tmp/restore.db.enc /tmp/vault.db
# 3. swap it in
systemctl stop vault
cp /var/lib/vault/vault.db /var/lib/vault/vault.db.before-restore
cp /tmp/vault.db /var/lib/vault/vault.db
rm -f /var/lib/vault/vault.db-wal /var/lib/vault/vault.db-shm
chown vault:vault /var/lib/vault/vault.db && chmod 600 /var/lib/vault/vault.db
systemctl start vault
rm -f /tmp/restore.db.enc /tmp/vault.db
```

A copy made before a deploy restores the same way from step 3 (no decryption).

Files deleted for good are queued for deletion on the box with retries; a snapshot keeps them for up to 7 days.

## The disk cache and the admin page

Opened files keep their locked pieces in `/var/lib/vault/cache` so opening them again is fast. The admin page's
**Cache on this server** card sets its size (100 GB to start; at most 80 % of the free disk, at least 1 GB), shows use
and hit rate, and has **Clear cache** (nothing is lost; pieces are fetched from the box again). Files over 1 GB and
downloads never use the cache. Thumbnails are not part of it. The cache is not backed up.

## When the Storage Box is getting full

The admin page shows box use and the Vault limit (`VAULT_MAX_TOTAL_GB`, 4500 for a 5 TB box). Before it gets close:

1. In Hetzner's console, **upgrade the box in place** to the next size (BX31 is 10 TB, BX41 is 20 TB). Files do not
   move; the SFTP address stays the same.
2. Edit `/etc/vault/vault.env`: `VAULT_BOX_KIND`, `VAULT_BOX_TOTAL_GB`, `VAULT_BOX_PRICE_MONTH` (so the cost figures
   stay right) and raise `VAULT_MAX_TOTAL_GB` to about 90 % of the new size.
3. `systemctl restart vault`.

## What the operator can and cannot see

The database holds usernames, how many files and folders each member has, encrypted sizes, dates, how folders nest (not
their names), each file's extension and kind, and the last 10 downloads of each file (when, device, IP address).
Passwords, keys, file names and contents are never sent here. There is no account recovery: nobody, including the
operator, can reset a member's password. See `docs/PROTOCOL.md`.

## Not done here, on purpose

Upgrading the server's OpenSSL for post-quantum HTTPS comes after version 1 and also benefits Commu. Cloudflare in
front is not used.
