import { useEffect, useState, type SyntheticEvent } from 'react'
import { DEMO_REQUIREMENT_VERSIONS } from './requirementsDemo.ts'
import qcss from './QualityWorkspace.module.css'
import css from './TestingWorkspace.module.css'

type BugSeverity = 'P0' | 'P1' | 'P2' | 'P3'
type BugStatus = 'open' | 'fixing' | 'verifying' | 'closed' | 'reopened' | 'wontfix'

interface DemoBugRecord {
  readonly id: string
  readonly versionId: string
  readonly title: string
  readonly severity: BugSeverity
  readonly status: BugStatus
  readonly sourceCaseId?: string
  readonly sourceReqTitle?: string
  readonly reproduce: string
  readonly actual: string
  readonly expected: string
  readonly log?: string
  readonly fixTaskCode: string
  readonly occurrences: number
  readonly history: readonly { readonly time: string; readonly text: string }[]
}

const INITIAL_BUGS: readonly DemoBugRecord[] = [
  {
    id: 'BUG-001',
    versionId: 'v1.3',
    title: '连续 5 次输错密码后返回状态码为 429 而非 423',
    severity: 'P1',
    status: 'open',
    sourceCaseId: 'TC-002',
    sourceReqTitle: '用户登录与权限管理',
    reproduce: '1. 使用错误密码连续提交 5 次登录请求\n2. 观察第 5 次及第 6 次接口返回状态码',
    actual: '接口返回 429 Too Many Requests，前端未展示 15 分钟锁定倒计时',
    expected: '返回 423 Locked，前端提示“账号已锁定 15 分钟”',
    log: 'AssertionError: expected status 429 to equal 423\n  at tests/auth-lock.spec.ts:47:19',
    fixTaskCode: 'FIX-104（待人工启动）',
    occurrences: 2,
    history: [
      { time: '12-16 15:20', text: '自动化用例 TC-002 失败，自动入库并创建待启动 fix 任务 FIX-104' },
      { time: '12-16 16:10', text: '用例 TC-002 再次失败，自动去重合并（复现次数 +1）' },
    ],
  },
  {
    id: 'BUG-002',
    versionId: 'v1.3',
    title: '暗色模式下登录错误提示文字对比度不足',
    severity: 'P2',
    status: 'verifying',
    sourceCaseId: 'TC-006',
    sourceReqTitle: '登录页暗色模式规范',
    reproduce: '1. 切换登录页为暗色模式\n2. 输入错误密码触发错误提示条',
    actual: '深灰背景下深红色文字难以辨认，未达 WCAG AA 对比度标准',
    expected: '暗色模式使用浅红前景文字，对比度 ≥ 4.5:1',
    fixTaskCode: 'FIX-103（已合并，待回归）',
    occurrences: 1,
    history: [
      { time: '12-16 11:05', text: '人工验收 TC-006 失败，提交缺陷并创建 FIX-103' },
      { time: '12-16 14:40', text: '人工启动 FIX-103 并合并至 master，状态推入「待验证」' },
    ],
  },
  {
    id: 'BUG-003',
    versionId: 'v1.2',
    title: 'GitHub OAuth 首次授权邮箱为空时回调报错 500',
    severity: 'P0',
    status: 'closed',
    sourceCaseId: 'TC-007',
    sourceReqTitle: '第三方账号授权对接',
    reproduce: '1. 使用未公开邮箱的 GitHub 账号授权登录',
    actual: '服务端空指针异常返回 500',
    expected: '引导用户补充绑定邮箱并完成注册',
    fixTaskCode: 'FIX-098（回归通过）',
    occurrences: 1,
    history: [
      { time: '12-11 10:15', text: '自动化测试失败自动入库' },
      { time: '12-11 16:30', text: 'FIX-098 合并且 TC-007 回归通过，缺陷关闭' },
    ],
  },
]

function bugStatusLabel(status: BugStatus): string {
  switch (status) {
    case 'open': return '待修复'
    case 'fixing': return '修复中'
    case 'verifying': return '待验证'
    case 'closed': return '已关闭'
    case 'reopened': return '已重开'
    case 'wontfix': return '不修复'
  }
}

