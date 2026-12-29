import { useState } from 'react'
import {
  ArrowDown01Icon,
  ArrowRight01Icon,
  Copy01Icon,
  Tick02Icon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useTranslation } from 'react-i18next'
import type { InjectedContext } from '@shared/thread-user'
import { GlideList } from '@renderer/components/glide-list'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@renderer/components/ui/collapsible'
import { useCopied } from './use-copied'

function Chevron({ open }: { open: boolean }) {
  return (
    <HugeiconsIcon
      icon={open ? ArrowDown01Icon : ArrowRight01Icon}
      strokeWidth={1.9}
      className="size-3 shrink-0"
      aria-hidden
    />
  )
}

function ContextSection({ section, single }: { section: InjectedContext; single: boolean }) {
  const { t } = useTranslation(['session', 'common'])
  const [copied, copy] = useCopied()
  const [open, setOpen] = useState(single)
  const label = t(`userEntry.context.${section.source}`)
  const action = t(copied ? 'common:actions.copied' : 'common:actions.copy')
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <div data-context-row="" className="flex items-center gap-1 text-primary">
        <CollapsibleTrigger className="flex min-w-0 flex-1 items-center gap-1 rounded-sm p-1 outline-none focus-visible:focus-ring">
          <Chevron open={open} />
          <span className="truncate font-medium">{label}</span>
        </CollapsibleTrigger>
        <button
          type="button"
          aria-label={action}
          title={action}
          onClick={() => copy(section.text)}
          className="rounded-sm p-1 text-tertiary outline-none hover:text-primary focus-visible:focus-ring"
        >
          <HugeiconsIcon
            icon={copied ? Tick02Icon : Copy01Icon}
            strokeWidth={1.9}
            className="size-3.5"
            aria-hidden
          />
        </button>
      </div>
      <CollapsibleContent>
        <div className="px-1 py-2 whitespace-pre-wrap" data-selectable="">
          {section.text}
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}

export function InitialContextNote({ sections }: { sections: InjectedContext[] }) {
  const { t } = useTranslation('session')
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="ks-user__note flex items-center gap-1 rounded-sm outline-none hover:text-primary focus-visible:focus-ring"
      >
        <Chevron open={open} />
        <span className="truncate tabular-nums">
          {t('userEntry.context.label', { count: sections.length })}
        </span>
      </button>
      {open && (
        <GlideList rows="[data-context-row]" className="ks-user__sent w-full overscroll-contain">
          {sections.map((section, index) => (
            <ContextSection key={index} section={section} single={sections.length === 1} />
          ))}
        </GlideList>
      )}
    </>
  )
}
