import { GITHUB_LOGIN, isRepositoryName } from './git'

export const DEFAULT_CLONE_FOLDER = 'Projects'

export interface ProjectCloneParams {
  cloneId: string
  url: string
  shallow: boolean
  /** An existing parent directory, or the host's ~/Projects when omitted. */
  parent?: string
}

export interface ProjectCloneProgress {
  cloneId: string
  stage:
    | 'preparing'
    | 'connecting'
    | 'counting'
    | 'compressing'
    | 'receiving'
    | 'resolving'
    | 'checkout'
    | 'filtering'
    | 'registering'
  /** Git reports a separate percentage for each stage. */
  percent?: number
}

/** Accept only repository roots. Rebuild the remote so no credentials or options reach Git. */
export function githubCloneSource(input: string): { url: string; name: string } | null {
  const link = input.trim()
  const https = /^https:\/\/(?:www\.)?github\.com\/([\w-]+)\/([\w.-]+)\/?(?:[?#].*)?$/i
  const ssh = /^(?:git@github\.com:|ssh:\/\/git@github\.com\/)([\w-]+)\/([\w.-]+)\/?$/i
  const web = https.exec(link)
  const match = web ?? ssh.exec(link)
  if (!match) return null
  const owner = match[1]!
  const name = match[2]!.replace(/\.git$/i, '')
  if (!GITHUB_LOGIN.test(owner) || !isRepositoryName(name) || name.toLowerCase() === '.git') {
    return null
  }
  const prefix = web ? 'https://github.com/' : 'git@github.com:'
  return { url: `${prefix}${owner}/${name}.git`, name }
}
