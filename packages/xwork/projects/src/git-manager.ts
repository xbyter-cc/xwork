/**
 * Git Worktree isolation, multi-repo discovery, unified diff inspection, and safe
 * `--no-ff` merge management for xwork requirements.
 *
 * @module @xwork/dsh-projects/git-manager
 */

import { execFile } from 'node:child_process'
import { lstat, mkdir, readdir, readFile, rm, stat, symlink } from 'node:fs/promises'
import { basename, dirname, join, relative, sep } from 'node:path'
import { promisify } from 'node:util'
import type { XworkStore } from './store.ts'
import type {
  GitDiffFile,
  GitDiffSummary,
  GitMainRepoSummary,
  GitMergeResult,
  GitRepoDiffSummary,
  GitRepoMergeOutcome,
  ProjectRecord,
  RequirementGitInfo,
  RequirementGitRepo,
  RequirementGitStatus,
  RequirementRecord,
} from './types.ts'

const execFileAsync = promisify(execFile)

const MAX_GIT_BUFFER = 32 * 1024 * 1024
const MAX_DIFF_BYTES = 200 * 1024
const MAX_SCAN_DEPTH = 2

const IGNORED_SCAN_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  'target',
  '.venv',
  'venv',
  '.turbo',
  '.cache',
  'coverage',
])

interface GitExecResult {
  readonly ok: boolean
  readonly stdout: string
  readonly stderr: string
  readonly code: number
}

interface DiscoveredRepo {
  readonly id: string
  readonly name: string
  readonly relPath: string
  readonly repoRoot: string
  readonly prefix: string
}

function stripAnsi(text: string): string {
  return text.replace(/\u001B\[[0-9;]*[a-zA-Z]/gu, '').trim()
}

async function runGit(cwd: string, args: readonly string[]): Promise<GitExecResult> {
  try {
    const { stdout, stderr } = await execFileAsync('git', [...args], {
      cwd,
      maxBuffer: MAX_GIT_BUFFER,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
      },
    })
    return { ok: true, stdout, stderr, code: 0 }
  } catch (error: unknown) {
    const err = error as { stdout?: string; stderr?: string; code?: number | string; message?: string }
    return {
      ok: false,
      stdout: typeof err.stdout === 'string' ? err.stdout : '',
      stderr: typeof err.stderr === 'string' ? err.stderr : (err.message ?? String(error)),
      code: typeof err.code === 'number' ? err.code : 1,
    }
  }
}

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await lstat(targetPath)
    return true
  } catch {
    return false
  }
}

async function isDirectory(targetPath: string): Promise<boolean> {
  try {
    const info = await stat(targetPath)
    return info.isDirectory()
  } catch {
    return false
  }
}

function normalizePosixRel(relPath: string): string {
  const normalized = relPath.split(sep).join('/').replace(/^\/+|\/+$/gu, '')
  return normalized === '' ? '.' : normalized
}

function parsePorcelainPaths(output: string): string[] {
  const files: string[] = []
  for (const rawLine of output.split('\n')) {
    const line = rawLine.replace(/\r$/u, '')
    if (line.length < 4) continue
    const filePart = line.slice(3).trim()
    if (filePart !== '') files.push(filePart)
  }
  return files
}

async function getCurrentBranchOrSha(repoDir: string): Promise<string> {
  const sym = await runGit(repoDir, ['symbolic-ref', '--short', 'HEAD'])
  if (sym.ok && sym.stdout.trim() !== '') return sym.stdout.trim()
  const sha = await runGit(repoDir, ['rev-parse', '--short', 'HEAD'])
  return sha.ok ? sha.stdout.trim() : 'HEAD'
}

async function resolveUniqueBranchName(repoRoot: string, baseBranchName: string): Promise<string> {
  const check = await runGit(repoRoot, ['show-ref', '--verify', '--quiet', `refs/heads/${baseBranchName}`])
  if (!check.ok) return baseBranchName
  const suffix = Date.now().toString(36).slice(-4)
  return `${baseBranchName}-${suffix}`
}

function isBinaryBuffer(buf: Buffer): boolean {
  const sampleLen = Math.min(buf.length, 8192)
  for (let i = 0; i < sampleLen; i++) {
    if (buf[i] === 0) return true
  }
  return false
}

function truncateDiff(diff: string): { diff: string; truncated: boolean } {
  if (Buffer.byteLength(diff, 'utf8') <= MAX_DIFF_BYTES) {
    return { diff, truncated: false }
  }
  const sliced = diff.slice(0, MAX_DIFF_BYTES)
  return {
    diff: `${sliced}\n\n... [Diff 内容过大，已截断显示]`,
    truncated: true,
  }
}

function buildUntrackedDiff(relPath: string, content: string): { diff: string; insertions: number; truncated: boolean } {
  const lines = content === '' ? [] : content.replace(/\r\n/gu, '\n').split('\n')
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop()
  }
  const header = [
    `diff --git a/${relPath} b/${relPath}`,
    'new file mode 100644',
    '--- /dev/null',
    `+++ b/${relPath}`,
    `@@ -0,0 +1,${lines.length} @@`,
  ]
  const body = lines.map(line => `+${line}`)
  const full = [...header, ...body].join('\n')
  const { diff, truncated } = truncateDiff(full)
  return { diff, insertions: lines.length, truncated }
}

function mapStatusCode(code: string): GitDiffFile['status'] {
  const first = code.charAt(0).toUpperCase()
  if (first === 'A') return 'added'
  if (first === 'D') return 'deleted'
  if (first === 'R') return 'renamed'
  return 'modified'
}

async function scanChildGitRepos(rootDir: string, currentDir: string, depth: number, found: DiscoveredRepo[]): Promise<void> {
  if (depth > MAX_SCAN_DEPTH) return
  let entries
  try {
    entries = await readdir(currentDir, { withFileTypes: true })
  } catch {
    return
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    if (entry.name.startsWith('.') || IGNORED_SCAN_DIRS.has(entry.name)) continue
    const fullPath = join(currentDir, entry.name)
    const gitMarker = join(fullPath, '.git')
    if (await pathExists(gitMarker)) {
      const top = await runGit(fullPath, ['rev-parse', '--show-toplevel'])
      const head = await runGit(fullPath, ['rev-parse', '--verify', 'HEAD'])
      if (top.ok && head.ok) {
        const relPath = normalizePosixRel(relative(rootDir, fullPath))
        found.push({
          id: relPath,
          name: relPath,
          relPath,
          repoRoot: top.stdout.trim(),
          prefix: '',
        })
      }
      continue
    }
    if (depth < MAX_SCAN_DEPTH) {
      await scanChildGitRepos(rootDir, fullPath, depth + 1, found)
    }
  }
}

