/**
 * Native DSH Agent runner for xwork requirements.
 *
 * Runs DSH built-in agents directly inside each requirement's isolated Git Worktree
 * using `origin: 'side'` (hidden from the left native sidebar) and `danger-full-access`
 * permission preset (auto-approved), while streaming reasoning, tool calls, and Markdown
 * output into the exact same requirement chat timeline as external CLI tools.
 *
 * @module @xwork/dsh-projects/dsh-runner
 */

import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import type { Context } from '@deepseek-ai/cordis'
import { installModelSelection, type Agent, type AgentOptions, type AssistantStreamFrame } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createUserMessage, type ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-permission-presets'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { XworkStore } from './store.ts'
import type {
  EffortLevel,
  ProjectRecord,
  RequirementRecord,
  RequirementStep,
  RequirementStreamEvent,
} from './types.ts'

interface ActiveDshAgent {
  readonly sessionId: SessionId
  readonly agent: Agent
  readonly dispose: () => Promise<void>
  readonly cwd: string
  runningTurnId?: string | undefined
  aborted?: boolean | undefined
}

type StreamListener = (event: RequirementStreamEvent) => void

function truncateText(text: string, maxLen = 4000): string {
  return text.length > maxLen ? `${text.slice(0, maxLen)}\n... (已截断)` : text
}

function summarizeToolResult(content: unknown): string {
  if (typeof content === 'string') return truncateText(content)
  if (Array.isArray(content)) {
    const parts: string[] = []
    for (const item of content) {
      if (item !== null && typeof item === 'object' && 'text' in item && typeof (item as { text?: unknown }).text === 'string') {
        parts.push((item as { text: string }).text)
      }
    }
    if (parts.length > 0) return truncateText(parts.join('\n'))
  }
  try {
    return truncateText(JSON.stringify(content, null, 2))
  } catch {
    return String(content)
  }
}

export class DshRequirementRunner {
  private readonly agents = new Map<string, ActiveDshAgent>()
  private readonly liveOutputs = new Map<string, string>()
  private readonly liveSteps = new Map<string, RequirementStep[]>()

  constructor(
    private readonly ctx: Context,
    private readonly store: XworkStore,
    private readonly emit: StreamListener,
  ) {}

  enrichRequirement(requirement: RequirementRecord): RequirementRecord {
    const turns = requirement.turns.map((turn) => {
      if (turn.status !== 'running') return turn
      const liveOutput = this.liveOutputs.get(turn.id)
      const liveStepList = this.liveSteps.get(turn.id)
      if ((liveOutput === undefined || liveOutput === turn.output) && liveStepList === undefined) {
        return turn
      }
      return {
        ...turn,
        ...(liveOutput === undefined ? {} : { output: liveOutput }),
        ...(liveStepList === undefined ? {} : { steps: [...liveStepList] }),
      }
    })
    return { ...requirement, turns }
  }

  /** Dynamically read all available models advertised by DSH's `ctx.llm` runtime. */
  async listAvailableModels(): Promise<string[]> {
    const llm = this.ctx.get('llm')
    if (llm === undefined) return []

    const providers = llm.listProviders()
    const results = await Promise.all(providers.map(async (provider) => {
      try {
        const models = await llm.listModels(provider.id)
        return models.map(model => `${provider.id}/${model.id}`)
      } catch {
        return [] as string[]
      }
    }))

    const deduped = [...new Set(results.flat().filter(Boolean))]
    const defaultSel = this.ctx.get('agentDefaultModel')?.currentSelection()
    if (defaultSel !== undefined) {
      const defaultKey = `${defaultSel.provider}/${defaultSel.model}`
      const idx = deduped.indexOf(defaultKey)
      if (idx > 0) {
        deduped.splice(idx, 1)
        deduped.unshift(defaultKey)
      } else if (idx === -1 && defaultSel.provider !== '' && defaultSel.model !== '') {
        deduped.unshift(defaultKey)
      }
    }
    return deduped
  }

  private async normalizeReasoningEffort(
    provider: string,
    model: string,
    effort: EffortLevel | ReasoningEffortId | undefined,
  ): Promise<ReasoningEffortId | undefined> {
    if (effort === undefined) return undefined
    const llm = this.ctx.get('llm')
    if (llm === undefined) return undefined
    const info = await llm.resolveModelInfo(provider, model).catch(() => undefined)
    const reasoning = info?.reasoning
    if (reasoning === undefined) return undefined
    const requested = effort as ReasoningEffortId
    if (reasoning.efforts.some(entry => entry.id === requested)) {
      return requested
    }
    return reasoning.defaultEffort
  }

