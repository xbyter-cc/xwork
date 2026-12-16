import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  commitRequirementMainGit,
  fetchRequirementGitDiff,
  mergeRequirementGit,
  type GitDiffFile,
  type GitDiffSummary,
  type GitMergeResult,
  type GitRepoDiffSummary,
  type RequirementRecord,
} from './api.ts'
import css from './Projects.module.css'

type ReviewTab = 'worktree' | 'main'

interface GitReviewModalProps {
  readonly requirement: RequirementRecord
  readonly onClose: () => void
  readonly onRequirementUpdated: (next: RequirementRecord) => void
}

function fileStatusTag(status: GitDiffFile['status']): { label: string; className: string } {
  switch (status) {
    case 'added':
      return { label: 'A', className: css.gitBadgeAdded ?? '' }
    case 'untracked':
      return { label: '?', className: css.gitBadgeAdded ?? '' }
    case 'deleted':
      return { label: 'D', className: css.gitBadgeDeleted ?? '' }
    case 'renamed':
      return { label: 'R', className: css.gitBadgeModified ?? '' }
    case 'modified':
      return { label: 'M', className: css.gitBadgeModified ?? '' }
  }
}

function DiffViewer({ repo, file }: { readonly repo: GitRepoDiffSummary; readonly file: GitDiffFile }) {
  const lines = useMemo(() => file.diff.split('\n'), [file.diff])
  const tag = fileStatusTag(file.status)

  return (
    <div className={css.gitDiffPane}>
      <div className={css.gitDiffHeader}>
        <div className={css.gitDiffHeaderLeft}>
          <span className={`${css.gitFileTag} ${tag.className}`}>{tag.label}</span>
          <span className={css.gitDiffFilePath}>
            {repo.relPath === '.' ? file.path : `${repo.repoName}/${file.path}`}
          </span>
          {file.oldPath !== undefined && (
            <span className={css.gitMuted}>← {file.oldPath}</span>
          )}
        </div>
        <div className={css.gitStatPair}>
          {file.insertions > 0 && <span className={css.gitStatAdd}>+{file.insertions}</span>}
          {file.deletions > 0 && <span className={css.gitStatDel}>-{file.deletions}</span>}
        </div>
      </div>

      <div className={css.gitDiffBody}>
        {file.binary ? (
          <div className={css.gitEmptyHint}>{file.diff || '二进制文件变更'}</div>
        ) : lines.length === 0 || (lines.length === 1 && lines[0] === '') ? (
          <div className={css.gitEmptyHint}>（无文本差异）</div>
        ) : (
          <pre className={css.gitDiffCode}>
            {lines.map((line, idx) => {
              let lineClass = css.gitLineContext
              if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff --git') || line.startsWith('index ') || line.startsWith('new file')) {
                lineClass = css.gitLineMeta
              } else if (line.startsWith('@@')) {
                lineClass = css.gitLineHunk
              } else if (line.startsWith('+')) {
                lineClass = css.gitLineAdd
              } else if (line.startsWith('-')) {
                lineClass = css.gitLineDel
              }
              return (
                <div key={idx} className={`${css.gitDiffLine} ${lineClass}`}>
                  {line || ' '}
                </div>
              )
            })}
          </pre>
        )}
      </div>
    </div>
  )
}

function findFirstFileKey(
  repos: readonly GitRepoDiffSummary[],
  getFiles: (repo: GitRepoDiffSummary) => readonly GitDiffFile[],
  preferredKey: string | null,
): string | null {
  if (preferredKey !== null) {
    for (const repo of repos) {
      for (const file of getFiles(repo)) {
        if (`${repo.repoId}::${file.path}` === preferredKey) {
          return preferredKey
        }
      }
    }
  }
  for (const repo of repos) {
    const firstFile = getFiles(repo)[0]
    if (firstFile !== undefined) {
      return `${repo.repoId}::${firstFile.path}`
    }
  }
  return null
}

