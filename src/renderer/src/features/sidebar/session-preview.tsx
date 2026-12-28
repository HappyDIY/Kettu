import { useState, type ReactNode, type RefObject } from 'react'
import { AnimatePresence, motion, useIsPresent, useReducedMotionConfig } from 'motion/react'
import { HoverCard, HoverCardContent } from '@renderer/components/ui/hover-card'
import { follow } from '@renderer/lib/motion'
import { SessionCard } from './session-card'
import { createPreview, PreviewContext, type Card, type Preview } from './use-session-preview'

export function SessionPreviewProvider({ children }: { children: ReactNode }) {
  const [card, setCard] = useState<Preview | null>(null)
  const [preview] = useState(() =>
    createPreview(setCard, () => setCard((last) => (last ? { ...last, open: false } : null))),
  )
  return (
    <PreviewContext value={preview}>
      {children}
      <HoverCard
        open={card?.open ?? false}
        onOpenChange={(open, details) => {
          // The shared timer covers both the card and the gap back to any row.
          if (details.reason === 'trigger-hover') {
            details.cancel()
            return
          }
          if (!open) preview.dismiss()
        }}
        onOpenChangeComplete={(open) => {
          if (!open) setCard((last) => (last?.open ? last : null))
        }}
      >
        {card && (
          <HoverCardContent
            anchor={card.anchor}
            side="right"
            align="start"
            sideOffset={10}
            alignOffset={-4}
            onPointerEnter={preview.keepOpen}
            onPointerLeave={preview.leave}
            positionerClassName="motion-safe:transition-transform motion-safe:duration-(--duration-fast) motion-safe:ease-out-quart"
            className="w-[calc(340px*var(--ui-scale))] p-0"
          >
            <div className="relative overflow-clip rounded-[inherit]">
              <AnimatePresence initial={false} mode="popLayout">
                <PreviewBody key={card.summary.id} card={card} onOpen={preview.dismiss} />
              </AnimatePresence>
            </div>
          </HoverCardContent>
        )}
      </HoverCard>
    </PreviewContext>
  )
}

function PreviewBody({
  card,
  onOpen,
  ref,
}: {
  card: Card
  onOpen: () => void
  ref?: RefObject<HTMLDivElement | null>
}) {
  const present = useIsPresent()
  const reduceMotion = useReducedMotionConfig()
  return (
    <motion.div
      ref={ref}
      inert={!present}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={reduceMotion ? { duration: 0 } : follow}
    >
      <SessionCard summary={card.summary} cache={card.cache} status={card.status} onOpen={onOpen} />
    </motion.div>
  )
}
