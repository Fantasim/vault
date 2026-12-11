import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

export default function globalSetup() {
  const bin = resolve(import.meta.dirname, '../../vault')
  if (!existsSync(bin)) throw new Error(`Missing ${bin}. Run \`make build\` in the repo root first.`)
}
