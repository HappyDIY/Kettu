import type { CommandOrigin, CommandRun } from './thread'

/** Text supplied alongside the first prompt, kept separate from the user's own content. */
export const CONTEXT_SOURCES = [
  'base',
  'developer',
  'project',
  'environment',
  'permissions',
  'skills',
  'context',
] as const

export interface InjectedContext {
  source: (typeof CONTEXT_SOURCES)[number]
  text: string
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export function isInjectedContext(value: unknown): value is InjectedContext {
  return (
    isRecord(value) &&
    CONTEXT_SOURCES.some((source) => value.source === source) &&
    typeof value.text === 'string'
  )
}

function isCommandOrigin(value: unknown): value is CommandOrigin {
  if (!isRecord(value)) return false
  if (value.kind === 'user') return true
  return (
    value.kind === 'plugin' &&
    typeof value.id === 'string' &&
    typeof value.name === 'string' &&
    typeof value.title === 'string'
  )
}

export function isCommandRun(value: unknown): value is CommandRun {
  return (
    isRecord(value) &&
    typeof value.name === 'string' &&
    typeof value.sent === 'string' &&
    isCommandOrigin(value.origin)
  )
}
