import { spawn, execFileSync, type ChildProcess } from 'node:child_process'
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

// E2E_BIN lets a run use its own copy of the binary (so a rebuild in another terminal cannot change it mid-run)
export const BIN = process.env.E2E_BIN ?? resolve(import.meta.dirname, '../../vault')

// Every `vault serve` this run starts is (1) stopped by its spec's afterAll, (2) killed with its folder removed when the
// worker process exits by any path (exit handler below), and (3) listed in the run's registry, which the teardown
// returned by global-setup.ts sweeps at the end of the run, also after a failure, a timeout or Ctrl-C, and also when a
// worker was killed outright (an exit handler cannot run then).

const liveChildren = new Set<ChildProcess>()
const liveRoots = new Set<string>()

process.on('exit', () => {
  for (const c of liveChildren) if (c.exitCode === null && c.signalCode === null) c.kill('SIGKILL')
  for (const r of liveRoots) rmSync(r, { recursive: true, force: true })
})

/** One line per server started: its process id, its temp folder and data folder (to recognise it at the sweep). */
interface Registered {
  pid: number
  root: string
  dataDir: string
}

function register(entry: Registered): void {
  const dir = process.env.E2E_RUN_DIR
  if (dir) appendFileSync(join(dir, 'servers.jsonl'), JSON.stringify(entry) + '\n')
}

/**
 * A temporary folder of this run (files handed to the file picker): removed when the worker exits and by the sweep at
 * the end of the run, never before (the browser may still be reading from it).
 */
export function runTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  liveRoots.add(dir)
  register({ pid: 0, root: dir, dataDir: '' })
  return dir
}

/** Is `pid` still the `vault serve` we started on `dataDir` (and not some later process that reused the number)? */
function isOurs(e: Registered): boolean {
  if (e.pid <= 0) return false // a plain folder, no process
  try {
    const cmd = readFileSync(`/proc/${e.pid}/cmdline`, 'utf8').split('\0')
    const env = readFileSync(`/proc/${e.pid}/environ`, 'utf8').split('\0')
    return cmd[0] === BIN && cmd[1] === 'serve' && env.includes(`VAULT_DATA_DIR=${e.dataDir}`)
  } catch {
    return false // gone (or not ours to read)
  }
}

/** End of the run: kill every server of this run still alive and remove every temp folder it made. Returns how many were alive. */
export function sweepRun(dir: string): number {
  const list = join(dir, 'servers.jsonl')
  let alive = 0
  if (existsSync(list)) {
    for (const line of readFileSync(list, 'utf8').split('\n')) {
      if (!line.trim()) continue
      const e = JSON.parse(line) as Registered
      if (isOurs(e)) {
        alive++
        try {
          process.kill(e.pid, 'SIGKILL')
        } catch {
          /* ended meanwhile */
        }
      }
      rmSync(e.root, { recursive: true, force: true })
    }
  }
  rmSync(dir, { recursive: true, force: true })
  return alive
}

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
  liveRoots.add(root)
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
  let out = ''
  try {
    out = execFileSync(BIN, ['invite'], { env, encoding: 'utf8' })
  } catch (e) {
    rmSync(root, { recursive: true, force: true })
    liveRoots.delete(root)
    throw e
  }
  const setupCode = /Invite code: (\S+)/.exec(out)?.[1]
  if (!setupCode) {
    rmSync(root, { recursive: true, force: true })
    liveRoots.delete(root)
    throw new Error(`could not read the setup code from: ${out}`)
  }

  let child: ChildProcess | undefined
  let logs = ''
  const launch = async () => {
    const c = spawn(BIN, ['serve'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    child = c
    liveChildren.add(c)
    c.once('exit', () => liveChildren.delete(c))
    if (c.pid) register({ pid: c.pid, root, dataDir: env.VAULT_DATA_DIR })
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
  const remove = () => {
    rmSync(root, { recursive: true, force: true })
    liveRoots.delete(root)
  }
  try {
    await launch()
  } catch (e) {
    await halt() // it may be running but not answering: never leave it behind
    remove()
    throw e
  }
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
      remove()
    },
  }
}