  private async resolveModelSelection(
    modelSpec: string | undefined,
    effort: EffortLevel | undefined,
  ): Promise<{ provider: string; model: string; reasoningEffort?: ReasoningEffortId } | undefined> {
    const trimmed = modelSpec?.trim() ?? ''
    const defaultSel = this.ctx.get('agentDefaultModel')?.currentSelection()
    let provider: string | undefined
    let model: string | undefined

    if (trimmed !== '') {
      const slashIdx = trimmed.indexOf('/')
      if (slashIdx > 0) {
        provider = trimmed.slice(0, slashIdx)
        model = trimmed.slice(slashIdx + 1)
      } else {
        // Bare model id: look up owning provider in ctx.llm
        const llm = this.ctx.get('llm')
        if (llm !== undefined) {
          for (const entry of llm.listProviders()) {
            const models = await llm.listModels(entry.id).catch(() => [])
            if (models.some(m => m.id === trimmed)) {
              provider = entry.id
              model = trimmed
              break
            }
          }
        }
        if (provider === undefined && defaultSel !== undefined) {
          provider = defaultSel.provider
          model = trimmed
        }
      }
    }

    if (provider === undefined || model === undefined) {
      if (defaultSel !== undefined) {
        provider = defaultSel.provider
        model = defaultSel.model
      } else {
        const available = await this.listAvailableModels()
        const first = available[0]
        if (first !== undefined) {
          const slashIdx = first.indexOf('/')
          if (slashIdx > 0) {
            provider = first.slice(0, slashIdx)
            model = first.slice(slashIdx + 1)
          }
        }
      }
    }

    if (provider === undefined || model === undefined) return undefined
    const reasoningEffort = await this.normalizeReasoningEffort(
      provider,
      model,
      effort ?? defaultSel?.reasoningEffort,
    )
    return {
      provider,
      model,
      ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
    }
  }

  private async getOrCreateAgent(
    project: ProjectRecord,
    requirement: RequirementRecord,
  ): Promise<ActiveDshAgent> {
    const cwd = requirement.git?.effectiveCwd ?? project.workspaceDir
    const existing = this.agents.get(requirement.id)
    if (existing !== undefined && existing.cwd === cwd) {
      return existing
    }
    if (existing !== undefined) {
      this.agents.delete(requirement.id)
      await existing.dispose().catch(() => undefined)
    }

    const agentsService = this.ctx.get('agents')
    if (agentsService === undefined) {
      throw new Error('DSH Agent 服务未就绪，无法启动内置 Agent')
    }

    await mkdir(cwd, { recursive: true })
    const selection = await this.resolveModelSelection(requirement.model, requirement.effort)
    const agentOptions: AgentOptions = selection === undefined
      ? {}
      : {
        provider: selection.provider,
        model: selection.model,
        ...(selection.reasoningEffort === undefined ? {} : { reasoningEffort: selection.reasoningEffort }),
      }

    const presets = this.ctx.get('agentPresets')
    let resolvedPresetId: string | undefined
    if (presets !== undefined) {
      try {
        resolvedPresetId = (await presets.resolve(undefined)).id
      } catch {
        resolvedPresetId = undefined
      }
    }

    const sessionId = brandString<SessionId>(`xwork-${randomUUID()}`)
    const handle = await agentsService.create({
      sessionId,
      agentOptions,
      meta: {
        cwd,
        // `origin: 'side'` keeps xwork requirement sessions out of the native left sidebar list.
        origin: 'side',
        ...(resolvedPresetId === undefined ? {} : { agentPreset: resolvedPresetId }),
      },
      setup: async (agentCtx) => {
        installModelSelection(agentCtx)
        if (presets !== undefined && resolvedPresetId !== undefined) {
          await presets.mount(agentCtx, resolvedPresetId)
        }
      },
    })

    // Auto-approve all tool calls inside this requirement's isolated Git Worktree (Option A).
    const permissionPresets = this.ctx.get('permissionPresets')
    if (permissionPresets !== undefined) {
      permissionPresets.set(handle.agent.session, 'danger-full-access')
    }

    if (selection !== undefined) {
      handle.agent.model.select(selection)
    }

    const active: ActiveDshAgent = {
      sessionId,
      agent: handle.agent,
      dispose: () => handle.dispose(),
      cwd,
    }
    this.agents.set(requirement.id, active)
    return active
  }

