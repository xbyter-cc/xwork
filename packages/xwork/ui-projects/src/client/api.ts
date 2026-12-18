/**
 * Typed HTTP + SSE client for `/api/xwork/*` Host routes.
 */

export type AiToolId = 'antigravity' | 'codex' | 'claude' | 'dsh-agent'
export type EffortLevel = 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export type RequirementStatus = 'idle' | 'running' | 'completed' | 'failed' | 'aborted'
export type RequirementGitStatus = 'active' | 'partial' | 'merged' | 'cleaned' | 'none'

export interface RequirementGitRepo {
  readonly id: string
  readonly name: string
  readonly relPath: string
  readonly repoRoot: string
  readonly worktreePath: string
  readonly baseBranch: string
  readonly baseCommit: string
  readonly branchName: string
  readonly status: 'active' | 'merged' | 'cleaned'
  readonly mergeCommitSha?: string
  readonly mergedAt?: string
  readonly mergedStats?: {
    readonly filesChanged: number
    readonly insertions: number
    readonly deletions: number
  }
}

export interface RequirementGitInfo {
  readonly mode: 'worktree' | 'multi-worktree' | 'direct' | 'none'
  readonly status: RequirementGitStatus
  readonly reason?: string
  readonly rootWorktreeDir?: string
  readonly effectiveCwd: string
  readonly repos: readonly RequirementGitRepo[]
}

export interface GitDiffFile {
  readonly path: string
  readonly oldPath?: string
  readonly status: 'added' | 'modified' | 'deleted' | 'renamed' | 'untracked'
  readonly insertions: number
  readonly deletions: number
  readonly binary: boolean
  readonly truncated?: boolean
  readonly diff: string
}

export interface GitMainRepoSummary {
  readonly branchName: string
  readonly headSha?: string
  readonly dirty: boolean
  readonly totalFiles: number
  readonly totalInsertions: number
  readonly totalDeletions: number
  readonly files: readonly GitDiffFile[]
}

export interface GitRepoDiffSummary {
  readonly repoId: string
  readonly repoName: string
  readonly relPath: string
  readonly status: 'active' | 'merged' | 'cleaned'
  readonly branchName: string
  readonly baseBranch: string
  readonly currentMainBranch: string
  readonly mainRepoDirty: boolean
  readonly mainRepoDirtyFiles: readonly string[]
  readonly mainRepo: GitMainRepoSummary
  readonly hasChanges: boolean
  readonly totalFiles: number
  readonly totalInsertions: number
  readonly totalDeletions: number
  readonly mergeCommitSha?: string
  readonly mergedAt?: string
  readonly files: readonly GitDiffFile[]
}

export interface GitDiffSummary {
  readonly requirementId: string
  readonly mode: 'worktree' | 'multi-worktree' | 'direct' | 'none'
  readonly status: RequirementGitStatus
  readonly totalReposWithChanges: number
  readonly totalFiles: number
  readonly totalInsertions: number
  readonly totalDeletions: number
  readonly mainTotalReposWithChanges: number
  readonly mainTotalFiles: number
  readonly mainTotalInsertions: number
  readonly mainTotalDeletions: number
  readonly repos: readonly GitRepoDiffSummary[]
}

export interface GitRepoMergeOutcome {
  readonly repoId: string
  readonly repoName: string
  readonly ok: boolean
  readonly skipped?: boolean
  readonly mergedCommitSha?: string
  readonly errorCode?: 'MAIN_REPO_DIRTY' | 'BRANCH_MISMATCH' | 'MERGE_CONFLICT' | 'NO_CHANGES' | 'GIT_ERROR'
  readonly message: string
  readonly dirtyFiles?: readonly string[]
  readonly conflictFiles?: readonly string[]
}

export interface GitMergeResult {
  readonly ok: boolean
  readonly message: string
  readonly outcomes: readonly GitRepoMergeOutcome[]
  readonly requirement?: RequirementRecord
}

