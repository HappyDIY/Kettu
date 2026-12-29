import type { Pane, PaneView } from './layout'

export type SessionOpenMode = 'replace' | 'new-tab'
export type SessionTab = { id: string; view: PaneView }

/**
 * A zipper keeps pane.view the only source of truth for the displayed view. Existing readers
 * (thread subscriptions, read receipts, panels) never see the tabs to either side of it.
 */
export interface TabStack {
  before: SessionTab[]
  activeId: string
  after: SessionTab[]
}

export function activeTabId(pane: Pane): string {
  return pane.tabs?.activeId ?? pane.id
}

export function paneTabs(pane: Pane): SessionTab[] {
  const current = { id: activeTabId(pane), view: pane.view }
  return pane.tabs ? [...pane.tabs.before, current, ...pane.tabs.after] : [current]
}

export function hasTabs(pane: Pane): boolean {
  return !!pane.tabs && (pane.tabs.before.length > 0 || pane.tabs.after.length > 0)
}

export function matchesTab(view: PaneView, other: PaneView): boolean {
  return view.kind === 'new'
    ? other.kind === 'new'
    : other.kind === 'session' && other.sessionId === view.sessionId
}

export function withTabs(pane: Pane, tabs: SessionTab[], activeId: string): Pane {
  const index = tabs.findIndex((tab) => tab.id === activeId)
  const current = tabs[index]
  if (!current) return pane
  return {
    ...pane,
    view: current.view,
    tabs: { before: tabs.slice(0, index), activeId, after: tabs.slice(index + 1) },
  }
}

export function selectTab(pane: Pane, id: string): Pane {
  return id === activeTabId(pane) ? pane : withTabs(pane, paneTabs(pane), id)
}

export function insertTab(pane: Pane, tab: SessionTab, index?: number): Pane {
  const tabs = paneTabs(pane)
  tabs.splice(index ?? (pane.tabs?.before.length ?? 0) + 1, 0, tab)
  return withTabs(pane, tabs, tab.id)
}

/** Prefer the next surviving neighbor, then the previous one. */
export function filterTabs(pane: Pane, keep: (tab: SessionTab) => boolean): Pane | null {
  const tabs = paneTabs(pane)
  const at = pane.tabs?.before.length ?? 0
  const remaining = tabs.filter(keep)
  if (remaining.length === tabs.length) return pane
  const next = tabs.slice(at).find((tab) => remaining.includes(tab)) ?? remaining.at(-1)
  return next ? withTabs(pane, remaining, next.id) : null
}

export function updateTab(pane: Pane, id: string, view: PaneView): Pane {
  if (id === activeTabId(pane)) return { ...pane, view }
  const tabs = paneTabs(pane).map((tab) => (tab.id === id ? { id, view } : tab))
  return withTabs(pane, tabs, activeTabId(pane))
}
