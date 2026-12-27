import { memo, useMemo, type ReactNode } from 'react'
import { Add01Icon, FolderAddIcon } from '@hugeicons/core-free-icons'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import type { Project, ProjectGroup } from '@shared/agent-host'
import { projectTreeLayout } from '@shared/project-tree'
import type { HostSidebarEntry } from '@shared/project-sort'
import {
  aggregateProjectGroupStatus,
  projectGroupCollapseKey,
  type ProjectDropPlan,
  type ProjectGroupStatusCounts,
} from '@shared/project-groups'
import { DropdownMenuItem } from '@renderer/components/ui/dropdown-menu'
import { toast } from '@renderer/components/ui/toast'
import { Glyph, MenuGlyph } from '@renderer/features/shell/glyph'
import { ProjectMark } from '@renderer/features/shell/project-icon'
import { errorMessage } from '@renderer/lib/host'
import { isProjectRepository } from '@renderer/stores/project-repos'
import {
  hostSupportsSidebarPins,
  ownedProjectFolders,
  useProjectsStore,
} from '@renderer/stores/projects'
import { resolveHostLabel } from '@renderer/stores/hosts'
import {
  groupSessionTree,
  projectGroupSummaries,
  useSessionsStore,
} from '@renderer/stores/sessions'
import { listedTasks, useTasksStore } from '@renderer/stores/tasks'
import { useViewStore } from '@renderer/stores/view'
import { folderStatusCounts, folderStatusText } from './folder-status'
import { GroupedRows } from './grouped-rows'
import { NO_SECTION_DRAG, type GroupSectionDrag } from './group-drag'
import { GroupSection } from './group-section'
import { runPinProjectGroup } from './pin-actions'
import { dissolveGroupAndCleanup, openProjectIntoGroup } from './project-group-actions'
import { SessionIndicator } from './session-indicator'
import { MenuWhat } from './sidebar-menu-parts'
import { RowHostName } from './row-host-name'

const warn = (error: unknown): void => {
  toast(errorMessage(error), undefined, { tone: 'warning' })
}

function moveProject(path: string, { before, groupId }: ProjectDropPlan): void {
  useProjectsStore.getState().move(path, before, groupId).catch(warn)
}

/**
 * Renders a host's non-pinned projects organized into named collapsible groups followed by
 * ungrouped projects, with drag & drop for reordering groups and dragging projects
 * into, out of, and across groups.
 */
export const GroupedProjectList = memo(function GroupedProjectList({
  hostId,
  projects,
  groups,
  shownBotIds,
  away,
  filtered = false,
  onToggleCollapse,
  onCreateGroup,
  renderProject,
}: {
  hostId: string | null
  projects: readonly Project[]
  groups: readonly ProjectGroup[]
  shownBotIds: ReadonlySet<string> | undefined
  away: boolean
  /** True while sidebar status filters are active: hides empty groups and disables drag reorder. */
  filtered?: boolean
  onToggleCollapse: (key: string) => void
  onCreateGroup: (hostId: string | null) => void
  renderProject: (project: Project, handleRef: (element: Element | null) => void) => ReactNode
}) {
  const allProjects = useProjectsStore((s) => s.projects)
  const unpinnedGroups = useMemo(() => groups.filter((group) => group.pinnedAt == null), [groups])
  const pinnedGroupIds = useMemo(
    () => new Set(groups.filter((group) => group.pinnedAt != null).map((group) => group.id)),
    [groups],
  )
  const shown = useMemo(
    () =>
      projects.filter(
        (project) =>
          project.pinnedAt == null && !(project.groupId && pinnedGroupIds.has(project.groupId)),
      ),
    [projects, pinnedGroupIds],
  )
  const canDrag = !away && !filtered

  return (
    <GroupedRows
      items={shown}
      groups={unpinnedGroups}
      hideEmpty={filtered}
      canDragItems={canDrag && shown.every((project) => project.order !== undefined)}
      canDragGroups={canDrag}
      dragPinKind="project"
      rowSelector=":scope > .ui-as-chat-folder-row"
      onMoveItem={moveProject}
      onReorderGroups={(ids) => {
        useProjectsStore.getState().reorderGroups(hostId, ids).catch(warn)
      }}
      renderSection={(group, sectionProjects, drag) => (
        <ProjectGroupSection
          hostId={hostId}
          group={group}
          projects={sectionProjects}
          allProjects={allProjects}
          shownBotIds={shownBotIds}
          away={away}
          drag={drag}
          onToggleCollapse={onToggleCollapse}
          onCreateGroup={() => onCreateGroup(hostId)}
          renderProject={renderProject}
        />
      )}
      renderItem={renderProject}
      renderMark={(project) => (
        <ProjectMark
          icon={project.icon}
          open={false}
          repo={isProjectRepository(project)}
          folderSize={16}
        />
      )}
    />
  )
})

