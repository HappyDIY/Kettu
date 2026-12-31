// Only a locally bound package uses these snapshots. The installed entry is always
// the first code on a cold start, so even a broken main bundle has an escape route.
import { createHash } from 'node:crypto'
import { access, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { app, type BrowserWindow, type RelaunchOptions } from 'electron'
import { appPageUrl } from './app-page'
import { isDebugRun, prepareRelaunch } from './debug-mode'
import { readJsonFile, writeFileAtomic } from './json-file'
import { liveContents } from './live-contents'
import {
  localRoot,
  rollbackRequested,
  runningSnapshot,
  SNAPSHOT,
  snapshotKey,
  snapshotPath,
} from './local-release-path'
import { createLogger } from './log'
import type { QuitFlow } from './quit'
import { rendererPage, rendererRoot } from './renderer'
import { appWindows } from './window'

const log = createLogger('local-release')
const POLL_MS = 3_000
const START_LIMIT_MS = 60_000
const STABLE_MS = 5_000

// An empty key is the bundled version. A trial is recorded before handing off to
// new code, and only committed once React has mounted without an error boundary.
interface History {
  good: string
  previous: string
  trial: string
  blocked: string
  running: string
}

async function readRecord(file: string): Promise<Record<string, unknown>> {
  const result = await readJsonFile(file)
  if (result.kind === 'missing') return {}
  if (result.kind !== 'ok') throw new Error(result.reason)
  const value = result.value
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid release metadata')
  return value as Record<string, unknown>
}

async function available(key: string): Promise<boolean> {
  if (!key) return true
  try {
    for (const path of ['main/app.js', 'preload/index.js', 'renderer/index.html', 'host']) {
      await access(snapshotPath(key, path))
    }
    return true
  } catch {
    return false
  }
}

function relaunch(key: string, recovery: boolean): RelaunchOptions {
  const options = prepareRelaunch(isDebugRun(), { pageRecovery: recovery })
  const args = options.args ?? []
  if (key) args.push('--' + SNAPSHOT + '=' + key)
  if (recovery) args.push('--safe-theme', '--kettu-paused')
  return { ...options, args }
}

async function idle(quit: QuitFlow): Promise<boolean> {
  const busy = await quit.confirmationBusySummary()
  return (
    !!busy &&
    !busy.probeIncomplete &&
    !busy.sessions &&
    !busy.terminals &&
    !busy.unsavedFiles &&
    quit.canReload
  )
}

async function mounted(window: BrowserWindow, key: string): Promise<boolean> {
  const page = liveContents(window)
  if (
    !page ||
    page.isCrashed() ||
    page.isLoadingMainFrame() ||
    rendererPage(page.getURL()) !== 'index'
  ) {
    return false
  }
  // A cancelled reload can leave the old, perfectly healthy document in place.
  const ready = await page.mainFrame
    .executeJavaScript(
      `document.querySelector('[data-kettu-region="app"]') && !document.querySelector('[data-error-boundary]') && (document.documentElement.dataset.kettuBuild || '')`,
    )
    .catch(() => false)
  return ready === key
}

async function stable(windows: BrowserWindow[], key: string): Promise<boolean> {
  const deadline = Date.now() + START_LIMIT_MS
  const expired = delay(START_LIMIT_MS, false, { ref: false })
  let since = 0
  while (Date.now() < deadline) {
    await delay(500)
    if (windows.some((w) => !liveContents(w))) return false
    const ready = await Promise.race([
      Promise.all(windows.map((w) => mounted(w, key))).then((states) => states.every(Boolean)),
      expired,
    ])
    if (ready) {
      since ||= Date.now()
      if (Date.now() - since >= STABLE_MS) return true
    } else {
      since = 0
    }
  }
  return false
}

export class LocalRelease {
  private readonly running = runningSnapshot()
  private readonly file: string
  private readonly latest: string
  private paused = app.commandLine.hasSwitch('kettu-paused')
  private history: History = {
    good: '',
    previous: '',
    trial: '',
    blocked: '',
    running: this.running,
  }
  renderer = rendererRoot

  constructor(private readonly root: string) {
    const profile = createHash('sha256').update(app.getPath('userData')).digest('hex')
    this.file = join(root, 'history-' + profile + '.json')
    this.latest = join(root, 'latest.json')
  }

  rollback(quit: QuitFlow): void {
    quit.restart(() => {
      const options = prepareRelaunch(false, { pageRecovery: true })
      return { ...options, args: [...(options.args ?? []), '--safe-mode'] }
    })
  }

  private async save(change: Partial<History>): Promise<void> {
    const history = { ...this.history, ...change }
    await writeFileAtomic(this.file, JSON.stringify(history), 0o600)
    this.history = history
  }

  /** After taking the single-instance lock, before starting hosts or opening windows. */
  async redirect(): Promise<boolean> {
    try {
      return await this.selectBuild()
    } catch (error) {
      log.error('Local release handoff failed, keeping the current build', error)
      this.paused = true
      return false
    }
  }

  private async selectBuild(): Promise<boolean> {
    const state = await readRecord(this.file)
    const good = snapshotKey(state.good)
    const previous = snapshotKey(state.previous)
    const trial = snapshotKey(state.trial)
    this.history = {
      good,
      previous,
      trial,
      blocked: snapshotKey(state.blocked),
      running: this.running,
    }
    if (this.running) return false

    const manual = rollbackRequested()
    const missing = !(await available(good))
    const failed = !!trial || missing
    this.paused ||= manual || failed
    let target = good
    if ((manual && !trial) || (trial === good && !!trial) || missing) {
      target = (await available(previous)) ? previous : ''
    }
    if (this.paused) {
      const latest = await readRecord(this.latest).catch(() => null)
      await this.save({
        good: target,
        previous: target === good ? previous : '',
        trial: '',
        blocked: (manual && snapshotKey(latest?.key)) || trial || good,
      })
      log.warn('Local release recovery: ' + (target || 'bundled'))
    }
    if (!target) return false

    // Main registers schemes before Electron is ready. Start a fresh process so it
    // can do this synchronously without reading mutable state before the lock.
    await this.save({ trial: target })
    const options = relaunch(target, this.paused)
    if (!this.paused) {
      const forwarded = process.argv
        .slice(1)
        .filter((arg) => !arg.startsWith('--' + SNAPSHOT + '='))
      options.args = ['--' + SNAPSHOT + '=' + target, ...forwarded]
    }
    await app.whenReady()
    app.relaunch(options)
    app.quit()
    return true
  }

  private async accept(key: string): Promise<void> {
    const { good, previous, blocked } = this.history
    await this.save({
      good: key,
      previous: good === key ? previous : good,
      trial: '',
      blocked: good === key ? blocked : '',
    })
    log.info('Running local release ' + key)
  }

  async follow(
    window: BrowserWindow,
    quit: QuitFlow,
    reload: (window: BrowserWindow) => boolean,
  ): Promise<void> {
    const healthy = await stable([window], this.running)
    if (quit.quitting) return
    if (!healthy) {
      if (this.running && liveContents(window) && (await idle(quit))) this.rollback(quit)
      return
    }
    if (this.running && this.history.trial === this.running) await this.accept(this.running)
    if (this.paused) return

    const host = await readFile(join(this.root, this.running, 'host'), 'utf8')
    while (!quit.quitting) {
      await delay(POLL_MS, undefined, { ref: false })
      const key = snapshotKey((await readRecord(this.latest)).key)
      if (
        !key ||
        key === this.history.good ||
        key === this.history.blocked ||
        !(await available(key))
      ) {
        continue
      }
      const sameHost = host && host === (await readFile(snapshotPath(key, 'host'), 'utf8'))
      if (!(await idle(quit))) continue
      const windows = appWindows().filter(
        (w) => rendererPage(liveContents(w)?.getURL()) === 'index',
      )
      if (!windows.length) continue
      await this.save({ trial: key })
      if (snapshotKey((await readRecord(this.latest)).key) !== key || !(await idle(quit))) {
        await this.save({ trial: '' })
        continue
      }
      if (
        !sameHost ||
        !windows.every(
          (w) => liveContents(w)?.getURL().split(/[?#]/)[0] === appPageUrl('index.html'),
        )
      ) {
        if (quit.restart(() => relaunch(key, false))) return
        await this.save({ trial: '' })
        continue
      }

      const before = this.renderer
      this.renderer = snapshotPath(key, 'renderer')
      const loaded = windows.every(reload) && (await stable(windows, key))
      if (quit.quitting) return
      if (loaded) {
        await this.accept(key)
      } else {
        this.renderer = before
        for (const w of windows) reload(w)
        await this.save({ trial: '', blocked: key })
        log.warn('Restored the previous renderer after ' + key + ' failed to start')
      }
    }
  }
}

export const localRelease =
  localRoot && !app.commandLine.hasSwitch('bundled') ? new LocalRelease(localRoot) : null
