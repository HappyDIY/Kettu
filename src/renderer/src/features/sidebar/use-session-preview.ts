import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type RefObject,
} from 'react'
import { badgeInUse } from './row-badges'
import type { SessionCard } from './session-card'

const OPEN_DELAY_MS = 600
const CLOSE_DELAY_MS = 150

export type Card = Omit<ComponentProps<typeof SessionCard>, 'onOpen'>
export type Preview = Card & { anchor: HTMLElement; open: boolean }
interface Target {
  anchor: RefObject<HTMLButtonElement | null>
  row: RefObject<HTMLDivElement | null>
  setOpen: (open: boolean) => void
  cancelPrefetch: () => void
}

// Only the previous and next rows change their popup state. The positioner stays mounted.
export function createPreview(show: (card: Preview) => void, hide: () => void) {
  let active: Target | null = null
  let pending: Target | null = null
  let openTimer: ReturnType<typeof setTimeout> | undefined
  let closeTimer: ReturnType<typeof setTimeout> | undefined

  function cancelPending() {
    clearTimeout(openTimer)
    pending = null
  }

  function dismiss() {
    cancelPending()
    clearTimeout(closeTimer)
    active?.setOpen(false)
    active = null
    hide()
  }

  function leave() {
    cancelPending()
    clearTimeout(closeTimer)
    if (active) closeTimer = setTimeout(dismiss, CLOSE_DELAY_MS)
  }

  function activate(target: Target) {
    pending = null
    if (!target.anchor.current?.isConnected || badgeInUse(target.row.current)) {
      leave()
      return
    }
    active?.setOpen(false)
    active = target
    target.cancelPrefetch()
    target.setOpen(true)
  }

  function enter(target: Target) {
    cancelPending()
    clearTimeout(closeTimer)
    if (active === target) return
    if (active) {
      activate(target)
      return
    }
    pending = target
    openTimer = setTimeout(() => activate(target), OPEN_DELAY_MS)
  }

  return {
    enter,
    leave,
    dismiss,
    keepOpen() {
      cancelPending()
      clearTimeout(closeTimer)
    },
    leaveRow(target: Target) {
      if (pending === target || active === target) leave()
    },
    remove(target: Target) {
      if (pending === target) leave()
      if (active === target) {
        clearTimeout(closeTimer)
        active = null
        target.setOpen(false)
        hide()
      }
    },
    update(target: Target, card: Card) {
      const anchor = target.anchor.current
      if (active === target && anchor) show({ ...card, anchor, open: true })
    },
  }
}

export const PreviewContext = createContext<ReturnType<typeof createPreview> | null>(null)

export function useSessionPreview(
  card: Card,
  anchor: Target['anchor'],
  row: Target['row'],
  cancelPrefetch: () => void,
  blocked: boolean,
) {
  const preview = useContext(PreviewContext)
  const [cardOpen, setOpen] = useState(false)
  const target = useRef<Target>({ anchor, row, setOpen, cancelPrefetch })
  const dismissCard = useCallback(() => preview?.remove(target.current), [preview])

  useLayoutEffect(() => {
    const owner = target.current
    return () => preview?.remove(owner)
  }, [preview])
  useLayoutEffect(() => {
    if (blocked) dismissCard()
    else if (cardOpen) preview?.update(target.current, card)
  }, [preview, blocked, cardOpen, card, dismissCard])

  return {
    cardOpen,
    dismissCard,
    scheduleCardOpen() {
      if (!blocked) preview?.enter(target.current)
    },
    scheduleCardClose() {
      preview?.leaveRow(target.current)
    },
  }
}