export class XworkGitManager {
  constructor(private readonly store: XworkStore) {}

  async discoverGitRepos(workspaceDir: string): Promise<
    | { mode: 'worktree'; repos: readonly DiscoveredRepo[] }
    | { mode: 'multi-worktree'; repos: readonly DiscoveredRepo[] }
    | { mode: 'none'; reason: string }
  > {
    if (!(await isDirectory(workspaceDir))) {
      return { mode: 'none', reason: '工作区目录不存在' }
    }

    const top = await runGit(workspaceDir, ['rev-parse', '--show-toplevel'])
    if (top.ok && top.stdout.trim() !== '') {
      const repoRoot = top.stdout.trim()
      const head = await runGit(repoRoot, ['rev-parse', '--verify', 'HEAD'])
      if (!head.ok) {
        return { mode: 'none', reason: '当前 Git 仓库尚无任何提交（HEAD 为空），无法创建 Worktree' }
      }
      const prefixRes = await runGit(workspaceDir, ['rev-parse', '--show-prefix'])
      const prefix = prefixRes.ok ? prefixRes.stdout.trim().replace(/^\/+|\/+$/gu, '') : ''
      return {
        mode: 'worktree',
        repos: [{
          id: '.',
          name: basename(repoRoot),
          relPath: '.',
          repoRoot,
          prefix,
        }],
      }
    }

    const childRepos: DiscoveredRepo[] = []
    await scanChildGitRepos(workspaceDir, workspaceDir, 1, childRepos)
    if (childRepos.length > 0) {
      childRepos.sort((a, b) => a.relPath.localeCompare(b.relPath))
      return { mode: 'multi-worktree', repos: childRepos }
    }

    return { mode: 'none', reason: '工作区目录及子目录中未检测到已初始化的 Git 仓库' }
  }

  async createRequirementWorktree(
    project: ProjectRecord,
    requirementId: string,
    useWorktree?: boolean,
  ): Promise<RequirementGitInfo> {
    const discovered = await this.discoverGitRepos(project.workspaceDir)
    if (discovered.mode === 'none') {
      return {
        mode: 'none',
        status: 'none',
        reason: discovered.reason,
        effectiveCwd: project.workspaceDir,
        repos: [],
      }
    }

    const effectiveUseWorktree = useWorktree ?? (project.useWorktree !== false)
    if (!effectiveUseWorktree) {
      return this.createDirectRequirementGit(project, discovered.repos)
    }

    const shortId = requirementId.replace(/[^a-zA-Z0-9]/gu, '').slice(0, 8).toLowerCase() || 'req'
    const baseBranchSlug = `xwork/req-${shortId}`
    const rootWorktreeDir = this.store.getWorktreeDir(project.id, requirementId)
    const createdRepos: RequirementGitRepo[] = []

    try {
      if (discovered.mode === 'worktree') {
        const repo = discovered.repos[0]
        if (repo === undefined) throw new Error('未找到有效的 Git 仓库')
        await mkdir(dirname(rootWorktreeDir), { recursive: true })
        const baseBranch = await getCurrentBranchOrSha(repo.repoRoot)
        const baseCommitRes = await runGit(repo.repoRoot, ['rev-parse', 'HEAD'])
        const baseCommit = baseCommitRes.stdout.trim()
        const branchName = await resolveUniqueBranchName(repo.repoRoot, baseBranchSlug)

        const addRes = await runGit(repo.repoRoot, ['worktree', 'add', '-b', branchName, rootWorktreeDir, 'HEAD'])
        if (!addRes.ok) {
          throw new Error(`创建 Git Worktree 失败: ${addRes.stderr.trim()}`)
        }

        const record: RequirementGitRepo = {
          id: repo.id,
          name: repo.name,
          relPath: repo.relPath,
          repoRoot: repo.repoRoot,
          worktreePath: rootWorktreeDir,
          baseBranch,
          baseCommit,
          branchName,
          status: 'active',
        }
        createdRepos.push(record)

        const effectiveCwd = repo.prefix !== '' ? join(rootWorktreeDir, repo.prefix) : rootWorktreeDir
        return {
          mode: 'worktree',
          status: 'active',
          rootWorktreeDir,
          effectiveCwd,
          repos: createdRepos,
        }
      }

      // multi-worktree mode: build composite directory mirroring project.workspaceDir
      await mkdir(rootWorktreeDir, { recursive: true })

      for (const repo of discovered.repos) {
        const targetWorktree = join(rootWorktreeDir, ...repo.relPath.split('/'))
        await mkdir(dirname(targetWorktree), { recursive: true })
        const baseBranch = await getCurrentBranchOrSha(repo.repoRoot)
        const baseCommitRes = await runGit(repo.repoRoot, ['rev-parse', 'HEAD'])
        const baseCommit = baseCommitRes.stdout.trim()
        const branchName = await resolveUniqueBranchName(repo.repoRoot, baseBranchSlug)

        const addRes = await runGit(repo.repoRoot, ['worktree', 'add', '-b', branchName, targetWorktree, 'HEAD'])
        if (!addRes.ok) {
          throw new Error(`为子仓库 ${repo.relPath} 创建 Git Worktree 失败: ${addRes.stderr.trim()}`)
        }

        createdRepos.push({
          id: repo.id,
          name: repo.name,
          relPath: repo.relPath,
          repoRoot: repo.repoRoot,
          worktreePath: targetWorktree,
          baseBranch,
          baseCommit,
          branchName,
          status: 'active',
        })
      }

      // Symlink non-git top-level entries from project.workspaceDir into rootWorktreeDir
      const repoTopSegments = new Set(discovered.repos.map(r => r.relPath.split('/')[0] ?? ''))
      try {
        const topEntries = await readdir(project.workspaceDir, { withFileTypes: true })
        for (const entry of topEntries) {
          if (entry.name === '.DS_Store' || repoTopSegments.has(entry.name)) continue
          const linkPath = join(rootWorktreeDir, entry.name)
          if (await pathExists(linkPath)) continue
          const sourcePath = join(project.workspaceDir, entry.name)
          await symlink(sourcePath, linkPath).catch(() => undefined)
        }
      } catch {
        // Non-fatal: symlinking sibling files is best-effort.
      }

      return {
        mode: 'multi-worktree',
        status: 'active',
        rootWorktreeDir,
        effectiveCwd: rootWorktreeDir,
        repos: createdRepos,
      }
    } catch (error: unknown) {
      // Rollback any partially created worktrees/branches
      for (const repo of createdRepos) {
        await this.removeSingleWorktree(repo, true)
      }
      await rm(rootWorktreeDir, { recursive: true, force: true }).catch(() => undefined)
      return {
        mode: 'none',
        status: 'none',
        reason: error instanceof Error ? error.message : String(error),
        effectiveCwd: project.workspaceDir,
        repos: [],
      }
    }
  }

