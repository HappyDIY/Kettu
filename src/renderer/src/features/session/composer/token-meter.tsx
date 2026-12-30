import { Layers01Icon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import type { TokenTotals } from '@shared/thread'
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { Glyph } from '@renderer/features/shell/glyph'

// Keep comma grouping in every interface language.
const count = new Intl.NumberFormat('en-US', { useGrouping: 'always' })

export function TokenMeter({ totals }: { totals: TokenTotals }) {
  const { t } = useTranslation('composer')
  const value = count.format(totals.total)
  const label = t('usage.sessionTokens', { tokens: value })
  const rows = [
    [t('usage.cache.uncachedInput'), totals.input],
    [t('usage.context.cacheRead'), totals.cacheRead],
    [t('usage.context.cacheWrite'), totals.cacheWrite],
    [t('usage.context.output'), totals.output],
    [t('usage.context.reasoning'), totals.thought],
  ] as const

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            role="img"
            aria-label={label}
            tabIndex={0}
            className="kettu-tray-tokens inline-flex cursor-default items-center gap-1 rounded-full px-2 py-1 text-small tabular"
          />
        }
      >
        <Glyph icon={Layers01Icon} size={13} />
        <span aria-hidden className="inline-flex overflow-clip font-semibold">
          {value.split('').map((digit, index) => (
            <span
              key={`${value.length - index}:${digit}`}
              className={
                digit === ','
                  ? 'opacity-60'
                  : 'motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:animation-duration-(--duration-slow)'
              }
            >
              {digit}
            </span>
          ))}
        </span>
        <span className="kettu-tray-tokens__unit text-caption">{t('usage.tokenUnit')}</span>
      </TooltipTrigger>
      <TooltipContent side="top" className="flex-col items-stretch tabular">
        <strong>{label}</strong>
        <dl className="grid grid-cols-[auto_auto] gap-x-4">
          {rows.map(([name, amount]) =>
            amount === null ? null : (
              <div key={name} className="contents">
                <dt className="opacity-70">{name}</dt>
                <dd className="text-right">{count.format(amount)}</dd>
              </div>
            ),
          )}
        </dl>
      </TooltipContent>
    </Tooltip>
  )
}