function bugStatusClass(status: BugStatus): string {
  switch (status) {
    case 'open':
    case 'reopened':
      return css.tagDanger ?? ''
    case 'fixing':
      return css.tagInfo ?? ''
    case 'verifying':
      return css.tagWarning ?? ''
    case 'closed':
      return css.tagSuccess ?? ''
    case 'wontfix':
      return css.tagNeutral ?? ''
  }
}

function severityClass(severity: BugSeverity): string {
  switch (severity) {
    case 'P0':
    case 'P1':
      return css.tagDanger ?? ''
    case 'P2':
      return css.tagWarning ?? ''
    case 'P3':
      return css.tagNeutral ?? ''
  }
}

function nowStamp(): string {
  const d = new Date()
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${mi}`
}

/**
 * Interactive prototype for the Quality Management (Bug & Regression) module:
 * - Collapsible Version -> Bug two-level tree on the left
 * - Version quality metrics strip
 * - Closed-loop Fix & Regression workflow (manual fix start -> merge -> verifying -> pass/close or fail/reopen)
 * - Create / Edit / Delete Bug modals
 * @returns the quality workspace prototype.
 */
export function QualityWorkspace() {
  const [bugs, setBugs] = useState<readonly DemoBugRecord[]>(() => [...INITIAL_BUGS])
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [expandedVersions, setExpandedVersions] = useState<readonly string[]>(() => [
    DEMO_REQUIREMENT_VERSIONS[0]?.id ?? '',
    DEMO_REQUIREMENT_VERSIONS[1]?.id ?? '',
  ])
  const [selectedBugId, setSelectedBugId] = useState<string>(() => INITIAL_BUGS[0]?.id ?? '')
  const [toast, setToast] = useState<string | null>(null)

  // Modals
  const [bugModal, setBugModal] = useState<{ mode: 'create' | 'edit'; versionId: string; editingId?: string } | null>(null)
  const [bugTitle, setBugTitle] = useState('')
  const [bugSeverity, setBugSeverity] = useState<BugSeverity>('P1')
  const [bugReproduce, setBugReproduce] = useState('')
  const [bugActual, setBugActual] = useState('')
  const [bugExpected, setBugExpected] = useState('')
  const [deletingBug, setDeletingBug] = useState<DemoBugRecord | null>(null)

  useEffect(() => {
    if (toast === null) return
    const timer = window.setTimeout(() => { setToast(null) }, 2600)
    return () => { window.clearTimeout(timer) }
  }, [toast])

  useEffect(() => {
    if (bugModal === null && deletingBug === null) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setBugModal(null)
        setDeletingBug(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('keydown', onKeyDown) }
  }, [bugModal, deletingBug])

  const selectedBug = bugs.find(b => b.id === selectedBugId) ?? bugs[0] ?? null
  const activeVersionId = selectedBug?.versionId ?? DEMO_REQUIREMENT_VERSIONS[0]?.id ?? 'v1.3'
  const versionBugs = bugs.filter(b => b.versionId === activeVersionId)
  const openCount = versionBugs.filter(b => b.status === 'open' || b.status === 'reopened').length
  const fixingCount = versionBugs.filter(b => b.status === 'fixing').length
  const verifyingCount = versionBugs.filter(b => b.status === 'verifying').length
  const closedCount = versionBugs.filter(b => b.status === 'closed').length

  const toggleVersion = (verId: string): void => {
    setExpandedVersions(prev => (prev.includes(verId) ? prev.filter(id => id !== verId) : [...prev, verId]))
  }

  const updateBug = (bugId: string, updater: (bug: DemoBugRecord) => DemoBugRecord): void => {
    setBugs(prev => prev.map(b => (b.id === bugId ? updater(b) : b)))
  }

  const openCreateBugModal = (versionId: string): void => {
    setBugModal({ mode: 'create', versionId })
    setBugTitle('')
    setBugSeverity('P1')
    setBugReproduce('')
    setBugActual('')
    setBugExpected('')
  }

  const openEditBugModal = (bug: DemoBugRecord): void => {
    setBugModal({ mode: 'edit', versionId: bug.versionId, editingId: bug.id })
    setBugTitle(bug.title)
    setBugSeverity(bug.severity)
    setBugReproduce(bug.reproduce)
    setBugActual(bug.actual)
    setBugExpected(bug.expected)
  }

  const handleBugSubmit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault()
    if (bugModal === null) return
    const title = bugTitle.trim()
    if (title === '') return

    if (bugModal.mode === 'edit' && bugModal.editingId !== undefined) {
      const targetId = bugModal.editingId
      updateBug(targetId, bug => ({
        ...bug,
        title,
        severity: bugSeverity,
        reproduce: bugReproduce.trim(),
        actual: bugActual.trim(),
        expected: bugExpected.trim(),
      }))
      setToast(`已更新缺陷 ${targetId}`)
    } else {
      const nextNum = bugs.length + 1
      const nextId = `BUG-${String(nextNum).padStart(3, '0')}`
      const fixCode = `FIX-${String(104 + nextNum)}（待人工启动）`
      const created: DemoBugRecord = {
        id: nextId,
        versionId: bugModal.versionId,
        title,
        severity: bugSeverity,
        status: 'open',
        reproduce: bugReproduce.trim() || '待补充复现步骤',
        actual: bugActual.trim() || '待补充实际现象',
        expected: bugExpected.trim() || '待补充预期表现',
        fixTaskCode: fixCode,
        occurrences: 1,
        history: [{ time: nowStamp(), text: `创建缺陷并自动生成待启动 fix 任务 ${fixCode}` }],
      }
      setBugs(prev => [created, ...prev])
      setExpandedVersions(prev => (prev.includes(bugModal.versionId) ? prev : [bugModal.versionId, ...prev]))
      setSelectedBugId(created.id)
      setToast(`已创建 ${nextId} 并自动生成待启动 fix 任务`)
    }
    setBugModal(null)
  }

  const transitionBug = (
    bug: DemoBugRecord,
    nextStatus: BugStatus,
    nextFixText: string,
    historyText: string,
    bumpOccurrences = false,
  ): void => {
    updateBug(bug.id, current => ({
      ...current,
      status: nextStatus,
      fixTaskCode: nextFixText,
      occurrences: bumpOccurrences ? current.occurrences + 1 : current.occurrences,
      history: [{ time: nowStamp(), text: historyText }, ...current.history],
    }))
    setToast(historyText)
  }

  return (
    <div className={css.layout} data-sidebar-collapsed={sidebarCollapsed}>
      {!sidebarCollapsed && (
        <aside className={css.sidebar} aria-label="版本与缺陷列表">
          <div className={css.paneHeader}>
            <div className={css.paneHeaderLeft}>
              <span className={css.paneTitle}>版本与缺陷</span>
              <span className={css.countBadge}>{bugs.length}</span>
            </div>
            <div style={{ display: 'inline-flex', gap: 2 }}>
              <button
                type="button"
                className={`${css.iconBtn} ${css.iconBtnBare}`}
                aria-label="新增缺陷"
                data-tooltip="新增缺陷"
                onClick={() => { openCreateBugModal(activeVersionId) }}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 5v14M5 12h14" />
                </svg>
              </button>
              <button
                type="button"
                className={`${css.iconBtn} ${css.iconBtnBare}`}
                aria-label="收起列表"
                data-tooltip="收起列表"
                onClick={() => { setSidebarCollapsed(true) }}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="m15 18-6-6 6-6" />
                </svg>
              </button>
            </div>
          </div>

          <div className={css.treeList}>
            {DEMO_REQUIREMENT_VERSIONS.map((ver) => {
              const expanded = expandedVersions.includes(ver.id)
              const verBugs = bugs.filter(b => b.versionId === ver.id)
              return (
                <div key={ver.id} className={css.versionGroup}>
                  <button
                    type="button"
                    className={css.versionToggle}
                    aria-expanded={expanded}
                    onClick={() => { toggleVersion(ver.id) }}
                  >
                    <span className={css.chevron} data-expanded={expanded}>
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="m9 6 6 6-6 6" />
                      </svg>
                    </span>
                    <span className={css.versionLabel}>{ver.label}</span>
                    <span className={css.countBadge} style={{ marginLeft: 'auto' }}>{verBugs.length}</span>
                  </button>

                  {expanded && (
                    <div className={css.reqChildren}>
                      {verBugs.length === 0 ? (
                        <div style={{ padding: '6px 8px', fontSize: 11.5, color: '#6b7280' }}>暂无缺陷</div>
                      ) : verBugs.map(bug => (
                        <button
                          key={bug.id}
                          type="button"
                          className={css.reqItem}
                          data-selected={selectedBug?.id === bug.id}
                          onClick={() => { setSelectedBugId(bug.id) }}
                        >
                          <span className={css.reqItemTitle} title={bug.title}>{bug.title}</span>
                          <span className={css.reqItemStats}>
                            <span className={`${css.tag} ${severityClass(bug.severity)}`}>{bug.severity}</span>
                            <span className={`${css.tag} ${bugStatusClass(bug.status)}`}>{bugStatusLabel(bug.status)}</span>
                            <span>{bug.id}</span>
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </aside>
      )}

      <section className={css.mainPane} aria-label="缺陷详情与回归闭环">
        {selectedBug === null ? (
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#6b7280', fontSize: 13 }}>
            暂无缺陷记录
          </div>
        ) : (
          <>
            <header className={css.mainHeader} style={{ paddingBottom: 12 }}>
              <div className={css.mainHeaderTop}>
                <div className={css.titleRow}>
                  {sidebarCollapsed && (
                    <button
                      type="button"
                      className={`${css.iconBtn} ${css.iconBtnBare}`}
                      aria-label="展开列表"
                      data-tooltip="展开列表"
                      data-tooltip-align="left"
                      onClick={() => { setSidebarCollapsed(false) }}
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="m9 18 6-6-6-6" />
                      </svg>
                    </button>
                  )}
                  <span className={css.caseId}>{selectedBug.id}</span>
                  <span className={`${css.tag} ${severityClass(selectedBug.severity)}`}>{selectedBug.severity}</span>
                  <span className={`${css.tag} ${bugStatusClass(selectedBug.status)}`}>{bugStatusLabel(selectedBug.status)}</span>
                  <h2 className={css.mainTitle} title={selectedBug.title}>{selectedBug.title}</h2>
                </div>

                <div className={css.headerActions}>
                  <button
                    type="button"
                    className={css.iconBtn}
                    aria-label="修改缺陷"
                    data-tooltip="修改"
                    onClick={() => { openEditBugModal(selectedBug) }}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M12 20h9" />
                      <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className={`${css.iconBtn} ${css.iconBtnFail}`}
                    aria-label="删除缺陷"
                    data-tooltip="删除"
                    onClick={() => { setDeletingBug(selectedBug) }}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M3 6h18M8 6V4h8v2m-1 0v14H9V6" />
                    </svg>
                  </button>
                </div>
              </div>
            </header>

            <div className={css.scrollArea}>
              <div className={css.contentWrap}>
                {/* Version Quality Summary Strip */}
                <div className={css.summaryStrip}>
                  <div className={css.summaryMetrics}>
                    <span>版本 <strong>{activeVersionId}</strong></span>
                    <span>总缺陷 <strong>{versionBugs.length}</strong></span>
                    <span style={{ color: '#dc2626' }}>待修复 <strong>{openCount}</strong></span>
                    <span style={{ color: '#2563eb' }}>修复中 <strong>{fixingCount}</strong></span>
                    <span style={{ color: '#b45309' }}>待验证 <strong>{verifyingCount}</strong></span>
                    <span style={{ color: '#15803d' }}>已关闭 <strong>{closedCount}</strong></span>
                  </div>
                  <span className={`${css.tag} ${css.tagNeutral}`}>复现 {selectedBug.occurrences} 次</span>
                </div>

                {/* Fix & Regression Closed-loop Card */}
                <div className={qcss.workflowCard}>
                  <div className={qcss.workflowInfo}>
                    <span className={qcss.workflowTitle}>关联修复任务：{selectedBug.fixTaskCode}</span>
                    <span className={qcss.workflowDesc}>
                      {selectedBug.status === 'open' || selectedBug.status === 'reopened'
                        ? '已自动创建 fix 任务，需人工确认后点击启动修复。'
                        : selectedBug.status === 'fixing'
                          ? 'AI 正在修复中；合并后将进入「待验证」并触发关联用例回归。'
                          : selectedBug.status === 'verifying'
                            ? 'fix 已合并，请执行回归验证：通过后关闭，失败则重新打开。'
                            : '回归验证通过，缺陷已关闭。'}
                    </span>
                  </div>

                  <div className={css.headerActions}>
                    {(selectedBug.status === 'open' || selectedBug.status === 'reopened') && (
                      <button
                        type="button"
                        className={`${css.iconBtn} ${css.iconBtnPass}`}
                        aria-label="人工启动 fix 修复"
                        data-tooltip="启动 fix 修复"
                        onClick={() => {
                          transitionBug(
                            selectedBug,
                            'fixing',
                            `${selectedBug.fixTaskCode.split('（')[0] ?? 'FIX'}（执行中）`,
                            `已人工启动 ${selectedBug.id} 的 fix 任务`,
                          )
                        }}
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <polygon points="6 4 20 12 6 20 6 4" />
                        </svg>
                      </button>
                    )}

                    {selectedBug.status === 'fixing' && (
                      <button
                        type="button"
                        className={css.iconBtn}
                        aria-label="合并 fix 并进入待验证"
                        data-tooltip="合并 fix（待验证）"
                        onClick={() => {
                          transitionBug(
                            selectedBug,
                            'verifying',
                            `${selectedBug.fixTaskCode.split('（')[0] ?? 'FIX'}（已合并，待回归）`,
                            `fix 已合并，${selectedBug.id} 进入「待验证」`,
                          )
                        }}
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <circle cx="18" cy="18" r="3" />
                          <circle cx="6" cy="6" r="3" />
                          <path d="M6 21V9a9 9 0 0 0 9 9" />
                        </svg>
                      </button>
                    )}

                    {selectedBug.status === 'verifying' && (
                      <>
                        <button
                          type="button"
                          className={`${css.iconBtn} ${css.iconBtnPass}`}
                          aria-label="回归通过并关闭"
                          data-tooltip="回归通过（关闭）"
                          onClick={() => {
                            transitionBug(
                              selectedBug,
                              'closed',
                              `${selectedBug.fixTaskCode.split('（')[0] ?? 'FIX'}（回归通过）`,
                              `关联用例回归通过，${selectedBug.id} 已关闭`,
                            )
                          }}
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <polyline points="20 6 9 17 4 12" />
                          </svg>
                        </button>
                        <button
                          type="button"
                          className={`${css.iconBtn} ${css.iconBtnFail}`}
                          aria-label="回归失败并重开"
                          data-tooltip="回归失败（重开）"
                          onClick={() => {
                            transitionBug(
                              selectedBug,
                              'reopened',
                              `${selectedBug.fixTaskCode.split('（')[0] ?? 'FIX'}（待人工重新启动）`,
                              `回归验证失败，${selectedBug.id} 已重新打开（复现 +1）`,
                              true,
                            )
                          }}
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                            <path d="M3 3v5h5" />
                          </svg>
                        </button>
                      </>
                    )}

                    {selectedBug.status === 'closed' && (
                      <button
                        type="button"
                        className={`${css.iconBtn} ${css.iconBtnWarn}`}
                        aria-label="重新打开缺陷"
                        data-tooltip="重新打开"
                        onClick={() => {
                          transitionBug(
                            selectedBug,
                            'reopened',
                            `${selectedBug.fixTaskCode.split('（')[0] ?? 'FIX'}（待人工重新启动）`,
                            `${selectedBug.id} 已重新打开`,
                            true,
                          )
                        }}
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                          <path d="M3 3v5h5" />
                        </svg>
                      </button>
                    )}
                  </div>
                </div>

                {/* Bug Detail Card */}
                <div className={qcss.detailCard}>
                  {(selectedBug.sourceCaseId !== undefined || selectedBug.sourceReqTitle !== undefined) && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      {selectedBug.sourceCaseId !== undefined && (
                        <span className={`${css.tag} ${css.tagInfo}`}>来源用例：{selectedBug.sourceCaseId}</span>
                      )}
                      {selectedBug.sourceReqTitle !== undefined && (
                        <span className={`${css.tag} ${css.tagNeutral}`}>关联需求：{selectedBug.sourceReqTitle}</span>
                      )}
                    </div>
                  )}

                  <div>
                    <h3 className={qcss.detailSectionTitle}>复现步骤</h3>
                    <p className={qcss.detailText}>{selectedBug.reproduce}</p>
                  </div>

                  <div className={qcss.compareGrid}>
                    <div>
                      <h3 className={qcss.detailSectionTitle}>实际结果</h3>
                      <p className={qcss.detailText}>{selectedBug.actual}</p>
                    </div>
                    <div>
                      <h3 className={qcss.detailSectionTitle}>预期结果</h3>
                      <p className={qcss.detailText}>{selectedBug.expected}</p>
                    </div>
                  </div>

                  {selectedBug.log !== undefined && (
                    <div>
                      <h3 className={qcss.detailSectionTitle}>失败日志</h3>
                      <pre className={css.logPre}>{selectedBug.log}</pre>
                    </div>
                  )}
                </div>

                {/* Timeline */}
                <div className={qcss.detailCard}>
                  <h3 className={qcss.detailSectionTitle}>流转与回归记录</h3>
                  <div className={qcss.timeline}>
                    {selectedBug.history.map((item, idx) => (
                      <div key={idx} className={qcss.timelineRow}>
                        <span>{item.text}</span>
                        <span className={qcss.timelineTime}>{item.time}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </>
        )}
      </section>

      {/* Create / Edit Bug Modal */}
      {bugModal !== null && (
        <div className={css.modalBackdrop} onClick={() => { setBugModal(null) }}>
          <form
            className={css.modal}
            role="dialog"
            aria-modal="true"
            onClick={(e) => { e.stopPropagation() }}
            onSubmit={handleBugSubmit}
          >
            <div className={css.modalHeader}>
              <h2 className={css.modalTitle}>{bugModal.mode === 'edit' ? '修改缺陷' : `新增缺陷（${bugModal.versionId}）`}</h2>
              <button type="button" className={`${css.iconBtn} ${css.iconBtnBare}`} aria-label="关闭" onClick={() => { setBugModal(null) }}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className={css.fieldRow}>
              <div className={css.field}>
                <label className={css.label} htmlFor="xwork-bug-title">缺陷标题</label>
                <input id="xwork-bug-title" className={css.input} value={bugTitle} onChange={(e) => { setBugTitle(e.target.value) }} autoFocus required />
              </div>
              <div className={css.field}>
                <label className={css.label} htmlFor="xwork-bug-sev">严重级别</label>
                <select id="xwork-bug-sev" className={css.select} value={bugSeverity} onChange={(e) => { setBugSeverity(e.target.value as BugSeverity) }}>
                  <option value="P0">P0（阻塞）</option>
                  <option value="P1">P1（严重）</option>
                  <option value="P2">P2（一般）</option>
                  <option value="P3">P3（轻微）</option>
                </select>
              </div>
            </div>

            <div className={css.field}>
              <label className={css.label} htmlFor="xwork-bug-repro">复现步骤</label>
              <textarea id="xwork-bug-repro" className={css.textarea} value={bugReproduce} onChange={(e) => { setBugReproduce(e.target.value) }} />
            </div>

            <div className={css.fieldRow}>
              <div className={css.field}>
                <label className={css.label} htmlFor="xwork-bug-actual">实际结果</label>
                <textarea id="xwork-bug-actual" className={css.textarea} value={bugActual} onChange={(e) => { setBugActual(e.target.value) }} />
              </div>
              <div className={css.field}>
                <label className={css.label} htmlFor="xwork-bug-expected">预期结果</label>
                <textarea id="xwork-bug-expected" className={css.textarea} value={bugExpected} onChange={(e) => { setBugExpected(e.target.value) }} />
              </div>
            </div>

            <div className={css.modalFooter}>
              <button type="button" className={css.secondaryBtn} onClick={() => { setBugModal(null) }}>取消</button>
              <button type="submit" className={css.primaryBtn} disabled={bugTitle.trim() === ''}>保存</button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Bug Modal */}
      {deletingBug !== null && (
        <div className={css.modalBackdrop} onClick={() => { setDeletingBug(null) }}>
          <div className={css.modal} role="dialog" aria-modal="true" onClick={(e) => { e.stopPropagation() }}>
            <h2 className={css.modalTitle}>删除缺陷</h2>
            <div style={{ fontSize: 13 }}>确认删除「<strong>{deletingBug.id} {deletingBug.title}</strong>」吗？</div>
            <div className={css.modalFooter}>
              <button type="button" className={css.secondaryBtn} onClick={() => { setDeletingBug(null) }}>取消</button>
              <button
                type="button"
                className={css.dangerBtn}
                onClick={() => {
                  setBugs(prev => prev.filter(item => item.id !== deletingBug.id))
                  setToast(`已删除 ${deletingBug.id}`)
                  setDeletingBug(null)
                }}
              >
                确认删除
              </button>
            </div>
          </div>
        </div>
      )}

      {toast !== null && <div className={css.toast} role="status">{toast}</div>}
    </div>
  )
}