  private async createDirectRequirementGit(
    project: ProjectRecord,
    repos: readonly DiscoveredRepo[],
  ): Promise<RequirementGitInfo> {
    try {
      const directRepos: RequirementGitRepo[] = []
      for (const repo of repos) {
        const baseBranch = await getCurrentBranchOrSha(repo.repoRoot)
        const baseCommitRes = await runGit(repo.repoRoot, ['rev-parse', 'HEAD'])
        if (!baseCommitRes.ok) {
          throw new Error(`读取仓库 ${repo.name} 当前提交失败: ${baseCommitRes.stderr.trim()}`)
        }
        directRepos.push({
          id: repo.id,
          name: repo.name,
          relPath: repo.relPath,
          repoRoot: repo.repoRoot,
          worktreePath: repo.repoRoot,
          baseBranch,
          baseCommit: baseCommitRes.stdout.trim(),
          branchName: baseBranch,
          status: 'active',
        })
      }
      return {
        mode: 'direct',
        status: 'active',
        effectiveCwd: project.workspaceDir,
        repos: directRepos,
      }
    } catch (error: unknown) {
      return {
        mode: 'none',
        status: 'none',
        reason: error instanceof Error ? error.message : String(error),
        effectiveCwd: project.workspaceDir,
        repos: [],
      }
    }
  }

  private async removeSingleWorktree(repo: RequirementGitRepo, forceDeleteBranch: boolean): Promise<void> {
    await runGit(repo.repoRoot, ['worktree', 'remove', '--force', repo.worktreePath])
    await runGit(repo.repoRoot, ['worktree', 'prune'])
    await rm(repo.worktreePath, { recursive: true, force: true }).catch(() => undefined)
    await runGit(repo.repoRoot, ['branch', forceDeleteBranch ? '-D' : '-d', repo.branchName])
  }

  private async inspectDirectoryDiff(
    dirPath: string,
    diffBaseRef: string,
  ): Promise<{ files: GitDiffFile[]; totalInsertions: number; totalDeletions: number }> {
    const [nameStatusRes, numstatRes, untrackedRes] = await Promise.all([
      runGit(dirPath, ['diff', '--name-status', '-M', diffBaseRef]),
      runGit(dirPath, ['diff', '--numstat', '-M', diffBaseRef]),
      runGit(dirPath, ['ls-files', '--others', '--exclude-standard']),
    ])

    const numstatMap = new Map<string, { insertions: number; deletions: number; binary: boolean }>()
    if (numstatRes.ok) {
      for (const rawLine of numstatRes.stdout.split('\n')) {
        const line = rawLine.trimEnd()
        if (line === '') continue
        const parts = line.split('\t')
        if (parts.length < 3) continue
        const insRaw = parts[0] ?? '0'
        const delRaw = parts[1] ?? '0'
        const filePath = parts[parts.length - 1] ?? ''
        if (filePath === '') continue
        const binary = insRaw === '-' || delRaw === '-'
        numstatMap.set(filePath, {
          insertions: binary ? 0 : Number.parseInt(insRaw, 10) || 0,
          deletions: binary ? 0 : Number.parseInt(delRaw, 10) || 0,
          binary,
        })
      }
    }

    const files: GitDiffFile[] = []
    const seenPaths = new Set<string>()

    if (nameStatusRes.ok) {
      for (const rawLine of nameStatusRes.stdout.split('\n')) {
        const line = rawLine.trimEnd()
        if (line === '') continue
        const parts = line.split('\t')
        if (parts.length < 2) continue
        const statusCode = parts[0] ?? 'M'
        const status = mapStatusCode(statusCode)
        const oldPath = status === 'renamed' && parts.length >= 3 ? parts[1] : undefined
        const filePath = (status === 'renamed' && parts.length >= 3 ? parts[2] : parts[1]) ?? ''
        if (filePath === '') continue
        seenPaths.add(filePath)

        const statInfo = numstatMap.get(filePath) ?? { insertions: 0, deletions: 0, binary: false }
        let diffText = ''
        let truncated = false
        if (!statInfo.binary) {
          const diffArgs = oldPath !== undefined
            ? ['diff', '-M', diffBaseRef, '--', oldPath, filePath]
            : ['diff', '-M', diffBaseRef, '--', filePath]
          const diffRes = await runGit(dirPath, diffArgs)
          if (diffRes.ok) {
            const capped = truncateDiff(diffRes.stdout)
            diffText = capped.diff
            truncated = capped.truncated
          }
        } else {
          diffText = `Binary file ${filePath} changed`
        }

        files.push({
          path: filePath,
          ...(oldPath === undefined ? {} : { oldPath }),
          status,
          insertions: statInfo.insertions,
          deletions: statInfo.deletions,
          binary: statInfo.binary,
          ...(truncated ? { truncated: true } : {}),
          diff: diffText,
        })
      }
    }

    if (untrackedRes.ok) {
      for (const rawLine of untrackedRes.stdout.split('\n')) {
        const filePath = rawLine.trim()
        if (filePath === '' || seenPaths.has(filePath)) continue
        seenPaths.add(filePath)
        const absPath = join(dirPath, ...filePath.split('/'))
        try {
          const buf = await readFile(absPath)
          if (isBinaryBuffer(buf)) {
            files.push({
              path: filePath,
              status: 'untracked',
              insertions: 0,
              deletions: 0,
              binary: true,
              diff: `Binary new file ${filePath} (${buf.length} bytes)`,
            })
          } else {
            const built = buildUntrackedDiff(filePath, buf.toString('utf8'))
            files.push({
              path: filePath,
              status: 'untracked',
              insertions: built.insertions,
              deletions: 0,
              binary: false,
              ...(built.truncated ? { truncated: true } : {}),
              diff: built.diff,
            })
          }
        } catch {
          files.push({
            path: filePath,
            status: 'untracked',
            insertions: 0,
            deletions: 0,
            binary: false,
            diff: `New file ${filePath}`,
          })
        }
      }
    }

    const totalInsertions = files.reduce((sum, f) => sum + f.insertions, 0)
    const totalDeletions = files.reduce((sum, f) => sum + f.deletions, 0)
    return { files, totalInsertions, totalDeletions }
  }

