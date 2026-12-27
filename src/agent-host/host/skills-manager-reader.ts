import { lstat, readFile, readdir, realpath } from 'node:fs/promises'
import path from 'node:path'
import { invalidParams, notFound } from '../errors'
import { t } from '../i18n'
import { isInside, samePath } from '../paths'

export function absent(error: unknown): boolean {
  return (error as NodeJS.ErrnoException)?.code === 'ENOENT'
}

export function validName(name: string): boolean {
  return (
    !!name &&
    !name.startsWith('.') &&
    !/[\\/:\p{Cc}]/u.test(name) &&
    !(process.platform === 'win32' && /[. ]$/.test(name))
  )
}

function malformed(): never {
  throw invalidParams(t('skillCollections.invalid'))
}

type Row = Record<string, unknown>

function field(row: Row, key: string): string {
  const value = row[key]
  if (typeof value !== 'string' || !value.trim() || value.length > 512) malformed()
  return value
}

async function rows(folder: string): Promise<Row[]> {
  if (!(await lstat(folder)).isDirectory()) malformed()
  const entries = (await readdir(folder, { withFileTypes: true })).filter((e) =>
    e.name.endsWith('.json'),
  )
  if (entries.length > 10000) malformed()
  const result: Row[] = []
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const file = path.join(folder, entry.name)
    if (!entry.isFile() || (await lstat(file)).size > 1024 * 1024) malformed()
    let row: Row
    try {
      row = JSON.parse(await readFile(file, 'utf8'))
    } catch {
      malformed()
    }
    if (row?.schema_version !== 1) malformed()
    result.push(row)
  }
  return result.sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0))
}

export async function validSource(library: string, source: string): Promise<boolean> {
  if (!isInside(source, library, process.platform)) return false
  try {
    return (
      samePath(await realpath(source), source, process.platform) &&
      (await lstat(path.join(source, 'SKILL.md'))).isFile()
    )
  } catch {
    return false
  }
}

export async function readCollections(home: string) {
  const library = await realpath(path.join(home, '.skills-manager', 'skills')).catch(
    (error: unknown) => {
      if (absent(error)) throw notFound(t('skillCollections.missing'))
      throw error
    },
  )
  return readMetadata(library).catch((error: unknown) => {
    if (absent(error)) malformed()
    throw error
  })
}

async function readMetadata(library: string) {
  const meta = path.join(library, '.skills-manager')
  if (!(await lstat(meta)).isDirectory()) malformed()
  const groups = await rows(path.join(meta, 'scenarios'))
  if (groups.length > 1000) malformed()
  const skills = new Map<string, { id: string; name: string; source: string; enabled: boolean }>()
  for (const row of await rows(path.join(meta, 'skills'))) {
    const id = field(row, 'skill_id')
    const parts = field(row, 'path').split(/[\\/]/)
    if (!parts.every(validName) || typeof row.enabled !== 'boolean' || skills.has(id)) malformed()
    const source = path.join(library, ...parts)
    skills.set(id, { id, name: path.basename(source), source, enabled: row.enabled })
  }
  const relations = path.join(meta, 'scenario-skills')
  const dir = await lstat(relations).catch((error: unknown) => {
    if (!absent(error)) throw error
  })
  if ((dir && !dir.isDirectory()) || (!dir && groups.length)) malformed()
  const seen = new Set<string>()
  const collections = []
  for (const group of groups) {
    const id = field(group, 'scenario_id')
    if (!validName(id) || id.length > 128 || seen.has(id)) malformed()
    seen.add(id)
    const folder = path.join(relations, id)
    const exists = await lstat(folder).catch((error: unknown) => {
      if (!absent(error)) throw error
    })
    const members = exists ? await rows(folder) : []
    const ids = new Set<string>()
    const items = members.map((row) => {
      if (row.scenario_id !== id) malformed()
      const skill = skills.get(field(row, 'skill_id'))
      if (!skill || ids.has(skill.id)) malformed()
      ids.add(skill.id)
      return skill
    })
    collections.push({ id, name: field(group, 'name'), items })
  }
  return { library, collections }
}