export interface AiToolDescriptor {
  readonly id: AiToolId
  readonly label: string
  readonly kind: 'oar' | 'dsh'
  readonly installed: boolean
  readonly version?: string
  readonly binaryPath?: string
  readonly installHint?: string
  readonly detail?: string
  readonly checkedAt?: string
  readonly modelsSource?: 'auto' | 'custom' | 'default'
  readonly customModels?: readonly string[]
  readonly defaultModels: readonly string[]
  readonly defaultEffort: EffortLevel
  readonly effortSource?: 'custom' | 'default'
  readonly efforts: readonly EffortLevel[]
}

export interface ProjectRecord {
  readonly id: string
  readonly name: string
  readonly description?: string
  readonly workspaceDir: string
  readonly useWorktree?: boolean
  readonly defaultTool: AiToolId
  readonly defaultModel?: string
  readonly defaultEffort?: EffortLevel
  readonly createdAt: string
  readonly updatedAt: string
}

export interface RequirementStep {
  readonly id: string
  readonly kind: 'status' | 'thinking' | 'tool'
  readonly title: string
  readonly summary?: string
  readonly detail?: string
  readonly output?: string
  readonly status: 'running' | 'completed' | 'failed'
  readonly durationSeconds?: number
}

export interface RequirementPendingMessage {
  readonly id: string
  readonly content: string
  readonly createdAt: string
  readonly updatedAt: string
}

export interface RequirementTurn {
  readonly id: string
  readonly prompt: string
  readonly output: string
  readonly steps?: readonly RequirementStep[]
  readonly status: 'running' | 'completed' | 'failed' | 'aborted'
  readonly error?: string
  readonly startedAt: string
  readonly finishedAt?: string
}

export type DevTaskKind = 'feature' | 'fix' | 'test'

export interface RequirementRecord {
  readonly id: string
  readonly projectId: string
  readonly versionId?: string
  readonly kind?: DevTaskKind
  readonly sourceLabel?: string
  readonly title: string
  readonly tool: AiToolId
  readonly model?: string
  readonly effort?: EffortLevel
  readonly useWorktree?: boolean
  readonly dshSessionId?: string
  readonly git?: RequirementGitInfo
  readonly status: RequirementStatus
  readonly turns: readonly RequirementTurn[]
  readonly pendingMessages?: readonly RequirementPendingMessage[]
  readonly createdAt: string
  readonly updatedAt: string
}

export interface RequirementStreamEvent {
  readonly type: 'snapshot' | 'delta' | 'status' | 'error' | 'done'
  readonly requirementId: string
  readonly turnId?: string
  readonly text?: string
  readonly status?: RequirementStatus
  readonly error?: string
  readonly requirement?: RequirementRecord
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers)
  if (!headers.has('content-type')) {
    headers.set('content-type', 'application/json')
  }
  const response = await fetch(url, {
    credentials: 'same-origin',
    ...init,
    headers,
  })
  const data = await response.json().catch(() => ({})) as { error?: string } & T
  if (!response.ok) {
    throw new Error(data.error ?? `Request failed (${response.status})`)
  }
  return data
}

export async function fetchTools(): Promise<AiToolDescriptor[]> {
  const data = await requestJson<{ tools: AiToolDescriptor[] }>('/api/xwork/tools', { method: 'GET' })
  return data.tools
}

export async function detectTools(): Promise<AiToolDescriptor[]> {
  const data = await requestJson<{ tools: AiToolDescriptor[] }>('/api/xwork/tools/detect', { method: 'POST' })
  return data.tools
}

export async function updateToolModels(toolId: AiToolId, models: string[]): Promise<AiToolDescriptor[]> {
  const data = await requestJson<{ tools: AiToolDescriptor[] }>(`/api/xwork/tools/${encodeURIComponent(toolId)}/models`, {
    method: 'PUT',
    body: JSON.stringify({ models }),
  })
  return data.tools
}

export async function updateToolEffort(toolId: AiToolId, effort: EffortLevel | ''): Promise<AiToolDescriptor[]> {
  const data = await requestJson<{ tools: AiToolDescriptor[] }>(`/api/xwork/tools/${encodeURIComponent(toolId)}/effort`, {
    method: 'PUT',
    body: JSON.stringify({ effort }),
  })
  return data.tools
}