  private async inspectMainRepoSummary(
    repo: RequirementGitRepo,
  ): Promise<{ mainRepo: GitMainRepoSummary; dirtyFiles: string[] }> {
    if (!(await isDirectory(repo.repoRoot))) {
      return {
        mainRepo: {
          branchName: repo.baseBranch,
          dirty: false,
          totalFiles: 0,
          totalInsertions: 0,
          totalDeletions: 0,
          files: [],
        },
        dirtyFiles: [],
      }
    }

    const [branchName, headRes, statusRes] = await Promise.all([
      getCurrentBranchOrSha(repo.repoRoot),
      runGit(repo.repoRoot, ['rev-parse', '--short', 'HEAD']),
      runGit(repo.repoRoot, ['status', '--porcelain']),
    ])
    const headSha = headRes.ok && headRes.stdout.trim() !== '' ? headRes.stdout.trim() : undefined
    const dirtyFiles = statusRes.ok ? parsePorcelainPaths(statusRes.stdout) : []
    if (dirtyFiles.length === 0) {
      return {
        mainRepo: {
          branchName,
          ...(headSha === undefined ? {} : { headSha }),
          dirty: false,
          totalFiles: 0,
          totalInsertions: 0,
          totalDeletions: 0,
          files: [],
        },
        dirtyFiles: [],
      }
    }

    const diff = await this.inspectDirectoryDiff(repo.repoRoot, 'HEAD')
    return {
      mainRepo: {
        branchName,
        ...(headSha === undefined ? {} : { headSha }),
        dirty: true,
        totalFiles: diff.files.length,
        totalInsertions: diff.totalInsertions,
        totalDeletions: diff.totalDeletions,
        files: diff.files,
      },
      dirtyFiles,
    }
  }

  private async inspectSingleRepoDiff(repo: RequirementGitRepo, direct = false): Promise<GitRepoDiffSummary> {
    const { mainRepo, dirtyFiles } = await this.inspectMainRepoSummary(repo)
    const currentMainBranch = mainRepo.branchName
    const mainRepoDirtyFiles = direct ? [] : dirtyFiles
    const mainRepoDirty = !direct && mainRepoDirtyFiles.length > 0

    if (repo.status !== 'active') {
      return {
        repoId: repo.id,
        repoName: repo.name,
        relPath: repo.relPath,
        status: repo.status,
        branchName: repo.branchName,
        baseBranch: repo.baseBranch,
        currentMainBranch,
        mainRepoDirty,
        mainRepoDirtyFiles,
        mainRepo,
        hasChanges: false,
        totalFiles: repo.mergedStats?.filesChanged ?? 0,
        totalInsertions: repo.mergedStats?.insertions ?? 0,
        totalDeletions: repo.mergedStats?.deletions ?? 0,
        ...(repo.mergeCommitSha === undefined ? {} : { mergeCommitSha: repo.mergeCommitSha }),
        ...(repo.mergedAt === undefined ? {} : { mergedAt: repo.mergedAt }),
        files: [],
      }
    }

    if (!(await isDirectory(repo.worktreePath))) {
      return {
        repoId: repo.id,
        repoName: repo.name,
        relPath: repo.relPath,
        status: 'cleaned',
        branchName: repo.branchName,
        baseBranch: repo.baseBranch,
        currentMainBranch,
        mainRepoDirty,
        mainRepoDirtyFiles,
        mainRepo,
        hasChanges: false,
        totalFiles: 0,
        totalInsertions: 0,
        totalDeletions: 0,
        files: [],
      }
    }

    const { files, totalInsertions, totalDeletions } = await this.inspectDirectoryDiff(repo.worktreePath, repo.baseCommit)
    const aheadRes = await runGit(repo.worktreePath, ['rev-list', '--count', `${repo.baseCommit}..HEAD`])
    const commitsAhead = aheadRes.ok ? Number.parseInt(aheadRes.stdout.trim(), 10) || 0 : 0

    return {
      repoId: repo.id,
      repoName: repo.name,
      relPath: repo.relPath,
      status: 'active',
      branchName: repo.branchName,
      baseBranch: repo.baseBranch,
      currentMainBranch,
      mainRepoDirty,
      mainRepoDirtyFiles,
      mainRepo,
      hasChanges: files.length > 0 || commitsAhead > 0,
      totalFiles: files.length,
      totalInsertions,
      totalDeletions,
      files,
    }
  }

  async getRequirementDiff(requirement: RequirementRecord): Promise<GitDiffSummary> {
    const git = requirement.git
    if (git === undefined || git.mode === 'none' || git.repos.length === 0) {
      return {
        requirementId: requirement.id,
        mode: git?.mode ?? 'none',
        status: git?.status ?? 'none',
        totalReposWithChanges: 0,
        totalFiles: 0,
        totalInsertions: 0,
        totalDeletions: 0,
        mainTotalReposWithChanges: 0,
        mainTotalFiles: 0,
        mainTotalInsertions: 0,
        mainTotalDeletions: 0,
        repos: [],
      }
    }

    const direct = git.mode === 'direct'
    const repoSummaries = await Promise.all(git.repos.map(repo => this.inspectSingleRepoDiff(repo, direct)))
    const activeWithChanges = repoSummaries.filter(r => r.status === 'active' && r.hasChanges)
    const mainDirtyRepos = repoSummaries.filter(r => r.mainRepo.dirty)
    return {
      requirementId: requirement.id,
      mode: git.mode,
      status: git.status,
      totalReposWithChanges: activeWithChanges.length,
      totalFiles: activeWithChanges.reduce((sum, r) => sum + r.totalFiles, 0),
      totalInsertions: activeWithChanges.reduce((sum, r) => sum + r.totalInsertions, 0),
      totalDeletions: activeWithChanges.reduce((sum, r) => sum + r.totalDeletions, 0),
      mainTotalReposWithChanges: mainDirtyRepos.length,
      mainTotalFiles: mainDirtyRepos.reduce((sum, r) => sum + r.mainRepo.totalFiles, 0),
      mainTotalInsertions: mainDirtyRepos.reduce((sum, r) => sum + r.mainRepo.totalInsertions, 0),
      mainTotalDeletions: mainDirtyRepos.reduce((sum, r) => sum + r.mainRepo.totalDeletions, 0),
      repos: repoSummaries,
    }
  }

