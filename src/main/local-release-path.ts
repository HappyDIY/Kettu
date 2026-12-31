// A path baked into a private build only. Neither flags nor the environment of a
// distributed application can enable this or choose a checkout.
import { app } from 'electron'
import { join } from 'node:path'

declare const __KETTU_LOCAL_ROOT__: string | null
export const localRoot =
  typeof __KETTU_LOCAL_ROOT__ === 'string' && app.isPackaged ? __KETTU_LOCAL_ROOT__ : null

export const SNAPSHOT = 'kettu-snapshot'

export function rollbackRequested(): boolean {
  const value = app.commandLine.getSwitchValue('safe-mode').toLowerCase()
  return app.commandLine.hasSwitch('safe-mode') && !['0', 'false', 'off'].includes(value)
}

export function snapshotKey(value: unknown): string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) ? value : ''
}

export function runningSnapshot(): string {
  if (!localRoot || rollbackRequested() || app.commandLine.hasSwitch('bundled')) {
    return ''
  }
  return snapshotKey(app.commandLine.getSwitchValue(SNAPSHOT))
}

export function snapshotPath(key: string, ...parts: string[]): string {
  if (!localRoot || !snapshotKey(key)) throw new Error('Invalid local release')
  return join(localRoot, key, ...parts)
}
