import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ArrowDown02Icon, ArrowUp02Icon } from '@hugeicons/core-free-icons'
import { AnimatePresence, motion } from 'motion/react'
import { useTranslation } from 'react-i18next'
import { useLevelName } from '@renderer/features/session/composer/level-name'
import type { dialStops } from '@renderer/features/session/composer/levels'
import { Glyph } from '@renderer/features/shell/glyph'
import { fadeExit, springs } from '@renderer/lib/motion'
import { cn } from '@renderer/lib/utils'

type Dial = ReturnType<typeof dialStops>
const HINT_MS = 1200
const SWEEP_SECONDS = 0.14

interface EffortShortcutsProps {
  children: ReactNode
  className?: string
  dial: Dial | null
  onPick: (value: string) => void
  open: boolean
}

export function EffortShortcuts({ children, className, dial, onPick, open }: EffortShortcutsProps) {
  const root = useRef<HTMLDivElement>(null)
  const [hint, setHint] = useState<{
    anchor: HTMLElement
    value: string
    up: boolean
  } | null>(null)
  const enabled = dial !== null

  const step = useEffectEvent((up: boolean, composer: HTMLElement) => {
    if (!dial) return
    const index = dial.stops.findIndex((stop) => stop.value === dial.shown)
    const next = dial.stops[index + (up ? 1 : -1)]
    if (index < 0 || !next) return
    const menu = open ? root.current?.querySelector<HTMLElement>('.ui-mdpc__pop') : null
    setHint({ anchor: menu ?? composer, value: next.value, up })
    onPick(next.value)
  })

  useEffect(() => {
    const composer = root.current?.closest<HTMLElement>('[data-composer]')
    if (!enabled || !composer) return
    // Capture before CodeMirror inserts a digit or the model list handles typeahead.
    let held = false
    const reset = () => {
      held = false
    }
    const keyUp = (event: KeyboardEvent) => {
      if (event.key === 'F1') reset()
    }
    const keyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.shiftKey
      ) {
        return
      }
      if (event.key === 'F1') {
        if (!event.repeat) held = true
      } else {
        if (!held) return
        const up = event.key === '2' || event.code === 'Digit2'
        if (!up && event.key !== '1' && event.code !== 'Digit1') return
        if (!event.repeat) step(up, composer)
      }
      event.preventDefault()
      event.stopPropagation()
    }
    composer.addEventListener('keydown', keyDown, true)
    window.addEventListener('keyup', keyUp, true)
    window.addEventListener('blur', reset)
    return () => {
      composer.removeEventListener('keydown', keyDown, true)
      window.removeEventListener('keyup', keyUp, true)
      window.removeEventListener('blur', reset)
    }
  }, [enabled])

  useEffect(() => {
    if (!hint) return
    const timer = window.setTimeout(() => setHint(null), HINT_MS)
    return () => window.clearTimeout(timer)
  }, [hint])

  return (
    <div ref={root} data-composer-own className={cn('contents', className)}>
      {children}
      <AnimatePresence>
        {hint && dial && hint.value === dial.shown && (
          <EffortHint anchor={hint.anchor} dial={dial} up={hint.up} />
        )}
      </AnimatePresence>
    </div>
  )
}

function EffortHint({ anchor, dial, up }: { anchor: HTMLElement; dial: Dial; up: boolean }) {
  const { t } = useTranslation('composer')
  const levelName = useLevelName()
  const index = dial.stops.findIndex((stop) => stop.value === dial.shown)
  const stop = dial.stops[index]
  if (!stop) return null
  return createPortal(
    <motion.div
      role="status"
      initial={{ opacity: 0, scale: 0.92 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={springs.panel}
      exit={fadeExit}
      className={cn(
        'pointer-events-none absolute right-2 z-10 flex max-w-full items-center gap-2 rounded-full bg-hud px-3 py-1 text-label font-medium text-hud-ink shadow-hud backdrop-blur-md',
        anchor.hasAttribute('data-composer') ? 'bottom-full mb-2' : 'bottom-1',
      )}
    >
      <span className="sr-only">{t('controls.effort')}</span>
      <span aria-hidden className="flex h-3 w-12 shrink-0 items-end gap-0.5">
        {dial.stops.map((item, i) => (
          <motion.span
            key={item.value}
            initial={{ scaleY: up ? 0 : 1 }}
            animate={{ scaleY: i <= index ? 1 : 0.4, opacity: i <= index ? 1 : 0.3 }}
            transition={{
              ...springs.card,
              delay: ((up ? i : dial.stops.length - 1 - i) / dial.stops.length) * SWEEP_SECONDS,
            }}
            className="h-full min-w-0 flex-1 origin-bottom rounded-full bg-current"
          />
        ))}
      </span>
      <span
        key={stop.value}
        className={cn(
          'flex min-w-0 items-center gap-1 animate-in fade-in animation-duration-(--duration-slow) ease-out-quart',
          up ? 'slide-in-from-bottom-2' : 'slide-in-from-top-2',
        )}
      >
        <Glyph icon={up ? ArrowUp02Icon : ArrowDown02Icon} size={14} className="shrink-0" />
        <span className="truncate">{levelName(stop.value, stop.name)}</span>
      </span>
    </motion.div>,
    anchor,
  )
}
