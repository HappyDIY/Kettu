import { VolumeHighIcon, VolumeLowIcon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import { Icon } from '@renderer/components/affect/app-shell'
import { Button } from '@renderer/components/ui/button'
import { Popover, PopoverTrigger, PopoverContent } from '@renderer/components/ui/popover'
import { controlSpeech, useSpeech } from '@renderer/stores/speech'

export function SpeechActions({ settings = false }: { settings?: boolean }) {
  const { t } = useTranslation('settings')
  const status = useSpeech((s) => s.status)
  if (!status) return null
  const { phase, enabled, error, bytes, total } = status
  const busy = phase === 'paused' || phase === 'speaking'
  const size = (value: number) => (value / 1048576).toFixed(1)
  return (
    <div className="flex flex-col gap-2 text-ui">
      <span role="status" className="text-muted-foreground tabular-nums">
        {error ? t(`general.speech.errors.${error}`) : t(`general.speech.states.${phase}`)}
        {phase === 'downloading' && ' ' + size(bytes) + ' / ' + size(total) + ' MiB'}
      </span>
      <div className="flex flex-wrap items-center gap-2">
        {phase === 'missing' && (
          <Button size="sm" onClick={() => controlSpeech({ op: 'download' })}>
            {t('general.speech.download', { size: size(total) })}
          </Button>
        )}
        {phase === 'downloading' && (
          <Button size="sm" variant="outline" onClick={() => controlSpeech({ op: 'cancel' })}>
            {t('general.speech.cancel')}
          </Button>
        )}
        {phase === 'error' && (
          <Button size="sm" variant="outline" onClick={() => controlSpeech({ op: 'retry' })}>
            {t('general.speech.retry')}
          </Button>
        )}
        {busy && (
          <>
            <Button
              size="sm"
              variant="outline"
              onClick={() => controlSpeech({ op: phase === 'paused' ? 'resume' : 'pause' })}
            >
              {t(phase === 'paused' ? 'general.speech.resume' : 'general.speech.pause')}
            </Button>
            <Button size="sm" variant="outline" onClick={() => controlSpeech({ op: 'stop' })}>
              {t('general.speech.stop')}
            </Button>
          </>
        )}
        {settings && (phase === 'ready' || phase === 'idle') && (
          <Button size="sm" variant="outline" onClick={() => controlSpeech({ op: 'preview' })}>
            {t('general.speech.preview')}
          </Button>
        )}
        {!settings && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => controlSpeech({ op: 'enable', enabled: !enabled })}
          >
            {t(enabled ? 'general.speech.disable' : 'general.speech.enable')}
          </Button>
        )}
      </div>
    </div>
  )
}

export function SpeechChip({ overflow = false }: { overflow?: boolean }) {
  const { t } = useTranslation('settings')
  const phase = useSpeech((s) => s.status?.phase)
  if (!phase || phase === 'unsupported') return null
  const label = t('general.speech.title') + ' · ' + t(`general.speech.states.${phase}`)
  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            type="button"
            title={label}
            aria-label={label}
            className={overflow ? 'ks-overflow-row' : 'ks-chip app-region-no-drag'}
          />
        }
      >
        <span className={phase === 'off' ? 'text-muted-foreground' : 'text-primary'}>
          <Icon icon={phase === 'off' ? VolumeLowIcon : VolumeHighIcon} size={16} />
        </span>
        {overflow && t('general.speech.title')}
      </PopoverTrigger>
      <PopoverContent align="end" className="app-region-no-drag gap-2">
        <strong className="text-ui">{t('general.speech.name')}</strong>
        <SpeechActions />
      </PopoverContent>
    </Popover>
  )
}