export const OrderedGroupedProjectList = memo(function OrderedGroupedProjectList({
  hostId,
  entries,
  workspaceTree,
  matches,
  shownBotIds,
  away,
  onToggleCollapse,
  onCreateGroup,
  renderProject,
  renderNoProject,
}: {
  hostId: string | null
  entries: readonly HostSidebarEntry<Project>[]
  workspaceTree: boolean
  matches?: ReadonlySet<string>
  shownBotIds: ReadonlySet<string> | undefined
  away: boolean
  onToggleCollapse: (key: string) => void
  onCreateGroup: (hostId: string | null) => void
  renderProject: (project: Project, children?: ReactNode) => ReactNode
  renderNoProject: () => ReactNode
}) {
  const allProjects = useProjectsStore((s) => s.projects)
  const tree = useMemo(
    () => (workspaceTree ? projectTreeLayout(entries, matches) : null),
    [workspaceTree, entries, matches],
  )
  function renderBranch(project: Project, depth = 0): ReactNode {
    const children = tree?.children.get(project.path)
    if (!children) return renderProject(project)
    return renderProject(
      project,
      <div className="kettu-pg-children" data-indent={depth < 4 || undefined}>
        {children.map((child) => (
          <div key={child.path} className="kettu-pg-project-slot">
            {renderBranch(child, depth + 1)}
          </div>
        ))}
      </div>,
    )
  }
  return (
    <div className="kettu-pg-list" data-sort={workspaceTree ? 'tree' : 'activity'}>
      {(tree?.rows ?? entries).map((entry) => {
        if (entry.kind === 'no-project') {
          return (
            <div key={entry.key} className="kettu-pg-project-slot">
              {renderNoProject()}
            </div>
          )
        }
        if (entry.kind === 'project') {
          return (
            <div key={entry.key} className="kettu-pg-project-slot">
              {renderBranch(entry.project)}
            </div>
          )
        }
        return (
          <ProjectGroupSection
            key={entry.group.id}
            hostId={hostId}
            group={entry.group}
            projects={entry.projects}
            nested={tree?.children}
            allProjects={allProjects}
            shownBotIds={shownBotIds}
            away={away}
            drag={NO_SECTION_DRAG}
            onToggleCollapse={onToggleCollapse}
            onCreateGroup={() => onCreateGroup(hostId)}
            renderProject={(project) => renderBranch(project)}
          />
        )
      })}
    </div>
  )
})