export interface UploadedAttachment {
  readonly id: string
  readonly filename: string
  readonly mimeType: string
  readonly path: string
  readonly previewUrl: string
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') resolvePromise(reader.result)
      else reject(new Error('读取图片失败'))
    }
    reader.onerror = () => { reject(new Error('读取图片失败')) }
    reader.readAsDataURL(file)
  })
}

export async function uploadImageAttachment(file: File): Promise<UploadedAttachment> {
  const previewUrl = await readFileAsDataUrl(file)
  const commaIndex = previewUrl.indexOf(',')
  const dataBase64 = commaIndex === -1 ? previewUrl : previewUrl.slice(commaIndex + 1)
  const data = await requestJson<{
    attachment: { id: string; filename: string; mimeType: string; path: string }
  }>('/api/xwork/attachments', {
    method: 'POST',
    body: JSON.stringify({
      filename: file.name || 'pasted-image.png',
      mimeType: file.type || 'image/png',
      dataBase64,
    }),
  })
  return {
    ...data.attachment,
    previewUrl,
  }
}

export async function fetchProjects(): Promise<ProjectRecord[]> {
  const data = await requestJson<{ projects: ProjectRecord[] }>('/api/xwork/projects', { method: 'GET' })
  return data.projects
}

export async function createProject(input: {
  name: string
  description?: string
  workspaceDir: string
  useWorktree?: boolean
  defaultTool: AiToolId
  defaultModel?: string
  defaultEffort?: EffortLevel
}): Promise<ProjectRecord> {
  const data = await requestJson<{ project: ProjectRecord }>('/api/xwork/projects', {
    method: 'POST',
    body: JSON.stringify(input),
  })
  return data.project
}

