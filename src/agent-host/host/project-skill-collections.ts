import { createHash } from 'node:crypto'
import { lstat, mkdir, readFile, readlink, realpath, symlink, unlink } from 'node:fs/promises'
import path from 'node:path'
import { parseWslUncPath } from '@shared/wsl-path'
import {
  collectionPlan,
  type CollectionChanges,
  type CollectionSkill,
  type SkillCollection,
  type SkillCollections,
} from '@shared/project-skill-collections'
import { PathQueue } from '../../main/atomic-write'
import { invalidParams } from '../errors'
import { t } from '../i18n'
import { isInside, pathKey, samePath } from '../paths'
import { projectOwnSkills } from '../project-skills'
import type { Projects } from '../projects'
import type { Handlers } from '../rpc'
import { writeFileAtomic } from '../storage'
import { absent, readCollections, validName, validSource } from './skills-manager-reader'

type Link = Pick<CollectionSkill, 'id' | 'name' | 'source'>
interface State {
  groups: { id: string; name: string; members: Link[] }[]
  owned: (Link & { identity: string })[]
}

const platform = process.platform
const digest = (text: string) => createHash('sha256').update(text).digest('hex')
const queue = new PathQueue()
const linkOf = ({ id, name, source }: Link): Link => ({ id, name, source })
const unsafe = () => invalidParams(t('skillCollections.unsafe'))

async function load(file: string): Promise<State> {
  try {
    const state: State = JSON.parse(await readFile(file, 'utf8'))
    if (!Array.isArray(state.groups) || !Array.isArray(state.owned)) throw unsafe()
    if (state.owned.some((link) => typeof link.identity !== 'string' || !link.identity))
      throw unsafe()
    for (const link of [...state.owned, ...state.groups.flatMap((group) => group.members)]) {
      if (
        !validName(link.name) ||
        path.basename(link.source) !== link.name ||
        !path.isAbsolute(link.source)
      )
        throw unsafe()
    }
    return state
  } catch (error) {
    if (absent(error)) return { groups: [], owned: [] }
    throw error
  }
}

async function targetFolder(root: string, home: string, create = false) {
  if (
    !samePath(await realpath(root), root, platform) ||
    samePath(root, await realpath(home), platform) ||
    parseWslUncPath(root)
  )
    throw unsafe()
  let current = root
  for (const part of ['.agents', 'skills']) {
    current = path.join(current, part)
    if (create)
      await mkdir(current).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'EEXIST') throw error
      })
    const stat = await lstat(current).catch((error: unknown) => {
      if (!absent(error) || create) throw error
    })
    if (!stat) break
    if (!stat.isDirectory() || !samePath(await realpath(current), current, platform)) throw unsafe()
  }
  return path.join(root, '.agents', 'skills')
}

async function inspect(folder: string, link: Link, identity?: string) {
  const file = path.join(folder, link.name)
  const stat = await lstat(file, { bigint: true }).catch((error: unknown) => {
    if (!absent(error)) throw error
  })
  if (!stat) return { status: 'missing' as const }
  // A manually recreated link can point to the same source without belonging to Kettu.
  const stamp = [stat.dev, stat.ino, stat.birthtimeNs].join('-')
  if (stat.isSymbolicLink() && (identity === undefined || identity === stamp)) {
    const target = path.resolve(folder, await readlink(file))
    if (
      samePath(target, link.source, platform) ||
      (await realpath(file).then(
        (real) => samePath(real, link.source, platform),
        () => false,
      ))
    ) {
      return { status: 'linked' as const, identity: stamp }
    }
  }
  return { status: 'conflict' as const }
}

async function snapshot(root: string, home: string, file: string) {
  const folder = await targetFolder(root, home)
  const state = await load(file)
  const { library, collections: groups } = await readCollections(home)
  if (
    samePath(root, library, platform) ||
    isInside(root, library, platform) ||
    isInside(library, folder, platform) ||
    samePath(library, folder, platform)
  )
    throw unsafe()
  if (state.owned.some((link) => !isInside(link.source, library, platform))) throw unsafe()
  const selected = new Map(state.groups.map((group) => [group.id, group]))
  const collections: SkillCollection[] = []
  const owned: CollectionSkill[] = []
  const cache = new Map<string, CollectionSkill>()
  for (const group of groups) {
    const skills: CollectionSkill[] = []
    for (const item of group.items) {
      let skill = cache.get(item.id)
      if (!skill) {
        const status = !item.enabled
          ? 'disabled'
          : !(await validSource(library, item.source))
            ? 'unavailable'
            : (await inspect(folder, item)).status
        skill = { ...linkOf(item), status }
        cache.set(item.id, skill)
      }
      skills.push(skill)
    }
    collections.push({
      id: group.id,
      name: group.name,
      selected: selected.delete(group.id),
      removed: false,
      skills,
    })
  }
  for (const group of selected.values()) {
    // A deleted collection keeps its references until the user explicitly deselects it.
    const skills: CollectionSkill[] = []
    for (const member of group.members)
      skills.push({
        ...member,
        status: (await inspect(folder, member)).status === 'linked' ? 'linked' : 'unavailable',
      })
    collections.push({ id: group.id, name: group.name, selected: true, removed: true, skills })
  }
  for (const link of state.owned)
    owned.push({ ...linkOf(link), status: (await inspect(folder, link, link.identity)).status })
  const revision = digest(JSON.stringify({ root, collections, owned, state }))
  const data: SkillCollections = {
    collections,
    owned,
    revision,
    foldNames: platform === 'win32' || platform === 'darwin',
  }
  return { data, state, library }
}

