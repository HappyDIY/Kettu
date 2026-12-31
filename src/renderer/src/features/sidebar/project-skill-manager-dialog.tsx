import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  collectionPlan,
  type CollectionChanges,
  type SkillCollection,
  type SkillCollections,
} from '@shared/project-skill-collections'
import { GlideList } from '@renderer/components/glide-list'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@renderer/components/ui/dialog'
import { Empty, EmptyTitle } from '@renderer/components/ui/empty'
import { Skeleton } from '@renderer/components/ui/skeleton'
import { errorMessage, host } from '@renderer/lib/host'
import { cn } from '@renderer/lib/utils'
import { useProjectSkillManager } from '@renderer/stores/project-skill-manager'

function CollectionRow({
  group,
  selected,
  disabled,
  toggle,
}: {
  group: SkillCollection
  selected: boolean
  disabled: boolean
  toggle: () => void
}) {
  const { t } = useTranslation('sidebar')
  const [expanded, setExpanded] = useState(false)
  const linked = group.skills.filter((skill) => skill.status === 'linked').length
  const warning = group.skills.some(
    (skill) => skill.status === 'conflict' || skill.status === 'unavailable',
  )
  return (
    <div>
      <div className={cn('flex items-center gap-2 rounded-lg pr-2', selected && 'bg-selected')}>
        <button
          type="button"
          data-collection=""
          className="min-w-0 flex-1 rounded-lg px-3 py-2 text-left disabled:opacity-60"
          aria-pressed={selected}
          disabled={disabled}
          onClick={toggle}
        >
          <span className="flex items-center gap-2">
            <span className="truncate font-medium">{group.name}</span>
            {selected && (
              <span className="shrink-0 text-caption text-secondary">
                {t('skillManager.selected')}
              </span>
            )}
          </span>
          <span
            className={cn(
              'text-caption',
              warning || group.removed ? 'text-danger' : 'text-secondary',
            )}
          >
            {group.removed
              ? t('skillManager.removed')
              : t('skillManager.progress', { linked, total: group.skills.length })}
            {warning && ' · ' + t('skillManager.warning')}
          </span>
        </button>
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          disabled={!group.skills.length}
        >
          {expanded ? t('skillManager.hide') : t('skillManager.show')}
        </Button>
      </div>
      {expanded && (
        <ul className="space-y-2 px-3 py-2">
          {group.skills.map((skill) => (
            <li key={skill.id}>
              <div className="flex justify-between gap-2 text-small">
                <span className="truncate">{skill.name}</span>
                <span
                  className={cn(
                    'shrink-0',
                    skill.status === 'conflict' || skill.status === 'unavailable'
                      ? 'text-danger'
                      : 'text-secondary',
                  )}
                >
                  {t(`skillManager.status.${skill.status}` as const)}
                </span>
              </div>
              <div className="break-all font-mono text-caption text-tertiary">{skill.source}</div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export default function ProjectSkillManagerDialog() {
  const { t } = useTranslation('sidebar')
  const project = useProjectSkillManager((s) => s.project)
  const path = project?.path
  const [data, setData] = useState<SkillCollections | null>(null)
  const [ids, setIds] = useState<string[]>([])
  const [error, setError] = useState('')
  const [result, setResult] = useState<CollectionChanges | null>(null)
  const [busy, setBusy] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!path) return
    let live = true
    void host('projects.skillCollections', { path }).then(
      (value) => {
        if (!live) return
        setIds(value.collections.filter((group) => group.selected).map((group) => group.id))
        setData(value)
      },
      (reason: unknown) => {
        if (live) setError(errorMessage(reason))
      },
    )
    return () => {
      live = false
    }
  }, [path, attempt])

  if (!project || !path) return null
  const separator = path.includes('\\') && !path.includes('/') ? '\\' : '/'
  const target = [path.replace(/[\\/]$/, ''), '.agents', 'skills', ''].join(separator)
  const close = () => {
    if (!busy) useProjectSkillManager.setState({ project: null })
  }
  const refresh = () => {
    setData(null)
    setError('')
    setResult(null)
    setAttempt((n) => n + 1)
  }
  const plan = data && collectionPlan(data, ids)
  const changed = data?.collections.some((group) => ids.includes(group.id) !== group.selected)
  const apply = async () => {
    if (!data || busy) return
    setBusy(true)
    setError('')
    setResult(null)
    try {
      const changes = await host('projects.applySkillCollections', {
        path,
        ids,
        revision: data.revision,
      })
      refresh()
      setResult(changes)
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      useProjectSkillManager.setState({ changed: { path } })
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      protected
      surface="install"
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent size="wide">
        <DialogHeader>
          <DialogTitle className="break-words">
            {t('skillManager.title')} · {project.name}
          </DialogTitle>
          <DialogDescription className="break-all">{target}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 space-y-3 overflow-y-auto">
          <div className="flex items-center justify-between gap-3">
            <p className="text-small text-secondary">{t('skillManager.hint')}</p>
            <Button
              variant="outline"
              size="sm"
              disabled={busy || (!data && !error)}
              onClick={refresh}
            >
              {t('skillManager.refresh')}
            </Button>
          </div>
          {error && (
            <p role="alert" className="break-words text-small text-danger">
              {error}
            </p>
          )}
          {result && (
            <div role="status" className="text-small">
              <p>
                {t('skillManager.result', {
                  added: result.added.length,
                  removed: result.removed.length,
                  skipped: result.skipped.length,
                  failed: result.failed.length,
                })}
              </p>
              {!!result.skipped.length && (
                <p className="break-words text-danger">
                  {t('skillManager.skip', { names: result.skipped.join(', ') })}
                </p>
              )}
              {result.failed.map((message) => (
                <p className="break-all text-danger" key={message}>
                  {message}
                </p>
              ))}
            </div>
          )}
          {!data && !error && <Skeleton className="h-24 w-full rounded-lg" />}
          {data && !data.collections.length && (
            <Empty>
              <EmptyTitle>{t('skillManager.empty')}</EmptyTitle>
            </Empty>
          )}
          {data && (
            <GlideList rows="[data-collection]" className="space-y-1">
              {data.collections.map((group) => (
                <CollectionRow
                  key={group.id}
                  group={group}
                  selected={ids.includes(group.id)}
                  disabled={busy}
                  toggle={() =>
                    setIds((current) =>
                      current.includes(group.id)
                        ? current.filter((id) => id !== group.id)
                        : [...current, group.id],
                    )
                  }
                />
              ))}
            </GlideList>
          )}
          {plan && (
            <div className="space-y-1 text-small text-secondary" aria-live="polite">
              <p>
                {t('skillManager.preview', {
                  added: plan.add.length,
                  removed: plan.remove.length,
                  skipped: plan.skipped.length,
                })}
              </p>
              {!!plan.remove.length && (
                <p className="break-words">
                  {t('skillManager.unlink', {
                    names: plan.remove.map((item) => item.name).join(', '),
                  })}
                </p>
              )}
              {!!plan.skipped.length && (!result || changed) && (
                <p className="break-words text-danger">
                  {t('skillManager.skip', { names: plan.skipped.join(', ') })}
                </p>
              )}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={close}>
            {result ? t('skillManager.done') : t('skillManager.cancel')}
          </Button>
          <Button
            disabled={
              busy || !!error || !plan || (!changed && !plan.add.length && !plan.remove.length)
            }
            onClick={() => void apply()}
          >
            {busy ? t('skillManager.applying') : t('skillManager.apply')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