  async startTurn(
    project: ProjectRecord,
    requirement: RequirementRecord,
    prompt: string,
  ): Promise<RequirementRecord> {
    const trimmed = prompt.trim()
    if (trimmed === '') throw new Error('Prompt cannot be empty')
    if (requirement.git?.status === 'merged') {
      throw new Error('该需求已合并并清理独立工作区，请新建需求继续开发')
    }
    const current = this.agents.get(requirement.id)
    if (current?.runningTurnId !== undefined) {
      throw new Error('该需求正在执行中，请等待完成或先点击停止')
    }

    const { requirement: runningReq, turn } = await this.store.appendTurn(project.id, requirement.id, trimmed)
    this.emit({ type: 'status', requirementId: requirement.id, turnId: turn.id, status: 'running', requirement: runningReq })

    void this.executeTurn(project, runningReq, turn.id, trimmed)
    return runningReq
  }

  async startPendingTurn(
    project: ProjectRecord,
    requirement: RequirementRecord,
  ): Promise<RequirementRecord> {
    if (requirement.git?.status === 'merged') {
      throw new Error('该需求已合并并清理独立工作区，请新建需求继续开发')
    }
    const current = this.agents.get(requirement.id)
    if (current?.runningTurnId !== undefined) {
      throw new Error('该需求正在执行中，请等待完成或先点击停止')
    }

    const { requirement: runningReq, turn, prompt } = await this.store.consumePendingMessagesAndAppendTurn(
      project.id,
      requirement.id,
    )
    this.emit({ type: 'status', requirementId: requirement.id, turnId: turn.id, status: 'running', requirement: runningReq })

    void this.executeTurn(project, runningReq, turn.id, prompt)
    return runningReq
  }

