import { useId, useRef, useState } from 'react'
import { ArrowDown01Icon, FolderOpenIcon, GithubIcon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import { validateFolderName } from '@shared/folder-name'
import {
  DEFAULT_CLONE_FOLDER,
  githubCloneSource,
  type ProjectCloneParams,
  type ProjectCloneProgress,
} from '@shared/project-clone'
import { randomId } from '@shared/random-id'
import { newSession } from '@renderer/app/actions'
import { onAppEvent } from '@renderer/app/events'
import { SegmentedControl } from '@renderer/components/segmented-control'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@renderer/components/ui/dialog'
import { DropdownMenu, DropdownMenuTrigger } from '@renderer/components/ui/dropdown-menu'
import { Input } from '@renderer/components/ui/input'
import { progressToast, toast } from '@renderer/components/ui/toast'
import { useHostInfo } from '@renderer/features/session/composer/host-info'
import { HostMenuContent } from '@renderer/features/session/new-session/host-menu'
import { HostIcon } from '@renderer/features/settings/remote-parts'
import { Glyph } from '@renderer/features/shell/glyph'
import { copyWithToast } from '@renderer/lib/clipboard'
import { errorCode, errorMessage, hostAt } from '@renderer/lib/host'
import { i18n } from '@renderer/lib/i18n'
import { isWeb } from '@renderer/lib/platform'
import { scopeOfHost } from '@renderer/stores/host-scope'
import { joinPath } from '@renderer/web/host-path'

function progressText({ stage, percent }: ProjectCloneProgress): string {
  const label = i18n.t(`sidebar:clone.stage.${stage}`)
  return percent === undefined ? label : `${label} ${percent}%`
}

// This follows the request even after the dialog or its sidebar has unmounted.
async function cloneInBackground(
  hostId: string | null,
  name: string,
  target: string,
  params: ProjectCloneParams,
) {
  let latest: ProjectCloneProgress = { cloneId: params.cloneId, stage: 'preparing' }
  const title = () => i18n.t('sidebar:clone.running', { name, progress: progressText(latest) })
  const notice = progressToast(title())
  const off = onAppEvent((event) => {
    if (
      event.kind === 'project-clone-progress' &&
      event.hostId === hostId &&
      event.progress.cloneId === params.cloneId
    ) {
      latest = event.progress
      notice.update(title())
    }
  })
  try {
    const project = await hostAt(hostId, 'projects.clone', params)
    notice.done(i18n.t('sidebar:clone.done', { name }), {
      label: i18n.t('sidebar:clone.open'),
      onClick: () => newSession(project.path),
    })
  } catch (error) {
    notice.close()
    const code = errorCode(error)
    const progress = progressText(latest)
    const failed =
      code === 'timeout' || code === 'host_offline'
        ? i18n.t('sidebar:clone.unconfirmed', { name, progress })
        : latest.stage === 'registering'
          ? i18n.t('sidebar:clone.addFailed', { name })
          : i18n.t('sidebar:clone.failed', { name, progress })
    const description =
      code === 'conflict' ? i18n.t('sidebar:clone.exists', { target }) : errorMessage(error)
    toast(
      failed,
      {
        label: i18n.t('sidebar:clone.copyError'),
        onClick: () =>
          copyWithToast(`${failed}\n${target}\n${description}`, i18n.t('common:actions.copied')),
      },
      { tone: 'warning', description, duration: Infinity },
    )
  } finally {
    off()
  }
}

export default function CloneProjectDialog({
  hosts,
  onClose,
}: {
  hosts: readonly (string | null)[]
  onClose: () => void
}) {
  const { t } = useTranslation(['sidebar', 'common'])
  const input = useRef<HTMLInputElement>(null)
  const id = useId()
  const [url, setUrl] = useState('')
  const [mode, setMode] = useState<'shallow' | 'full'>('full')
  const [hostId, setHostId] = useState(hosts.includes(null) ? null : (hosts[0] ?? null))
  const [parent, setParent] = useState<string>()
  const [picking, setPicking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const host = useHostInfo(hostId)
  const platform =
    host.platform === 'win32' ? 'win32' : host.platform === 'darwin' ? 'darwin' : 'linux'
  const source = githubCloneSource(url)
  const linkError = source
    ? validateFolderName(source.name, platform) && t('clone.invalidFolder')
    : url.trim() && t('clone.invalid')
  const available = hosts.includes(hostId)
  const ready = source !== null && !linkError && available && !picking
  const folder = parent ?? joinPath('~', DEFAULT_CLONE_FOLDER, platform)
  const target = source && !linkError ? joinPath(folder, source.name, platform) : folder

  const chooseFolder = async () => {
    setPicking(true)
    setError(null)
    try {
      const picked = await scopeOfHost(hostId).api.dialogs.choosePath('folder', parent)
      if (picked) setParent(picked)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setPicking(false)
    }
  }
  const submit = () => {
    if (!ready || !source) return
    onClose()
    void cloneInBackground(hostId, source.name, target, {
      cloneId: randomId(),
      url: source.url,
      shallow: mode === 'shallow',
      ...(parent ? { parent } : {}),
    })
  }

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent initialFocus={input} className="grid-cols-[minmax(0,1fr)]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Glyph icon={GithubIcon} size={20} />
            {t('clone.title')}
          </DialogTitle>
          <DialogDescription>{t('clone.description')}</DialogDescription>
        </DialogHeader>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={id} className="text-hint font-medium text-(--shell-muted)">
            {t('clone.link')}
          </label>
          <Input
            ref={input}
            id={id}
            value={url}
            placeholder={t('clone.placeholder')}
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="none"
            aria-invalid={!!linkError}
            aria-describedby={linkError ? `${id}-error` : undefined}
            onChange={(event) => setUrl(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229) {
                return
              }
              event.preventDefault()
              submit()
            }}
          />
          {linkError && (
            <p id={`${id}-error`} className="text-small text-danger">
              {linkError}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-1.5">
          <SegmentedControl<'shallow' | 'full'>
            aria-label={t('clone.mode')}
            value={mode}
            onChange={setMode}
            className="w-full"
            segments={[
              { value: 'shallow', label: t('clone.shallow') },
              { value: 'full', label: t('clone.full') },
            ]}
          />
          <p className="text-small text-muted-foreground">
            {mode === 'shallow' ? t('clone.shallowHint') : t('clone.fullHint')}
          </p>
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <div className="flex min-w-0 items-center justify-between gap-2 text-hint text-(--shell-muted)">
            <span className="shrink-0 font-medium">{t('clone.destination')}</span>
            {hosts.length > 1 || !available ? (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      className="min-w-0 shrink"
                      disabled={picking}
                    />
                  }
                >
                  <HostIcon platform={host.platform} className="size-3.5" />
                  <span className="truncate">{host.name}</span>
                  <Glyph icon={ArrowDown01Icon} size={14} />
                </DropdownMenuTrigger>
                <HostMenuContent
                  hostId={hostId}
                  allowedHostIds={hosts}
                  side="bottom"
                  align="end"
                  onChoose={(next) => {
                    if (next === hostId) return
                    setHostId(next)
                    setParent(undefined)
                    setError(null)
                  }}
                />
              </DropdownMenu>
            ) : hostId !== null || isWeb ? (
              <span className="truncate">{host.name}</span>
            ) : null}
          </div>
          <div className="flex min-w-0 items-center gap-2">
            <Glyph icon={FolderOpenIcon} className="shrink-0 text-icon" />
            <span title={target} className="min-w-0 flex-1 truncate text-ui">
              {target}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={picking || !available}
              onClick={() => void chooseFolder()}
            >
              {t('clone.changeFolder')}
            </Button>
          </div>
          {(!available || error) && (
            <p role="alert" className="text-small wrap-anywhere text-danger">
              {available ? error : t('clone.unavailable')}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" size="md" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button type="button" size="md" disabled={!ready} onClick={submit}>
            {t('clone.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
