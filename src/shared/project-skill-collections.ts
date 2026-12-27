export interface CollectionSkill {
  id: string
  name: string
  source: string
  status: 'missing' | 'linked' | 'conflict' | 'disabled' | 'unavailable'
}

export interface SkillCollection {
  id: string
  name: string
  selected: boolean
  removed: boolean
  skills: CollectionSkill[]
}

export interface SkillCollections {
  revision: string
  foldNames: boolean
  collections: SkillCollection[]
  owned: CollectionSkill[]
}

export interface CollectionChanges {
  added: string[]
  removed: string[]
  skipped: string[]
  failed: string[]
}

// Preview and apply use the same union so dropping one collection keeps shared targets.
export function collectionPlan(data: SkillCollections, ids: readonly string[]) {
  const selected = new Set(ids)
  const wanted = new Map<string, CollectionSkill>()
  const skipped = new Set<string>()
  const targets = new Map<string, string>()
  const conflicts = new Set<string>()
  const nameOf = (skill: CollectionSkill) =>
    data.foldNames ? skill.name.normalize('NFC').toLowerCase() : skill.name
  for (const group of data.collections) {
    if (!selected.has(group.id)) continue
    for (const skill of group.skills) {
      if (skill.status === 'disabled') continue
      if (skill.status === 'conflict' || skill.status === 'unavailable') skipped.add(skill.name)
      if (skill.status === 'missing') {
        const name = nameOf(skill)
        const previous = targets.get(name)
        if (previous && previous !== skill.source) {
          conflicts.add(name)
          skipped.add(skill.name)
        }
        targets.set(name, skill.source)
      }
      if (!wanted.has(skill.source) || !group.removed) wanted.set(skill.source, skill)
    }
  }
  const remove: CollectionSkill[] = []
  for (const skill of data.owned) {
    if (skill.status === 'conflict') skipped.add(skill.name)
    if (skill.status === 'linked' && !wanted.has(skill.source)) remove.push(skill)
  }
  const add = [...wanted.values()].filter(
    (skill) => skill.status === 'missing' && !conflicts.has(nameOf(skill)),
  )
  return { add, remove, skipped: [...skipped] }
}
