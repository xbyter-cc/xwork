/**
 * File-backed atomic JSON persistence for xwork projects and requirements under `$DSH_HOME/xwork/`.
 *
 * @module @xwork/dsh-projects/store
 */

import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { defaultDshHome, DSH_HOME_ENV } from '@deepseek-ai/dsh-home-paths'
import type {
  AiToolId,
  CreateProjectInput,
  CreateRequirementInput,
  DevTaskKind,
  EffortLevel,
  ProjectRecord,
  RequirementPendingMessage,
  RequirementRecord,
  RequirementStatus,
  RequirementTurn,
  UpdateProjectInput,
} from './types.ts'

const VALID_TOOLS = new Set<AiToolId>(['antigravity', 'codex', 'claude', 'dsh-agent'])
const VALID_EFFORTS = new Set<EffortLevel>(['low', 'medium', 'high', 'xhigh', 'max'])
const VALID_KINDS = new Set<DevTaskKind>(['feature', 'fix', 'test'])

function resolveXworkDataDir(rootDir?: string): string {
  if (rootDir !== undefined && rootDir.trim() !== '') return resolve(rootDir)
  const envHome = process.env[DSH_HOME_ENV]
  const baseHome = envHome !== undefined && envHome.trim() !== '' ? resolve(envHome) : defaultDshHome()
  return join(baseHome, 'xwork')
}

async function readJsonFile<T>(filePath: string, fallback: T): Promise<T> {
  try {
    const raw = await readFile(filePath, 'utf8')
    return JSON.parse(raw) as T
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fallback
    throw error
  }
}

function assertValidTool(tool: string): AiToolId {
  if (!VALID_TOOLS.has(tool as AiToolId)) {
    throw new Error(`Unsupported AI tool: ${tool}`)
  }
  return tool as AiToolId
}

function normalizeEffort(effort: string | undefined): EffortLevel | undefined {
  if (effort === undefined || effort.trim() === '') return undefined
  if (!VALID_EFFORTS.has(effort as EffortLevel)) {
    throw new Error(`Unsupported effort level: ${effort}`)
  }
  return effort as EffortLevel
}

