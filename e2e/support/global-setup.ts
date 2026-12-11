import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { sweepRun } from './server'

/**
 * Checks the binary exists, and gives the run a folder where every `vault serve` it starts is listed (support/server.ts).
 * The function returned is the run's teardown: Playwright calls it at the end of the run, after failures and after
 * Ctrl-C too, and it kills whatever server of this run is still alive and removes every temp folder they used.
 */
export default function globalSetup() {
  const bin = resolve(import.meta.dirname, '../../vault')
  if (!process.env.E2E_BIN && !existsSync(bin)) throw new Error(`Missing ${bin}. Run \`make build\` in the repo root first.`)
  const dir = mkdtempSync(join(tmpdir(), 'vault-e2e-run-'))
  process.env.E2E_RUN_DIR = dir // the workers start after this and inherit it
  return () => {
    const alive = sweepRun(dir)
    if (alive > 0) console.warn(`e2e: stopped ${alive} vault server(s) a spec left running`)
  }
}