async function apply(root: string, home: string, file: string, ids: string[], revision: string) {
  const { data, state, library } = await snapshot(root, home, file)
  const selected = new Set(ids)
  const groups = data.collections.filter((group) => selected.has(group.id))
  if (revision !== data.revision || groups.length !== ids.length)
    throw invalidParams(t('skillCollections.changed'))
  const plan = collectionPlan(data, ids)
  const result: CollectionChanges = { added: [], removed: [], skipped: plan.skipped, failed: [] }
  const owned = state.owned.filter((_, i) => data.owned[i]?.status === 'linked')
  const savedGroups = groups.map((group) => ({
    id: group.id,
    name: group.name,
    members: group.skills.filter((skill) => skill.status !== 'disabled').map(linkOf),
  }))
  // Persist each completed link so a later failure does not lose its ownership.
  const save = () => writeFileAtomic(file, JSON.stringify({ groups: savedGroups, owned }))
  await save()
  for (const skill of plan.add) {
    try {
      const folder = await targetFolder(root, home, true)
      if (!(await validSource(library, skill.source))) throw unsafe()
      await symlink(
        skill.source,
        path.join(folder, skill.name),
        platform === 'win32' ? 'junction' : 'dir',
      )
      const check = await inspect(folder, skill)
      if (check.status !== 'linked') throw unsafe()
      owned.push({ ...linkOf(skill), identity: check.identity })
      result.added.push(skill.name)
    } catch (error) {
      result.failed.push(skill.name + ' · ' + (error as Error).message)
      continue
    }
    await save()
  }
  for (const skill of plan.remove) {
    const record = owned.find((link) => link.source === skill.source)
    if (!record) continue
    try {
      const folder = await targetFolder(root, home)
      if ((await inspect(folder, record, record.identity)).status !== 'linked') throw unsafe()
      await unlink(path.join(folder, record.name))
      owned.splice(owned.indexOf(record), 1)
      result.removed.push(record.name)
    } catch (error) {
      result.failed.push(skill.name + ' · ' + (error as Error).message)
      continue
    }
    await save()
  }
  return result
}

type Methods = 'projects.skills' | 'projects.skillCollections' | 'projects.applySkillCollections'
export function projectSkillHandlers(
  projects: Projects,
  home: string,
  userData: string,
): Pick<Handlers, Methods> {
  const fileOf = (root: string) =>
    path.join(
      userData,
      'state',
      'project-skill-collections',
      digest(pathKey(root, platform)) + '.json',
    )
  return {
    'projects.skillCollections': async ({ path }, { device }) => {
      if (device) throw unsafe()
      const root = projects.matchPrimary(path).path
      return queue.run(root, async () => (await snapshot(root, home, fileOf(root))).data)
    },
    'projects.applySkillCollections': ({ path, ids, revision }, { device }) => {
      if (device) throw unsafe()
      const root = projects.matchPrimary(path).path
      return queue.run(root, () =>
        apply(projects.matchPrimary(root).path, home, fileOf(root), ids, revision),
      )
    },
    'projects.skills': async ({ path: requested }, { device }) => {
      const root = projects.match(requested).path
      const skills = await projectOwnSkills(root, home)
      if (device) return { skills }
      // External links are never traversed by the general project scanner.
      try {
        const state = await load(fileOf(root))
        if (!state.owned.length) return { skills }
        const folder = await targetFolder(root, home)
        const library = await realpath(path.join(home, '.skills-manager', 'skills'))
        for (const item of state.owned) {
          const file = path.join(folder, item.name)
          if (
            skills.some((skill) => skill.path === file) ||
            !(await validSource(library, item.source))
          )
            continue
          if ((await inspect(folder, item, item.identity)).status === 'linked')
            skills.push({
              name: item.name,
              description: 'Skills Manager',
              folder: '.agents/skills/' + item.name,
              path: file,
            })
        }
      } catch {
        /* The project's own skills remain available without Skills Manager. */
      }
      return { skills }
    },
  }
}
