import { execFileSync } from 'node:child_process'
import { rm } from 'node:fs/promises'

if (process.env.NODE_ENV === 'production') {
  execFileSync('npm', ['--prefix', 'backend', 'prune', '--omit=dev'], { stdio: 'inherit' })
  await rm(new URL('../frontend/node_modules/', import.meta.url), { recursive: true, force: true })
  await rm(new URL('../frontend/dist/', import.meta.url), { recursive: true, force: true })
}
