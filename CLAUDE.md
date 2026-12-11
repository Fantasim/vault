# Vault: project guide

Private end-to-end encrypted file vault for family and friends, at https://files.arysociety.com, on the same server
as Commu (`../commu`). Plan: `docs/PLAN.md`. Contract between server and browser: `docs/PROTOCOL.md`. Screens:
`docs/mockup/obsidian/` (boards and renders; behaviour and wording in `docs/mockup/SPEC.md`).

**Who uses it:** family and friends of Louis, some elderly. Text never smaller than 13 px (body 16 px), plain words
(see the "Words" table in the mockup foundations: "Add files", "Recently deleted", "Your space", never "quota",
"upload", "passphrase"), main actions keep their words, works on a phone.

## Rules that matter

- **The server must never learn a secret.** No endpoint accepts a password, a key, a file name or plaintext. Read
  `docs/PROTOCOL.md` before touching anything crypto, auth or API related, and change it first.
- Browser crypto is **WebCrypto only**. No crypto library. Never log keys, passwords, proofs, tokens, cookies.
- Go: stdlib `net/http`, errors wrapped with `fmt.Errorf("context: %w", err)`, no panics in handlers, config only
  through environment variables in `internal/config`, migrations `internal/store/migrations/NNNN_name.sql` embedded
  and never edited once released. Tests next to the code (`_test.go`).
- Frontend: React 19 + TypeScript + Vite, Tailwind, shadcn/ui on Base UI, TanStack Query/Router/Virtual, zustand.
  **Exact version pins, committed lockfile, pnpm with install scripts off** (supply-chain rule: `pnpm install
  --ignore-scripts`). Heavy viewers (PDF.js, CodeMirror, Video.js, HEIC, Mediabunny) are lazy-loaded.
- Only well-known, well-supported libraries; do not reinvent what one of them does.
- Icon-only buttons need an `aria-label`; every control is reachable by keyboard; focus ring always visible.
- Design: Obsidian, dark and light (follows the device), one gold accent. Brand book `docs/mockup/obsidian/DESIGN.md`,
  tokens `docs/mockup/obsidian/tokens.json` (data colours are for charts only). Do not invent colours.
- Do not deploy, and do not touch the production server or the Storage Box, without Louis asking. Ask him for any
  credential (Storage Box login, SSH key, secrets) instead of guessing.

## Layout

```
cmd/vault           main: serve | invite | version
internal/config     environment config
internal/store      SQLite access + migrations
internal/storage    Backend interface; dir and sftp implementations
internal/cache      disk LRU cache of locked chunks
internal/server     HTTP routes, middleware, auth, admin, jobs
web/                React app (Vite); web/dist is embedded in the binary (web/embed.go)
e2e/                Playwright tests
deploy/             systemd unit, nginx site, deploy script (not run without Louis)
docs/               PLAN.md, PROTOCOL.md, mockup/
```

## Commands

`make dev` (server on 127.0.0.1:8091), `make dev-web`, `make test`, `make e2e`, `make build`.
pnpm comes from corepack: `export PATH=$HOME/.local/bin:$PATH`.