  private async executeTurn(
    project: ProjectRecord,
    requirement: RequirementRecord,
    turnId: string,
    prompt: string,
  ): Promise<void> {
    let accumulated = ''
    let active: ActiveDshAgent | undefined
    const steps: RequirementStep[] = []
    const reasoningByKey = new Map<string, string>()
    const toolArgsById = new Map<string, { name: string; args: string }>()
    let turnError: string | undefined
    const getTurnError = (): string | undefined => turnError
    const isAborted = (): boolean => active?.aborted === true

    const upsertStep = (nextStep: RequirementStep): void => {
      const idx = steps.findIndex(item => item.id === nextStep.id)
      if (idx === -1) steps.push(nextStep)
      else steps[idx] = nextStep
      this.liveSteps.set(turnId, [...steps])
    }

    const appendOutput = (text: string): void => {
      if (text.length === 0) return
      accumulated += text
      this.liveOutputs.set(turnId, accumulated)
      this.emit({
        type: 'delta',
        requirementId: requirement.id,
        turnId,
        text,
      })
    }

    let offStream: (() => void) | undefined
    let offSession: (() => void) | undefined
    let offError: (() => void) | undefined

    try {
      active = await this.getOrCreateAgent(project, requirement)
      active.runningTurnId = turnId
      active.aborted = false

      const selection = await this.resolveModelSelection(requirement.model, requirement.effort)
      if (selection !== undefined) {
        active.agent.model.select(selection)
      }

      upsertStep({
        id: 'launch',
        kind: 'status',
        title: '启动 DSH 内置 Agent',
        summary: `${selection !== undefined ? `${selection.provider}/${selection.model}` : '默认模型'} · ${active.cwd}`,
        status: 'completed',
      })
      this.liveOutputs.set(turnId, accumulated)

      offStream = active.agent.ctx.on('agent/assistant-stream', ({ frame }: { frame: AssistantStreamFrame }) => {
        if (frame.type === 'chunk') {
          const chunk = frame.chunk
          if (chunk.type === 'text-delta') {
            appendOutput(chunk.text)
          } else if (chunk.type === 'reasoning-delta') {
            const key = `reasoning-${frame.attemptId}-${chunk.index}`
            const nextText = (reasoningByKey.get(key) ?? '') + chunk.text
            reasoningByKey.set(key, nextText)
            const firstLine = nextText.trim().split('\n')[0]?.slice(0, 80) ?? ''
            upsertStep({
              id: key,
              kind: 'thinking',
              title: '思考过程',
              ...(firstLine === '' ? {} : { summary: firstLine }),
              detail: truncateText(nextText, 6000),
              status: 'running',
            })
          } else if (chunk.type === 'tool-call-delta') {
            const prev = toolArgsById.get(chunk.id) ?? { name: chunk.name ?? 'tool', args: '' }
            const nextName = chunk.name ?? prev.name
            const nextArgs = prev.args + chunk.argumentsDelta
            toolArgsById.set(chunk.id, { name: nextName, args: nextArgs })
            upsertStep({
              id: `tool-${chunk.id}`,
              kind: 'tool',
              title: `工具调用: ${nextName}`,
              ...(nextArgs.trim() === '' ? {} : { detail: truncateText(nextArgs, 3000) }),
              status: 'running',
            })
          } else if (chunk.type === 'block-end') {
            if (chunk.block.type === 'reasoning') {
              const key = `reasoning-${frame.attemptId}-${chunk.index}`
              const prev = steps.find(s => s.id === key)
              if (prev !== undefined) {
                upsertStep({ ...prev, status: 'completed' })
              }
            }
          }
        }
      })

      offSession = active.agent.ctx.on('session/event', (_session, event) => {
        if (event.type === 'tool/result') {
          const callId = event.data.message.source.callId
          const prevTool = toolArgsById.get(callId)
          const stepId = `tool-${callId}`
          const existingStep = steps.find(s => s.id === stepId)
          const outputText = summarizeToolResult(event.data.message.content)
          const isError = event.data.error !== undefined
          upsertStep({
            id: stepId,
            kind: 'tool',
            title: existingStep?.title ?? `工具调用: ${prevTool?.name ?? 'tool'}`,
            ...(existingStep?.detail === undefined ? {} : { detail: existingStep.detail }),
            ...(outputText === '' ? {} : { output: outputText }),
            status: isError ? 'failed' : 'completed',
          })
        }
      })

      offError = active.agent.ctx.on('agent/error', ({ error }) => {
        turnError = error instanceof Error ? error.message : String(error)
      })

      const userMessage = createUserMessage({
        content: [{ type: 'text', text: prompt }],
        source: { kind: 'user' },
      })
      active.agent.followup(userMessage)
      await active.agent.whenIdle()

      const abortedNow = isAborted()
      const finalError = getTurnError()
      // Mark any still-running thinking steps as completed
      for (let i = 0; i < steps.length; i++) {
        const s = steps[i]
        if (s !== undefined && s.status === 'running') {
          steps[i] = { ...s, status: abortedNow ? 'failed' : 'completed' }
        }
      }

      const finalStatus = abortedNow
        ? 'aborted'
        : finalError !== undefined
          ? 'failed'
          : 'completed'
      const finished = await this.store.finishTurn(project.id, requirement.id, turnId, {
        output: accumulated,
        steps: [...steps],
        status: finalStatus,
        ...(finalError === undefined ? {} : { error: finalError }),
      })
      this.emit({
        type: finalStatus === 'failed' ? 'error' : 'done',
        requirementId: requirement.id,
        turnId,
        status: finalStatus,
        ...(finalError === undefined ? {} : { error: finalError }),
        ...(finished === undefined ? {} : { requirement: finished }),
      })
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      const status = active?.aborted ? 'aborted' : 'failed'
      const finished = await this.store.finishTurn(project.id, requirement.id, turnId, {
        output: accumulated,
        steps: [...steps],
        status,
        ...(status === 'failed' ? { error: message } : {}),
      })
      this.emit({
        type: status === 'failed' ? 'error' : 'done',
        requirementId: requirement.id,
        turnId,
        status,
        ...(status === 'failed' ? { error: message } : {}),
        ...(finished === undefined ? {} : { requirement: finished }),
      })
    } finally {
      offStream?.()
      offSession?.()
      offError?.()
      this.liveOutputs.delete(turnId)
      this.liveSteps.delete(turnId)
      if (active !== undefined) {
        active.runningTurnId = undefined
      }
    }
  }

  abort(requirementId: string): boolean {
    const active = this.agents.get(requirementId)
    if (active === undefined || active.runningTurnId === undefined) return false
    active.aborted = true
    active.agent.cancel({ kind: 'user' })
    return true
  }

  async disposeRequirement(requirementId: string): Promise<void> {
    const active = this.agents.get(requirementId)
    if (active === undefined) return
    this.agents.delete(requirementId)
    active.aborted = true
    active.agent.cancel({ kind: 'disposed' })
    await active.dispose().catch(() => undefined)
  }

  async disposeAll(): Promise<void> {
    const ids = Array.from(this.agents.keys())
    await Promise.all(ids.map(id => this.disposeRequirement(id)))
  }
}
