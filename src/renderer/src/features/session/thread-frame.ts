// The viewport paints behind the composer. Its frame still ends above the composer, where
// controls, search results and selection actions need to stay visible.
export function threadFrame(viewport: HTMLElement): HTMLElement {
  const frame = viewport.parentElement
  return frame?.classList.contains('ks-thread') ? frame : viewport
}

export function observeComposerColumn(column: HTMLDivElement | null): (() => void) | undefined {
  const stage = column?.closest<HTMLElement>('.ks-session-stage__main')
  if (!column || !stage || typeof ResizeObserver === 'undefined') return

  // Measure the whole stack, including queued messages, but leave the bottom gutter clear.
  const observer = new ResizeObserver(([entry]) => {
    if (entry) stage.style.setProperty('--composer-overlap', `${entry.contentRect.height}px`)
  })
  observer.observe(column)
  return () => {
    observer.disconnect()
    stage.style.removeProperty('--composer-overlap')
  }
}