  private async repoHasPendingChanges(repo: RequirementGitRepo): Promise<boolean> {
    if (repo.status !== 'active' || !(await isDirectory(repo.worktreePath))) return false
    const [statusRes, aheadRes] = await Promise.all([
      runGit(repo.worktreePath, ['status', '--porcelain']),
      runGit(repo.worktreePath, ['rev-list', '--count', `${repo.baseCommit}..HEAD`]),
    ])
    const dirty = statusRes.ok && statusRes.stdout.trim() !== ''
    const ahead = aheadRes.ok && (Number.parseInt(aheadRes.stdout.trim(), 10) || 0) > 0
    return dirty || ahead
  }

  async mergeRequirement(
    project: ProjectRecord,
    requirement: RequirementRecord,
    options?: {
      readonly repoIds?: readonly string[]
      readonly commitMessage?: string
      readonly mergeMessage?: string
    },
  ): Promise<GitMergeResult> {
    const git = requirement.git
    if (git === undefined || git.mode === 'none' || git.repos.length === 0) {
      return {
        ok: false,
        message: '当前开发未启用 Git Worktree 隔离，无法执行合并',
        outcomes: [],
      }
    }
    if (requirement.status === 'running') {
      return {
        ok: false,
        message: '开发正在执行中，请等待 AI 完成后再合并',
        outcomes: [],
      }
    }
    if (git.status === 'merged') {
      return {
        ok: false,
        message: '该开发已全部合并完成',
        outcomes: [],
      }
    }

    if (git.mode === 'direct') {
      return this.commitDirectRequirement(project, requirement, options)
    }

    const activeRepos = git.repos.filter(r => r.status === 'active')
    const requestedSet = options?.repoIds !== undefined && options.repoIds.length > 0
      ? new Set(options.repoIds)
      : undefined

    const targetRepos: RequirementGitRepo[] = []
    for (const repo of activeRepos) {
      if (requestedSet !== undefined) {
        if (requestedSet.has(repo.id)) targetRepos.push(repo)
      } else if (await this.repoHasPendingChanges(repo)) {
        targetRepos.push(repo)
      }
    }

    if (targetRepos.length === 0) {
      return {
        ok: false,
        message: '当前没有可合并的代码变更',
        outcomes: [],
      }
    }

    // Phase 1: Atomic pre-flight check on ALL selected repos before touching any repository
    const preflightFailures: GitRepoMergeOutcome[] = []
    for (const repo of targetRepos) {
      if (!(await isDirectory(repo.worktreePath))) {
        preflightFailures.push({
          repoId: repo.id,
          repoName: repo.name,
          ok: false,
          errorCode: 'GIT_ERROR',
          message: `Worktree 目录不存在: ${repo.worktreePath}`,
        })
        continue
      }
      const mainStatus = await runGit(repo.repoRoot, ['status', '--porcelain'])
      const dirtyFiles = mainStatus.ok ? parsePorcelainPaths(mainStatus.stdout) : []
      if (dirtyFiles.length > 0) {
        preflightFailures.push({
          repoId: repo.id,
          repoName: repo.name,
          ok: false,
          errorCode: 'MAIN_REPO_DIRTY',
          message: `主仓库 ${repo.name} 存在 ${dirtyFiles.length} 个未提交改动，请先提交或暂存后再合并`,
          dirtyFiles,
        })
        continue
      }
      const currentMainBranch = await getCurrentBranchOrSha(repo.repoRoot)
      if (currentMainBranch !== repo.baseBranch) {
        preflightFailures.push({
          repoId: repo.id,
          repoName: repo.name,
          ok: false,
          errorCode: 'BRANCH_MISMATCH',
          message: `主仓库 ${repo.name} 当前分支为 ${currentMainBranch}，与开发目标分支 ${repo.baseBranch} 不一致`,
        })
      }
    }

    if (preflightFailures.length > 0) {
      return {
        ok: false,
        message: preflightFailures[0]?.message ?? '合并前预检未通过',
        outcomes: preflightFailures,
      }
    }

    // Phase 2: Commit pending changes inside each selected worktree and run `git merge --no-ff`
    const commitMsg = options?.commitMessage?.trim() || `feat: ${requirement.title}`
    const mergeMsg = options?.mergeMessage?.trim() || `Merge branch '${targetRepos[0]?.branchName ?? 'xwork'}' (${requirement.title})`
    const outcomes: GitRepoMergeOutcome[] = []
    const repoMap = new Map<string, RequirementGitRepo>(git.repos.map(r => [r.id, r]))

    for (const repo of targetRepos) {
      const diffBeforeMerge = await this.inspectSingleRepoDiff(repo)
      const wtStatus = await runGit(repo.worktreePath, ['status', '--porcelain'])
      if (wtStatus.ok && wtStatus.stdout.trim() !== '') {
        const addRes = await runGit(repo.worktreePath, ['add', '-A'])
        if (!addRes.ok) {
          outcomes.push({
            repoId: repo.id,
            repoName: repo.name,
            ok: false,
            errorCode: 'GIT_ERROR',
            message: `暂存改动失败: ${addRes.stderr.trim()}`,
          })
          continue
        }
        let commitRes = await runGit(repo.worktreePath, ['commit', '--no-verify', '-m', commitMsg])
        if (!commitRes.ok && /user\.name|user\.email|tell me who you are/iu.test(commitRes.stderr)) {
          commitRes = await runGit(repo.worktreePath, [
            '-c', 'user.name=xwork',
            '-c', 'user.email=xwork@local',
            'commit', '--no-verify', '-m', commitMsg,
          ])
        }
        if (!commitRes.ok) {
          outcomes.push({
            repoId: repo.id,
            repoName: repo.name,
            ok: false,
            errorCode: 'GIT_ERROR',
            message: `在开发分支提交失败: ${stripAnsi(commitRes.stderr || commitRes.stdout)}`,
          })
          continue
        }
      }

      const aheadRes = await runGit(repo.worktreePath, ['rev-list', '--count', `${repo.baseCommit}..HEAD`])
      const commitsAhead = aheadRes.ok ? Number.parseInt(aheadRes.stdout.trim(), 10) || 0 : 0
      if (commitsAhead === 0) {
        outcomes.push({
          repoId: repo.id,
          repoName: repo.name,
          ok: true,
          skipped: true,
          errorCode: 'NO_CHANGES',
          message: `仓库 ${repo.name} 无代码变更，已跳过`,
        })
        continue
      }

      const repoMergeMsg = options?.mergeMessage?.trim()
        || `Merge branch '${repo.branchName}' into ${repo.baseBranch} (${requirement.title})`
      let mergeRes = await runGit(repo.repoRoot, ['merge', '--no-ff', repo.branchName, '-m', repoMergeMsg || mergeMsg])
      if (!mergeRes.ok && /user\.name|user\.email|tell me who you are/iu.test(mergeRes.stderr)) {
        mergeRes = await runGit(repo.repoRoot, [
          '-c', 'user.name=xwork',
          '-c', 'user.email=xwork@local',
          'merge', '--no-ff', repo.branchName, '-m', repoMergeMsg || mergeMsg,
        ])
      }

      if (!mergeRes.ok) {
        const conflictRes = await runGit(repo.repoRoot, ['diff', '--name-only', '--diff-filter=U'])
        const conflictFiles = conflictRes.ok
          ? conflictRes.stdout.split('\n').map(s => s.trim()).filter(Boolean)
          : []
        await runGit(repo.repoRoot, ['merge', '--abort'])
        outcomes.push({
          repoId: repo.id,
          repoName: repo.name,
          ok: false,
          errorCode: conflictFiles.length > 0 ? 'MERGE_CONFLICT' : 'GIT_ERROR',
          message: conflictFiles.length > 0
            ? `仓库 ${repo.name} 合并发生冲突（共 ${conflictFiles.length} 个文件），已自动安全回滚`
            : `仓库 ${repo.name} 合并失败: ${stripAnsi(mergeRes.stderr || mergeRes.stdout)}`,
          ...(conflictFiles.length > 0 ? { conflictFiles } : {}),
        })
        continue
      }

      const shaRes = await runGit(repo.repoRoot, ['rev-parse', 'HEAD'])
      const mergedCommitSha = shaRes.stdout.trim()
      const mergedAt = new Date().toISOString()

      // Auto-clean merged repo's worktree & temporary branch
      await this.removeSingleWorktree(repo, false)

      repoMap.set(repo.id, {
        ...repo,
        status: 'merged',
        mergeCommitSha: mergedCommitSha,
        mergedAt,
        mergedStats: {
          filesChanged: diffBeforeMerge.totalFiles,
          insertions: diffBeforeMerge.totalInsertions,
          deletions: diffBeforeMerge.totalDeletions,
        },
      })

      outcomes.push({
        repoId: repo.id,
        repoName: repo.name,
        ok: true,
        mergedCommitSha,
        message: `仓库 ${repo.name} 已合并至 ${repo.baseBranch} (${mergedCommitSha.slice(0, 7)})`,
      })
    }

    // Phase 3: Check if all repos with changes are now merged; if so, auto-clean remaining untouched worktrees
    const nextRepos = Array.from(repoMap.values())
    const remainingActive = nextRepos.filter(r => r.status === 'active')
    let hasRemainingDirtyActive = false
    for (const repo of remainingActive) {
      if (await this.repoHasPendingChanges(repo)) {
        hasRemainingDirtyActive = true
        break
      }
    }

    const anyMerged = nextRepos.some(r => r.status === 'merged')
    const allOutcomesOk = outcomes.every(o => o.ok)
    let finalRepos = nextRepos
    let nextOverallStatus: RequirementGitStatus = anyMerged ? 'partial' : 'active'

    if (anyMerged && !hasRemainingDirtyActive && allOutcomesOk) {
      const cleanedRepos: RequirementGitRepo[] = []
      for (const repo of nextRepos) {
        if (repo.status === 'active') {
          await this.removeSingleWorktree(repo, true)
          cleanedRepos.push({ ...repo, status: 'cleaned' })
        } else {
          cleanedRepos.push(repo)
        }
      }
      finalRepos = cleanedRepos
      nextOverallStatus = 'merged'
      if (git.rootWorktreeDir !== undefined) {
        await rm(git.rootWorktreeDir, { recursive: true, force: true }).catch(() => undefined)
      }
    }

    const nextGit: RequirementGitInfo = {
      ...git,
      status: nextOverallStatus,
      repos: finalRepos,
    }

    const updatedRequirement = await this.store.updateRequirement(project.id, requirement.id, current => ({
      ...current,
      git: nextGit,
    }))

    const mergedCount = outcomes.filter(o => o.ok && !o.skipped).length
    const failedCount = outcomes.filter(o => !o.ok).length
    const summaryMessage = failedCount === 0
      ? (nextOverallStatus === 'merged'
        ? `已成功合并 ${mergedCount} 个仓库并自动清理隔离工作区`
        : `已成功合并 ${mergedCount} 个仓库，其余有改动的仓库可继续审核合并`)
      : (outcomes.find(o => !o.ok)?.message ?? '合并失败')

    return {
      ok: failedCount === 0,
      message: summaryMessage,
      outcomes,
      ...(updatedRequirement === undefined ? {} : { requirement: updatedRequirement }),
    }
  }

