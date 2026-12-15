/**
 * OAR runtime discovery and multi-turn execution engine for external AI CLIs
 * (antigravity, codex, claude).
 *
 * @module @xwork/dsh-projects/oar-runner
 */

import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { access, constants, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { promisify } from 'node:util'
import { defaultRuntimes, type Session } from '@botiverse/oar'
import { awaitTurnEnd } from '@botiverse/oar/observe'
import type { XworkStore } from './store.ts'
import type {
  AiToolDescriptor,
  EffortLevel,
  OarToolId,
  ProjectRecord,
  RequirementRecord,
  RequirementStep,
  RequirementStreamEvent,
} from './types.ts'

function summarizeToolParameters(parameters: Record<string, unknown> | undefined): string | undefined {
  if (parameters === undefined) return undefined
  for (const key of ['Path', 'path', 'TargetFile', 'CommandLine', 'command', 'Query', 'query', 'Url', 'url', 'DirectoryPath', 'SearchPath']) {
    const val = parameters[key]
    if (typeof val === 'string' && val.trim() !== '') {
      return val.trim().length > 90 ? `${val.trim().slice(0, 90)}...` : val.trim()
    }
  }
  const firstString = Object.values(parameters).find(v => typeof v === 'string' && v.trim() !== '')
  if (typeof firstString === 'string') {
    return firstString.trim().length > 90 ? `${firstString.trim().slice(0, 90)}...` : firstString.trim()
  }
  return undefined
}

const execFileAsync = promisify(execFile)

async function resolveAgyCli(): Promise<{ binaryPath: string; version?: string } | undefined> {
  const pathEntries = (process.env.PATH ?? '')
    .split(delimiter)
    .filter(entry => entry.trim() !== '')
    .map(entry => join(entry, 'agy'))
  const candidates = [
    process.env.XWORK_AGY_BIN,
    ...pathEntries,
    join(homedir(), '.local', 'bin', 'agy'),
    join(homedir(), 'Library', 'Application Support', 'Antigravity', 'bin', 'agy'),
    join(homedir(), '.antigravity', 'antigravity', 'bin', 'agy'),
    join(homedir(), '.gemini', 'antigravity', 'bin', 'agy'),
  ].filter((value): value is string => value !== undefined && value.trim() !== '')

  let binaryPath: string | undefined
  for (const candidate of candidates) {
    try {
      await access(candidate, constants.X_OK)
      binaryPath = candidate
      break
    } catch {
      // Continue checking next candidate path.
    }
  }
  if (binaryPath === undefined) return undefined

  let version: string | undefined
  try {
    const { stdout } = await execFileAsync(binaryPath, ['--version'], { timeout: 5_000 })
    const line = stdout.trim().split('\n')[0]?.trim()
    if (line !== undefined && line.length > 0) version = line
  } catch {
    // Version probe is optional.
  }

  return {
    binaryPath,
    ...(version === undefined ? {} : { version }),
  }
}

const DEFAULT_TOOL_EFFORT: EffortLevel = 'medium'

const OAR_TOOLS: readonly {
  readonly id: OarToolId
  readonly label: string
  readonly installHint: string
  readonly defaultModels: readonly string[]
  readonly defaultEffort: EffortLevel
  readonly efforts: readonly EffortLevel[]
}[] = [
  {
    id: 'antigravity',
    label: 'Antigravity',
    installHint: 'curl -fsSL https://antigravity.google/cli/install.sh | bash',
    defaultModels: [
      'Gemini 4 Neon',
      'Gemini 4 Carbon',
      'Gemini 4 Hydrogen',
      'Orchestrator',
      'Claude Opus 5.5',
      'Claude Sonnet 5.5',
    ],
    defaultEffort: DEFAULT_TOOL_EFFORT,
    efforts: ['low', 'medium', 'high', 'xhigh'],
  },
  {
    id: 'codex',
    label: 'Codex',
    installHint: 'npm i -g @openai/codex && codex login',
    defaultModels: ['gpt-5.3-codex', 'gpt-5.2-codex', 'o3'],
    defaultEffort: DEFAULT_TOOL_EFFORT,
    efforts: ['low', 'medium', 'high', 'xhigh'],
  },
  {
    id: 'claude',
    label: 'Claude Code',
    installHint: 'npm i -g @anthropic-ai/claude-code && claude',
    defaultModels: ['claude-sonnet-4-5', 'claude-opus-4-5', 'claude-haiku-4-5'],
    defaultEffort: DEFAULT_TOOL_EFFORT,
    efforts: ['low', 'medium', 'high'],
  },
]

const DSH_AGENT_DESCRIPTOR: AiToolDescriptor = {
  id: 'dsh-agent',
  label: 'DSH 内置 Agent',
  kind: 'dsh',
  installed: true,
  detail: '复用 dsh 已配置的 DeepSeek / Pi-AI 模型与工作区会话',
  defaultModels: [],
  defaultEffort: DEFAULT_TOOL_EFFORT,
  effortSource: 'default',
  efforts: ['low', 'medium', 'high'],
}

export function supportedEffortsForTool(toolId: string): readonly EffortLevel[] | undefined {
  if (toolId === DSH_AGENT_DESCRIPTOR.id) return DSH_AGENT_DESCRIPTOR.efforts
  return OAR_TOOLS.find(item => item.id === toolId)?.efforts
}

/** Map clean UI model name + effort level to the exact `--model` slug expected by `agy` CLI. */
export function resolveAgyCliModelFlag(model: string | undefined, effort: EffortLevel | undefined): string | undefined {
  const raw = model?.trim()
  if (raw === undefined || raw === '') return undefined
  const level = effort ?? 'medium'
  const clampedNoXhigh = level === 'xhigh' ? 'high' : level
  switch (raw.toLowerCase()) {
    case 'gemini 4 neon':
      return `gemini-4-neon-${level}`
    case 'gemini 4 carbon':
      return `gemini-4-carbon-${clampedNoXhigh}`
    case 'gemini 4 hydrogen':
      return `gemini-4-hydrogen-${level}`
    case 'orchestrator':
      if (level === 'low') return 'gemini-pro-orchestrator-argon'
      if (level === 'high' || level === 'xhigh') return 'gemini-pro-orchestrator-neon'
      return 'gemini-pro-orchestrator'
    case 'claude opus 5.5':
      return `claude-opus-5-5-${clampedNoXhigh}`
    case 'claude sonnet 5.5':
      return `claude-sonnet-5-5-${clampedNoXhigh}`
    default:
      return raw
  }
}

/** Return safe non-interactive launch arguments for each external CLI tool. */
export function defaultLaunchArgsForTool(tool: OarToolId): string[] {
  switch (tool) {
    case 'codex':
      return ['-c', 'sandbox_mode="workspace-write"']
    case 'claude':
      return ['--permission-mode', 'acceptEdits', '--permission-prompts', 'none']
    case 'antigravity':
      return []
  }
}

interface ActiveSessionState {
  session: Session
  tool: OarToolId
  cwd: string
  model?: string | undefined
  effort?: string | undefined
  runningTurnId?: string | undefined
}

type StreamListener = (event: RequirementStreamEvent) => void

export class OarRequirementRunner {
  private readonly sessions = new Map<string, ActiveSessionState>()
  private readonly agyProcesses = new Map<string, ChildProcess>()
  private readonly agyConversationIds = new Map<string, string>()
  private readonly liveOutputs = new Map<string, string>()
  private readonly liveSteps = new Map<string, RequirementStep[]>()
  private readonly listeners = new Map<string, Set<StreamListener>>()
  private readonly store: XworkStore

  constructor(store: XworkStore) {
    this.store = store
  }

  /** Overlay in-progress streaming output and steps onto a persisted requirement record. */
  enrichRequirement(requirement: RequirementRecord): RequirementRecord {
    const turns = requirement.turns.map((turn) => {
      if (turn.status !== 'running') return turn
      const liveOutput = this.liveOutputs.get(turn.id)
      const liveStepList = this.liveSteps.get(turn.id)
      if (
        (liveOutput === undefined || liveOutput === turn.output)
        && liveStepList === undefined
      ) {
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

  /** Probe local installations for all supported AI tools (DSH models come live from `ctx.llm`). */
  async probeTools(dshCatalogModels?: readonly string[]): Promise<AiToolDescriptor[]> {
    const checkedAt = new Date().toISOString()
    const [customModelMap, customEffortMap] = await Promise.all([
      this.store.getToolModels(),
      this.store.getToolEfforts(),
    ])

    const resolveModels = (
      toolId: 'antigravity' | 'codex' | 'claude' | 'dsh-agent',
      fallbackDefaults: readonly string[],
    ): { models: readonly string[]; source: 'custom' | 'default'; customModels?: readonly string[] } => {
      const configured = customModelMap[toolId]
      if (configured !== undefined && configured.length > 0) {
        return {
          models: configured,
          source: 'custom',
          customModels: configured,
        }
      }
      return { models: fallbackDefaults, source: 'default' }
    }

    const resolveEffort = (
      toolId: 'antigravity' | 'codex' | 'claude' | 'dsh-agent',
      supported: readonly EffortLevel[],
      fallbackDefault: EffortLevel,
    ): { defaultEffort: EffortLevel; effortSource: 'custom' | 'default' } => {
      const configured = customEffortMap[toolId]
      if (configured !== undefined && supported.includes(configured)) {
        return { defaultEffort: configured, effortSource: 'custom' }
      }
      return { defaultEffort: fallbackDefault, effortSource: 'default' }
    }

    const probed = await Promise.all(OAR_TOOLS.map(async (meta): Promise<AiToolDescriptor> => {
      const resolved = resolveModels(meta.id, meta.defaultModels)
      const resolvedEffort = resolveEffort(meta.id, meta.efforts, meta.defaultEffort)
      try {
        const runtime = defaultRuntimes.require(meta.id)
        const installation = await runtime.installation?.()
        if (installation?.kind === 'available') {
          const version = 'version' in installation && typeof installation.version === 'string'
            ? installation.version
            : undefined
          const binaryPath = 'binaryPath' in installation && typeof installation.binaryPath === 'string'
            ? installation.binaryPath
            : 'executable' in installation && typeof installation.executable === 'string'
              ? installation.executable
              : undefined
          return {
            id: meta.id,
            label: meta.label,
            kind: 'oar',
            installed: true,
            ...(version === undefined ? {} : { version }),
            ...(binaryPath === undefined ? {} : { binaryPath }),
            installHint: meta.installHint,
            checkedAt,
            modelsSource: resolved.source,
            ...(resolved.customModels === undefined ? {} : { customModels: resolved.customModels }),
            defaultModels: resolved.models,
            defaultEffort: resolvedEffort.defaultEffort,
            effortSource: resolvedEffort.effortSource,
            efforts: meta.efforts,
          }
        }
        if (meta.id === 'antigravity') {
          const agyCli = await resolveAgyCli()
          if (agyCli !== undefined) {
            return {
              id: meta.id,
              label: meta.label,
              kind: 'oar',
              installed: true,
              ...(agyCli.version === undefined ? {} : { version: agyCli.version }),
              binaryPath: agyCli.binaryPath,
              detail: '已检测到本机 Antigravity CLI (agy)',
              installHint: meta.installHint,
              checkedAt,
              modelsSource: resolved.source,
              ...(resolved.customModels === undefined ? {} : { customModels: resolved.customModels }),
              defaultModels: resolved.models,
              defaultEffort: resolvedEffort.defaultEffort,
              effortSource: resolvedEffort.effortSource,
              efforts: meta.efforts,
            }
          }
        }
        return {
          id: meta.id,
          label: meta.label,
          kind: 'oar',
          installed: false,
          detail: installation?.kind === 'unsupported' ? '当前平台不支持该 CLI' : '未检测到本地 CLI 安装',
          installHint: meta.installHint,
          checkedAt,
          modelsSource: resolved.source,
          ...(resolved.customModels === undefined ? {} : { customModels: resolved.customModels }),
          defaultModels: resolved.models,
          defaultEffort: resolvedEffort.defaultEffort,
          effortSource: resolvedEffort.effortSource,
          efforts: meta.efforts,
        }
      } catch (error: unknown) {
        return {
          id: meta.id,
          label: meta.label,
          kind: 'oar',
          installed: false,
          detail: error instanceof Error ? error.message : String(error),
          installHint: meta.installHint,
          checkedAt,
          modelsSource: resolved.source,
          ...(resolved.customModels === undefined ? {} : { customModels: resolved.customModels }),
          defaultModels: resolved.models,
          defaultEffort: resolvedEffort.defaultEffort,
          effortSource: resolvedEffort.effortSource,
          efforts: meta.efforts,
        }
      }
    }))
    const liveDshDefaults = dshCatalogModels !== undefined && dshCatalogModels.length > 0
      ? dshCatalogModels
      : DSH_AGENT_DESCRIPTOR.defaultModels
    const dshResolved = resolveModels('dsh-agent', liveDshDefaults)
    const dshResolvedEffort = resolveEffort('dsh-agent', DSH_AGENT_DESCRIPTOR.efforts, DSH_AGENT_DESCRIPTOR.defaultEffort)
    return [
      ...probed,
      {
        ...DSH_AGENT_DESCRIPTOR,
        checkedAt,
        modelsSource: dshResolved.source === 'custom'
          ? 'custom'
          : (dshCatalogModels !== undefined && dshCatalogModels.length > 0 ? 'auto' : 'default'),
        ...(dshResolved.customModels === undefined ? {} : { customModels: dshResolved.customModels }),
        defaultModels: dshResolved.models,
        defaultEffort: dshResolvedEffort.defaultEffort,
        effortSource: dshResolvedEffort.effortSource,
      },
    ]
  }

  subscribe(requirementId: string, listener: StreamListener): () => void {
    let bucket = this.listeners.get(requirementId)
    if (bucket === undefined) {
      bucket = new Set()
      this.listeners.set(requirementId, bucket)
    }
    bucket.add(listener)
    return () => {
      bucket.delete(listener)
      if (bucket.size === 0) this.listeners.delete(requirementId)
    }
  }

  emitEvent(event: RequirementStreamEvent): void {
    this.emit(event)
  }

  private emit(event: RequirementStreamEvent): void {
    const bucket = this.listeners.get(event.requirementId)
    if (bucket === undefined) return
    for (const listener of bucket) {
      try {
        listener(event)
      } catch {
        // Ignore individual listener failures so other SSE subscribers continue receiving output.
      }
    }
  }

  private async ensureWorkspaceDir(cwd: string): Promise<void> {
    const info = await stat(cwd)
    if (!info.isDirectory()) {
      throw new Error(`Workspace path is not a directory: ${cwd}`)
    }
  }

  private resolveEffectiveCwd(project: ProjectRecord, requirement: RequirementRecord): string {
    return requirement.git?.effectiveCwd ?? project.workspaceDir
  }

  private async getOrCreateSession(
    requirement: RequirementRecord,
    project: ProjectRecord,
  ): Promise<ActiveSessionState> {
    const cwd = this.resolveEffectiveCwd(project, requirement)
    const existing = this.sessions.get(requirement.id)
    if (
      existing !== undefined
      && existing.tool === requirement.tool
      && existing.cwd === cwd
      && existing.model === requirement.model
      && existing.effort === requirement.effort
    ) {
      return existing
    }
    if (existing !== undefined) {
      this.sessions.delete(requirement.id)
      await existing.session.dispose().catch(() => undefined)
    }

    if (requirement.tool === 'dsh-agent') {
      throw new Error('dsh-agent requirements run through native dsh sessions, not OAR')
    }

    await this.ensureWorkspaceDir(cwd)
    const runtime = defaultRuntimes.require(requirement.tool)
    const installation = await runtime.installation?.()
    if (installation === undefined || installation.kind !== 'available') {
      throw new Error(`AI 工具 "${requirement.tool}" 未在本机安装或不可用，请先安装并登录对应 CLI`)
    }

    const session = await runtime.session(installation, {
      cwd,
      ...(requirement.model === undefined ? {} : { model: requirement.model }),
      ...(requirement.effort === undefined ? {} : { effort: requirement.effort }),
      launchArgs: defaultLaunchArgsForTool(requirement.tool),
    })

    const state: ActiveSessionState = {
      session,
      tool: requirement.tool,
      cwd,
      ...(requirement.model === undefined ? {} : { model: requirement.model }),
      ...(requirement.effort === undefined ? {} : { effort: requirement.effort }),
    }
    this.sessions.set(requirement.id, state)
    return state
  }

  /** Emit an updated snapshot to SSE subscribers (e.g. after pending messages change). */
  notifySnapshot(requirement: RequirementRecord): void {
    this.emit({
      type: 'snapshot',
      requirementId: requirement.id,
      requirement: this.enrichRequirement(requirement),
    })
  }

  /** Start a prompt turn asynchronously and stream text deltas to SSE subscribers. */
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
    const current = this.sessions.get(requirement.id)
    if (current?.runningTurnId !== undefined || this.agyProcesses.has(requirement.id)) {
      throw new Error('该需求正在执行中，请等待完成或先点击停止')
    }

    const { requirement: runningReq, turn } = await this.store.appendTurn(project.id, requirement.id, trimmed)
    this.emit({ type: 'status', requirementId: requirement.id, turnId: turn.id, status: 'running', requirement: runningReq })

    void this.executeTurn(project, runningReq, turn.id, trimmed)
    return runningReq
  }

  /** Consume queued pending messages and start a single prompt turn asynchronously. */
  async startPendingTurn(
    project: ProjectRecord,
    requirement: RequirementRecord,
  ): Promise<RequirementRecord> {
    if (requirement.git?.status === 'merged') {
      throw new Error('该需求已合并并清理独立工作区，请新建需求继续开发')
    }
    const current = this.sessions.get(requirement.id)
    if (current?.runningTurnId !== undefined || this.agyProcesses.has(requirement.id)) {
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

  private async executeAgyCliTurn(
    project: ProjectRecord,
    requirement: RequirementRecord,
    turnId: string,
    prompt: string,
    binaryPath: string,
  ): Promise<void> {
    const cwd = this.resolveEffectiveCwd(project, requirement)
    await this.ensureWorkspaceDir(cwd)
    const args: string[] = ['-p', prompt, '--dangerously-skip-permissions', '--output-format', 'stream-json']
    const resolvedModel = resolveAgyCliModelFlag(requirement.model, requirement.effort)
    if (resolvedModel !== undefined) {
      args.push('--model', resolvedModel)
    }
    const existingConvId = this.agyConversationIds.get(requirement.id)
    if (existingConvId !== undefined) {
      args.push('--conversation', existingConvId)
    } else if (requirement.turns.length > 1) {
      args.push('--continue')
    }

    let accumulated = ''
    let stderrText = ''
    let lineBuffer = ''
    let sawTextDelta = false
    let aborted = false
    const steps: RequirementStep[] = [
      {
        id: 'launch',
        kind: 'status',
        title: '启动 Antigravity CLI',
        summary: `${resolvedModel ?? '默认模型'} · ${cwd}`,
        detail: `${binaryPath} ${args.filter((_, i) => i !== 1).join(' ')}`,
        status: 'running',
      },
    ]
    this.liveOutputs.set(turnId, accumulated)
    this.liveSteps.set(turnId, [...steps])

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

    const handleJsonLine = (rawLine: string): void => {
      const trimmed = rawLine.trim()
      if (trimmed === '') return
      let parsed: Record<string, unknown>
      try {
        parsed = JSON.parse(trimmed) as Record<string, unknown>
      } catch {
        appendOutput(`${rawLine}\n`)
        return
      }

      const eventType = parsed.event
      if (typeof parsed.conversation_id === 'string' && parsed.conversation_id !== '') {
        this.agyConversationIds.set(requirement.id, parsed.conversation_id)
      }

      if (eventType === 'init') {
        const init = parsed.init as { model?: string; cwd?: string } | undefined
        upsertStep({
          id: 'launch',
          kind: 'status',
          title: '已连接 Antigravity',
          summary: `${init?.model ?? resolvedModel ?? '默认模型'} · ${init?.cwd ?? project.workspaceDir}`,
          detail: `${binaryPath} ${args.filter((_, i) => i !== 1).join(' ')}`,
          status: 'completed',
        })
        return
      }

      if (eventType === 'step_update') {
        const step = parsed.step_update as {
          conversation_id?: string
          step_index?: number
          state?: string
          step_type?: string
          text_delta?: string
          thinking_delta?: string
          tool_name?: string
          duration_seconds?: number
          usage?: { thinking_tokens?: number; output_tokens?: number }
          tool_info?: {
            name?: string
            parameters?: Record<string, unknown>
            output?: string
          }
          error?: string
        } | undefined
        if (step === undefined) return
        if (typeof step.conversation_id === 'string' && step.conversation_id !== '') {
          this.agyConversationIds.set(requirement.id, step.conversation_id)
        }

        const stepId = `step-${String(step.step_index ?? steps.length)}`
        const isDone = step.state === 'DONE'

        if (typeof step.thinking_delta === 'string' && step.thinking_delta.length > 0) {
          const prev = steps.find(item => item.id === `${stepId}-think`)
          const detail = (prev?.detail ?? '') + step.thinking_delta
          upsertStep({
            id: `${stepId}-think`,
            kind: 'thinking',
            title: '思考过程',
            summary: detail.replace(/\s+/gu, ' ').slice(0, 72),
            detail,
            status: isDone ? 'completed' : 'running',
            ...(step.duration_seconds === undefined ? {} : { durationSeconds: step.duration_seconds }),
          })
        }

        if (typeof step.text_delta === 'string' && step.text_delta.length > 0) {
          sawTextDelta = true
          appendOutput(step.text_delta)
        } else if (step.step_type === 'agent_response' && isDone && (step.usage?.thinking_tokens ?? 0) > 0) {
          const existingThink = steps.find(item => item.id === `${stepId}-think`)
          if (existingThink === undefined) {
            upsertStep({
              id: `${stepId}-think`,
              kind: 'thinking',
              title: '思考推理',
              summary: `${String(step.usage?.thinking_tokens)} thinking tokens`,
              status: 'completed',
              ...(step.duration_seconds === undefined ? {} : { durationSeconds: step.duration_seconds }),
            })
          } else {
            upsertStep({
              ...existingThink,
              status: 'completed',
              ...(step.duration_seconds === undefined ? {} : { durationSeconds: step.duration_seconds }),
            })
          }
        }

        if (step.step_type === 'tool' || step.tool_name !== undefined || step.tool_info !== undefined) {
          const toolName = step.tool_name ?? step.tool_info?.name ?? step.step_type ?? 'tool'
          const params = step.tool_info?.parameters
          const summary = summarizeToolParameters(params)
          const detail = params !== undefined ? JSON.stringify(params, null, 2) : undefined
          const output = step.tool_info?.output
          const failed = typeof step.error === 'string' && step.error.trim() !== ''
          upsertStep({
            id: stepId,
            kind: 'tool',
            title: toolName,
            ...(summary === undefined ? {} : { summary }),
            ...(detail === undefined ? {} : { detail }),
            ...(output === undefined ? {} : { output }),
            status: failed ? 'failed' : isDone ? 'completed' : 'running',
            ...(step.duration_seconds === undefined ? {} : { durationSeconds: step.duration_seconds }),
          })
        }

        if (typeof step.error === 'string' && step.error.trim() !== '') {
          appendOutput(`\n[错误] ${step.error}\n`)
        }
        return
      }

      if (eventType === 'result') {
        const result = parsed.result as {
          conversation_id?: string
          status?: string
          response?: string
          duration_seconds?: number
          error?: string
        } | undefined
        if (result === undefined) return
        if (typeof result.conversation_id === 'string' && result.conversation_id !== '') {
          this.agyConversationIds.set(requirement.id, result.conversation_id)
        }
        if (!sawTextDelta && typeof result.response === 'string' && result.response.length > 0) {
          appendOutput(result.response)
        }
        if (typeof result.error === 'string' && result.error.trim() !== '') {
          appendOutput(`\n[错误] ${result.error}\n`)
        }
        upsertStep({
          id: 'finish',
          kind: 'status',
          title: result.status === 'SUCCESS' ? '执行完成' : `结束 (${result.status ?? 'DONE'})`,
          ...(result.duration_seconds === undefined ? {} : {
            summary: `总耗时 ${result.duration_seconds.toFixed(1)}s`,
            durationSeconds: result.duration_seconds,
          }),
          status: result.status === 'SUCCESS' ? 'completed' : 'failed',
        })
      }
    }

    const child = spawn(binaryPath, args, {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    this.agyProcesses.set(requirement.id, child)

    child.stdout.on('data', (chunk: Buffer) => {
      lineBuffer += chunk.toString('utf8')
      let newlineIdx = lineBuffer.indexOf('\n')
      while (newlineIdx !== -1) {
        const line = lineBuffer.slice(0, newlineIdx)
        lineBuffer = lineBuffer.slice(newlineIdx + 1)
        handleJsonLine(line)
        newlineIdx = lineBuffer.indexOf('\n')
      }
    })
    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8')
      stderrText += text
      appendOutput(text)
    })

    await new Promise<void>((resolvePromise) => {
      child.once('error', (error) => {
        void (async () => {
          this.agyProcesses.delete(requirement.id)
          this.liveOutputs.delete(turnId)
          this.liveSteps.delete(turnId)
          const message = error.message
          const finished = await this.store.finishTurn(project.id, requirement.id, turnId, {
            output: accumulated || stderrText,
            steps: [...steps],
            status: 'failed',
            error: message,
          })
          this.emit({
            type: 'error',
            requirementId: requirement.id,
            turnId,
            status: 'failed',
            error: message,
            ...(finished === undefined ? {} : { requirement: finished }),
          })
          resolvePromise()
        })()
      })
      child.once('close', (code, signal) => {
        void (async () => {
          if (lineBuffer.trim() !== '') {
            handleJsonLine(lineBuffer)
            lineBuffer = ''
          }
          this.agyProcesses.delete(requirement.id)
          this.liveOutputs.delete(turnId)
          this.liveSteps.delete(turnId)
          aborted = signal === 'SIGTERM' || signal === 'SIGINT' || signal === 'SIGKILL'
          const status = aborted ? 'aborted' : code === 0 ? 'completed' : 'failed'
          const output = accumulated.trim() !== '' ? accumulated : stderrText
          const errorText = status === 'failed'
            ? (stderrText.trim() || `agy exited with code ${String(code)}`)
            : undefined
          const finished = await this.store.finishTurn(project.id, requirement.id, turnId, {
            output,
            steps: [...steps],
            status,
            ...(errorText === undefined ? {} : { error: errorText }),
          })
          this.emit({
            type: status === 'failed' ? 'error' : 'done',
            requirementId: requirement.id,
            turnId,
            status,
            ...(errorText === undefined ? {} : { error: errorText }),
            ...(finished === undefined ? {} : { requirement: finished }),
          })
          resolvePromise()
        })()
      })
    })
  }

  private async executeTurn(
    project: ProjectRecord,
    requirement: RequirementRecord,
    turnId: string,
    prompt: string,
  ): Promise<void> {
    if (requirement.tool === 'antigravity') {
      const runtime = defaultRuntimes.require('antigravity')
      const installation = await runtime.installation?.().catch(() => undefined)
      if (installation?.kind !== 'available') {
        const agyCli = await resolveAgyCli()
        if (agyCli !== undefined) {
          await this.executeAgyCliTurn(project, requirement, turnId, prompt, agyCli.binaryPath)
          return
        }
      }
    }
    let accumulated = ''
    let state: ActiveSessionState | undefined
    let unsubscribe: (() => void) | undefined

    try {
      state = await this.getOrCreateSession(requirement, project)
      state.runningTurnId = turnId
      const session = state.session

      unsubscribe = session.events((event) => {
        if (event.sessionId !== session.id || event.agentPath.length !== 0) return
        if (event.kind === 'text_delta' && event.text.length > 0) {
          accumulated += event.text
          this.liveOutputs.set(turnId, accumulated)
          this.emit({
            type: 'delta',
            requirementId: requirement.id,
            turnId,
            text: event.text,
          })
        }
      }, { cursor: { sessionId: session.id, afterSeq: -1 } })

      const inputId = randomUUID()
      const admitted = await session.prompt(prompt, { inputId })
      if (admitted.kind === 'rejected') {
        const message = `任务被运行时拒绝 (${admitted.code})`
        const finished = await this.store.finishTurn(project.id, requirement.id, turnId, {
          output: accumulated,
          status: 'failed',
          error: message,
        })
        this.emit({
          type: 'error',
          requirementId: requirement.id,
          turnId,
          status: 'failed',
          error: message,
          ...(finished === undefined ? {} : { requirement: finished }),
        })
        return
      }

      const outcome = await awaitTurnEnd(session, admitted.seq, inputId)
      const status = outcome.kind === 'completed'
        ? 'completed'
        : outcome.kind === 'aborted'
          ? 'aborted'
          : 'failed'
      const errorText = outcome.kind === 'failed' ? `执行失败 (${outcome.failure})` : undefined
      const finished = await this.store.finishTurn(project.id, requirement.id, turnId, {
        output: accumulated,
        status,
        ...(errorText === undefined ? {} : { error: errorText }),
      })
      this.emit({
        type: 'done',
        requirementId: requirement.id,
        turnId,
        status,
        ...(errorText === undefined ? {} : { error: errorText }),
        ...(finished === undefined ? {} : { requirement: finished }),
      })
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      const finished = await this.store.finishTurn(project.id, requirement.id, turnId, {
        output: accumulated,
        status: 'failed',
        error: message,
      })
      this.emit({
        type: 'error',
        requirementId: requirement.id,
        turnId,
        status: 'failed',
        error: message,
        ...(finished === undefined ? {} : { requirement: finished }),
      })
    } finally {
      unsubscribe?.()
      this.liveOutputs.delete(turnId)
      if (state !== undefined && state.runningTurnId === turnId) {
        state.runningTurnId = undefined
      }
    }
  }

  async abort(requirementId: string): Promise<boolean> {
    const proc = this.agyProcesses.get(requirementId)
    if (proc !== undefined) {
      proc.kill('SIGTERM')
      return true
    }
    const state = this.sessions.get(requirementId)
    if (state === undefined) return false
    await state.session.abort().catch(() => undefined)
    return true
  }

  async disposeRequirement(requirementId: string): Promise<void> {
    const proc = this.agyProcesses.get(requirementId)
    if (proc !== undefined) {
      this.agyProcesses.delete(requirementId)
      proc.kill('SIGTERM')
    }
    const state = this.sessions.get(requirementId)
    if (state === undefined) return
    this.sessions.delete(requirementId)
    await state.session.dispose().catch(() => undefined)
  }

  async disposeAll(): Promise<void> {
    for (const proc of this.agyProcesses.values()) {
      proc.kill('SIGTERM')
    }
    this.agyProcesses.clear()
    const entries = [...this.sessions.values()]
    this.sessions.clear()
    await Promise.allSettled(entries.map(entry => entry.session.dispose()))
  }
}
