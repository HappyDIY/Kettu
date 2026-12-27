import { app, type WebContents } from 'electron'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { access, readFile } from 'node:fs/promises'
import path from 'node:path'
import { release } from 'node:os'
import { createInterface } from 'node:readline'
import type { SpeechStatus, SpeechCommand } from '@shared/tts'
import { prepareModel, total } from './model'
import { writeFileAtomic } from '../json-file'
import { cut } from './phrases'

const supported =
  process.platform === 'darwin' && process.arch === 'arm64' && Number.parseInt(release()) >= 23
const status: SpeechStatus = {
  phase: supported ? 'off' : 'unsupported',
  enabled: false,
  voice: 'serena',
  voices: [],
  volume: 100,
  bytes: 0,
  total,
}
const listeners = new Set<WebContents>()
let child: ChildProcessWithoutNullStreams | undefined
let preparation: AbortController | undefined
let installed: Awaited<ReturnType<typeof prepareModel>> = null
let serial = 0
let idle: NodeJS.Timeout | undefined
let delay: NodeJS.Timeout | undefined
let watchdog: NodeJS.Timeout | undefined
let init: Promise<void> | undefined
let saveTimer: NodeJS.Timeout | undefined
let job:
  | {
      key: string
      owner: WebContents
      text: string
      end: boolean
      sent: boolean
      busy: boolean
      first: boolean
      ahead: number
      begun: boolean
    }
  | undefined

function publish(phase = status.phase, error?: SpeechStatus['error']) {
  status.phase = phase
  if (error) status.error = error
  else delete status.error
  for (const page of listeners) if (!page.isDestroyed()) page.send('tts:changed', status)
}
function send(op: string, fields: Record<string, unknown> = {}) {
  child?.stdin.write(JSON.stringify({ op, id: serial, ...fields }) + '\n')
}
function reset() {
  serial++
  job = undefined
  clearTimeout(delay)
  clearTimeout(idle)
}
function releaseEngine() {
  reset()
  clearTimeout(watchdog)
  preparation?.abort()
  preparation = undefined
  const old = child
  child = undefined
  old?.kill()
}
function fail(error: SpeechStatus['error']) {
  releaseEngine()
  publish('error', error)
}
function ready() {
  publish('ready')
  clearTimeout(idle)
  idle = setTimeout(() => {
    releaseEngine()
    publish('idle')
  }, 600000)
}
function stop() {
  if (!job) return
  reset()
  if (child && status.phase !== 'loading') {
    send('stop')
    ready()
  }
}
function pump(timeout = false) {
  const current = job
  if (
    !current ||
    !child ||
    current.busy ||
    current.sent ||
    status.phase === 'paused' ||
    status.phase === 'loading'
  )
    return
  clearTimeout(delay)
  if (!current.begun) {
    current.begun = true
    send('begin', { volume: status.volume / 100 })
    publish('speaking')
  }
  while (current.text) {
    const n = cut(current.text, current.first, current.ahead, current.end, timeout)
    if (!n) {
      if (!timeout) delay = setTimeout(() => pump(true), current.first ? 350 : 150)
      return
    }
    const text = current.text.slice(0, n).trim()
    current.text = current.text.slice(n)
    if (!/[\p{L}\p{N}]/u.test(text)) continue
    current.first = false
    current.busy = true
    send('phrase', { text, voice: status.voice })
    return
  }
  if (current.end) {
    current.sent = true
    send('end')
  }
}
function launch(exe: string, model: string) {
  const proc = spawn(exe, [model], { stdio: 'pipe' })
  child = proc
  proc.stderr.resume()
  const crashed = () => {
    if (child === proc) fail(status.phase === 'loading' ? 'engine' : 'playback')
  }
  proc.once('error', crashed)
  proc.once('exit', crashed)
  proc.stdin.on('error', crashed)
  watchdog = setTimeout(crashed, 180000)
  createInterface({ input: proc.stdout }).on('line', (line) => {
    if (child !== proc) return
    try {
      const { event, id, ahead } = JSON.parse(line)
      if (event === 'ready') {
        clearTimeout(watchdog)
        if (!job) ready()
        else {
          publish('ready')
          pump()
        }
        return
      }
      if (!job || id !== serial) return
      if (event === 'error') return fail('playback')
      if (event === 'done') {
        reset()
        ready()
        return
      }
      job.ahead = ahead
      if (event === 'next') job.busy = false
      if (event === 'next' || (event === 'buffer' && ahead <= 1.6)) pump()
    } catch {
      fail('engine')
    }
  })
}
async function prepare(download = false) {
  if (!status.enabled || preparation || child) return
  const controller = new AbortController()
  preparation = controller
  const signal = controller.signal
  const exe = path.join(
    app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), 'out'),
    'helpers',
    'kettu-tts',
  )
  let failure: SpeechStatus['error'] = 'helper'
  try {
    if (download) status.bytes = 0
    publish(download ? 'downloading' : 'preparing')
    await access(exe)
    await access(path.join(path.dirname(exe), 'mlx.metallib'))
    failure = 'model'
    let last = 0
    const model =
      installed ??
      (await prepareModel(download, signal, (bytes, total) => {
        if (signal.aborted) return
        status.bytes = bytes
        status.total = total
        if (Date.now() - last >= 200) {
          last = Date.now()
          publish()
        }
      }))
    if (signal.aborted) return
    if (!model) {
      reset()
      publish('missing')
      return
    }
    installed = model
    status.voices = model.voices
    if (!status.voices.includes(status.voice)) status.voice = 'serena'
    failure = 'engine'
    publish('loading')
    launch(exe, model.root)
  } catch {
    if (!signal.aborted) fail(failure)
  } finally {
    if (preparation === controller) preparation = undefined
  }
}

