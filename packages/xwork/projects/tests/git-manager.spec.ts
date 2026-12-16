import { execFile } from 'node:child_process'
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import { XworkGitManager } from '../src/git-manager.ts'
import { XworkStore } from '../src/store.ts'

const execFileAsync = promisify(execFile)

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', args, {
    cwd,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  })
  return stdout.trim()
}

async function initRepo(dir: string, initialFiles: Record<string, string>): Promise<void> {
  await mkdir(dir, { recursive: true })
  await git(dir, ['init', '-b', 'main'])
  await git(dir, ['config', 'user.name', 'Test User'])
  await git(dir, ['config', 'user.email', 'test@example.com'])
  for (const [rel, content] of Object.entries(initialFiles)) {
    const abs = join(dir, rel)
    await mkdir(join(abs, '..'), { recursive: true })
    await writeFile(abs, content, 'utf8')
  }
  await git(dir, ['add', '-A'])
  await git(dir, ['commit', '-m', 'chore: initial commit'])
}

async function exists(p: string): Promise<boolean> {
  try {
    await lstat(p)
    return true
  } catch {
    return false
  }
}

describe('XworkGitManager', () => {
  const tempDirs: string[] = []

  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!
      await rm(dir, { recursive: true, force: true })
    }
  })

  async function makeSandbox(): Promise<{ root: string; store: XworkStore; manager: XworkGitManager }> {
    const root = await mkdtemp(join(tmpdir(), 'xwork-git-test-'))
    tempDirs.push(root)
    const store = new XworkStore(join(root, 'data'))
    const manager = new XworkGitManager(store)
    return { root, store, manager }
  }

  it('isolates parallel requirements in a single repo, diffs tracked + untracked files, and merges with --no-ff + cleanup', async () => {
    const { root, store, manager } = await makeSandbox()
    const repoDir = join(root, 'single-repo')
    await initRepo(repoDir, { 'README.md': 'hello\n', 'src/app.ts': 'export const a = 1\n' })

    const project = await store.createProject({
      name: 'SingleRepo',
      workspaceDir: repoDir,
      defaultTool: 'antigravity',
    })

    const req1Id = '11111111-aaaa-bbbb-cccc-000000000001'
    const req2Id = '22222222-aaaa-bbbb-cccc-000000000002'
    const git1 = await manager.createRequirementWorktree(project, req1Id)
    const git2 = await manager.createRequirementWorktree(project, req2Id)

    expect(git1.mode).toBe('worktree')
    expect(git1.repos).toHaveLength(1)
    expect(git2.mode).toBe('worktree')
    expect(git1.effectiveCwd).not.toBe(repoDir)
    expect(git2.effectiveCwd).not.toBe(git1.effectiveCwd)

    const req1 = await store.createRequirement(project.id, { id: req1Id, title: 'Add feature A', tool: 'antigravity', git: git1 })
    const req2 = await store.createRequirement(project.id, { id: req2Id, title: 'Add feature B', tool: 'antigravity', git: git2 })

    // Parallel edits in separate worktrees
    await writeFile(join(git1.effectiveCwd, 'src/app.ts'), 'export const a = 2\nexport const b = 3\n', 'utf8')
    await writeFile(join(git1.effectiveCwd, 'src/new-file.ts'), 'export const created = true\n', 'utf8')
    await writeFile(join(git2.effectiveCwd, 'README.md'), 'hello from req2\n', 'utf8')

    // Main repo stays completely clean
    expect(await git(repoDir, ['status', '--porcelain'])).toBe('')

    // Diff captures both modified and untracked files
    const diff1 = await manager.getRequirementDiff(req1)
    expect(diff1.totalReposWithChanges).toBe(1)
    expect(diff1.totalFiles).toBe(2)
    expect(diff1.repos[0]!.files.map(f => `${f.status}:${f.path}`).sort()).toEqual([
      'modified:src/app.ts',
      'untracked:src/new-file.ts',
    ])

    // Merge req1 with --no-ff
    const merge1 = await manager.mergeRequirement(project, req1, { commitMessage: 'feat: feature A' })
    expect(merge1.ok).toBe(true)
    expect(merge1.requirement?.git?.status).toBe('merged')

    // Verify 2-parent merge commit (--no-ff)
    const parents = (await git(repoDir, ['rev-list', '--parents', '-n', '1', 'HEAD'])).split(' ')
    expect(parents.length).toBe(3) // commit + 2 parents

    // Verify files landed in main repo and worktree + branch were cleaned up
    expect(await readFile(join(repoDir, 'src/new-file.ts'), 'utf8')).toContain('created = true')
    expect(await exists(git1.repos[0]!.worktreePath)).toBe(false)
    const branches = await git(repoDir, ['branch', '--list'])
    expect(branches).not.toContain(git1.repos[0]!.branchName)

    // req2 is still intact and cleanly mergeable
    const merge2 = await manager.mergeRequirement(project, req2, { commitMessage: 'feat: feature B' })
    expect(merge2.ok).toBe(true)
    expect(await readFile(join(repoDir, 'README.md'), 'utf8')).toContain('hello from req2')
  })

  it('recreates a merged requirement worktree so it can be modified and merged again', async () => {
    const { root, store, manager } = await makeSandbox()
    const repoDir = join(root, 'continue-repo')
    await initRepo(repoDir, { 'src/app.ts': 'export const a = 1\n' })

    const project = await store.createProject({
      name: 'ContinueRepo',
      workspaceDir: repoDir,
      defaultTool: 'antigravity',
    })

    const reqId = 'eeeeeeee-0000-0000-0000-000000000001'
    const git1 = await manager.createRequirementWorktree(project, reqId)
    const req = await store.createRequirement(project.id, { id: reqId, title: 'Continue after merge', tool: 'antigravity', git: git1 })

    await writeFile(join(git1.effectiveCwd, 'src/app.ts'), 'export const a = 2\n', 'utf8')
    const firstMerge = await manager.mergeRequirement(project, req)
    expect(firstMerge.ok).toBe(true)
    expect(firstMerge.requirement?.git?.status).toBe('merged')
    expect(await exists(git1.repos[0]!.worktreePath)).toBe(false)

    // Continuing a merged requirement recreates its isolated worktree from the latest main branch.
    const reopened = await manager.ensureRequirementWorktree(project, firstMerge.requirement!)
    expect(reopened.git?.status).toBe('active')
    expect(reopened.git?.repos[0]?.status).toBe('active')
    expect(await exists(reopened.git!.repos[0]!.worktreePath)).toBe(true)
    expect(await readFile(join(reopened.git!.effectiveCwd, 'src/app.ts'), 'utf8')).toBe('export const a = 2\n')

    // Fresh worktree has no pending diff until modified again.
    const cleanDiff = await manager.getRequirementDiff(reopened)
    expect(cleanDiff.totalFiles).toBe(0)

    await writeFile(join(reopened.git!.effectiveCwd, 'src/app.ts'), 'export const a = 3\n', 'utf8')
    const secondMerge = await manager.mergeRequirement(project, reopened)
    expect(secondMerge.ok).toBe(true)
    expect(secondMerge.requirement?.git?.status).toBe('merged')
    expect(await readFile(join(repoDir, 'src/app.ts'), 'utf8')).toBe('export const a = 3\n')
  })

  it('edits and commits directly on the workspace current branch when worktree is disabled', async () => {
    const { root, store, manager } = await makeSandbox()
    const repoDir = join(root, 'direct-repo')
    await initRepo(repoDir, { 'src/app.ts': 'export const a = 1\n' })

    const project = await store.createProject({
      name: 'DirectRepo',
      workspaceDir: repoDir,
      defaultTool: 'antigravity',
      useWorktree: false,
    })
    expect(project.useWorktree).toBe(false)

    const reqId = 'ffffffff-0000-0000-0000-000000000001'
    const gitInfo = await manager.createRequirementWorktree(project, reqId)
    expect(gitInfo.mode).toBe('direct')
    expect(gitInfo.effectiveCwd).toBe(repoDir)
    expect(gitInfo.repos[0]?.worktreePath).toBe(await realpath(repoDir))
    expect(gitInfo.repos[0]?.branchName).toBe('main')
    expect(gitInfo.repos[0]?.baseBranch).toBe('main')
    expect(await exists(join(store.getWorktreeDir(project.id, reqId)))).toBe(false)

    const req = await store.createRequirement(project.id, {
      id: reqId,
      title: 'Direct change',
      tool: 'antigravity',
      git: gitInfo,
    })

    await writeFile(join(repoDir, 'src/app.ts'), 'export const a = 2\n', 'utf8')
    await writeFile(join(repoDir, 'src/new-file.ts'), 'export const created = true\n', 'utf8')

    const diff = await manager.getRequirementDiff(req)
    expect(diff.mode).toBe('direct')
    expect(diff.totalReposWithChanges).toBe(1)
    expect(diff.totalFiles).toBe(2)
    expect(diff.repos[0]?.mainRepoDirty).toBe(false)

    const beforeHead = await git(repoDir, ['rev-parse', 'HEAD'])
    const committed = await manager.mergeRequirement(project, req, { commitMessage: 'feat: direct change' })
    expect(committed.ok).toBe(true)
    expect(committed.requirement?.git?.status).toBe('merged')
    expect(await git(repoDir, ['status', '--porcelain'])).toBe('')
    expect(await git(repoDir, ['log', '-1', '--pretty=%s'])).toBe('feat: direct change')
    expect(await git(repoDir, ['rev-parse', 'HEAD'])).not.toBe(beforeHead)
    expect((await git(repoDir, ['rev-list', '--parents', '-n', '1', 'HEAD'])).split(' ')).toHaveLength(2)
    expect(await git(repoDir, ['branch', '--show-current'])).toBe('main')
    expect(await exists(join(store.getWorktreeDir(project.id, reqId)))).toBe(false)

    const reopened = await manager.ensureRequirementWorktree(project, committed.requirement!)
    expect(reopened.git?.mode).toBe('direct')
    expect(reopened.git?.status).toBe('active')
    expect(reopened.git?.effectiveCwd).toBe(repoDir)
    expect(reopened.git?.repos[0]?.status).toBe('active')

    await writeFile(join(repoDir, 'src/app.ts'), 'export const a = 3\n', 'utf8')
    const second = await manager.mergeRequirement(project, reopened, { commitMessage: 'feat: second direct change' })
    expect(second.ok).toBe(true)
    expect(await readFile(join(repoDir, 'src/app.ts'), 'utf8')).toBe('export const a = 3\n')

    await manager.cleanupRequirementWorktree(second.requirement!)
    expect(await readFile(join(repoDir, 'src/app.ts'), 'utf8')).toBe('export const a = 3\n')
  })

  it('allows per-requirement useWorktree to override the project default', async () => {
    const { root, store, manager } = await makeSandbox()
    const repoDir = join(root, 'override-repo')
    await initRepo(repoDir, { 'src/app.ts': 'export const a = 1\n' })

    const worktreeDefaultProject = await store.createProject({
      name: 'WorktreeDefault',
      workspaceDir: repoDir,
      defaultTool: 'antigravity',
      useWorktree: true,
    })

    const directOverrideId = '11111111-0000-0000-0000-000000000001'
    const directGit = await manager.createRequirementWorktree(worktreeDefaultProject, directOverrideId, false)
    expect(directGit.mode).toBe('direct')
    expect(directGit.effectiveCwd).toBe(repoDir)

    const directDefaultProject = await store.createProject({
      name: 'DirectDefault',
      workspaceDir: repoDir,
      defaultTool: 'antigravity',
      useWorktree: false,
    })

    const worktreeOverrideId = '22222222-0000-0000-0000-000000000002'
    const worktreeGit = await manager.createRequirementWorktree(directDefaultProject, worktreeOverrideId, true)
    expect(worktreeGit.mode).toBe('worktree')
    expect(worktreeGit.effectiveCwd).not.toBe(repoDir)

    const storedReq = await store.createRequirement(directDefaultProject.id, {
      id: worktreeOverrideId,
      title: 'Worktree override',
      tool: 'antigravity',
      useWorktree: true,
      git: worktreeGit,
    })
    expect(storedReq.useWorktree).toBe(true)

    await manager.cleanupRequirementWorktree(storedReq)
    const recreated = await manager.ensureRequirementWorktree(directDefaultProject, {
      ...storedReq,
      git: {
        ...worktreeGit,
        status: 'merged',
        repos: worktreeGit.repos.map(repo => ({ ...repo, status: 'merged' })),
      },
    })
    expect(recreated.git?.mode).toBe('worktree')
    await manager.cleanupRequirementWorktree(recreated)
  })

  it('blocks merge when main repo is dirty and safely auto-aborts on merge conflict', async () => {
    const { root, store, manager } = await makeSandbox()
    const repoDir = join(root, 'conflict-repo')
    await initRepo(repoDir, { 'file.txt': 'line1\n' })

    const project = await store.createProject({
      name: 'ConflictRepo',
      workspaceDir: repoDir,
      defaultTool: 'antigravity',
    })

    const req1Id = 'aaaaaaaa-0000-0000-0000-000000000001'
    const req2Id = 'bbbbbbbb-0000-0000-0000-000000000002'
    const git1 = await manager.createRequirementWorktree(project, req1Id)
    const git2 = await manager.createRequirementWorktree(project, req2Id)
    const req1 = await store.createRequirement(project.id, { id: req1Id, title: 'Edit A', tool: 'antigravity', git: git1 })
    const req2 = await store.createRequirement(project.id, { id: req2Id, title: 'Edit B', tool: 'antigravity', git: git2 })

    await writeFile(join(git1.effectiveCwd, 'file.txt'), 'line1-from-A\n', 'utf8')
    await writeFile(join(git2.effectiveCwd, 'file.txt'), 'line1-from-B\n', 'utf8')

    // Dirty main repo blocks merge before touching anything
    await writeFile(join(repoDir, 'file.txt'), 'dirty-local\n', 'utf8')
    const blocked = await manager.mergeRequirement(project, req1)
    expect(blocked.ok).toBe(false)
    expect(blocked.outcomes[0]?.errorCode).toBe('MAIN_REPO_DIRTY')
    expect(blocked.outcomes[0]?.dirtyFiles).toContain('file.txt')

    // Clean main repo and merge req1 successfully
    await git(repoDir, ['checkout', '--', 'file.txt'])
    const okMerge = await manager.mergeRequirement(project, req1)
    expect(okMerge.ok).toBe(true)

    // Now merging req2 causes conflict -> must report MERGE_CONFLICT and auto-abort leaving main clean
    const conflictMerge = await manager.mergeRequirement(project, req2)
    expect(conflictMerge.ok).toBe(false)
    expect(conflictMerge.outcomes[0]?.errorCode).toBe('MERGE_CONFLICT')
    expect(conflictMerge.outcomes[0]?.conflictFiles).toEqual(['file.txt'])
    expect(await git(repoDir, ['status', '--porcelain'])).toBe('')
    expect(await readFile(join(repoDir, 'file.txt'), 'utf8')).toBe('line1-from-A\n')
  })

  it('supports multi-repo composite worktrees with selective single-repo merge and auto-cleanup', async () => {
    const { root, store, manager } = await makeSandbox()
    const workspaceDir = join(root, 'multi-workspace')
    await mkdir(workspaceDir, { recursive: true })
    await writeFile(join(workspaceDir, 'README.md'), 'root docs\n', 'utf8')
    await initRepo(join(workspaceDir, 'frontend'), { 'index.ts': 'export const ui = 1\n' })
    await initRepo(join(workspaceDir, 'backend'), { 'server.ts': 'export const api = 1\n' })
    await initRepo(join(workspaceDir, 'shared'), { 'types.ts': 'export type Id = string\n' })

    const project = await store.createProject({
      name: 'MultiWorkspace',
      workspaceDir,
      defaultTool: 'antigravity',
    })

    const reqId = 'cccccccc-0000-0000-0000-000000000001'
    const gitInfo = await manager.createRequirementWorktree(project, reqId)
    expect(gitInfo.mode).toBe('multi-worktree')
    expect(gitInfo.repos.map(r => r.id)).toEqual(['backend', 'frontend', 'shared'])
    // Top-level non-git README.md is accessible via symlink
    expect(await readFile(join(gitInfo.effectiveCwd, 'README.md'), 'utf8')).toBe('root docs\n')

    const req = await store.createRequirement(project.id, { id: reqId, title: 'Fullstack change', tool: 'antigravity', git: gitInfo })

    // Edit frontend & backend, leave shared untouched
    await writeFile(join(gitInfo.effectiveCwd, 'frontend/index.ts'), 'export const ui = 2\n', 'utf8')
    await writeFile(join(gitInfo.effectiveCwd, 'backend/server.ts'), 'export const api = 2\n', 'utf8')

    const diff = await manager.getRequirementDiff(req)
    expect(diff.totalReposWithChanges).toBe(2)
    expect(diff.repos.find(r => r.repoId === 'shared')?.hasChanges).toBe(false)

    // Pre-flight check blocks ALL selected repos if one is dirty
    await writeFile(join(workspaceDir, 'backend/server.ts'), 'dirty\n', 'utf8')
    const blockedAll = await manager.mergeRequirement(project, req)
    expect(blockedAll.ok).toBe(false)
    expect(await readFile(join(workspaceDir, 'frontend/index.ts'), 'utf8')).toBe('export const ui = 1\n')
    await git(join(workspaceDir, 'backend'), ['checkout', '--', 'server.ts'])

    // Selective merge: merge only frontend first
    const mergeFrontend = await manager.mergeRequirement(project, req, { repoIds: ['frontend'] })
    expect(mergeFrontend.ok).toBe(true)
    expect(mergeFrontend.requirement?.git?.status).toBe('partial')
    expect(await readFile(join(workspaceDir, 'frontend/index.ts'), 'utf8')).toBe('export const ui = 2\n')
    expect(await readFile(join(workspaceDir, 'backend/server.ts'), 'utf8')).toBe('export const api = 1\n')

    // Merge remaining backend -> should auto-clean untouched shared & root composite dir
    const mergeBackend = await manager.mergeRequirement(project, mergeFrontend.requirement!, { repoIds: ['backend'] })
    expect(mergeBackend.ok).toBe(true)
    expect(mergeBackend.requirement?.git?.status).toBe('merged')
    expect(await readFile(join(workspaceDir, 'backend/server.ts'), 'utf8')).toBe('export const api = 2\n')
    expect(await exists(gitInfo.rootWorktreeDir!)).toBe(false)
  })

  it('inspects main repo diffs and commits main repo branch before merging worktree', async () => {
    const { root, store, manager } = await makeSandbox()
    const repoDir = join(root, 'main-commit-repo')
    await initRepo(repoDir, { 'README.md': 'hello\n', 'src/app.ts': 'export const a = 1\n' })

    const project = await store.createProject({
      name: 'MainCommitRepo',
      workspaceDir: repoDir,
      defaultTool: 'antigravity',
    })

    const reqId = 'eeeeeeee-1111-2222-3333-000000000001'
    const gitInfo = await manager.createRequirementWorktree(project, reqId)
    const req = await store.createRequirement(project.id, {
      id: reqId,
      title: 'Worktree feature',
      tool: 'antigravity',
      git: gitInfo,
    })

    // Edit in worktree AND edit another file in main directory
    await writeFile(join(gitInfo.effectiveCwd, 'src/app.ts'), 'export const a = 2\n', 'utf8')
    await writeFile(join(repoDir, 'README.md'), 'hello main\n', 'utf8')
    await writeFile(join(repoDir, 'notes.txt'), 'local note\n', 'utf8')

    const diffBefore = await manager.getRequirementDiff(req)
    expect(diffBefore.totalReposWithChanges).toBe(1)
    expect(diffBefore.totalFiles).toBe(1)
    expect(diffBefore.mainTotalReposWithChanges).toBe(1)
    expect(diffBefore.mainTotalFiles).toBe(2)
    expect(diffBefore.repos[0]?.mainRepo.branchName).toBe('main')
    expect(diffBefore.repos[0]?.mainRepo.dirty).toBe(true)
    expect(diffBefore.repos[0]?.mainRepo.headSha).toBeTruthy()
    expect(diffBefore.repos[0]?.mainRepo.files.map(f => `${f.status}:${f.path}`).sort()).toEqual([
      'modified:README.md',
      'untracked:notes.txt',
    ])

    // Commit main directory branch directly via commitMainRepos
    const mainCommit = await manager.commitMainRepos(project, req, { commitMessage: 'chore: save main changes' })
    expect(mainCommit.ok).toBe(true)
    expect(mainCommit.outcomes[0]?.ok).toBe(true)
    expect(mainCommit.outcomes[0]?.mergedCommitSha).toBeTruthy()
    expect(await git(repoDir, ['status', '--porcelain'])).toBe('')
    expect(await git(repoDir, ['log', '-1', '--pretty=%s'])).toBe('chore: save main changes')

    // After main commit, mainRepo is clean and worktree can be merged cleanly
    const diffAfterMain = await manager.getRequirementDiff(req)
    expect(diffAfterMain.mainTotalReposWithChanges).toBe(0)
    expect(diffAfterMain.mainTotalFiles).toBe(0)
    expect(diffAfterMain.repos[0]?.mainRepo.dirty).toBe(false)
    expect(diffAfterMain.repos[0]?.mainRepoDirty).toBe(false)

    const merged = await manager.mergeRequirement(project, req, { commitMessage: 'feat: worktree change' })
    expect(merged.ok).toBe(true)
    expect(merged.requirement?.git?.status).toBe('merged')
    expect(await readFile(join(repoDir, 'src/app.ts'), 'utf8')).toBe('export const a = 2\n')
    expect(await readFile(join(repoDir, 'notes.txt'), 'utf8')).toBe('local note\n')

    // Even after worktree is merged, main repo changes are still inspected and committable
    await writeFile(join(repoDir, 'after-merge.txt'), 'post merge edit\n', 'utf8')
    const diffAfterMerge = await manager.getRequirementDiff(merged.requirement!)
    expect(diffAfterMerge.mainTotalReposWithChanges).toBe(1)
    expect(diffAfterMerge.mainTotalFiles).toBe(1)
    expect(diffAfterMerge.repos[0]?.mainRepo.dirty).toBe(true)
    expect(diffAfterMerge.repos[0]?.mainRepo.files[0]?.path).toBe('after-merge.txt')

    const postMergeCommit = await manager.commitMainRepos(project, merged.requirement!, {
      commitMessage: 'chore: post merge commit',
    })
    expect(postMergeCommit.ok).toBe(true)
    expect(await git(repoDir, ['status', '--porcelain'])).toBe('')
  })

  it('gracefully degrades for non-git directories', async () => {
    const { root, store, manager } = await makeSandbox()
    const plainDir = join(root, 'plain-folder')
    await mkdir(plainDir, { recursive: true })
    await writeFile(join(plainDir, 'notes.txt'), 'hello\n', 'utf8')

    const project = await store.createProject({
      name: 'Plain',
      workspaceDir: plainDir,
      defaultTool: 'antigravity',
    })
    const gitInfo = await manager.createRequirementWorktree(project, 'dddddddd-0000-0000-0000-000000000001')
    expect(gitInfo.mode).toBe('none')
    expect(gitInfo.effectiveCwd).toBe(plainDir)
  })
})
