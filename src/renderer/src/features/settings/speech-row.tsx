import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { controlSpeech, useSpeech } from '@renderer/stores/speech'
import { Skeleton } from '@renderer/components/ui/skeleton'
import { SpeechActions } from '../session/speech-control'
import { SettingSelect, SettingSwitch } from './controls'
import { BlockLine } from './rows'

export function SpeechRow({ text }: { text: ReactNode }) {
  const { t } = useTranslation('settings')
  const status = useSpeech((s) => s.status)
  if (!status) return <Skeleton className="h-8 w-full" />
  return (
    <>
      <BlockLine text={text}>
        <SettingSwitch
          label={t('general.speech.name')}
          checked={status.enabled}
          disabled={status.phase === 'unsupported'}
          onChange={(enabled) => controlSpeech({ op: 'enable', enabled })}
        />
      </BlockLine>
      {status.phase !== 'off' && (
        <div className="flex flex-col gap-3 pb-3">
          {status.enabled && status.voices.length > 0 && (
            <div className="flex flex-wrap items-center gap-3 text-ui">
              <span>{t('general.speech.voice')}</span>
              <SettingSelect
                label={t('general.speech.voice')}
                value={status.voice}
                options={status.voices.map((value) => ({
                  value,
                  label: value
                    .split('_')
                    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
                    .join(' '),
                }))}
                onChange={(voice) => controlSpeech({ op: 'voice', voice })}
              />
              <label className="flex items-center gap-2 tabular-nums">
                {t('general.speech.volume')}
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={status.volume}
                  className="w-24 accent-primary"
                  onChange={(event) =>
                    controlSpeech({ op: 'volume', volume: event.currentTarget.valueAsNumber })
                  }
                />
                {status.volume}%
              </label>
            </div>
          )}
          <SpeechActions settings />
        </div>
      )}
    </>
  )
}