  private async commitDirectRequirement(
    project: ProjectRecord,
    requirement: RequirementRecord,
    options?: {
      readonly repoIds?: readonly string[]
      readonly commitMessage?: string
    },
  ): Promise<GitMergeResult> {
    const git = requirement.git
    if (git === undefined || git.mode !== 'direct') {
      return {
        ok: false,
        message: '当前开发未启用当前分支直接提交',
        outcomes: [],
      }
    }

    const activeRepos = git.repos.filter(r => r.status === 'active')
    const requestedSet = options?.repoIds !== undefined && options.repoIds.length > 0
      ? new Set(options.repoIds)
      : undefined

    const targetRepos: RequirementGitRepo[] = []
    for (const repo of activeRepos) {
      if (requestedSet !== undefined) {
        if (requestedSet.has(repo.id)) targetRepos.push(repo)
      } else if (await this.repoHasPendingChanges(repo)) {
        targetRepos.push(repo)
      }
    }

    if (targetRepos.length === 0) {
      return {
        ok: false,
        message: '当前没有可提交的代码变更',
        outcomes: [],
      }
    }

    const commitMsg = options?.commitMessage?.trim() || `feat: ${requirement.title}`
    const outcomes: GitRepoMergeOutcome[] = []
    const repoMap = new Map<string, RequirementGitRepo>(git.repos.map(r => [r.id, r]))

    for (const repo of targetRepos) {
      if (!(await isDirectory(repo.worktreePath))) {
        outcomes.push({
          repoId: repo.id,
          repoName: repo.name,
          ok: false,
          errorCode: 'GIT_ERROR',
          message: `工作区目录不存在: ${repo.worktreePath}`,
        })
        continue
      }

      const diffBeforeCommit = await this.inspectSingleRepoDiff(repo, true)
      const statusRes = await runGit(repo.worktreePath, ['status', '--porcelain'])
      if (!statusRes.ok) {
        outcomes.push({
          repoId: repo.id,
          repoName: repo.name,
          ok: false,
          errorCode: 'GIT_ERROR',
          message: `读取工作区状态失败: ${stripAnsi(statusRes.stderr || statusRes.stdout)}`,
        })
        continue
      }

      let committed = false
      if (statusRes.stdout.trim() !== '') {
        const addRes = await runGit(repo.worktreePath, ['add', '-A'])
        if (!addRes.ok) {
          outcomes.push({
            repoId: repo.id,
            repoName: repo.name,
            ok: false,
            errorCode: 'GIT_ERROR',
            message: `暂存当前分支改动失败: ${stripAnsi(addRes.stderr || addRes.stdout)}`,
          })
          continue
        }
        let commitRes = await runGit(repo.worktreePath, ['commit', '--no-verify', '-m', commitMsg])
        if (!commitRes.ok && /user\.name|user\.email|tell me who you are/iu.test(commitRes.stderr)) {
          commitRes = await runGit(repo.worktreePath, [
            '-c', 'user.name=xwork',
            '-c', 'user.email=xwork@local',
            'commit', '--no-verify', '-m', commitMsg,
          ])
        }
        if (!commitRes.ok) {
          outcomes.push({
            repoId: repo.id,
            repoName: repo.name,
            ok: false,
            errorCode: 'GIT_ERROR',
            message: `在当前分支提交失败: ${stripAnsi(commitRes.stderr || commitRes.stdout)}`,
          })
          continue
        }
        committed = true
      }

      const aheadRes = await runGit(repo.worktreePath, ['rev-list', '--count', `${repo.baseCommit}..HEAD`])
      const commitsAhead = aheadRes.ok ? Number.parseInt(aheadRes.stdout.trim(), 10) || 0 : 0
      if (!committed && commitsAhead === 0) {
        outcomes.push({
          repoId: repo.id,
          repoName: repo.name,
          ok: true,
          skipped: true,
          errorCode: 'NO_CHANGES',
          message: `仓库 ${repo.name} 无代码变更，已跳过`,
        })
        continue
      }

      const currentBranch = await getCurrentBranchOrSha(repo.worktreePath)
      const shaRes = await runGit(repo.worktreePath, ['rev-parse', 'HEAD'])
      const commitSha = shaRes.ok ? shaRes.stdout.trim() : ''
      const committedAt = new Date().toISOString()

      repoMap.set(repo.id, {
        ...repo,
        branchName: currentBranch,
        baseBranch: currentBranch,
        status: 'merged',
        ...(commitSha === '' ? {} : { mergeCommitSha: commitSha }),
        mergedAt: committedAt,
        mergedStats: {
          filesChanged: diffBeforeCommit.totalFiles,
          insertions: diffBeforeCommit.totalInsertions,
          deletions: diffBeforeCommit.totalDeletions,
        },
      })

      outcomes.push({
        repoId: repo.id,
        repoName: repo.name,
        ok: true,
        ...(commitSha === '' ? {} : { mergedCommitSha: commitSha }),
        message: `已在当前分支 ${currentBranch} 提交 (${commitSha.slice(0, 7)})`,
      })
    }

    const nextRepos = Array.from(repoMap.values())
    const committedCount = outcomes.filter(o => o.ok && !o.skipped).length
    const failedCount = outcomes.filter(o => !o.ok).length
    const allOutcomesOk = failedCount === 0
    let hasRemainingDirtyActive = false
    for (const repo of nextRepos) {
      if (repo.status === 'active' && await this.repoHasPendingChanges(repo)) {
        hasRemainingDirtyActive = true
        break
      }
    }

    const nextOverallStatus: RequirementGitStatus = committedCount > 0
      ? (hasRemainingDirtyActive || !allOutcomesOk ? 'partial' : 'merged')
      : 'active'
    const nextGit: RequirementGitInfo = {
      ...git,
      status: nextOverallStatus,
      repos: nextRepos,
    }

    const updatedRequirement = await this.store.updateRequirement(project.id, requirement.id, current => ({
      ...current,
      git: nextGit,
    }))

    const summaryMessage = allOutcomesOk
      ? (nextOverallStatus === 'merged'
        ? `已在当前分支完成提交（${committedCount} 个仓库）`
        : `已在当前分支提交 ${committedCount} 个仓库，其余有改动的仓库可继续提交`)
      : (outcomes.find(o => !o.ok)?.message ?? '提交失败')

    return {
      ok: allOutcomesOk,
      message: summaryMessage,
      outcomes,
      ...(updatedRequirement === undefined ? {} : { requirement: updatedRequirement }),
    }
  }

