// The regular distribution has no link to a checkout. A local shell and its watcher
// agree on a directory when built, never through a switch on the installed app.
import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const root = resolve('dist', 'local-release')
const binding = join(root, 'shell.json')
const [command, target = 'package'] = process.argv.slice(2)
const pnpm = process.env.npm_execpath
if (!pnpm) throw new Error('Run this command through pnpm.')

async function compatibility() {
  const hash = createHash('sha256').update(process.platform).update(process.arch)
  for (const file of [
    'package.json',
    'pnpm-lock.yaml',
    'src/main/boot.ts',
    'src/main/local-release-path.ts',
    'electron-builder.yml',
  ]) {
    hash.update(await readFile(file))
  }
  return hash.digest('hex')
}

async function publish(file, value) {
  const temporary = file + '.' + randomUUID()
  await writeFile(temporary, JSON.stringify(value) + '\n')
  await rename(temporary, file)
}

function run(id, ...args) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(process.execPath, [pnpm, ...args], {
      stdio: 'inherit',
      env: {
        ...process.env,
        NODE_OPTIONS: process.env.NODE_OPTIONS || '--max-old-space-size=8192',
        KETTU_LOCAL_RELEASE_ID: id,
      },
    })
    child.once('error', reject)
    child.once('exit', (code) => {
      if (code === 0) resolveRun()
      else reject(new Error('Build failed: pnpm ' + args.join(' ')))
    })
  })
}

// Include filenames as well as contents: main has separately emitted hosts and workers.
async function digest(dir, folders) {
  const hash = createHash('sha256')
  for (const folder of folders) {
    const base = join(dir, folder)
    const files = await readdir(base, { recursive: true, withFileTypes: true })
    for (const path of files
      .filter((f) => f.isFile())
      .map((f) => join(f.parentPath, f.name))
      .sort()) {
      hash.update(path.slice(dir.length)).update('\0')
      hash.update(
        createHash('sha256')
          .update(await readFile(path))
          .digest(),
      )
    }
  }
  return hash.digest('hex')
}

async function fingerprint(dir) {
  const host = await digest(dir, ['main', 'preload', 'viewers'])
  const key = createHash('sha256')
    .update(host)
    .update(await digest(dir, ['renderer', 'web']))
    .digest('hex')
  return { host, key }
}

// A host can still be using an older snapshot after several renderer-only reloads.
// Leave every profile's active, previous and pending builds, plus the newest two.
async function prune(folder, key) {
  const files = await readdir(folder, { withFileTypes: true })
  const keep = new Set([key])
  const builds = []
  for (const file of files) {
    const path = join(folder, file.name)
    if (/^history-[a-f0-9]{64}\.json$/.test(file.name)) {
      const history = JSON.parse(await readFile(path, 'utf8'))
      for (const value of Object.values(history)) keep.add(value)
    } else if (file.isDirectory() && /^[a-f0-9]{64}$/.test(file.name)) {
      builds.push({ name: file.name, time: (await stat(path)).mtimeMs })
    }
  }
  for (const build of builds.sort((a, b) => b.time - a.time).slice(2)) {
    if (!keep.has(build.name)) await rm(join(folder, build.name), { recursive: true, force: true })
  }
}

async function build(shell, changed) {
  const { id, abi } = shell
  if (abi !== (await compatibility())) throw new Error('Rebuild the shell with pnpm release:local.')
  const folder = join(root, id)
  const stage = await mkdtemp(join(folder, 'building-'))
  try {
    await run(id, 'exec', 'electron-vite', 'build', '--outDir', stage)
    for (const name of ['viewers', 'web']) {
      if (changed()) return
      await run(
        id,
        'exec',
        'vite',
        'build',
        '-c',
        'vite.' + name + '.config.mts',
        '--outDir',
        join(stage, name),
      )
    }
    const { host, key } = await fingerprint(stage)
    if (changed() || abi !== (await compatibility())) return
    const latest = join(folder, 'latest.json')
    if (key === shell.key && !(await stat(latest).catch(() => null))) {
      console.log('The installed build is current.')
      return
    }
    const snapshot = join(folder, key)
    const entry = join(stage, 'renderer', 'index.html')
    const html = await readFile(entry, 'utf8')
    if (!/<html\b/i.test(html)) throw new Error('Missing renderer document')
    await writeFile(entry, html.replace(/<html\b/i, '<html data-kettu-build="' + key + '"'))
    await writeFile(join(stage, 'host'), host)
    try {
      await rename(stage, snapshot)
    } catch (error) {
      if (
        !['ENOTEMPTY', 'EEXIST', 'EPERM'].includes(error.code) ||
        (await readFile(join(snapshot, 'host'), 'utf8')) !== host
      )
        throw error
    }
    await publish(latest, { key })
    console.log('Published local release ' + key.slice(0, 12))
    await prune(folder, key).catch((error) => console.warn('Skipped snapshot cleanup', error))
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}

async function watch() {
  const shell = JSON.parse(
    await readFile(binding, 'utf8').catch(() => {
      throw new Error('Build a local shell first with pnpm release:local.')
    }),
  )
  if (!/^[a-f0-9]{32}$/.test(shell.id)) throw new Error('Invalid local shell ID')
  // The NodeNext tools project and the bundled agent host use different module formats.
  const watcher = new URL('../src/agent-host/watch-until-gone.ts', import.meta.url)
  const { watchUntilGone } = await import(watcher.href)
  let running = false
  let dirty = false
  let timer
  function schedule() {
    dirty = true
    clearTimeout(timer)
    timer = setTimeout(async () => {
      if (running) return
      running = true
      dirty = false
      try {
        await build(shell, () => dirty)
      } catch (error) {
        console.error(error)
      } finally {
        running = false
        if (dirty) schedule()
      }
    }, 1000)
  }
  for (const folder of ['src', 'tools/build']) {
    watchUntilGone(folder, { recursive: true }, (_, file) => {
      if (!file || !/(?:\.test\.tsx?$|(?:^|[\\/])cn-tables\.ts$)/.test(file)) schedule()
    })
  }
  watchUntilGone('.', {}, (_, file) => {
    if (
      file &&
      /^(?:package\.json|pnpm-lock\.yaml|(?:electron\.vite|vite\.(?:web|viewers))\.config\.m?ts)$/.test(
        file,
      )
    )
      schedule()
  })
  schedule()
}

if (command === 'package') {
  if (!['package', 'dist:mac', 'dist:win', 'dist:linux'].includes(target))
    throw new Error('Unknown package target')
  const id = randomUUID().replaceAll('-', '')
  const abi = await compatibility()
  const options = ['--publish', 'never']
  if (
    process.platform === 'darwin' &&
    spawnSync('/usr/bin/xcrun', ['--find', 'actool'], { stdio: 'ignore' }).status !== 0
  ) {
    console.log('Using build/icon.png for this local package because actool is unavailable.')
    options.push('--config.mac.icon=build/icon.png')
  }
  await run(id, target, ...options)
  await mkdir(join(root, id), { recursive: true })
  const { host, key } = await fingerprint(resolve('out'))
  await writeFile(join(root, id, 'host'), host)
  await publish(binding, { id, abi, key })
  console.log('Local shell ready. Run it and start pnpm release:watch in this checkout.')
} else if (command === 'watch') {
  await watch()
}
