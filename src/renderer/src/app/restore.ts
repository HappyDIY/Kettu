import {activeTabId,filterTabs,paneTabs,withTabs} from '@renderer/features/split/pane-tabs'
import type { SessionSummary } from '@shared/agent-host'
import {
  mapPanes,
  pruneLayout,
  readLayout,
  type Layout,
} from '@renderer/features/split/layout'
import type { MainView } from '@renderer/stores/view'

/** What replaces the launch view, unless something was opened first. */
export type LaunchTarget =
  | { kind: 'layout'; layout: Layout }
  | { kind: 'session'; summary: SessionSummary }
  | { kind: 'new' }
  | null

/**
 * The split the last run left, with the sessions still listed, when the setting is on; New session
 * with it off. A save made before the split view opens its one session, or New session with that
 * session gone.
 */
export function launchTarget({
  enabled,
  layout,
  lastSessionId,
  main,
  byId,
  waiting = () => false,
}: {
  enabled: boolean
  /** The split the last run saved, or null. */
  layout: unknown
  /** The session an earlier run showed, saved before the split view. */
  lastSessionId: string | null
  main: MainView
  byId: Record<string, SessionSummary>
  /** Whether a pane's session, not listed yet, is on a host whose lists have not been read. */
  waiting?: Waiting
}): LaunchTarget {
  if (main.kind !== 'launch') return null
  if (!enabled) return { kind: 'new' }
  const restored = savedLayout(layout, byId, waiting)
  if (restored) return { kind: 'layout', layout: restored }
  const summary = lastSessionId ? byId[lastSessionId] : undefined
  return summary ? { kind: 'session', summary } : { kind: 'new' }
}

export type Waiting = (view: { sessionId: string; projectPath: string }) => boolean

/**
 * The saved split with the sessions that are still listed, or that wait for their host: a pane
 * whose session is gone closes, and the one in focus leaves for New session when no session is
 * left among the others.
 */
export function savedLayout(
  saved: unknown,
  byId: Record<string, SessionSummary>,
  waiting: Waiting = () => false,
): Layout | null {
  const layout = readLayout(saved)
  if (!layout) return null
  const empty = new Set<string>()
  const updated = mapPanes(layout,pane => {
    const kept = filterTabs(pane, ({view}) => view.kind === 'new' || !!byId[view.sessionId] || waiting(view))
    if (!kept) {
      empty.add(pane.id)
      return pane
    }
    const tabs = paneTabs(kept).map(tab => {
      const {view} = tab
      if (view.kind !== 'session') return tab
      const summary = byId[view.sessionId]
      return summary ? {...tab,view:{...view,projectPath:summary.projectPath}} : tab
    })
    return kept.tabs ? withTabs(kept,tabs,activeTabId(kept)) : {...kept,view:tabs[0]!.view}
  })
  const pruned = pruneLayout(updated, pane => !empty.has(pane.id))
  return pruned
}
