import type { InjectedContext } from '@shared/thread-user'
import type { PromptBlock, SessionTarget } from '../connection'
import { isRecord } from './configured-mcp'

const CONTEXTUAL_USER_PREFIXES = [
  '# agents.md instructions for ',
  '<instructions>',
  '<user_instructions>',
  '<environment_context>',
  '<environments>',
  '<additional_context>',
  '<agent_message_board>',
  '<skill>',
  '<user_shell_command>',
  '<turn_aborted>',
  '<subagent_notification>',
  '<internal_context>',
  '<recommended_plugins>',
  '<permissions instructions>',
]

function openingTag(text: string): string {
  return text.trimStart().slice(0, 64).toLowerCase()
}

export function isContextualUserText(text: string): boolean {
  const lower = openingTag(text)
  return CONTEXTUAL_USER_PREFIXES.some((prefix) => lower.startsWith(prefix))
}

function sourceOf(text: string, role: string, kind: unknown): InjectedContext['source'] {
  const start = openingTag(text)
  if (kind === 'model.base_instructions') return 'base'
  if (start.startsWith('# agents.md instructions') || start.startsWith('<user_instructions>'))
    return 'project'
  if (start.startsWith('<environment_context>') || start.startsWith('<environments>'))
    return 'environment'
  if (start.startsWith('<permissions instructions>')) return 'permissions'
  if (start.startsWith('<skill>') || start.startsWith('<skills_instructions>')) return 'skills'
  if (role === 'system') return 'base'
  return role === 'developer' ? 'developer' : 'context'
}

/** Reads only input text up to the first model output of a newly created thread. */
export class CodexInitialContext {
  private sections: InjectedContext[] = []
  private finished = false
  private published = 0
  private readonly userText = new Set<string>()

  constructor(
    private readonly turnId: string,
    prompt: readonly PromptBlock[],
  ) {
    // A user may paste an instruction block, including the same tags Codex uses.
    for (const block of prompt) {
      if (block.type === 'text' && isContextualUserText(block.text)) {
        this.userText.add(block.text.trim())
      }
    }
  }

  reset(): void {
    this.sections = []
    this.finished = false
    this.published = 0
  }

  private add(source: InjectedContext['source'], text: unknown): void {
    if (typeof text !== 'string' || !text.trim()) return
    if (this.sections.some((section) => section.text === text)) return
    this.sections.push({ source, text })
  }

  read(type: string | null, payload: Record<string, unknown>, modelOutput: boolean): void {
    if (this.finished) return
    if (modelOutput || type === 'compacted' || type === 'token_usage_record') {
      this.finished = true
      return
    }
    if (type === 'session_meta') {
      const base = payload.base_instructions
      this.add('base', isRecord(base) ? base.text : base)
      return
    }
    if (type === 'turn_context' || (type === 'event_msg' && payload.type === 'task_started')) {
      if (typeof payload.turn_id === 'string' && payload.turn_id !== this.turnId) {
        this.finished = true
        return
      }
      const mode = payload.collaboration_mode
      if (isRecord(mode) && isRecord(mode.settings)) {
        this.add('developer', mode.settings.developer_instructions)
      }
      return
    }
    if (type !== 'response_item' || payload.type !== 'message') return
    const role = payload.role
    if (role !== 'developer' && role !== 'system' && role !== 'user') return
    const meta = payload.internal_chat_message_metadata_passthrough
    if (isRecord(meta) && typeof meta.turn_id === 'string' && meta.turn_id !== this.turnId) {
      this.finished = true
      return
    }
    const kinds =
      isRecord(meta) && Array.isArray(meta.content_item_kinds) ? meta.content_item_kinds : []
    if (!Array.isArray(payload.content)) return
    for (const [i, part] of payload.content.entries()) {
      if (!isRecord(part) || part.type !== 'input_text' || typeof part.text !== 'string') continue
      if (role === 'user') {
        if (this.userText.has(part.text.trim())) continue
        if (!isContextualUserText(part.text) && kinds[i] !== 'model.base_instructions') continue
      }
      this.add(sourceOf(part.text, role, kinds[i]), part.text)
    }
  }

  /** A delayed rollout flush must never update the next turn or a replacement prompt. */
  publish(target: SessionTarget | undefined): boolean {
    if (!target || this.sections.length === this.published) return this.finished
    const { thread } = target.context()
    const id = thread.order.find((key) => thread.byId[key]?.kind === 'user')
    const entry = id ? thread.byId[id] : undefined
    if (
      entry?.kind !== 'user' ||
      entry.agentRef !== this.turnId ||
      entry.from ||
      entry.kettu ||
      entry.approval
    )
      return true
    const injectedContext = this.sections.slice()
    target.apply({
      patches: [{ op: 'entry.update', id: entry.id, changes: { injectedContext } }],
      effects: [],
    })
    this.published = injectedContext.length
    return this.finished
  }
}
