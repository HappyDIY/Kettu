import type { Project } from './agent-host'
import { normalizeProjectPathKey } from './project-ownership'
import type { HostSidebarEntry } from './project-sort'

export interface ProjectTreeNode<T> {
  project: T
  children: ProjectTreeNode<T>[]
}

// The normalized key starts with the host and a NUL. Keep the slash on drive and POSIX roots.
function* parentKeys(path: string): Generator<string> {
  const key = normalizeProjectPathKey(path)
  const start = key.indexOf('\0') + 1
  const raw = key.slice(start)
  const root = /^(?:\/\/[^/]+\/[^/]+|[a-z]:\/|\/)/.exec(raw)?.[0]
  if (!root || raw === root) return
  const boundary = start + root.length
  for (let i = key.lastIndexOf('/'); i > boundary; i = key.lastIndexOf('/', i - 1)) {
    yield key.slice(0, i)
  }
  yield key.slice(0, boundary)
}

export function buildProjectTree<T extends { path: string }>(
  projects: readonly T[],
): ProjectTreeNode<T>[] {
  const nodes: ProjectTreeNode<T>[] = projects.map((project) => ({ project, children: [] }))
  const byPath = new Map(nodes.map((node) => [normalizeProjectPathKey(node.project.path), node]))
  const roots: ProjectTreeNode<T>[] = []
  for (const node of nodes) {
    let siblings = roots
    for (const key of parentKeys(node.project.path)) {
      const parent = byPath.get(key)
      if (parent) {
        siblings = parent.children
        break
      }
    }
    siblings.push(node)
  }
  return roots
}

export function projectAncestors(
  project: Project,
  byPrimary: ReadonlyMap<string, Project>,
): Project[] {
  if (project.pinnedAt != null) return []
  const ancestors: Project[] = []
  for (const key of parentKeys(project.path)) {
    const parent = byPrimary.get(key)
    if (
      parent &&
      parent.archivedAt == null &&
      parent.pinnedAt == null &&
      parent.groupId === project.groupId
    ) {
      ancestors.push(parent)
    }
  }
  return ancestors.reverse()
}

type Entry = HostSidebarEntry<Project>

// Keep group and scratch positions in the host order. Each group has its own tree.
export function projectTreeLayout(entries: readonly Entry[], matches?: ReadonlySet<string>) {
  const children = new Map<string, Project[]>()
  function roots(nodes: ProjectTreeNode<Project>[]): Project[] {
    const result: Project[] = []
    for (const { project, children: nested } of nodes) {
      const kept = nested.length ? roots(nested) : []
      if (kept.length) children.set(project.path, kept)
      else if (matches && !matches.has(project.path)) continue
      result.push(project)
    }
    return result
  }
  const loose = entries.flatMap((entry) => (entry.kind === 'project' ? [entry.project] : []))
  const top = new Set(roots(buildProjectTree(loose)))
  const rows: Entry[] = []
  for (const entry of entries) {
    if (entry.kind === 'group') {
      if (entry.group.pinnedAt != null) {
        rows.push(entry)
        continue
      }
      const projects = roots(buildProjectTree(entry.projects))
      if (!matches || projects.length) rows.push({ ...entry, projects })
    } else if (entry.kind === 'no-project' || top.has(entry.project)) {
      rows.push(entry)
    }
  }
  return { rows, children }
}

export function projectTreeSessionOrder(
  entries: Entry[],
  collapsed: Record<string, true>,
): Entry[] {
  const { rows, children } = projectTreeLayout(entries)
  function visit(project: Project): Project[] {
    if (collapsed[project.path]) return []
    return [...(children.get(project.path) ?? []).flatMap(visit), project]
  }
  const result: Entry[] = []
  for (const entry of rows) {
    if (entry.kind === 'project') {
      for (const project of visit(entry.project)) {
        result.push({ kind: 'project', project, key: project.path })
      }
    } else if (entry.kind === 'group') {
      result.push({ ...entry, projects: entry.projects.flatMap(visit) })
    } else result.push(entry)
  }
  return result
}
