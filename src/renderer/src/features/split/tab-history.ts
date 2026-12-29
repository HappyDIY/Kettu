import type {Step} from '@renderer/stores/view'
import {activateTab, allPanes, findPane, findTab, focusPane, mapPanes, type Layout, type PaneView} from './layout'
import {matchesTab,activeTabId} from './pane-tabs'

/** Restore the views the step changed without rolling back tab order or splitting a group. */
export function restoreHistoryLayout(layout:Layout, step:Step):Layout {

  const existingPanes = allPanes(layout)
  const existingById = new Map(existingPanes.map((pane) => [pane.id, pane]))

  const targetForStepPane = new Map<string, string>()
  const pending = new Map<string, PaneView>()
  for (const { id, view } of step.panes) {
    if (existingById.has(id)) {
      targetForStepPane.set(id, id)
      pending.set(id, view)
    }
  }
  for (const { id, view } of step.panes) {
    if (existingById.has(id)) continue
    const fallbackId = layout.focus
    if (id === step.focus || (!pending.has(fallbackId) && fallbackId !== step.focus)) {
      targetForStepPane.set(id, fallbackId)
      pending.set(fallbackId, view)
    }
  }

  const redirected = new Map<string, string>()
  // A history target can have moved to a background tab since the step was recorded.
  for (const [targetId, view] of pending) {
    const found = findTab(layout, tab => matchesTab(tab.view,view))
    if (!found || found.tab.id === activeTabId(found.pane)) continue
    layout = activateTab(layout,found.pane.id,found.tab.id)
    pending.delete(targetId)
    pending.delete(found.pane.id)
    redirected.set(targetId,found.pane.id)
  }
  // Skip any write whose view is already shown in a pane outside `pending`, iterating until a
  // fixed point because a skipped pane keeps its existing view.
  let changed = true
  while (changed) {
    changed = false
    for (const [targetId, view] of pending) {
      const conflict = allPanes(layout).find(
        (pane) => pane.id !== targetId && !pending.has(pane.id) && matchesTab(pane.view, view),
      )
      if (conflict) {
        pending.delete(targetId)
        redirected.set(targetId, conflict.id)
        changed = true
      }
    }
  }

  if (pending.size > 0) {
    layout = mapPanes(layout, (pane) => {
      const nextView = pending.get(pane.id)
      return nextView ? { ...pane, view: nextView } : pane
    })
  }

  const mappedFocus =
    targetForStepPane.get(step.focus) ?? (existingById.has(step.focus) ? step.focus : null)
  let focus = (mappedFocus ? (redirected.get(mappedFocus) ?? mappedFocus) : null) ?? layout.focus
  if (!findPane(layout, focus)) focus = layout.focus
  layout = focusPane(layout, focus)
  return layout
}