const ProjectGroupSection = memo(function ProjectGroupSection({
  hostId,
  group,
  projects,
  nested,
  allProjects,
  shownBotIds,
  away,
  drag,
  onToggleCollapse,
  onCreateGroup,
  renderProject,
}: {
  hostId: string | null
  group: ProjectGroup
  projects: readonly Project[]
  nested?: ReadonlyMap<string, Project[]>
  allProjects: readonly Project[]
  shownBotIds: ReadonlySet<string> | undefined
  away: boolean
  drag: GroupSectionDrag
  onToggleCollapse: (key: string) => void
  onCreateGroup: () => void
  renderProject: (project: Project, handleRef: (element: Element | null) => void) => ReactNode
}) {
  const { t } = useTranslation('sidebar')
  const collapseKey = projectGroupCollapseKey(hostId, group.id)
  const open = useViewStore((s) => !s.collapsedProjects[collapseKey])
  const supportsSidebarPins = useProjectsStore((s) => hostSupportsSidebarPins(s.noProjects, hostId))
  const openInto = () => openProjectIntoGroup(hostId, group)
  const openIntoLabel = t('projectGroup.menu.openProjectInto')
  return (
    <GroupSection
      group={group}
      items={projects}
      collapseKey={collapseKey}
      open={open}
      away={away}
      drag={drag}
      pinned={group.pinnedAt != null}
      pinDisabled={!supportsSidebarPins}
      pinDisabledReason={
        !supportsSidebarPins
          ? t('pinned.updateHostFirst', { name: resolveHostLabel(hostId) })
          : undefined
      }
      onTogglePin={() => void runPinProjectGroup([{ hostId, group }], group.pinnedAt == null)}
      what={<MenuWhat name={group.name} hostId={hostId} />}
      hostName={<RowHostName hostId={hostId} />}
      status={
        <CollapsedGroupStatus
          hostId={hostId}
          projects={projects}
          nested={nested}
          allProjects={allProjects}
          shownBotIds={shownBotIds}
        />
      }
      addItem={
        <DropdownMenuItem disabled={away} onClick={openInto}>
          <MenuGlyph icon={FolderAddIcon} />
          {openIntoLabel}
        </DropdownMenuItem>
      }
      addButton={
        !away && (
          <button
            type="button"
            tabIndex={-1}
            aria-label={openIntoLabel}
            title={openIntoLabel}
            onClick={openInto}
            className="ui-as-chat-row__tool"
          >
            <Glyph icon={Add01Icon} size={14} />
          </button>
        )
      }
      renameLabel={t('projectGroup.renameAria')}
      emptyText={(key) => t(key)}
      onToggle={() => onToggleCollapse(collapseKey)}
      onRename={(name) => {
        useProjectsStore.getState().renameGroup(hostId, group.id, name).catch(warn)
      }}
      onDissolve={() => void dissolveGroupAndCleanup(hostId, group)}
      onCreateGroup={onCreateGroup}
      renderItem={renderProject}
    />
  )
})

/**
 * The one state a collapsed project group header shows: waiting, then failed, then running work,
 * then unread. Only mounted while the group is collapsed and its host is online so expanded groups
 * pay zero subscription cost.
 */
function CollapsedGroupStatus({
  hostId,
  projects,
  nested,
  allProjects,
  shownBotIds,
}: {
  hostId: string | null
  projects: readonly Project[]
  nested?: ReadonlyMap<string, Project[]>
  allProjects: readonly Project[]
  shownBotIds: ReadonlySet<string> | undefined
}) {
  const { t } = useTranslation('sidebar')
  const members = useMemo(() => {
    if (!nested) return projects
    const all = [...projects]
    for (const project of all) all.push(...(nested.get(project.path) ?? []))
    return all
  }, [projects, nested])
  const tasksById = useTasksStore((s) => s.summaries)
  const [waiting, failed, running, background, interrupted, starting, unread] = useSessionsStore(
    useShallow((s): [number, number, number, number, number, number, number] => {
      const perProject: (ProjectGroupStatusCounts | null)[] = members.map((project) => {
        const summaries = projectGroupSummaries(s.byId, project, hostId, allProjects)
        const tree = groupSessionTree(summaries, project, hostId, allProjects, shownBotIds)
        const tasks = listedTasks(tasksById, ownedProjectFolders(project, allProjects))
        return folderStatusCounts(tree, { away: false, tasks })
      })
      const aggregated = aggregateProjectGroupStatus(perProject)
      if (!aggregated) return [0, 0, 0, 0, 0, 0, 0]
      const { counts } = aggregated
      return [
        counts.waiting,
        counts.failed,
        counts.running,
        counts.background,
        counts.interrupted,
        counts.starting,
        counts.unread,
      ]
    }),
  )

  const summary = useMemo(
    () =>
      aggregateProjectGroupStatus([
        { waiting, failed, running, background, interrupted, starting, unread },
      ]),
    [waiting, failed, running, background, interrupted, starting, unread],
  )
  if (!summary) return null

  const label = folderStatusText(t, summary.counts)

  const activeRunning = summary.counts.running > 0
  const startingOnly = !activeRunning && summary.counts.starting > 0
  const backgroundOnly = !activeRunning && !startingOnly && summary.counts.background > 0

  return (
    <SessionIndicator
      status={{
        waiting: summary.counts.waiting,
        failed: summary.counts.failed > 0,
        running: activeRunning,
        interrupted: !summary.hasRunning && summary.counts.interrupted > 0,
        background: backgroundOnly ? { commands: 0, subagents: 0, unnamed: true } : null,
        starting: startingOnly,
        unread: !summary.hasRunning && summary.counts.unread > 0,
      }}
      expiring={null}
      label={label}
      collapseEmpty
    />
  )
}