function prefs() {
  return path.join(app.getPath('userData'), 'tts', 'settings.json')
}
function save() {
  clearTimeout(saveTimer)
  const { enabled, voice, volume } = status
  void writeFileAtomic(prefs(), JSON.stringify({ enabled, voice, volume })).catch(() =>
    fail('model'),
  )
}
async function initialize() {
  app.once('before-quit', releaseEngine)
  try {
    const value = JSON.parse(await readFile(prefs(), 'utf8'))
    if (typeof value.voice === 'string' && /^[a-z_]{1,30}$/.test(value.voice))
      status.voice = value.voice
    if (Number.isInteger(value.volume) && value.volume >= 0 && value.volume <= 100)
      status.volume = value.volume
    if (value.enabled === true) {
      status.enabled = true
      void prepare()
    }
  } catch {
    /* First launch has no local preferences. */
  }
}
function append(page: WebContents, key: string, text: string, end: boolean) {
  if (!status.enabled || ['missing', 'downloading', 'error'].includes(status.phase)) return
  if (listeners.size > 1 && !page.isFocused() && (job?.owner !== page || job?.key !== key)) return
  if (job && (job.key !== key || job.owner !== page)) stop()
  if (!job) {
    if (!text.trim() && end) return
    clearTimeout(idle)
    serial++
    job = {
      key,
      owner: page,
      text: '',
      end: false,
      sent: false,
      busy: false,
      first: true,
      ahead: 0,
      begun: false,
    }
    void prepare()
  }
  if (job.end) return
  if (job.text.length + text.length > 512000) {
    stop()
    return
  }
  job.text += text
  job.end = end
  pump()
}

export async function speechCommand(page: WebContents, input: unknown): Promise<SpeechStatus> {
  if (!supported) return status
  if (!input || typeof input !== 'object') throw new Error('Invalid speech command')
  const cmd = input as SpeechCommand
  if (!listeners.has(page)) {
    listeners.add(page)
    page.on('render-process-gone', () => {
      if (job?.owner === page) stop()
    })
    page.on('did-navigate', () => {
      if (job?.owner === page) stop()
    })
    page.once('destroyed', () => {
      listeners.delete(page)
      if (job?.owner === page) stop()
    })
  }
  await (init ??= initialize())
  if (page.isDestroyed()) return status
  switch (cmd.op) {
    case 'status':
      break
    case 'enable':
      if (typeof cmd.enabled !== 'boolean') throw new Error('Invalid switch')
      status.enabled = cmd.enabled
      if (cmd.enabled) void prepare()
      else {
        releaseEngine()
        publish('off')
      }
      save()
      break
    case 'voice':
      if (!status.voices.includes(cmd.voice)) throw new Error('Invalid voice')
      status.voice = cmd.voice
      save()
      publish(status.phase, status.error)
      break
    case 'volume':
      if (!Number.isInteger(cmd.volume) || cmd.volume < 0 || cmd.volume > 100)
        throw new Error('Invalid volume')
      status.volume = cmd.volume
      send('volume', { volume: cmd.volume / 100 })
      clearTimeout(saveTimer)
      saveTimer = setTimeout(save, 150)
      publish(status.phase, status.error)
      break
    case 'prepare':
      if (status.phase === 'idle') void prepare()
      break
    case 'retry':
      if (status.phase === 'error') {
        installed = null
        void prepare()
      }
      break
    case 'download':
      if (status.phase === 'missing') void prepare(true)
      break
    case 'cancel':
      if (status.phase === 'downloading') {
        releaseEngine()
        publish('missing')
      }
      break
    case 'preview':
      stop()
      append(page, 'preview', '你好，我会用这个声音为你朗读最终回答。', true)
      break
    case 'append':
      if (
        typeof cmd.key !== 'string' ||
        !cmd.key ||
        cmd.key.length > 512 ||
        typeof cmd.text !== 'string' ||
        cmd.text.length > 16384 ||
        typeof cmd.end !== 'boolean'
      )
        throw new Error('Invalid speech segment')
      append(page, cmd.key, cmd.text, cmd.end)
      break
    case 'pause':
      if (status.phase === 'speaking') {
        send('pause')
        publish('paused')
      }
      break
    case 'resume':
      if (status.phase === 'paused') {
        send('resume')
        publish('speaking')
        pump()
      }
      break
    case 'stop':
      if (job?.owner === page || page.isFocused()) stop()
      break
    default:
      throw new Error('Unknown speech command')
  }
  return status
}
