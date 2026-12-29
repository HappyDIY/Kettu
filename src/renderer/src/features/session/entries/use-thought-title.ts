import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { ThoughtEntry } from '@shared/thought-auto-translate'
import { thoughtTitle } from '@renderer/lib/thought-title'
import {
  thoughtTranslationOf,
  useThoughtTranslationsStore,
} from '@renderer/stores/thought-translations'

/** The step and its collapsed group follow the same original/translation selection. */
export function useThoughtTitle(sessionId: string, source: ThoughtEntry | string | null) {
  const { i18n } = useTranslation('session')
  const language = i18n.language || 'en'
  const markdown = useThoughtTranslationsStore((s) => {
    if (!source || typeof source === 'string' || source.streaming) return null
    const record = thoughtTranslationOf(s.records, sessionId, source.id, source.markdown, language)
    return record.view === 'translation' ? record.translation : null
  })
  const text = typeof source === 'string' ? null : (markdown ?? source?.markdown)
  const title = useMemo(() => (text ? thoughtTitle(text) : null), [text])
  return typeof source === 'string' ? source : (title ?? undefined)
}
