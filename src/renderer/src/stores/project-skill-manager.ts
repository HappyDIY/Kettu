import { create } from 'zustand'
import type { Project } from '@shared/agent-host'

export const useProjectSkillManager = create<{
  project: Project | null
  changed: { path: string } | null
}>(() => ({ project: null, changed: null }))
