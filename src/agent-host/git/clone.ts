import { mkdir, rmdir } from 'node:fs/promises'
import path from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import type { Project } from '@shared/agent-host'
import type { Platform } from '@shared/platform'
import {
  DEFAULT_CLONE_FOLDER,
  type ProjectCloneParams,
  type ProjectCloneProgress,
} from '@shared/project-clone'
import { HostError } from '../errors'
import { t } from '../i18n'
import { createDirectory } from '../path-completion'
import type { Projects } from '../projects'
import { failureText, type Exec, type ExecResult } from './exec'
import { redactSensitiveLog } from './github'

const CLONE_TIMEOUT_MS = 60 * 60_000
const PROGRESS_INTERVAL_MS = 500

interface CloneDeps {
  projects: Pick<Projects, 'resolveDirectory' | 'add'>
  exec: Exec
  home: string
  platform: Platform
  report: (progress: ProjectCloneProgress) => void
}

const STAGES = new Map<string, ProjectCloneProgress['stage']>([
  ['Enumerating objects', 'counting'],
  ['Counting objects', 'counting'],
  ['Compressing objects', 'compressing'],
  ['Receiving objects', 'receiving'],
  ['Resolving deltas', 'resolving'],
  ['Updating files', 'checkout'],
  ['Checking out files', 'checkout'],
  ['Filtering content', 'filtering'],
])

// Git rewrites a line with CR, and a pipe read can end in the middle of a percentage.
function cloneProgress(cloneId: string, report: CloneDeps['report']) {
  let partial = ''
  let latest: ProjectCloneProgress | undefined
  let sent: ProjectCloneProgress | undefined
  let lastAt = 0
  function flush() {
    if (!latest || latest === sent) return
    report(latest)
    sent = latest
    lastAt = Date.now()
  }
  function read(chunk: string) {
    const lines = (partial + chunk).split(/[\r\n]/)
    partial = lines.pop()!.slice(-1024)
    for (const line of lines) {
      const match = /^(?:remote:\s*)?([^:]+):\s*(?:(\d{1,3})%)?/.exec(line)
      if (!match) continue
      const stage = STAGES.get(match[1]!)
      if (!stage) continue
      const percent = match[2] === undefined ? undefined : Number(match[2])
      if (percent !== undefined && percent > 100) continue
      if (latest?.stage === stage && latest.percent === percent) continue
      latest = { cloneId, stage, ...(percent !== undefined ? { percent } : {}) }
      if (sent?.stage !== stage || Date.now() - lastAt >= PROGRESS_INTERVAL_MS) flush()
    }
  }
  return {
    read,
    finish() {
      read('\n')
      flush()
    },
  }
}

function cloneFailure(result: ExecResult): string {
  if (result.failure !== null && result.failure !== 'spawn') {
    return failureText({ ...result, stderr: '' })
  }
  // The first failure usually explains the later "early EOF" or "index-pack failed".
  const reason = /(?:^|[\r\n])((?:fatal|error):[^\r\n]+)/i.exec(result.stderr)?.[1]
  const detail =
    reason ||
    result.stderr
      .trim()
      .split(/[\r\n]/)
      .at(-1) ||
    failureText(result)
  return redactSensitiveLog(stripVTControlCharacters(detail)).slice(0, 500)
}

export async function cloneProject(
  { cloneId, url, parent, shallow }: ProjectCloneParams,
  { projects, exec, home, platform, report }: CloneDeps,
): Promise<Project> {
  const folder = parent ?? path.join(home, DEFAULT_CLONE_FOLDER)
  if (parent === undefined) await mkdir(folder, { recursive: true })
  // Reserve the name atomically. The validator canonicalizes both transports to .../name.git.
  const { path: target } = await createDirectory(
    await projects.resolveDirectory(folder),
    path.posix.basename(url, '.git'),
    platform,
    home,
  )

  try {
    report({ cloneId, stage: 'connecting' })
    const progress = cloneProgress(cloneId, report)
    const args = ['clone', '--progress', ...(shallow ? ['--depth', '1'] : []), '--', url, '.']
    const result = await exec('git', args, {
      cwd: target,
      env: { GIT_ALLOW_PROTOCOL: 'https:ssh' },
      timeoutMs: CLONE_TIMEOUT_MS,
      onStderr: progress.read,
    })
    progress.finish()
    if (result.failure !== null || result.code !== 0) {
      throw new HostError('git_error', cloneFailure(result))
    }
  } catch (error) {
    // Git normally removes its own files. Never recursively delete a partial checkout or user data.
    try {
      await rmdir(target)
    } catch (cleanupError) {
      if ((cleanupError as NodeJS.ErrnoException).code !== 'ENOENT') {
        const reason = error instanceof Error ? error.message : String(error)
        throw new HostError('git_error', t('project.clonePartial', { path: target, reason }))
      }
    }
    throw error
  }

  report({ cloneId, stage: 'registering' })
  return projects.add(target, { own: true, asNew: true })
}
