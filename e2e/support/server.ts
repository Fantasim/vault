import { spawn, execFileSync, type ChildProcess } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

// E2E_BIN lets a run use its own copy of the binary (so a rebuild in another terminal cannot change it mid-run)
export const BIN = process.env.E2E_BIN ?? resolve(import.meta.dirname, '../../vault')

export interface Server {
  url: string // http://127.0.0.1:PORT
  host: string
  dataDir: string
  filesDir: string
  /** The one-time code for the first account, made with `vault invite` like on a real server */
  setupCode: string
  stop(): Promise<void>
  /** Restart on the same data (proves state survives a restart) */
  restart(): Promise<void>
  /** Stop the server and keep its data (start it again with start()) */
  halt(): Promise<void>
  start(): Promise<void>
  /** Run a `vault` command (backup, restore-backup...) with this server's settings; returns what it printed */
  run(args: string[], extraEnv?: Record<string, string>): string
  log(): string
}

function freePort(): Promise<number> {
  return new Promise((res, rej) => {
    const s = createServer()
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port
      s.close(() => res(port))
    })
    s.on('error', rej)
  })
}

export async function startServer(extraEnv: Record<string, string> = {}): Promise<Server> {
  const port = await freePort()
  const root = mkdtempSync(join(tmpdir(), 'vault-e2e-'))
  const dataDir = join(root, 'data')
  const filesDir = join(root, 'files')
  const host = `127.0.0.1:${port}`
  const env = {
    ...process.env,
    VAULT_ADDR: host,
    VAULT_PUBLIC_HOST: host,
    VAULT_DATA_DIR: dataDir,
    VAULT_DEV_MODE: 'true',
    VAULT_CACHE_LOCAL: 'true', // the e2e server stores files in a local folder; keep the cache on so its behaviour is tested
    VAULT_STORAGE: `dir:${filesDir}`,
    VAULT_SECRET: 'e2e-secret-e2e-secret-e2e-secret-0000',
    VAULT_BACKUP_KEY: '00'.repeat(32),
    ...extraEnv,
  }
  // `vault invite` like on a real server, against the same data directory
  const out = execFileSync(BIN, ['invite'], { env, encoding: 'utf8' })
  const setupCode = /Invite code: (\S+)/.exec(out)?.[1]
  if (!setupCode) throw new Error(`could not read the setup code from: ${out}`)

  let child: ChildProcess | undefined
  let logs = ''
  const launch = async () => {
    child = spawn(BIN, ['serve'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    child.stdout?.on('data', (d) => (logs += d))
    child.stderr?.on('data', (d) => (logs += d))
    const deadline = Date.now() + 20_000
    for (;;) {
      try {
        const r = await fetch(`http://${host}/healthz`)
        if (r.ok) return
      } catch {
        /* not up yet */
      }
      if (child.exitCode !== null) throw new Error(`vault exited early:\n${logs}`)
      if (Date.now() > deadline) throw new Error(`vault did not start in time:\n${logs}`)
      await new Promise((r) => setTimeout(r, 100))
    }
  }
  const halt = async () => {
    const c = child
    if (!c || c.exitCode !== null) return
    c.kill('SIGTERM')
    await new Promise<void>((r) => {
      const t = setTimeout(() => {
        c.kill('SIGKILL')
        r()
      }, 5000)
      c.once('exit', () => {
        clearTimeout(t)
        r()
      })
    })
  }
  await launch()
  return {
    url: `http://${host}`,
    host,
    dataDir,
    filesDir,
    setupCode,
    log: () => logs,
    restart: async () => {
      await halt()
      await launch()
    },
    halt,
    start: launch,
    run: (args, extraEnv = {}) => execFileSync(BIN, args, { env: { ...env, ...extraEnv }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }),
    stop: async () => {
      await halt()
      rmSync(root, { recursive: true, force: true })
    },
  }
}