function normalizeOptionalText(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function normalizeDevTaskKind(kind: string | undefined): DevTaskKind | undefined {
  if (kind === undefined || kind.trim() === '') return undefined
  if (!VALID_KINDS.has(kind as DevTaskKind)) {
    throw new Error(`Unsupported dev task kind: ${kind}`)
  }
  return kind as DevTaskKind
}

function normalizeUseWorktree(value: boolean | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback
  if (typeof value !== 'boolean') throw new Error('useWorktree must be a boolean')
  return value
}

export class XworkStore {
  readonly dataDir: string
  readonly projectsFile: string
  readonly requirementsDir: string
  readonly toolModelsFile: string
  readonly toolEffortsFile: string
  readonly attachmentsDir: string
  readonly worktreesDir: string
  private writeChain: Promise<unknown> = Promise.resolve()

  constructor(rootDir?: string) {
    this.dataDir = resolveXworkDataDir(rootDir)
    this.projectsFile = join(this.dataDir, 'projects.json')
    this.requirementsDir = join(this.dataDir, 'requirements')
    this.toolModelsFile = join(this.dataDir, 'tool-models.json')
    this.toolEffortsFile = join(this.dataDir, 'tool-efforts.json')
    this.attachmentsDir = join(this.dataDir, 'attachments')
    this.worktreesDir = join(this.dataDir, 'worktrees')
  }

  getWorktreeDir(projectId: string, requirementId: string): string {
    return join(this.worktreesDir, projectId, requirementId)
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.writeChain.then(task, task)
    this.writeChain = next.then(() => undefined, () => undefined)
    return next
  }

  private requirementFile(projectId: string): string {
    return join(this.requirementsDir, `${projectId}.json`)
  }

  async listProjects(): Promise<ProjectRecord[]> {
    const list = await readJsonFile<ProjectRecord[]>(this.projectsFile, [])
    return [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  async getProject(projectId: string): Promise<ProjectRecord | undefined> {
    const list = await readJsonFile<ProjectRecord[]>(this.projectsFile, [])
    return list.find(item => item.id === projectId)
  }

  async createProject(input: CreateProjectInput): Promise<ProjectRecord> {
    return this.enqueue(async () => {
      const name = input.name.trim()
      const workspaceDir = input.workspaceDir.trim()
      if (name === '') throw new Error('Project name is required')
      if (workspaceDir === '') throw new Error('Project workspaceDir is required')

      const now = new Date().toISOString()
      const description = normalizeOptionalText(input.description)
      const defaultModel = normalizeOptionalText(input.defaultModel)
      const defaultEffort = normalizeEffort(input.defaultEffort)
      const project: ProjectRecord = {
        id: randomUUID(),
        name,
        ...(description === undefined ? {} : { description }),
        workspaceDir: resolve(workspaceDir),
        useWorktree: normalizeUseWorktree(input.useWorktree, true),
        defaultTool: assertValidTool(input.defaultTool),
        ...(defaultModel === undefined ? {} : { defaultModel }),
        ...(defaultEffort === undefined ? {} : { defaultEffort }),
        createdAt: now,
        updatedAt: now,
      }

      const list = await readJsonFile<ProjectRecord[]>(this.projectsFile, [])
      await mkdir(this.dataDir, { recursive: true })
      await writeFileAtomic(this.projectsFile, `${JSON.stringify([project, ...list], null, 2)}\n`, { mode: 0o600 })
      return project
    })
  }

  async updateProject(projectId: string, input: UpdateProjectInput): Promise<ProjectRecord | undefined> {
    return this.enqueue(async () => {
      const list = await readJsonFile<ProjectRecord[]>(this.projectsFile, [])
      const index = list.findIndex(item => item.id === projectId)
      if (index === -1) return undefined

      const current = list[index]
      if (current === undefined) return undefined
      const name = input.name === undefined ? current.name : input.name.trim()
      const workspaceDir = input.workspaceDir === undefined ? current.workspaceDir : resolve(input.workspaceDir.trim())
      if (name === '') throw new Error('Project name cannot be empty')
      if (workspaceDir === '') throw new Error('Project workspaceDir cannot be empty')

      const description = input.description === undefined ? current.description : normalizeOptionalText(input.description)
      const defaultModel = input.defaultModel === undefined ? current.defaultModel : normalizeOptionalText(input.defaultModel)
      const defaultEffort = input.defaultEffort === undefined ? current.defaultEffort : normalizeEffort(input.defaultEffort)
      const updated: ProjectRecord = {
        id: current.id,
        name,
        ...(description === undefined ? {} : { description }),
        workspaceDir,
        useWorktree: normalizeUseWorktree(input.useWorktree, current.useWorktree ?? true),
        defaultTool: input.defaultTool === undefined ? current.defaultTool : assertValidTool(input.defaultTool),
        ...(defaultModel === undefined ? {} : { defaultModel }),
        ...(defaultEffort === undefined ? {} : { defaultEffort }),
        createdAt: current.createdAt,
        updatedAt: new Date().toISOString(),
      }

      const nextList = [...list]
      nextList[index] = updated
      await mkdir(this.dataDir, { recursive: true })
      await writeFileAtomic(this.projectsFile, `${JSON.stringify(nextList, null, 2)}\n`, { mode: 0o600 })
      return updated
    })
  }

  async deleteProject(projectId: string): Promise<boolean> {
    return this.enqueue(async () => {
      const list = await readJsonFile<ProjectRecord[]>(this.projectsFile, [])
      const filtered = list.filter(item => item.id !== projectId)
      if (filtered.length === list.length) return false

      await mkdir(this.dataDir, { recursive: true })
      await writeFileAtomic(this.projectsFile, `${JSON.stringify(filtered, null, 2)}\n`, { mode: 0o600 })
      await rm(this.requirementFile(projectId), { force: true })
      return true
    })
  }

  async listRequirements(projectId: string): Promise<RequirementRecord[]> {
    const list = await readJsonFile<RequirementRecord[]>(this.requirementFile(projectId), [])
    return [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  async findRequirement(requirementId: string): Promise<{ project: ProjectRecord; requirement: RequirementRecord } | undefined> {
    const projects = await readJsonFile<ProjectRecord[]>(this.projectsFile, [])
    for (const project of projects) {
      const list = await readJsonFile<RequirementRecord[]>(this.requirementFile(project.id), [])
      const found = list.find(item => item.id === requirementId)
      if (found !== undefined) return { project, requirement: found }
    }
    return undefined
  }

  async createRequirement(projectId: string, input: CreateRequirementInput): Promise<RequirementRecord> {
    return this.enqueue(async () => {
      const project = await this.getProject(projectId)
      if (project === undefined) throw new Error(`Project not found: ${projectId}`)

      const title = input.title.trim()
      if (title === '') throw new Error('Requirement title is required')

      const now = new Date().toISOString()
      const versionId = normalizeOptionalText(input.versionId)
      const kind = normalizeDevTaskKind(input.kind)
      const sourceLabel = normalizeOptionalText(input.sourceLabel)
      const model = normalizeOptionalText(input.model)
      const effort = normalizeEffort(input.effort)
      const useWorktree = input.useWorktree === undefined
        ? undefined
        : normalizeUseWorktree(input.useWorktree, true)
      const dshSessionId = normalizeOptionalText(input.dshSessionId)
      const requirement: RequirementRecord = {
        id: normalizeOptionalText(input.id) ?? randomUUID(),
        projectId,
        ...(versionId === undefined ? {} : { versionId }),
        ...(kind === undefined ? {} : { kind }),
        ...(sourceLabel === undefined ? {} : { sourceLabel }),
        title,
        tool: assertValidTool(input.tool),
        ...(model === undefined ? {} : { model }),
        ...(effort === undefined ? {} : { effort }),
        ...(useWorktree === undefined ? {} : { useWorktree }),
        ...(dshSessionId === undefined ? {} : { dshSessionId }),
        ...(input.git === undefined ? {} : { git: input.git }),
        status: 'idle',
        turns: [],
        createdAt: now,
        updatedAt: now,
      }

      const filePath = this.requirementFile(projectId)
      const list = await readJsonFile<RequirementRecord[]>(filePath, [])
      await mkdir(this.requirementsDir, { recursive: true })
      await writeFileAtomic(filePath, `${JSON.stringify([requirement, ...list], null, 2)}\n`, { mode: 0o600 })
      return requirement
    })
  }

  async updateRequirement(
    projectId: string,
    requirementId: string,
    mutate: (current: RequirementRecord) => RequirementRecord,
  ): Promise<RequirementRecord | undefined> {
    return this.enqueue(async () => {
      const filePath = this.requirementFile(projectId)
      const list = await readJsonFile<RequirementRecord[]>(filePath, [])
      const index = list.findIndex(item => item.id === requirementId)
      if (index === -1) return undefined

      const existing = list[index]
      if (existing === undefined) return undefined
      const updated = {
        ...mutate(existing),
        updatedAt: new Date().toISOString(),
      }
      const nextList = [...list]
      nextList[index] = updated
      await mkdir(this.requirementsDir, { recursive: true })
      await writeFileAtomic(filePath, `${JSON.stringify(nextList, null, 2)}\n`, { mode: 0o600 })
      return updated
    })
  }

  async appendTurn(
    projectId: string,
    requirementId: string,
    prompt: string,
  ): Promise<{ requirement: RequirementRecord; turn: RequirementTurn }> {
    const turn: RequirementTurn = {
      id: randomUUID(),
      prompt,
      output: '',
      status: 'running',
      startedAt: new Date().toISOString(),
    }
    const requirement = await this.updateRequirement(projectId, requirementId, current => ({
      ...current,
      status: 'running',
      turns: [...current.turns, turn],
    }))
    if (requirement === undefined) throw new Error(`Requirement not found: ${requirementId}`)
    return { requirement, turn }
  }

  async addPendingMessage(
    projectId: string,
    requirementId: string,
    content: string,
  ): Promise<RequirementRecord> {
    const trimmed = content.trim()
    if (trimmed === '') throw new Error('Message content cannot be empty')
    const now = new Date().toISOString()
    const message: RequirementPendingMessage = {
      id: randomUUID(),
      content: trimmed,
      createdAt: now,
      updatedAt: now,
    }
    const requirement = await this.updateRequirement(projectId, requirementId, current => ({
      ...current,
      pendingMessages: [...(current.pendingMessages ?? []), message],
    }))
    if (requirement === undefined) throw new Error(`Requirement not found: ${requirementId}`)
    return requirement
  }

  async updatePendingMessage(
    projectId: string,
    requirementId: string,
    messageId: string,
    content: string,
  ): Promise<RequirementRecord | undefined> {
    const trimmed = content.trim()
    if (trimmed === '') throw new Error('Message content cannot be empty')
    const state = { matched: false }
    const now = new Date().toISOString()
    const requirement = await this.updateRequirement(projectId, requirementId, (current) => {
      const existing = current.pendingMessages ?? []
      const next = existing.map((msg) => {
        if (msg.id !== messageId) return msg
        state.matched = true
        return {
          ...msg,
          content: trimmed,
          updatedAt: now,
        }
      })
      return state.matched ? { ...current, pendingMessages: next } : current
    })
    return state.matched ? requirement : undefined
  }

  async deletePendingMessage(
    projectId: string,
    requirementId: string,
    messageId: string,
  ): Promise<RequirementRecord | undefined> {
    const state = { matched: false }
    const requirement = await this.updateRequirement(projectId, requirementId, (current) => {
      const existing = current.pendingMessages ?? []
      const next = existing.filter((msg) => {
        if (msg.id === messageId) {
          state.matched = true
          return false
        }
        return true
      })
      return state.matched ? { ...current, pendingMessages: next } : current
    })
    return state.matched ? requirement : undefined
  }

  async consumePendingMessagesAndAppendTurn(
    projectId: string,
    requirementId: string,
  ): Promise<{ requirement: RequirementRecord; turn: RequirementTurn; prompt: string }> {
    let createdTurn: RequirementTurn | undefined
    let combinedPrompt = ''
    const requirement = await this.updateRequirement(projectId, requirementId, (current) => {
      const pending = current.pendingMessages ?? []
      const prompt = pending.map(msg => msg.content.trim()).filter(Boolean).join('\n\n')
      if (prompt === '') {
        throw new Error('没有待执行的内容，请先发送消息')
      }
      combinedPrompt = prompt
      const turn: RequirementTurn = {
        id: randomUUID(),
        prompt,
        output: '',
        status: 'running',
        startedAt: new Date().toISOString(),
      }
      createdTurn = turn
      return {
        ...current,
        status: 'running',
        pendingMessages: [],
        turns: [...current.turns, turn],
      }
    })
    if (requirement === undefined || createdTurn === undefined) {
      throw new Error(`Requirement not found: ${requirementId}`)
    }
    return { requirement, turn: createdTurn, prompt: combinedPrompt }
  }

  async finishTurn(
    projectId: string,
    requirementId: string,
    turnId: string,
    result: {
      output: string
      steps?: readonly import('./types.ts').RequirementStep[]
      status: Exclude<RequirementStatus, 'idle' | 'running'>
      error?: string
    },
  ): Promise<RequirementRecord | undefined> {
    const finishedAt = new Date().toISOString()
    return this.updateRequirement(projectId, requirementId, current => ({
      ...current,
      status: result.status,
      turns: current.turns.map(turn => turn.id !== turnId ? turn : {
        ...turn,
        output: result.output,
        ...(result.steps === undefined ? {} : { steps: result.steps }),
        status: result.status,
        ...(result.error === undefined ? {} : { error: result.error }),
        finishedAt,
      }),
    }))
  }

  async deleteRequirement(requirementId: string): Promise<boolean> {
    return this.enqueue(async () => {
      const found = await this.findRequirement(requirementId)
      if (found === undefined) return false
      const filePath = this.requirementFile(found.project.id)
      const list = await readJsonFile<RequirementRecord[]>(filePath, [])
      const filtered = list.filter(item => item.id !== requirementId)
      await mkdir(this.requirementsDir, { recursive: true })
      await writeFileAtomic(filePath, `${JSON.stringify(filtered, null, 2)}\n`, { mode: 0o600 })
      return true
    })
  }

  async getToolModels(): Promise<Partial<Record<AiToolId, string[]>>> {
    const raw = await readJsonFile<unknown>(this.toolModelsFile, null)
    if (
      raw === null
      || typeof raw !== 'object'
      || !('version' in raw)
      || (raw as { version?: unknown }).version !== 2
      || !('models' in raw)
      || typeof (raw as { models?: unknown }).models !== 'object'
      || (raw as { models?: unknown }).models === null
    ) {
      return {}
    }
    return (raw as { models: Partial<Record<AiToolId, string[]>> }).models
  }

  async setToolModels(toolId: string, models: readonly string[]): Promise<string[]> {
    return this.enqueue(async () => {
      const validTool = assertValidTool(toolId)
      const normalized = [...new Set(models.map(item => item.trim()).filter(Boolean))]
      const current = await this.getToolModels()
      const next: Partial<Record<AiToolId, string[]>> = {}
      for (const [k, v] of Object.entries(current)) {
        if (k !== validTool) next[k as AiToolId] = v
      }
      if (normalized.length > 0) {
        next[validTool] = normalized
      }
      await mkdir(this.dataDir, { recursive: true })
      await writeFileAtomic(
        this.toolModelsFile,
        `${JSON.stringify({ version: 2, models: next }, null, 2)}\n`,
        { mode: 0o600 },
      )
      return normalized
    })
  }

  async getToolEfforts(): Promise<Partial<Record<AiToolId, EffortLevel>>> {
    const raw = await readJsonFile<unknown>(this.toolEffortsFile, null)
    if (
      raw === null
      || typeof raw !== 'object'
      || !('version' in raw)
      || (raw as { version?: unknown }).version !== 1
      || !('efforts' in raw)
      || typeof (raw as { efforts?: unknown }).efforts !== 'object'
      || (raw as { efforts?: unknown }).efforts === null
    ) {
      return {}
    }
    const result: Partial<Record<AiToolId, EffortLevel>> = {}
    for (const [toolId, value] of Object.entries((raw as { efforts: Record<string, unknown> }).efforts)) {
      if (VALID_TOOLS.has(toolId as AiToolId) && typeof value === 'string' && VALID_EFFORTS.has(value as EffortLevel)) {
        result[toolId as AiToolId] = value as EffortLevel
      }
    }
    return result
  }

  async setToolEffort(toolId: string, effort: string | undefined): Promise<EffortLevel | undefined> {
    return this.enqueue(async () => {
      const validTool = assertValidTool(toolId)
      const normalized = normalizeEffort(effort)
      const current = await this.getToolEfforts()
      const next: Partial<Record<AiToolId, EffortLevel>> = {}
      for (const [k, v] of Object.entries(current)) {
        if (k !== validTool) next[k as AiToolId] = v
      }
      if (normalized !== undefined) {
        next[validTool] = normalized
      }
      await mkdir(this.dataDir, { recursive: true })
      await writeFileAtomic(
        this.toolEffortsFile,
        `${JSON.stringify({ version: 1, efforts: next }, null, 2)}\n`,
        { mode: 0o600 },
      )
      return normalized
    })
  }

  async saveAttachment(input: {
    filename: string
    mimeType: string
    dataBase64: string
  }): Promise<{ id: string; filename: string; mimeType: string; path: string }> {
    const id = randomUUID()
    const extMatch = /\.([a-zA-Z0-9]{1,8})$/u.exec(input.filename.trim())
    const mimeExt = input.mimeType.split('/')[1]?.replace(/[^a-zA-Z0-9]/gu, '') || 'png'
    const ext = (extMatch?.[1] ?? (mimeExt === 'jpeg' ? 'jpg' : mimeExt)).toLowerCase()
    const safeFileName = `${id}.${ext}`
    const filePath = join(this.attachmentsDir, safeFileName)
    const buffer = Buffer.from(input.dataBase64, 'base64')
    if (buffer.length === 0) throw new Error('Empty image attachment')
    await mkdir(this.attachmentsDir, { recursive: true })
    await writeFileAtomic(filePath, buffer, { mode: 0o600 })
    return {
      id,
      filename: safeFileName,
      mimeType: input.mimeType,
      path: filePath,
    }
  }
}
