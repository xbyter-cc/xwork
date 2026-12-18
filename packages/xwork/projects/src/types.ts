/**
 * Shared domain types for xwork multi-project and multi-AI requirement management.
 *
 * @module @xwork/dsh-projects/types
 */

export type AiToolId = 'antigravity' | 'codex' | 'claude' | 'dsh-agent'

export type OarToolId = Exclude<AiToolId, 'dsh-agent'>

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

export interface CreateProjectInput {
  readonly name: string
  readonly description?: string
  readonly workspaceDir: string
  readonly useWorktree?: boolean
  readonly defaultTool: AiToolId
  readonly defaultModel?: string
  readonly defaultEffort?: EffortLevel
}

export interface UpdateProjectInput {
  readonly name?: string
  readonly description?: string
  readonly workspaceDir?: string
  readonly useWorktree?: boolean
  readonly defaultTool?: AiToolId
  readonly defaultModel?: string
  readonly defaultEffort?: EffortLevel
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

export interface CreateRequirementInput {
  readonly id?: string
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
  readonly initialPrompt?: string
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
