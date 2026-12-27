// @ts-check
// Resolve the manifest and run pnpm in the worktree, even when this file lives
// in the main checkout.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const [major, minor] = process.versions.node.split('.').map(Number)
if (major < 22 || (major === 22 && minor < 13)) {
  throw new Error(`Kettu needs Node.js 22.13 or later. Found ${process.version}.`)
}

const dev = process.argv[2] === 'dev'
if (!dev && process.env.CODEX_WORKTREE_PATH) process.chdir(process.env.CODEX_WORKTREE_PATH)
const root = process.cwd()
const { name, packageManager } = JSON.parse(readFileSync('package.json', 'utf8'))
if (
  name !== 'kettu' ||
  typeof packageManager !== 'string' ||
  !/^pnpm@\d+\.\d+\.\d+$/.test(packageManager)
) {
  throw new Error('Run this command at the root of a Kettu checkout with a pinned pnpm version.')
}

// On Windows npm and pnpm can be .cmd shims. Only pass fixed arguments and the
// validated package manager pin to the shell, never a checkout path.
const shell = process.platform === 'win32'
const installed = spawnSync('pnpm', ['--version'], { shell, encoding: 'utf8' })
const useLocal = installed.status === 0 && `pnpm@${installed.stdout.trim()}` === packageManager
const command = useLocal ? 'pnpm' : 'npm'
const args = useLocal
  ? []
  : ['exec', '--yes', '--prefer-offline', '--package', packageManager, '--', 'pnpm']

if (dev) {
  // Electron takes a single-instance lock on the data folder. Keep sessions
  // outside the disposable checkout and give each worktree its own lock.
  const id = createHash('sha256').update(root).digest('hex').slice(0, 16)
  process.env.KETTU_USER_DATA ||= join(homedir(), '.kettu-dev', 'worktrees', id)
  args.push('dev')
} else {
  // Share pnpm's store and Electron's download cache, but keep workspace links,
  // native builds and Vite's writable caches local to this checkout.
  args.push('install', '--frozen-lockfile', '--prefer-offline', '--prod=false')
}

console.log(`Running ${packageManager} ${dev ? 'dev' : 'install'} in ${root}`)
const result = spawnSync(command, args, { shell, stdio: 'inherit' })
if (result.error) throw result.error
process.exitCode = result.status ?? 1