export function GitReviewModal({ requirement, onClose, onRequirementUpdated }: GitReviewModalProps) {
  const initialDirect = requirement.git?.mode === 'direct'
  const [activeTab, setActiveTab] = useState<ReviewTab>(initialDirect ? 'main' : 'worktree')
  const [diff, setDiff] = useState<GitDiffSummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [selectedWorktreeRepoIds, setSelectedWorktreeRepoIds] = useState<Set<string>>(new Set())
  const [activeWorktreeFileKey, setActiveWorktreeFileKey] = useState<string | null>(null)
  const [worktreeCommitMessage, setWorktreeCommitMessage] = useState(`feat: ${requirement.title}`)
  const [worktreeResult, setWorktreeResult] = useState<GitMergeResult | null>(null)

  const [selectedMainRepoIds, setSelectedMainRepoIds] = useState<Set<string>>(new Set())
  const [activeMainFileKey, setActiveMainFileKey] = useState<string | null>(null)
  const [mainCommitMessage, setMainCommitMessage] = useState(initialDirect ? `feat: ${requirement.title}` : '')
  const [mainCommitResult, setMainCommitResult] = useState<GitMergeResult | null>(null)

  const [submitting, setSubmitting] = useState(false)

  const loadDiff = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const next = await fetchRequirementGitDiff(requirement.id)
      setDiff(next)

      const nextIsDirect = next.mode === 'direct'
      if (nextIsDirect) {
        setActiveTab('main')
      }

      const nextWorktreeChangeable = next.repos.filter(r => r.status === 'active' && r.hasChanges)
      setSelectedWorktreeRepoIds(new Set(nextWorktreeChangeable.map(r => r.repoId)))
      setActiveWorktreeFileKey(prev => findFirstFileKey(nextWorktreeChangeable, r => r.files, prev))

      const nextMainCommitable = nextIsDirect
        ? next.repos.filter(r => r.status === 'active' && r.hasChanges)
        : next.repos.filter(r => r.mainRepo.dirty)
      setSelectedMainRepoIds(new Set(nextMainCommitable.map(r => r.repoId)))
      setActiveMainFileKey(prev =>
        findFirstFileKey(nextMainCommitable, r => (nextIsDirect ? r.files : r.mainRepo.files), prev),
      )
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [requirement.id])

  useEffect(() => {
    void loadDiff()
  }, [loadDiff])

  const isDirect = diff?.mode === 'direct' || requirement.git?.mode === 'direct'
  const effectiveTab: ReviewTab = isDirect ? 'main' : activeTab
  const isMultiRepo = (diff?.repos.length ?? 0) > 1

  const changeableWorktreeRepos = useMemo(
    () => (diff?.repos ?? []).filter(r => r.status === 'active' && r.hasChanges),
    [diff],
  )

  const commitableMainRepos = useMemo(
    () => (diff?.repos ?? []).filter(r => (isDirect ? (r.status === 'active' && r.hasChanges) : r.mainRepo.dirty)),
    [diff, isDirect],
  )

  const activeWorktreeSelection = useMemo(() => {
    if (diff === null || activeWorktreeFileKey === null) return null
    for (const repo of diff.repos) {
      for (const file of repo.files) {
        if (`${repo.repoId}::${file.path}` === activeWorktreeFileKey) {
          return { repo, file }
        }
      }
    }
    return null
  }, [diff, activeWorktreeFileKey])

  const activeMainSelection = useMemo(() => {
    if (diff === null || activeMainFileKey === null) return null
    for (const repo of diff.repos) {
      const files = isDirect ? repo.files : repo.mainRepo.files
      for (const file of files) {
        if (`${repo.repoId}::${file.path}` === activeMainFileKey) {
          return { repo, file }
        }
      }
    }
    return null
  }, [diff, activeMainFileKey, isDirect])

  const toggleWorktreeRepoSelection = (repoId: string): void => {
    setSelectedWorktreeRepoIds((prev) => {
      const next = new Set(prev)
      if (next.has(repoId)) next.delete(repoId)
      else next.add(repoId)
      return next
    })
  }

  const toggleWorktreeSelectAll = (): void => {
    if (selectedWorktreeRepoIds.size === changeableWorktreeRepos.length) {
      setSelectedWorktreeRepoIds(new Set())
    } else {
      setSelectedWorktreeRepoIds(new Set(changeableWorktreeRepos.map(r => r.repoId)))
    }
  }

  const toggleMainRepoSelection = (repoId: string): void => {
    setSelectedMainRepoIds((prev) => {
      const next = new Set(prev)
      if (next.has(repoId)) next.delete(repoId)
      else next.add(repoId)
      return next
    })
  }

  const toggleMainSelectAll = (): void => {
    if (selectedMainRepoIds.size === commitableMainRepos.length) {
      setSelectedMainRepoIds(new Set())
    } else {
      setSelectedMainRepoIds(new Set(commitableMainRepos.map(r => r.repoId)))
    }
  }

  const runWorktreeMerge = async (repoIds?: string[]): Promise<void> => {
    if (submitting) return
    setSubmitting(true)
    setWorktreeResult(null)
    setError(null)
    try {
      const res = await mergeRequirementGit(requirement.id, {
        ...(repoIds !== undefined && repoIds.length > 0 ? { repoIds } : {}),
        commitMessage: worktreeCommitMessage.trim() || `feat: ${requirement.title}`,
      })
      setWorktreeResult(res)
      if (res.requirement !== undefined) {
        onRequirementUpdated(res.requirement)
      }
      if (res.ok) {
        await loadDiff()
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  const runMainCommit = async (repoIds?: string[]): Promise<void> => {
    if (submitting) return
    setSubmitting(true)
    setMainCommitResult(null)
    setError(null)
    try {
      const fallbackMsg = isDirect ? `feat: ${requirement.title}` : 'chore: commit main workspace changes'
      const res = await commitRequirementMainGit(requirement.id, {
        ...(repoIds !== undefined && repoIds.length > 0 ? { repoIds } : {}),
        commitMessage: mainCommitMessage.trim() || fallbackMsg,
      })
      setMainCommitResult(res)
      if (res.requirement !== undefined) {
        onRequirementUpdated(res.requirement)
      }
      if (res.ok) {
        if (!isDirect) {
          setMainCommitMessage('')
        }
        await loadDiff()
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  const selectedWorktreeRepos = changeableWorktreeRepos.filter(r => selectedWorktreeRepoIds.has(r.repoId))
  const selectedWorktreeCount = selectedWorktreeRepos.length
  const dirtySelectedWorktreeRepos = selectedWorktreeRepos.filter(r => r.mainRepoDirty)
  const branchMismatchSelectedRepos = selectedWorktreeRepos.filter(r => r.currentMainBranch !== r.baseBranch)
  const anyWorktreeDirtyOrMismatch = changeableWorktreeRepos.some(
    r => r.mainRepoDirty || r.currentMainBranch !== r.baseBranch,
  )

  const selectedMainRepos = commitableMainRepos.filter(r => selectedMainRepoIds.has(r.repoId))
  const selectedMainCount = selectedMainRepos.length

  const firstRepo = diff?.repos[0]
  const activeSelection = effectiveTab === 'worktree' ? activeWorktreeSelection : activeMainSelection

  const headerFilesCount = effectiveTab === 'worktree'
    ? (diff?.totalFiles ?? 0)
    : (isDirect ? (diff?.totalFiles ?? 0) : (diff?.mainTotalFiles ?? 0))
  const headerInsertions = effectiveTab === 'worktree'
    ? (diff?.totalInsertions ?? 0)
    : (isDirect ? (diff?.totalInsertions ?? 0) : (diff?.mainTotalInsertions ?? 0))
  const headerDeletions = effectiveTab === 'worktree'
    ? (diff?.totalDeletions ?? 0)
    : (isDirect ? (diff?.totalDeletions ?? 0) : (diff?.mainTotalDeletions ?? 0))

  return (
    <div className={css.modalBackdrop} onClick={onClose}>
      <div className={css.gitModal} onClick={(e) => { e.stopPropagation() }}>
        <header className={css.gitModalHeader}>
          <div className={css.gitModalTitleWrap}>
            <h2 className={css.gitModalTitle}>{isDirect ? 'Git 变更审核与提交' : 'Git 变更审核与合并'}</h2>
            {diff !== null && (
              <div className={css.gitHeaderMeta}>
                {effectiveTab === 'worktree' ? (
                  <>
                    <span className={css.badge}>
                      {isMultiRepo
                        ? `Worktree · ${diff.totalReposWithChanges} / ${diff.repos.length} 个仓库有改动`
                        : (firstRepo?.branchName ?? '')}
                    </span>
                    {!isMultiRepo && firstRepo !== undefined && (
                      <span className={css.gitMuted}>→ {firstRepo.baseBranch}</span>
                    )}
                  </>
                ) : (
                  <>
                    <span className={css.badge}>
                      {isMultiRepo
                        ? `主目录 · ${isDirect ? diff.totalReposWithChanges : diff.mainTotalReposWithChanges} / ${diff.repos.length} 个仓库有改动`
                        : `主目录 · ${firstRepo?.mainRepo.branchName ?? firstRepo?.branchName ?? ''}`}
                    </span>
                    {!isMultiRepo && firstRepo?.mainRepo.headSha !== undefined && (
                      <span className={css.gitMuted}>@{firstRepo.mainRepo.headSha}</span>
                    )}
                  </>
                )}
                <span className={css.badge}>{headerFilesCount} 个文件</span>
                <span className={css.gitStatAdd}>+{headerInsertions}</span>
                <span className={css.gitStatDel}>-{headerDeletions}</span>
              </div>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className={css.secondaryBtn} disabled={loading || submitting} onClick={() => { void loadDiff() }}>
              刷新变更
            </button>
            <button type="button" className={css.secondaryBtn} onClick={onClose}>
              关闭
            </button>
          </div>
        </header>

        {diff !== null && diff.repos.length > 0 && (
          <nav className={css.gitTabBar} role="tablist" aria-label="Git 视图切换">
            {!isDirect && (
              <button
                type="button"
                role="tab"
                aria-selected={effectiveTab === 'worktree'}
                className={`${css.gitTabBtn} ${effectiveTab === 'worktree' ? css.gitTabBtnActive : ''}`}
                onClick={() => { setActiveTab('worktree') }}
              >
                <span>Worktree 分支</span>
                <span className={css.gitTabBranch} title={isMultiRepo ? undefined : `${firstRepo?.branchName ?? ''} → ${firstRepo?.baseBranch ?? ''}`}>
                  {isMultiRepo
                    ? `${diff.totalReposWithChanges}/${diff.repos.length} 仓库`
                    : `${firstRepo?.branchName ?? ''} → ${firstRepo?.baseBranch ?? ''}`}
                </span>
                {diff.totalReposWithChanges > 0 ? (
                  <span className={css.gitTabCountPill}>{diff.totalFiles} 文件</span>
                ) : diff.status === 'merged' ? (
                  <span className={css.gitMergedPill}>已合并</span>
                ) : (
                  <span className={css.gitMuted}>无改动</span>
                )}
              </button>
            )}

            <button
              type="button"
              role="tab"
              aria-selected={effectiveTab === 'main'}
              className={`${css.gitTabBtn} ${effectiveTab === 'main' ? css.gitTabBtnActive : ''}`}
              onClick={() => { setActiveTab('main') }}
            >
              <span>主目录分支</span>
              <span className={css.gitTabBranch} title={isMultiRepo ? undefined : (firstRepo?.mainRepo.branchName ?? '')}>
                {isMultiRepo
                  ? `${isDirect ? diff.totalReposWithChanges : diff.mainTotalReposWithChanges}/${diff.repos.length} 仓库`
                  : (firstRepo?.mainRepo.branchName ?? firstRepo?.branchName ?? '')}
              </span>
              {(isDirect ? diff.totalReposWithChanges > 0 : diff.mainTotalReposWithChanges > 0) ? (
                <span className={css.gitDirtyPill}>
                  {isDirect ? diff.totalFiles : diff.mainTotalFiles} 未提交
                </span>
              ) : (
                <span className={css.gitTabCleanPill}>工作区干净</span>
              )}
            </button>
          </nav>
        )}

        {error !== null && (
          <div className={css.errorBanner} style={{ margin: '10px 16px 0' }}>
            {error}
          </div>
        )}

        {effectiveTab === 'worktree' && dirtySelectedWorktreeRepos.length > 0 && (
          <div className={css.gitWarnBanner}>
            <div className={css.gitWarnBannerContent}>
              <strong>主目录存在未提交改动，合并前请先提交或暂存：</strong>
              {dirtySelectedWorktreeRepos.map(repo => (
                <div key={repo.repoId} className={css.gitWarnItem}>
                  <code>{repo.repoName}</code>：{repo.mainRepoDirtyFiles.slice(0, 6).join(', ')}
                  {repo.mainRepoDirtyFiles.length > 6 ? ` 等共 ${repo.mainRepoDirtyFiles.length} 个文件` : ''}
                </div>
              ))}
            </div>
            <button
              type="button"
              className={css.gitBannerActionBtn}
              onClick={() => { setActiveTab('main') }}
            >
              去主目录提交 →
            </button>
          </div>
        )}

        {effectiveTab === 'worktree' && branchMismatchSelectedRepos.length > 0 && (
          <div className={css.gitWarnBanner}>
            <div className={css.gitWarnBannerContent}>
              <strong>主目录当前分支与合并目标分支不一致：</strong>
              {branchMismatchSelectedRepos.map(repo => (
                <div key={repo.repoId} className={css.gitWarnItem}>
                  <code>{repo.repoName}</code>：主目录当前在 <code>{repo.currentMainBranch}</code>，合并目标为 <code>{repo.baseBranch}</code>
                </div>
              ))}
            </div>
          </div>
        )}

        {effectiveTab === 'worktree' && worktreeResult !== null && (
          worktreeResult.ok ? (
            <div className={css.gitSuccessBanner}>
              <div>
                <strong>{worktreeResult.message}</strong>
              </div>
              <button
                type="button"
                className={css.gitBannerActionBtn}
                onClick={() => { setActiveTab('main') }}
              >
                查看主目录分支 →
              </button>
            </div>
          ) : (
            <div className={css.errorBanner} style={{ margin: '10px 16px 0' }}>
              <div style={{ fontWeight: 600, marginBottom: 4 }}>{worktreeResult.message}</div>
              {worktreeResult.outcomes.filter(o => !o.ok).map(o => (
                <div key={o.repoId} style={{ fontSize: 12, marginTop: 4 }}>
                  <strong>{o.repoName}</strong>：{o.message}
                  {o.conflictFiles !== undefined && o.conflictFiles.length > 0 && (
                    <div style={{ marginTop: 2 }}>
                      冲突文件：<code>{o.conflictFiles.join(', ')}</code>（已自动执行 <code>git merge --abort</code> 安全回滚）
                    </div>
                  )}
                  {o.dirtyFiles !== undefined && o.dirtyFiles.length > 0 && (
                    <div style={{ marginTop: 2 }}>
                      未提交文件：<code>{o.dirtyFiles.join(', ')}</code>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )
        )}

        {effectiveTab === 'main' && mainCommitResult !== null && (
          mainCommitResult.ok ? (
            <div className={css.gitSuccessBanner}>
              <div>
                <strong>{mainCommitResult.message}</strong>
              </div>
              {!isDirect && changeableWorktreeRepos.length > 0 && (
                <button
                  type="button"
                  className={css.gitBannerActionBtn}
                  onClick={() => { setActiveTab('worktree') }}
                >
                  返回 Worktree 合并 →
                </button>
              )}
            </div>
          ) : (
            <div className={css.errorBanner} style={{ margin: '10px 16px 0' }}>
              <div style={{ fontWeight: 600, marginBottom: 4 }}>{mainCommitResult.message}</div>
              {mainCommitResult.outcomes.filter(o => !o.ok).map(o => (
                <div key={o.repoId} style={{ fontSize: 12, marginTop: 4 }}>
                  <strong>{o.repoName}</strong>：{o.message}
                </div>
              ))}
            </div>
          )
        )}

        <div className={css.gitModalBody}>
          {loading ? (
            <div className={css.emptyState} style={{ gridColumn: '1 / -1' }}>正在读取 Git 变更...</div>
          ) : diff === null || diff.repos.length === 0 ? (
            <div className={css.emptyState} style={{ gridColumn: '1 / -1' }}>当前开发未关联 Git 仓库</div>
          ) : effectiveTab === 'worktree' ? (
            <>
              <aside className={css.gitSidebar}>
                {changeableWorktreeRepos.length > 1 && (
                  <div className={css.gitSidebarToolbar}>
                    <label className={css.gitCheckLabel}>
                      <input
                        type="checkbox"
                        checked={selectedWorktreeCount === changeableWorktreeRepos.length && changeableWorktreeRepos.length > 0}
                        onChange={toggleWorktreeSelectAll}
                      />
                      <span>全选有改动仓库 ({selectedWorktreeCount}/{changeableWorktreeRepos.length})</span>
                    </label>
                  </div>
                )}

                <div className={css.gitRepoList}>
                  {diff.repos.map((repo) => {
                    const isChangeable = repo.status === 'active' && repo.hasChanges
                    const checked = selectedWorktreeRepoIds.has(repo.repoId)
                    const branchMismatch = repo.status === 'active' && repo.currentMainBranch !== repo.baseBranch
                    return (
                      <div key={repo.repoId} className={css.gitRepoGroup}>
                        <div className={css.gitRepoHeader}>
                          {isChangeable ? (
                            <label className={css.gitCheckLabel}>
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => { toggleWorktreeRepoSelection(repo.repoId) }}
                              />
                              <span className={css.gitRepoName}>{repo.repoName}</span>
                            </label>
                          ) : (
                            <span className={css.gitRepoName}>{repo.repoName}</span>
                          )}
                          <div className={css.gitRepoBadges}>
                            {repo.status === 'merged' && (
                              <span className={css.gitMergedPill}>
                                已合并 {repo.mergeCommitSha?.slice(0, 7) ?? ''}
                              </span>
                            )}
                            {repo.status === 'active' && !repo.hasChanges && (
                              <span className={css.gitMuted}>无改动</span>
                            )}
                            {repo.status === 'active' && repo.mainRepoDirty && (
                              <span className={css.gitDirtyPill}>主目录有改动</span>
                            )}
                            {branchMismatch && (
                              <span className={css.gitDirtyPill}>分支不一致</span>
                            )}
                          </div>
                        </div>
                        <div className={css.gitRepoBranchLine}>
                          <code>{repo.branchName}</code> → <code>{repo.baseBranch}</code>
                          {branchMismatch && (
                            <span className={css.gitWarnInline}>（主目录: {repo.currentMainBranch}）</span>
                          )}
                        </div>

                        {repo.files.length > 0 && (
                          <div className={css.gitFileList}>
                            {repo.files.map((file) => {
                              const key = `${repo.repoId}::${file.path}`
                              const tag = fileStatusTag(file.status)
                              return (
                                <button
                                  key={key}
                                  type="button"
                                  className={`${css.gitFileBtn} ${activeWorktreeFileKey === key ? css.gitFileBtnActive : ''}`}
                                  onClick={() => { setActiveWorktreeFileKey(key) }}
                                >
                                  <span className={`${css.gitFileTag} ${tag.className}`}>{tag.label}</span>
                                  <span className={css.gitFilePath} title={file.path}>{file.path}</span>
                                  <span className={css.gitStatPair}>
                                    {file.insertions > 0 && <span className={css.gitStatAdd}>+{file.insertions}</span>}
                                    {file.deletions > 0 && <span className={css.gitStatDel}>-{file.deletions}</span>}
                                  </span>
                                </button>
                              )
                            })}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </aside>

              <main className={css.gitDiffMain}>
                {activeSelection !== null ? (
                  <DiffViewer repo={activeSelection.repo} file={activeSelection.file} />
                ) : (
                  <div className={css.emptyState}>
                    {changeableWorktreeRepos.length === 0 ? '当前 Worktree 没有待合并的代码改动' : '请在左侧选择文件查看 Diff'}
                  </div>
                )}
              </main>
            </>
          ) : (
            <>
              <aside className={css.gitSidebar}>
                {commitableMainRepos.length > 1 && (
                  <div className={css.gitSidebarToolbar}>
                    <label className={css.gitCheckLabel}>
                      <input
                        type="checkbox"
                        checked={selectedMainCount === commitableMainRepos.length && commitableMainRepos.length > 0}
                        onChange={toggleMainSelectAll}
                      />
                      <span>全选有改动仓库 ({selectedMainCount}/{commitableMainRepos.length})</span>
                    </label>
                  </div>
                )}

                <div className={css.gitRepoList}>
                  {diff.repos.map((repo) => {
                    const mainFiles = isDirect ? repo.files : repo.mainRepo.files
                    const isCommitable = isDirect ? (repo.status === 'active' && repo.hasChanges) : repo.mainRepo.dirty
                    const checked = selectedMainRepoIds.has(repo.repoId)
                    const branchDiffersFromBase = !isDirect && repo.mainRepo.branchName !== repo.baseBranch
                    return (
                      <div key={repo.repoId} className={css.gitRepoGroup}>
                        <div className={css.gitRepoHeader}>
                          {isCommitable ? (
                            <label className={css.gitCheckLabel}>
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => { toggleMainRepoSelection(repo.repoId) }}
                              />
                              <span className={css.gitRepoName}>{repo.repoName}</span>
                            </label>
                          ) : (
                            <span className={css.gitRepoName}>{repo.repoName}</span>
                          )}
                          <div className={css.gitRepoBadges}>
                            {isDirect && repo.status === 'merged' && !repo.mainRepo.dirty && (
                              <span className={css.gitMergedPill}>
                                已提交 {repo.mergeCommitSha?.slice(0, 7) ?? ''}
                              </span>
                            )}
                            {isCommitable ? (
                              <span className={css.gitDirtyPill}>{mainFiles.length} 未提交</span>
                            ) : !(isDirect && repo.status === 'merged') && (
                              <span className={css.gitTabCleanPill}>干净</span>
                            )}
                          </div>
                        </div>
                        <div className={css.gitRepoBranchLine}>
                          <code>{repo.mainRepo.branchName}</code>
                          {repo.mainRepo.headSha !== undefined && (
                            <span className={css.gitMuted}> @{repo.mainRepo.headSha}</span>
                          )}
                          {branchDiffersFromBase && (
                            <span className={css.gitWarnInline}>（目标: {repo.baseBranch}）</span>
                          )}
                        </div>

                        {mainFiles.length > 0 && (
                          <div className={css.gitFileList}>
                            {mainFiles.map((file) => {
                              const key = `${repo.repoId}::${file.path}`
                              const tag = fileStatusTag(file.status)
                              return (
                                <button
                                  key={key}
                                  type="button"
                                  className={`${css.gitFileBtn} ${activeMainFileKey === key ? css.gitFileBtnActive : ''}`}
                                  onClick={() => { setActiveMainFileKey(key) }}
                                >
                                  <span className={`${css.gitFileTag} ${tag.className}`}>{tag.label}</span>
                                  <span className={css.gitFilePath} title={file.path}>{file.path}</span>
                                  <span className={css.gitStatPair}>
                                    {file.insertions > 0 && <span className={css.gitStatAdd}>+{file.insertions}</span>}
                                    {file.deletions > 0 && <span className={css.gitStatDel}>-{file.deletions}</span>}
                                  </span>
                                </button>
                              )
                            })}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </aside>

              <main className={css.gitDiffMain}>
                {activeSelection !== null ? (
                  <DiffViewer repo={activeSelection.repo} file={activeSelection.file} />
                ) : (
                  <div className={css.emptyState}>
                    {commitableMainRepos.length === 0
                      ? '主目录工作区干净，当前没有未提交的代码改动'
                      : '请在左侧选择文件查看 Diff'}
                  </div>
                )}
              </main>
            </>
          )}
        </div>

        {effectiveTab === 'worktree' ? (
          <footer className={css.gitModalFooter}>
            <input
              className={css.input}
              style={{ flex: 1 }}
              placeholder="Worktree 提交说明（默认使用开发标题）"
              value={worktreeCommitMessage}
              disabled={submitting || changeableWorktreeRepos.length === 0}
              onChange={(e) => { setWorktreeCommitMessage(e.target.value) }}
            />
            <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
              {changeableWorktreeRepos.length > 1
                && selectedWorktreeCount > 0
                && selectedWorktreeCount < changeableWorktreeRepos.length && (
                <button
                  type="button"
                  className={css.secondaryBtn}
                  disabled={submitting || dirtySelectedWorktreeRepos.length > 0 || branchMismatchSelectedRepos.length > 0}
                  onClick={() => { void runWorktreeMerge(selectedWorktreeRepos.map(r => r.repoId)) }}
                >
                  {submitting ? '合并中...' : `合并已选 (${selectedWorktreeCount} 个仓库)`}
                </button>
              )}
              <button
                type="button"
                className={css.primaryBtn}
                disabled={submitting || changeableWorktreeRepos.length === 0 || anyWorktreeDirtyOrMismatch}
                onClick={() => { void runWorktreeMerge() }}
              >
                {submitting
                  ? '正在合并...'
                  : changeableWorktreeRepos.length > 1
                    ? `一键合并全部 (${changeableWorktreeRepos.length} 个仓库)`
                    : `确认合并到 ${changeableWorktreeRepos[0]?.baseBranch ?? '主分支'}`}
              </button>
            </div>
          </footer>
        ) : (
          <footer className={css.gitModalFooter}>
            <input
              className={css.input}
              style={{ flex: 1 }}
              placeholder={isDirect ? '提交说明（默认使用开发标题）' : '主目录提交说明（例如 chore: save local changes）'}
              value={mainCommitMessage}
              disabled={submitting || commitableMainRepos.length === 0}
              onChange={(e) => { setMainCommitMessage(e.target.value) }}
            />
            <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
              {commitableMainRepos.length > 1 && selectedMainCount > 0 && selectedMainCount < commitableMainRepos.length && (
                <button
                  type="button"
                  className={css.secondaryBtn}
                  disabled={submitting}
                  onClick={() => { void runMainCommit(selectedMainRepos.map(r => r.repoId)) }}
                >
                  {submitting ? '提交中...' : `提交已选 (${selectedMainCount} 个仓库)`}
                </button>
              )}
              <button
                type="button"
                className={css.primaryBtn}
                disabled={submitting || commitableMainRepos.length === 0}
                onClick={() => { void runMainCommit() }}
              >
                {submitting
                  ? '正在提交...'
                  : commitableMainRepos.length > 1
                    ? `一键提交主目录全部 (${commitableMainRepos.length} 个仓库)`
                    : isDirect
                      ? `确认提交到当前分支 ${commitableMainRepos[0]?.mainRepo.branchName ?? ''}`.trim()
                      : `提交到主目录分支 ${commitableMainRepos[0]?.mainRepo.branchName ?? ''}`.trim()}
              </button>
            </div>
          </footer>
        )}
      </div>
    </div>
  )
}