export async function updateProject(
  projectId: string,
  input: Partial<{
    name: string
    description: string
    workspaceDir: string
    useWorktree: boolean
    defaultTool: AiToolId
    defaultModel: string
    defaultEffort: EffortLevel
  }>,
): Promise<ProjectRecord> {
  const data = await requestJson<{ project: ProjectRecord }>(`/api/xwork/projects/${encodeURIComponent(projectId)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  })
  return data.project
}

export async function deleteProject(projectId: string): Promise<void> {
  await requestJson<{ ok: boolean }>(`/api/xwork/projects/${encodeURIComponent(projectId)}`, {
    method: 'DELETE',
  })
}

export async function fetchRequirements(projectId: string): Promise<RequirementRecord[]> {
  const data = await requestJson<{ requirements: RequirementRecord[] }>(
    `/api/xwork/projects/${encodeURIComponent(projectId)}/requirements`,
    { method: 'GET' },
  )
  return data.requirements
}

export async function fetchRequirement(requirementId: string): Promise<RequirementRecord> {
  const data = await requestJson<{ requirement: RequirementRecord }>(
    `/api/xwork/requirements/${encodeURIComponent(requirementId)}`,
    { method: 'GET' },
  )
  return data.requirement
}

export async function createRequirement(
  projectId: string,
  input: {
    versionId?: string
    kind?: DevTaskKind
    sourceLabel?: string
    title: string
    tool: AiToolId
    model?: string
    effort?: EffortLevel
    useWorktree?: boolean
    dshSessionId?: string
    initialPrompt?: string
  },
): Promise<RequirementRecord> {
  const data = await requestJson<{ requirement: RequirementRecord }>(
    `/api/xwork/projects/${encodeURIComponent(projectId)}/requirements`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  )
  return data.requirement
}

export async function updateRequirementMeta(
  requirementId: string,
  input: { dshSessionId?: string; status?: RequirementStatus },
): Promise<RequirementRecord> {
  const data = await requestJson<{ requirement: RequirementRecord }>(
    `/api/xwork/requirements/${encodeURIComponent(requirementId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
    },
  )
  return data.requirement
}

export async function deleteRequirement(requirementId: string): Promise<void> {
  await requestJson<{ ok: boolean }>(`/api/xwork/requirements/${encodeURIComponent(requirementId)}`, {
    method: 'DELETE',
  })
}

export async function addPendingMessage(requirementId: string, content: string): Promise<RequirementRecord> {
  const data = await requestJson<{ requirement: RequirementRecord }>(
    `/api/xwork/requirements/${encodeURIComponent(requirementId)}/messages`,
    {
      method: 'POST',
      body: JSON.stringify({ content }),
    },
  )
  return data.requirement
}

export async function updatePendingMessage(
  requirementId: string,
  messageId: string,
  content: string,
): Promise<RequirementRecord> {
  const data = await requestJson<{ requirement: RequirementRecord }>(
    `/api/xwork/requirements/${encodeURIComponent(requirementId)}/messages/${encodeURIComponent(messageId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ content }),
    },
  )
  return data.requirement
}

export async function deletePendingMessage(
  requirementId: string,
  messageId: string,
): Promise<RequirementRecord> {
  const data = await requestJson<{ requirement: RequirementRecord }>(
    `/api/xwork/requirements/${encodeURIComponent(requirementId)}/messages/${encodeURIComponent(messageId)}`,
    { method: 'DELETE' },
  )
  return data.requirement
}

export async function executePendingMessages(requirementId: string): Promise<RequirementRecord> {
  const data = await requestJson<{ requirement: RequirementRecord }>(
    `/api/xwork/requirements/${encodeURIComponent(requirementId)}/run`,
    {
      method: 'POST',
      body: JSON.stringify({}),
    },
  )
  return data.requirement
}

export async function runRequirementPrompt(requirementId: string, prompt: string): Promise<RequirementRecord> {
  const data = await requestJson<{ requirement: RequirementRecord }>(
    `/api/xwork/requirements/${encodeURIComponent(requirementId)}/run`,
    {
      method: 'POST',
      body: JSON.stringify({ prompt }),
    },
  )
  return data.requirement
}

export async function abortRequirement(requirementId: string): Promise<void> {
  await requestJson<{ aborted: boolean }>(
    `/api/xwork/requirements/${encodeURIComponent(requirementId)}/abort`,
    { method: 'POST' },
  )
}

export async function fetchRequirementGitDiff(requirementId: string): Promise<GitDiffSummary> {
  const data = await requestJson<{ diff: GitDiffSummary }>(
    `/api/xwork/requirements/${encodeURIComponent(requirementId)}/git/diff`,
    { method: 'GET' },
  )
  return data.diff
}

export async function mergeRequirementGit(
  requirementId: string,
  input?: { repoIds?: string[]; commitMessage?: string; mergeMessage?: string },
): Promise<GitMergeResult> {
  const response = await fetch(`/api/xwork/requirements/${encodeURIComponent(requirementId)}/git/merge`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input ?? {}),
  })
  const data = await response.json().catch(() => ({})) as { result?: GitMergeResult; error?: string }
  if (data.result !== undefined) return data.result
  throw new Error(data.error ?? `Merge request failed (${response.status})`)
}

export async function commitRequirementMainGit(
  requirementId: string,
  input?: { repoIds?: string[]; commitMessage?: string },
): Promise<GitMergeResult> {
  const response = await fetch(`/api/xwork/requirements/${encodeURIComponent(requirementId)}/git/commit-main`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input ?? {}),
  })
  const data = await response.json().catch(() => ({})) as { result?: GitMergeResult; error?: string }
  if (data.result !== undefined) return data.result
  throw new Error(data.error ?? `Commit main request failed (${response.status})`)
}

export async function discardRequirementGit(requirementId: string): Promise<RequirementRecord> {
  const data = await requestJson<{ requirement: RequirementRecord }>(
    `/api/xwork/requirements/${encodeURIComponent(requirementId)}/git/discard`,
    { method: 'POST' },
  )
  return data.requirement
}

export function subscribeRequirementStream(
  requirementId: string,
  onEvent: (event: RequirementStreamEvent) => void,
): () => void {
  const source = new EventSource(`/api/xwork/requirements/${encodeURIComponent(requirementId)}/stream`)
  source.onmessage = (message) => {
    try {
      const parsed = JSON.parse(String(message.data)) as RequirementStreamEvent
      onEvent(parsed)
    } catch {
      // Ignore malformed SSE frames.
    }
  }
  return () => {
    source.close()
  }
}
