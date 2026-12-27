import { randomId } from '@shared/random-id'
import { create } from 'zustand'
import type { SpeechStatus, SpeechCommand } from '@shared/tts'
import type { ThreadState, PatchBatch } from '@shared/thread'
import { SpeechText } from './speech-text'
import { useViewStore } from './view'

export const useSpeech = create<{ status: SpeechStatus | null }>(() => ({ status: null }))
let active = ''
let latest = ''
let epoch: string | undefined
let current:
  | { id: string; key: string; offset: number; prefix: string; parser: SpeechText; ended: boolean }
  | undefined
let stopped = false
let started = false
let preview = false

function update(status: SpeechStatus) {
  if (
    (status.phase === 'ready' && useSpeech.getState().status?.phase === 'speaking') ||
    status.phase === 'off' ||
    status.phase === 'error'
  )
    preview = false
  if (!status.enabled || status.phase === 'error') {
    current = undefined
    latest = ''
  }
  useSpeech.setState({ status })
}
function send(cmd: SpeechCommand) {
  void window.kettu.tts?.command(cmd).catch(() => {
    const status = useSpeech.getState().status
    if (status) update({ ...status, phase: 'error', error: 'engine' })
  })
}
export function controlSpeech(cmd: SpeechCommand) {
  if (cmd.op === 'stop' || cmd.op === 'preview' || cmd.op === 'enable') {
    current = undefined
    latest = ''
    preview = cmd.op === 'preview'
    stopped = cmd.op !== 'enable'
  }
  send(cmd)
}
function reset() {
  if (current || preview) send({ op: 'stop' })
  preview = false
  current = undefined
  latest = ''
  epoch = undefined
  stopped = false
}
export function followSpeech() {
  if (started || !window.kettu.tts) return
  started = true
  const follow = () => {
    const { main } = useViewStore.getState()
    const next = main.kind === 'session' ? main.sessionId : ''
    if (next !== active) {
      reset()
      active = next
    }
  }
  follow()
  useViewStore.subscribe(follow)
  window.kettu.tts.subscribe(update)
  void window.kettu.tts
    .command({ op: 'status' })
    .then(update)
    .catch(() =>
      update({
        enabled: false,
        voice: 'serena',
        volume: 100,
        voices: [],
        phase: 'error',
        error: 'helper',
        bytes: 0,
        total: 0,
      }),
    )
}
export function cancelSpeech(sessionId: string) {
  if (sessionId === active && (latest || current || preview)) controlSpeech({ op: 'stop' })
}

export function speechSending(sessionId: string) {
  if (active !== sessionId || !useSpeech.getState().status?.enabled) return
  reset()
  send({ op: 'prepare' })
}
function read(state: ThreadState, id: string, end: boolean) {
  const entry = state.byId[id]
  if (
    !entry ||
    entry.kind !== 'agent' ||
    entry.phase === 'commentary' ||
    entry.proactive ||
    stopped
  )
    return
  if (!current || current.id !== id) {
    current = {
      id,
      key: randomId(),
      parser: new SpeechText(),
      offset: 0,
      prefix: '',
      ended: false,
    }
  }
  if (current.ended) return
  if (entry.markdown.length < current.offset) {
    controlSpeech({ op: 'stop' })
    return
  }
  const text = current.parser.read(entry.markdown.slice(current.offset), end)
  current.prefix = entry.markdown
  current.offset = entry.markdown.length
  current.ended = end
  if (!text && !end) return
  for (let i = 0; i < Math.max(1, text.length); i += 8192) {
    send({
      op: 'append',
      key: current.key,
      text: text.slice(i, i + 8192),
      end: end && i + 8192 >= text.length,
    })
  }
}

// Only accepted live patches reach this hook. Snapshots, replay and history paging stay silent.
export function speechBatch(batch: PatchBatch, state: ThreadState, live: boolean) {
  const status = useSpeech.getState().status
  if (
    !status?.enabled ||
    active !== batch.sessionId ||
    state.session.origin === 'subagent' ||
    state.session.subagent
  )
    return
  if (
    !live ||
    state.session.error ||
    batch.patches.some((p) => p.op === 'thread.reset' || p.op === 'thread.truncate')
  ) {
    reset()
    return
  }
  if (epoch && batch.epoch && epoch !== batch.epoch) reset()
  epoch = batch.epoch
  for (const p of batch.patches) {
    if (p.op === 'entry.add') {
      const entry = p.entry
      if (entry.kind === 'user') {
        speechSending(active)
        epoch = batch.epoch
        continue
      }
      if (entry.kind === 'turn_end') {
        if (entry.stopReason !== 'end_turn') {
          reset()
          continue
        }
        if (current || latest) read(state, current?.id ?? latest, true)
        latest = ''
        continue
      }
      if (entry.kind === 'agent' && !entry.proactive) latest = entry.id
    }
    const id =
      p.op === 'entry.add'
        ? p.entry.id
        : p.op === 'entry.update' || p.op === 'entry.appendText'
          ? p.id
          : null
    if (!id || id !== latest) continue
    if (
      current?.id === id &&
      p.op === 'entry.update' &&
      'markdown' in p.changes &&
      typeof p.changes.markdown === 'string' &&
      p.changes.markdown.slice(0, current.offset) !== current.prefix
    ) {
      controlSpeech({ op: 'stop' })
      continue
    }
    const entry = state.byId[id]
    if (entry?.kind === 'agent' && entry.phase === 'final_answer') read(state, id, !entry.streaming)
  }
}