  async commitMainRepos(
    project: ProjectRecord,
    requirement: RequirementRecord,
    options?: {
      readonly repoIds?: readonly string[]
      readonly commitMessage?: string
    },
  ): Promise<GitMergeResult> {
    const git = requirement.git
    if (git === undefined || git.mode === 'none' || git.repos.length === 0) {
      return {
        ok: false,
        message: '当前开发未关联 Git 仓库，无法提交主目录分支',
        outcomes: [],
      }
    }
    if (git.mode === 'direct') {
      if (requirement.status === 'running') {
        return {
          ok: false,
          message: '开发正在执行中，请等待 AI 完成后再提交',
          outcomes: [],
        }
      }
      return this.commitDirectRequirement(project, requirement, options)
    }

    const requestedSet = options?.repoIds !== undefined && options.repoIds.length > 0
      ? new Set(options.repoIds)
      : undefined

    const targetRepos: RequirementGitRepo[] = []
    for (const repo of git.repos) {
      if (requestedSet !== undefined) {
        if (requestedSet.has(repo.id)) targetRepos.push(repo)
      } else if (await isDirectory(repo.repoRoot)) {
        const statusRes = await runGit(repo.repoRoot, ['status', '--porcelain'])
        if (statusRes.ok && statusRes.stdout.trim() !== '') {
          targetRepos.push(repo)
        }
      }
    }

    if (targetRepos.length === 0) {
      return {
        ok: false,
        message: '主目录当前没有可提交的代码变更',
        outcomes: [],
      }
    }

    const commitMsg = options?.commitMessage?.trim() || 'chore: commit main workspace changes'
    const outcomes: GitRepoMergeOutcome[] = []

    for (const repo of targetRepos) {
      if (!(await isDirectory(repo.repoRoot))) {
        outcomes.push({
          repoId: repo.id,
          repoName: repo.name,
          ok: false,
          errorCode: 'GIT_ERROR',
          message: `主目录仓库不存在: ${repo.repoRoot}`,
        })
        continue
      }

      const statusRes = await runGit(repo.repoRoot, ['status', '--porcelain'])
      if (!statusRes.ok) {
        outcomes.push({
          repoId: repo.id,
          repoName: repo.name,
          ok: false,
          errorCode: 'GIT_ERROR',
          message: `读取主目录状态失败: ${stripAnsi(statusRes.stderr || statusRes.stdout)}`,
        })
        continue
      }

      if (statusRes.stdout.trim() === '') {
        outcomes.push({
          repoId: repo.id,
          repoName: repo.name,
          ok: true,
          skipped: true,
          errorCode: 'NO_CHANGES',
          message: `主目录仓库 ${repo.name} 无未提交改动，已跳过`,
        })
        continue
      }

      const addRes = await runGit(repo.repoRoot, ['add', '-A'])
      if (!addRes.ok) {
        outcomes.push({
          repoId: repo.id,
          repoName: repo.name,
          ok: false,
          errorCode: 'GIT_ERROR',
          message: `暂存主目录改动失败: ${stripAnsi(addRes.stderr || addRes.stdout)}`,
        })
        continue
      }

      let commitRes = await runGit(repo.repoRoot, ['commit', '--no-verify', '-m', commitMsg])
      if (!commitRes.ok && /user\.name|user\.email|tell me who you are/iu.test(commitRes.stderr)) {
        commitRes = await runGit(repo.repoRoot, [
          '-c', 'user.name=xwork',
          '-c', 'user.email=xwork@local',
          'commit', '--no-verify', '-m', commitMsg,
        ])
      }
      if (!commitRes.ok) {
        outcomes.push({
          repoId: repo.id,
          repoName: repo.name,
          ok: false,
          errorCode: 'GIT_ERROR',
          message: `提交主目录分支失败: ${stripAnsi(commitRes.stderr || commitRes.stdout)}`,
        })
        continue
      }

      const currentBranch = await getCurrentBranchOrSha(repo.repoRoot)
      const shaRes = await runGit(repo.repoRoot, ['rev-parse', 'HEAD'])
      const commitSha = shaRes.ok ? shaRes.stdout.trim() : ''

      outcomes.push({
        repoId: repo.id,
        repoName: repo.name,
        ok: true,
        ...(commitSha === '' ? {} : { mergedCommitSha: commitSha }),
        message: `已在主目录分支 ${currentBranch} 提交 (${commitSha.slice(0, 7)})`,
      })
    }

    const committedCount = outcomes.filter(o => o.ok && !o.skipped).length
    const failedCount = outcomes.filter(o => !o.ok).length
    const summaryMessage = failedCount === 0
      ? (committedCount > 0
        ? `已在主目录分支完成提交（${committedCount} 个仓库）`
        : '主目录没有需要提交的改动')
      : (outcomes.find(o => !o.ok)?.message ?? '主目录提交失败')

    return {
      ok: failedCount === 0,
      message: summaryMessage,
      outcomes,
    }
  }

