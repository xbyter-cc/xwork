import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  fetchRequirementGitDiff,
  mergeRequirementGit,
  type GitDiffFile,
  type GitDiffSummary,
  type GitMergeResult,
  type GitRepoDiffSummary,
  type RequirementRecord,
} from './api.ts'
import css from './Projects.module.css'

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

export function GitReviewModal({ requirement, onClose, onRequirementUpdated }: GitReviewModalProps) {
  const [diff, setDiff] = useState<GitDiffSummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selectedRepoIds, setSelectedRepoIds] = useState<Set<string>>(new Set())
  const [activeFileKey, setActiveFileKey] = useState<string | null>(null)
  const [commitMessage, setCommitMessage] = useState(`feat: ${requirement.title}`)
  const [merging, setMerging] = useState(false)
  const [mergeResult, setMergeResult] = useState<GitMergeResult | null>(null)

  const loadDiff = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const next = await fetchRequirementGitDiff(requirement.id)
      setDiff(next)
      const changeable = next.repos.filter(r => r.status === 'active' && r.hasChanges)
      setSelectedRepoIds(new Set(changeable.map(r => r.repoId)))
      const firstRepo = changeable[0]
      const firstFile = firstRepo?.files[0]
      setActiveFileKey(firstRepo !== undefined && firstFile !== undefined ? `${firstRepo.repoId}::${firstFile.path}` : null)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [requirement.id])

  useEffect(() => {
    void loadDiff()
  }, [loadDiff])

  const changeableRepos = useMemo(
    () => (diff?.repos ?? []).filter(r => r.status === 'active' && r.hasChanges),
    [diff],
  )

  const activeSelection = useMemo(() => {
    if (diff === null || activeFileKey === null) return null
    for (const repo of diff.repos) {
      for (const file of repo.files) {
        if (`${repo.repoId}::${file.path}` === activeFileKey) {
          return { repo, file }
        }
      }
    }
    return null
  }, [diff, activeFileKey])

  const toggleRepoSelection = (repoId: string): void => {
    setSelectedRepoIds((prev) => {
      const next = new Set(prev)
      if (next.has(repoId)) next.delete(repoId)
      else next.add(repoId)
      return next
    })
  }

  const toggleSelectAll = (): void => {
    if (selectedRepoIds.size === changeableRepos.length) {
      setSelectedRepoIds(new Set())
    } else {
      setSelectedRepoIds(new Set(changeableRepos.map(r => r.repoId)))
    }
  }

  const runMerge = async (repoIds?: string[]): Promise<void> => {
    if (merging) return
    setMerging(true)
    setMergeResult(null)
    setError(null)
    try {
      const res = await mergeRequirementGit(requirement.id, {
        ...(repoIds !== undefined && repoIds.length > 0 ? { repoIds } : {}),
        commitMessage: commitMessage.trim() || `feat: ${requirement.title}`,
      })
      setMergeResult(res)
      if (res.requirement !== undefined) {
        onRequirementUpdated(res.requirement)
      }
      if (res.ok) {
        if (res.requirement?.git?.status === 'merged') {
          onClose()
          return
        }
        await loadDiff()
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setMerging(false)
    }
  }

  const selectedCount = changeableRepos.filter(r => selectedRepoIds.has(r.repoId)).length
  const dirtySelectedRepos = changeableRepos.filter(r => selectedRepoIds.has(r.repoId) && r.mainRepoDirty)
  const isMultiRepo = (diff?.repos.length ?? 0) > 1
  const isDirect = diff?.mode === 'direct' || requirement.git?.mode === 'direct'

  return (
    <div className={css.modalBackdrop} onClick={onClose}>
      <div className={css.gitModal} onClick={(e) => { e.stopPropagation() }}>
        <header className={css.gitModalHeader}>
          <div className={css.gitModalTitleWrap}>
            <h2 className={css.gitModalTitle}>{isDirect ? 'Git 变更审核与提交' : 'Git 变更审核与合并'}</h2>
            {diff !== null && (
              <div className={css.gitHeaderMeta}>
                <span className={css.badge}>
                  {isMultiRepo ? `${diff.totalReposWithChanges} / ${diff.repos.length} 个仓库有改动` : (diff.repos[0]?.branchName ?? '')}
                </span>
                {!isMultiRepo && diff.repos[0] !== undefined && (
                  isDirect
                    ? <span className={css.gitMuted}>（当前分支直接提交）</span>
                    : <span className={css.gitMuted}>→ {diff.repos[0].baseBranch}</span>
                )}
                <span className={css.badge}>{diff.totalFiles} 个文件</span>
                <span className={css.gitStatAdd}>+{diff.totalInsertions}</span>
                <span className={css.gitStatDel}>-{diff.totalDeletions}</span>
              </div>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className={css.secondaryBtn} disabled={loading || merging} onClick={() => { void loadDiff() }}>
              刷新变更
            </button>
            <button type="button" className={css.secondaryBtn} onClick={onClose}>
              关闭
            </button>
          </div>
        </header>

        {error !== null && (
          <div className={css.errorBanner} style={{ margin: '10px 16px 0' }}>
            {error}
          </div>
        )}

        {dirtySelectedRepos.length > 0 && (
          <div className={css.gitWarnBanner}>
            <strong>主工作区存在未提交改动，合并前请先提交或暂存：</strong>
            {dirtySelectedRepos.map(repo => (
              <div key={repo.repoId} className={css.gitWarnItem}>
                <code>{repo.repoName}</code>：{repo.mainRepoDirtyFiles.slice(0, 6).join(', ')}
                {repo.mainRepoDirtyFiles.length > 6 ? ` 等共 ${repo.mainRepoDirtyFiles.length} 个文件` : ''}
              </div>
            ))}
          </div>
        )}

        {mergeResult !== null && !mergeResult.ok && (
          <div className={css.errorBanner} style={{ margin: '10px 16px 0' }}>
            <div style={{ fontWeight: 600, marginBottom: 4 }}>{mergeResult.message}</div>
            {mergeResult.outcomes.filter(o => !o.ok).map(o => (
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
        )}

        <div className={css.gitModalBody}>
          {loading ? (
            <div className={css.emptyState} style={{ gridColumn: '1 / -1' }}>正在读取 Git 变更...</div>
          ) : diff === null || diff.repos.length === 0 ? (
            <div className={css.emptyState} style={{ gridColumn: '1 / -1' }}>当前开发未关联 Git 仓库</div>
          ) : (
            <>
              <aside className={css.gitSidebar}>
                {changeableRepos.length > 1 && (
                  <div className={css.gitSidebarToolbar}>
                    <label className={css.gitCheckLabel}>
                      <input
                        type="checkbox"
                        checked={selectedCount === changeableRepos.length && changeableRepos.length > 0}
                        onChange={toggleSelectAll}
                      />
                      <span>全选有改动仓库 ({selectedCount}/{changeableRepos.length})</span>
                    </label>
                  </div>
                )}

                <div className={css.gitRepoList}>
                  {diff.repos.map((repo) => {
                    const isChangeable = repo.status === 'active' && repo.hasChanges
                    const checked = selectedRepoIds.has(repo.repoId)
                    return (
                      <div key={repo.repoId} className={css.gitRepoGroup}>
                        <div className={css.gitRepoHeader}>
                          {isChangeable ? (
                            <label className={css.gitCheckLabel}>
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => { toggleRepoSelection(repo.repoId) }}
                              />
                              <span className={css.gitRepoName}>{repo.repoName}</span>
                            </label>
                          ) : (
                            <span className={css.gitRepoName}>{repo.repoName}</span>
                          )}
                          <div className={css.gitRepoBadges}>
                            {repo.status === 'merged' && (
                              <span className={css.gitMergedPill}>
                                {isDirect ? '已提交' : '已合并'} {repo.mergeCommitSha?.slice(0, 7) ?? ''}
                              </span>
                            )}
                            {repo.status === 'active' && !repo.hasChanges && (
                              <span className={css.gitMuted}>无改动</span>
                            )}
                            {repo.status === 'active' && repo.mainRepoDirty && (
                              <span className={css.gitDirtyPill}>主目录有改动</span>
                            )}
                          </div>
                        </div>
                        <div className={css.gitRepoBranchLine}>
                          {isDirect ? (
                            <>
                              <code>{repo.branchName}</code>
                              <span className={css.gitMuted}>（当前分支，直接提交）</span>
                            </>
                          ) : (
                            <>
                              <code>{repo.branchName}</code> → <code>{repo.baseBranch}</code>
                            </>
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
                                  className={`${css.gitFileBtn} ${activeFileKey === key ? css.gitFileBtnActive : ''}`}
                                  onClick={() => { setActiveFileKey(key) }}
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
                    {changeableRepos.length === 0 ? '当前没有待合并的代码改动' : '请在左侧选择文件查看 Diff'}
                  </div>
                )}
              </main>
            </>
          )}
        </div>

        <footer className={css.gitModalFooter}>
          <input
            className={css.input}
            style={{ flex: 1 }}
            placeholder="提交说明（默认使用开发标题）"
            value={commitMessage}
            disabled={merging || changeableRepos.length === 0}
            onChange={(e) => { setCommitMessage(e.target.value) }}
          />
          <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
            {changeableRepos.length > 1 && selectedCount > 0 && selectedCount < changeableRepos.length && (
              <button
                type="button"
                className={css.secondaryBtn}
                disabled={merging || dirtySelectedRepos.length > 0}
                onClick={() => { void runMerge(changeableRepos.filter(r => selectedRepoIds.has(r.repoId)).map(r => r.repoId)) }}
              >
                {merging
                  ? (isDirect ? '提交中...' : '合并中...')
                  : `${isDirect ? '提交' : '合并'}已选 (${selectedCount} 个仓库)`}
              </button>
            )}
            <button
              type="button"
              className={css.primaryBtn}
              disabled={merging || changeableRepos.length === 0 || (changeableRepos.length === 1 && dirtySelectedRepos.length > 0)}
              onClick={() => { void runMerge() }}
            >
              {merging
                ? (isDirect ? '正在提交...' : '正在合并...')
                : changeableRepos.length > 1
                  ? (isDirect
                    ? `一键提交全部 (${changeableRepos.length} 个仓库)`
                    : `一键合并全部 (${changeableRepos.length} 个仓库)`)
                  : (isDirect
                    ? `确认提交到当前分支 ${changeableRepos[0]?.branchName ?? ''}`.trim()
                    : `确认合并到 ${changeableRepos[0]?.baseBranch ?? '主分支'}`)}
            </button>
          </div>
        </footer>
      </div>
    </div>
  )
}