  /**
   * Ensure the requirement has a live isolated worktree before running a new turn.
   * When a requirement was merged (or cleaned) its temporary worktree and branch were removed,
   * so recreate them from the current base branch to let the user continue modifying the requirement.
   */
  async ensureRequirementWorktree(
    project: ProjectRecord,
    requirement: RequirementRecord,
  ): Promise<RequirementRecord> {
    const git = requirement.git
    if (git === undefined || git.mode === 'none') return requirement

    for (const repo of git.repos) {
      if (repo.status === 'active' && await isDirectory(repo.worktreePath)) {
        return requirement
      }
    }

    if (git.rootWorktreeDir !== undefined) {
      await rm(git.rootWorktreeDir, { recursive: true, force: true }).catch(() => undefined)
    }

    const effectiveUseWorktree = requirement.useWorktree ?? (git.mode === 'direct' ? false : undefined)
    const nextGit = await this.createRequirementWorktree(project, requirement.id, effectiveUseWorktree)
    if (nextGit.mode === 'none') {
      throw new Error(nextGit.reason ?? '重新创建开发工作区失败')
    }

    const updated = await this.store.updateRequirement(project.id, requirement.id, current => ({
      ...current,
      git: nextGit,
    }))
    return updated ?? { ...requirement, git: nextGit }
  }

  async cleanupRequirementWorktree(requirement: RequirementRecord): Promise<void> {
    const git = requirement.git
    if (git === undefined || git.mode === 'none' || git.mode === 'direct') return
    for (const repo of git.repos) {
      if (repo.status === 'active') {
        await this.removeSingleWorktree(repo, true).catch(() => undefined)
      }
    }
    if (git.rootWorktreeDir !== undefined) {
      await rm(git.rootWorktreeDir, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  async discardRequirementWorktree(project: ProjectRecord, requirement: RequirementRecord): Promise<RequirementRecord | undefined> {
    await this.cleanupRequirementWorktree(requirement)
    const git = requirement.git
    if (git === undefined || git.mode === 'none') return requirement
    const nextGit: RequirementGitInfo = {
      ...git,
      status: 'cleaned',
      repos: git.repos.map(repo => repo.status === 'active' ? { ...repo, status: 'cleaned' } : repo),
    }
    return this.store.updateRequirement(project.id, requirement.id, current => ({
      ...current,
      git: nextGit,
    }))
  }
}
