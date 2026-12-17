import { useEffect, useState, type SyntheticEvent } from 'react'
import { DEMO_REQUIREMENT_VERSIONS } from './requirementsDemo.ts'
import css from './TestingWorkspace.module.css'

type TestCaseType = 'auto' | 'manual'
type TestCaseResult = 'pass' | 'fail' | 'blocked' | 'untested'

interface DemoTestCase {
  readonly id: string
  readonly versionId: string
  readonly requirementId: string
  readonly acId: string
  readonly title: string
  readonly steps: string
  readonly expected: string
  readonly type: TestCaseType
  readonly autoRef?: string
  readonly lastResult: TestCaseResult
  readonly log?: string
}

const INITIAL_TEST_CASES: readonly DemoTestCase[] = [
  {
    id: 'TC-001',
    versionId: 'v1.3',
    requirementId: 'v1.3-doc-auth',
    acId: 'AC-1',
    title: '手机号 + 密码正常登录并签发有效会话',
    steps: '1. 输入已注册手机号和正确密码\n2. 点击登录按钮',
    expected: '返回 200 且写入 7 天有效会话，跳转首页',
    type: 'auto',
    autoRef: 'tests/auth.spec.ts :: TC-001 phone password login',
    lastResult: 'pass',
    log: '✓ tests/auth.spec.ts > TC-001 phone password login (42ms)\n  1 passed (42ms)',
  },
  {
    id: 'TC-002',
    versionId: 'v1.3',
    requirementId: 'v1.3-doc-auth',
    acId: 'AC-3',
    title: '连续 5 次输错密码后锁定账号 15 分钟',
    steps: '1. 使用错误密码连续提交 5 次\n2. 第 6 次提交正确密码',
    expected: '第 5 次提示锁定 15 分钟，锁定期间正确密码也拒绝登录',
    type: 'auto',
    autoRef: 'tests/auth-lock.spec.ts :: TC-002 lockout after 5 failures',
    lastResult: 'fail',
    log: '× tests/auth-lock.spec.ts > TC-002 lockout after 5 failures (88ms)\n  AssertionError: expected status 429 to equal 423\n  at tests/auth-lock.spec.ts:47:19',
  },
  {
    id: 'TC-003',
    versionId: 'v1.3',
    requirementId: 'v1.3-doc-auth',
    acId: 'AC-4',
    title: '管理员修改角色权限后下一次请求立即生效',
    steps: '1. 管理员取消测试用户的导出权限\n2. 该用户立即触发导出请求',
    expected: '无需重新登录，接口返回 403 无权限提示',
    type: 'manual',
    lastResult: 'untested',
  },
  {
    id: 'TC-004',
    versionId: 'v1.3',
    requirementId: 'v1.3-doc-qr',
    acId: 'AC-1',
    title: '二维码超过 60 秒后展示过期遮罩并支持一键刷新',
    steps: '1. 打开扫码登录页静置 60 秒\n2. 点击刷新二维码按钮',
    expected: '60 秒后展示过期遮罩；刷新后生成新 ticket 且旧码失效',
    type: 'auto',
    autoRef: 'tests/qr-login.spec.ts :: TC-004 qr expires after 60s',
    lastResult: 'pass',
    log: '✓ tests/qr-login.spec.ts > TC-004 qr expires after 60s (115ms)',
  },
  {
    id: 'TC-005',
    versionId: 'v1.3',
    requirementId: 'v1.3-doc-qr',
    acId: 'AC-2',
    title: '移动端扫码后 Web 端 2 秒内切换为待确认状态',
    steps: '1. 使用移动端 App 扫描 Web 二维码\n2. 观察 Web 页面状态变化',
    expected: '2 秒内显示“已扫码，请在手机端确认”',
    type: 'manual',
    lastResult: 'pass',
  },
  {
    id: 'TC-006',
    versionId: 'v1.3',
    requirementId: 'v1.3-doc-darkmode',
    acId: 'AC-1',
    title: '浅色/暗色/跟随系统三种模式切换即时生效',
    steps: '1. 依次切换三种主题模式\n2. 刷新页面确认状态保持',
    expected: '视觉对比度符合 WCAG AA，刷新后保持上次选择',
    type: 'manual',
    lastResult: 'blocked',
  },
  {
    id: 'TC-007',
    versionId: 'v1.2',
    requirementId: 'v1.2-doc-oauth',
    acId: 'AC-1',
    title: 'GitHub OAuth 回调成功创建/登录账号',
    steps: '1. 点击 GitHub 登录并完成授权回调',
    expected: '成功创建用户并进入工作台',
    type: 'auto',
    autoRef: 'tests/oauth.spec.ts :: TC-007 github callback',
    lastResult: 'pass',
    log: '✓ tests/oauth.spec.ts > TC-007 github callback (64ms)',
  },
]

function resultLabel(result: TestCaseResult): string {
  switch (result) {
    case 'pass': return '通过'
    case 'fail': return '失败'
    case 'blocked': return '阻塞'
    case 'untested': return '未测'
  }
}

function resultTagClass(result: TestCaseResult): string {
  switch (result) {
    case 'pass': return css.tagSuccess ?? ''
    case 'fail': return css.tagDanger ?? ''
    case 'blocked': return css.tagWarning ?? ''
    case 'untested': return css.tagNeutral ?? ''
  }
}

/**
 * Interactive prototype for the Testing Management module:
 * - Collapsible Version -> Requirement tree on the left
 * - Test cases list (auto/manual execution, failure -> pre-filled Bug modal)
 * - AC coverage matrix tab
 * - Icon-first toolbar (AI generate cases, generate auto test task, run auto tests, add, config)
 * @returns the testing workspace prototype.
 */
export function TestingWorkspace() {
  const [cases, setCases] = useState<readonly DemoTestCase[]>(() => [...INITIAL_TEST_CASES])
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [expandedVersions, setExpandedVersions] = useState<readonly string[]>(() => [
    DEMO_REQUIREMENT_VERSIONS[0]?.id ?? '',
    DEMO_REQUIREMENT_VERSIONS[1]?.id ?? '',
  ])
  const [selectedVersionId, setSelectedVersionId] = useState<string>(() => DEMO_REQUIREMENT_VERSIONS[0]?.id ?? '')
  const [selectedReqId, setSelectedReqId] = useState<string>(() => DEMO_REQUIREMENT_VERSIONS[0]?.documents[0]?.id ?? '')
  const [activeTab, setActiveTab] = useState<'cases' | 'matrix'>('cases')
  const [filterMode, setFilterMode] = useState<'all' | 'auto' | 'manual' | 'fail'>('all')
  const [testCommand, setTestCommand] = useState('pnpm vitest run --reporter=json')
  const [toast, setToast] = useState<string | null>(null)

  // Modals
  const [caseModal, setCaseModal] = useState<{ mode: 'create' | 'edit'; editingId?: string } | null>(null)
  const [caseTitle, setCaseTitle] = useState('')
  const [caseAcId, setCaseAcId] = useState('AC-1')
  const [caseType, setCaseType] = useState<TestCaseType>('manual')
  const [caseSteps, setCaseSteps] = useState('')
  const [caseExpected, setCaseExpected] = useState('')
  const [deletingCase, setDeletingCase] = useState<DemoTestCase | null>(null)
  const [viewingLogCase, setViewingLogCase] = useState<DemoTestCase | null>(null)
  const [configModalOpen, setConfigModalOpen] = useState(false)
  const [bugFromFailCase, setBugFromFailCase] = useState<DemoTestCase | null>(null)
  const [bugNote, setBugNote] = useState('')

  useEffect(() => {
    if (toast === null) return
    const timer = window.setTimeout(() => { setToast(null) }, 2600)
    return () => { window.clearTimeout(timer) }
  }, [toast])

  const anyModalOpen = caseModal !== null
    || deletingCase !== null
    || viewingLogCase !== null
    || configModalOpen
    || bugFromFailCase !== null

  useEffect(() => {
    if (!anyModalOpen) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setCaseModal(null)
        setDeletingCase(null)
        setViewingLogCase(null)
        setConfigModalOpen(false)
        setBugFromFailCase(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('keydown', onKeyDown) }
  }, [anyModalOpen])

  const selectedVersion = DEMO_REQUIREMENT_VERSIONS.find(v => v.id === selectedVersionId) ?? DEMO_REQUIREMENT_VERSIONS[0]
  const selectedDoc = selectedVersion?.documents.find(d => d.id === selectedReqId) ?? selectedVersion?.documents[0] ?? null
  if (selectedVersion === undefined || selectedDoc === null) return null

  const docCases = cases.filter(tc => tc.requirementId === selectedDoc.id)
  const visibleCases = docCases.filter((tc) => {
    if (filterMode === 'auto') return tc.type === 'auto'
    if (filterMode === 'manual') return tc.type === 'manual'
    if (filterMode === 'fail') return tc.lastResult === 'fail'
    return true
  })

  const passCount = docCases.filter(c => c.lastResult === 'pass').length
  const failCount = docCases.filter(c => c.lastResult === 'fail').length
  const blockedCount = docCases.filter(c => c.lastResult === 'blocked').length

  const toggleVersion = (verId: string): void => {
    setExpandedVersions(prev => (prev.includes(verId) ? prev.filter(id => id !== verId) : [...prev, verId]))
  }

  const openCreateCaseModal = (): void => {
    setCaseModal({ mode: 'create' })
    setCaseTitle('')
    setCaseAcId(selectedDoc.acceptanceCriteria[0]?.id ?? 'AC-1')
    setCaseType('manual')
    setCaseSteps('')
    setCaseExpected('')
  }

  const openEditCaseModal = (tc: DemoTestCase): void => {
    setCaseModal({ mode: 'edit', editingId: tc.id })
    setCaseTitle(tc.title)
    setCaseAcId(tc.acId)
    setCaseType(tc.type)
    setCaseSteps(tc.steps)
    setCaseExpected(tc.expected)
  }

  const handleCaseSubmit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const title = caseTitle.trim()
    if (title === '' || caseModal === null) return

    if (caseModal.mode === 'edit' && caseModal.editingId !== undefined) {
      const targetId = caseModal.editingId
      setCases(prev => prev.map(tc => (
        tc.id === targetId
          ? { ...tc, title, acId: caseAcId, type: caseType, steps: caseSteps.trim(), expected: caseExpected.trim() }
          : tc
      )))
      setToast(`已更新用例 ${targetId}`)
    } else {
      const nextId = `TC-${String(cases.length + 1).padStart(3, '0')}`
      const nextCase: DemoTestCase = {
        id: nextId,
        versionId: selectedVersion.id,
        requirementId: selectedDoc.id,
        acId: caseAcId,
        title,
        steps: caseSteps.trim() || '待补充测试步骤',
        expected: caseExpected.trim() || '待补充预期结果',
        type: caseType,
        ...(caseType === 'auto' ? { autoRef: `tests/generated.spec.ts :: ${nextId}` } : {}),
        lastResult: 'untested',
      }
      setCases(prev => [nextCase, ...prev])
      setToast(`已新增用例 ${nextId}`)
    }
    setCaseModal(null)
  }

  const handleSetResult = (tc: DemoTestCase, nextResult: TestCaseResult): void => {
    setCases(prev => prev.map(item => (item.id === tc.id ? { ...item, lastResult: nextResult } : item)))
    if (nextResult === 'fail') {
      setBugFromFailCase(tc)
      setBugNote('')
    } else {
      setToast(`${tc.id} 已标记为「${resultLabel(nextResult)}」`)
    }
  }

  const handleRunAutoTests = (): void => {
    const autoIds = new Set(docCases.filter(c => c.type === 'auto').map(c => c.id))
    if (autoIds.size === 0) {
      setToast('当前需求暂无自动化用例')
      return
    }
    setCases(prev => prev.map(tc => (
      autoIds.has(tc.id)
        ? {
          ...tc,
          lastResult: 'pass',
          log: `✓ ${tc.autoRef ?? tc.id} (38ms)\n  command: ${testCommand}\n  status: passed`,
        }
        : tc
    )))
    setToast(`已执行 ${String(autoIds.size)} 条自动化用例，全部通过（原型演示）`)
  }

  const handleAiGenerateCases = (): void => {
    const nextNum = cases.length + 1
    const nextId = `TC-${String(nextNum).padStart(3, '0')}`
    const targetAc = selectedDoc.acceptanceCriteria[0]?.id ?? 'AC-1'
    const generated: DemoTestCase = {
      id: nextId,
      versionId: selectedVersion.id,
      requirementId: selectedDoc.id,
      acId: targetAc,
      title: `（AI 生成）验证「${selectedDoc.title}」异常输入边界`,
      steps: '1. 构造空值与超长边界参数\n2. 提交请求并检查响应',
      expected: '接口安全拦截并返回清晰错误码，不产生脏数据',
      type: 'auto',
      autoRef: `tests/ai-gen.spec.ts :: ${nextId} boundary check`,
      lastResult: 'untested',
    }
    setCases(prev => [generated, ...prev])
    setToast(`测试助手已按 ${targetAc} 生成用例 ${nextId}（原型演示）`)
  }

  const handleCreateAutoTestTask = (): void => {
    const autoCount = docCases.filter(c => c.type === 'auto').length
    setToast(`已为 ${String(autoCount)} 条 auto 用例创建 kind=test 开发任务（原型演示）`)
  }

  return (
    <div className={css.layout} data-sidebar-collapsed={sidebarCollapsed}>
      {!sidebarCollapsed && (
        <aside className={css.sidebar} aria-label="版本与需求测试导航">
          <div className={css.paneHeader}>
            <div className={css.paneHeaderLeft}>
              <span className={css.paneTitle}>版本与需求</span>
              <span className={css.countBadge}>{cases.length}</span>
            </div>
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

          <div className={css.treeList}>
            {DEMO_REQUIREMENT_VERSIONS.map((ver) => {
              const expanded = expandedVersions.includes(ver.id)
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
                    <span className={css.countBadge} style={{ marginLeft: 'auto' }}>
                      {cases.filter(c => c.versionId === ver.id).length}
                    </span>
                  </button>

                  {expanded && (
                    <div className={css.reqChildren}>
                      {ver.documents.map((doc) => {
                        const list = cases.filter(c => c.requirementId === doc.id)
                        const failed = list.filter(c => c.lastResult === 'fail').length
                        const passed = list.filter(c => c.lastResult === 'pass').length
                        return (
                          <button
                            key={doc.id}
                            type="button"
                            className={css.reqItem}
                            data-selected={selectedDoc.id === doc.id}
                            onClick={() => {
                              setSelectedVersionId(ver.id)
                              setSelectedReqId(doc.id)
                            }}
                          >
                            <span className={css.reqItemTitle} title={doc.title}>{doc.title}</span>
                            <span className={css.reqItemStats}>
                              <span>用例 {list.length}</span>
                              <span>通过 {passed}</span>
                              {failed > 0 && <span style={{ color: '#dc2626' }}>失败 {failed}</span>}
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
      )}

      <section className={css.mainPane} aria-label="测试管理工作区">
        <header className={css.mainHeader}>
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
              <h2 className={css.mainTitle}>{selectedDoc.title}</h2>
              <span className={`${css.tag} ${css.tagInfo}`}>{selectedVersion.label}</span>
            </div>

            <div className={css.headerActions}>
              <button
                type="button"
                className={css.iconBtn}
                aria-label="AI 按 AC 生成用例"
                data-tooltip="AI 生成用例"
                onClick={handleAiGenerateCases}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z" />
                </svg>
              </button>
              <button
                type="button"
                className={css.iconBtn}
                aria-label="生成自动化测试任务"
                data-tooltip="生成自动化测试任务"
                onClick={handleCreateAutoTestTask}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <polyline points="16 18 22 12 16 6" />
                  <polyline points="8 6 2 12 8 18" />
                </svg>
              </button>
              <button
                type="button"
                className={`${css.iconBtn} ${css.iconBtnPass}`}
                aria-label="运行自动化测试"
                data-tooltip="运行自动化测试"
                onClick={handleRunAutoTests}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <polygon points="6 4 20 12 6 20 6 4" />
                </svg>
              </button>
              <button
                type="button"
                className={css.iconBtn}
                aria-label="新增测试用例"
                data-tooltip="新增用例"
                onClick={openCreateCaseModal}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 5v14M5 12h14" />
                </svg>
              </button>
              <button
                type="button"
                className={css.iconBtn}
                aria-label="测试命令配置"
                data-tooltip="测试命令设置"
                onClick={() => { setConfigModalOpen(true) }}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="3" />
                  <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                </svg>
              </button>
            </div>
          </div>

          <div className={css.sectionTabs} role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'cases'}
              className={css.sectionTab}
              data-active={activeTab === 'cases'}
              onClick={() => { setActiveTab('cases') }}
            >
              测试用例 ({docCases.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'matrix'}
              className={css.sectionTab}
              data-active={activeTab === 'matrix'}
              onClick={() => { setActiveTab('matrix') }}
            >
              AC 覆盖矩阵 ({selectedDoc.acceptanceCriteria.length})
            </button>
          </div>
        </header>

        <div className={css.scrollArea}>
          <div className={css.contentWrap}>
            {activeTab === 'cases' ? (
              <>
                <div className={css.summaryStrip}>
                  <div className={css.summaryMetrics}>
                    <span>总计 <strong>{docCases.length}</strong></span>
                    <span style={{ color: '#15803d' }}>通过 <strong>{passCount}</strong></span>
                    <span style={{ color: '#dc2626' }}>失败 <strong>{failCount}</strong></span>
                    <span style={{ color: '#b45309' }}>阻塞 <strong>{blockedCount}</strong></span>
                  </div>
                  <div className={css.filterPills}>
                    {([
                      ['all', '全部'],
                      ['auto', '自动化'],
                      ['manual', '人工'],
                      ['fail', '仅失败'],
                    ] as const).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        className={css.filterPill}
                        data-active={filterMode === key}
                        onClick={() => { setFilterMode(key) }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className={css.caseList}>
                  {visibleCases.length === 0 ? (
                    <div className={css.caseCard} style={{ color: '#6b7280', fontSize: 13 }}>
                      当前筛选条件下暂无测试用例，可点击右上角「+」或「AI 生成用例」添加。
                    </div>
                  ) : visibleCases.map(tc => (
                    <article key={tc.id} className={css.caseCard}>
                      <div className={css.caseHeader}>
                        <div className={css.caseHeaderLeft}>
                          <span className={css.caseId}>{tc.id}</span>
                          <span className={`${css.tag} ${css.tagInfo}`}>{tc.acId}</span>
                          <span className={`${css.tag} ${tc.type === 'auto' ? css.tagPurple : css.tagNeutral}`}>
                            {tc.type === 'auto' ? 'auto' : 'manual'}
                          </span>
                          <span className={`${css.tag} ${resultTagClass(tc.lastResult)}`}>
                            {resultLabel(tc.lastResult)}
                          </span>
                          <span className={css.caseTitle}>{tc.title}</span>
                        </div>

                        <div className={css.caseActions}>
                          <button
                            type="button"
                            className={`${css.iconBtn} ${css.iconBtnPass}`}
                            aria-label="标记通过"
                            data-tooltip="通过"
                            onClick={() => { handleSetResult(tc, 'pass') }}
                          >
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <polyline points="20 6 9 17 4 12" />
                            </svg>
                          </button>
                          <button
                            type="button"
                            className={`${css.iconBtn} ${css.iconBtnFail}`}
                            aria-label="标记失败并提 Bug"
                            data-tooltip="失败（提 Bug）"
                            onClick={() => { handleSetResult(tc, 'fail') }}
                          >
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <path d="M18 6 6 18M6 6l12 12" />
                            </svg>
                          </button>
                          <button
                            type="button"
                            className={`${css.iconBtn} ${css.iconBtnWarn}`}
                            aria-label="标记阻塞"
                            data-tooltip="阻塞"
                            onClick={() => { handleSetResult(tc, 'blocked') }}
                          >
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <circle cx="12" cy="12" r="9" />
                              <line x1="12" y1="8" x2="12" y2="12" />
                              <line x1="12" y1="16" x2="12.01" y2="16" />
                            </svg>
                          </button>
                          {tc.log !== undefined && (
                            <button
                              type="button"
                              className={css.iconBtn}
                              aria-label="查看执行日志"
                              data-tooltip="执行日志"
                              onClick={() => { setViewingLogCase(tc) }}
                            >
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <polyline points="4 17 10 11 4 5" />
                                <line x1="12" y1="19" x2="20" y2="19" />
                              </svg>
                            </button>
                          )}
                          <button
                            type="button"
                            className={css.iconBtn}
                            aria-label="修改用例"
                            data-tooltip="修改"
                            onClick={() => { openEditCaseModal(tc) }}
                          >
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <path d="M12 20h9" />
                              <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
                            </svg>
                          </button>
                          <button
                            type="button"
                            className={`${css.iconBtn} ${css.iconBtnFail}`}
                            aria-label="删除用例"
                            data-tooltip="删除"
                            onClick={() => { setDeletingCase(tc) }}
                          >
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <path d="M3 6h18M8 6V4h8v2m-1 0v14H9V6" />
                            </svg>
                          </button>
                        </div>
                      </div>

                      <div className={css.caseDetail}>
                        <div>
                          <div className={css.caseFieldLabel}>执行步骤</div>
                          <div style={{ whiteSpace: 'pre-wrap' }}>{tc.steps}</div>
                        </div>
                        <div>
                          <div className={css.caseFieldLabel}>预期结果</div>
                          <div style={{ whiteSpace: 'pre-wrap' }}>{tc.expected}</div>
                        </div>
                      </div>

                      {tc.autoRef !== undefined && (
                        <div className={css.autoRefLine} title={tc.autoRef}>autoRef: {tc.autoRef}</div>
                      )}
                    </article>
                  ))}
                </div>
              </>
            ) : (
              <table className={css.matrixTable}>
                <thead>
                  <tr>
                    <th style={{ width: 80 }}>AC 编号</th>
                    <th>验收标准内容</th>
                    <th style={{ width: 170 }}>关联用例</th>
                    <th style={{ width: 110 }}>覆盖状态</th>
                  </tr>
                </thead>
                <tbody>
                  {selectedDoc.acceptanceCriteria.map((ac) => {
                    const matched = docCases.filter(tc => tc.acId === ac.id)
                    const hasFail = matched.some(tc => tc.lastResult === 'fail')
                    const allPass = matched.length > 0 && matched.every(tc => tc.lastResult === 'pass')
                    return (
                      <tr key={ac.id}>
                        <td><span className={`${css.tag} ${css.tagInfo}`}>{ac.id}</span></td>
                        <td>{ac.text}</td>
                        <td>
                          {matched.length === 0
                            ? <span style={{ color: '#9ca3af' }}>未关联用例</span>
                            : matched.map(tc => (
                              <span key={tc.id} className={`${css.tag} ${resultTagClass(tc.lastResult)}`} style={{ marginRight: 4 }}>
                                {tc.id}
                              </span>
                            ))}
                        </td>
                        <td>
                          <span className={`${css.tag} ${matched.length === 0 ? css.tagNeutral : hasFail ? css.tagDanger : allPass ? css.tagSuccess : css.tagWarning}`}>
                            {matched.length === 0 ? '未覆盖' : hasFail ? '存在失败' : allPass ? '已通过' : '待完成'}
                          </span>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </section>

      {/* Create / Edit Test Case Modal */}
      {caseModal !== null && (
        <div className={css.modalBackdrop} onClick={() => { setCaseModal(null) }}>
          <form
            className={css.modal}
            role="dialog"
            aria-modal="true"
            onClick={(e) => { e.stopPropagation() }}
            onSubmit={handleCaseSubmit}
          >
            <div className={css.modalHeader}>
              <h2 className={css.modalTitle}>{caseModal.mode === 'edit' ? '修改测试用例' : '新增测试用例'}</h2>
              <button type="button" className={`${css.iconBtn} ${css.iconBtnBare}`} aria-label="关闭" onClick={() => { setCaseModal(null) }}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className={css.field}>
              <label className={css.label} htmlFor="xwork-tc-title">用例标题</label>
              <input id="xwork-tc-title" className={css.input} value={caseTitle} onChange={(e) => { setCaseTitle(e.target.value) }} autoFocus required />
            </div>

            <div className={css.fieldRow}>
              <div className={css.field}>
                <label className={css.label} htmlFor="xwork-tc-ac">关联 AC</label>
                <select id="xwork-tc-ac" className={css.select} value={caseAcId} onChange={(e) => { setCaseAcId(e.target.value) }}>
                  {selectedDoc.acceptanceCriteria.map(ac => (
                    <option key={ac.id} value={ac.id}>{ac.id}</option>
                  ))}
                </select>
              </div>
              <div className={css.field}>
                <label className={css.label} htmlFor="xwork-tc-type">验证方式</label>
                <select id="xwork-tc-type" className={css.select} value={caseType} onChange={(e) => { setCaseType(e.target.value as TestCaseType) }}>
                  <option value="auto">自动化（auto）</option>
                  <option value="manual">人工验收（manual）</option>
                </select>
              </div>
            </div>

            <div className={css.field}>
              <label className={css.label} htmlFor="xwork-tc-steps">执行步骤</label>
              <textarea id="xwork-tc-steps" className={css.textarea} value={caseSteps} onChange={(e) => { setCaseSteps(e.target.value) }} />
            </div>

            <div className={css.field}>
              <label className={css.label} htmlFor="xwork-tc-expected">预期结果</label>
              <textarea id="xwork-tc-expected" className={css.textarea} value={caseExpected} onChange={(e) => { setCaseExpected(e.target.value) }} />
            </div>

            <div className={css.modalFooter}>
              <button type="button" className={css.secondaryBtn} onClick={() => { setCaseModal(null) }}>取消</button>
              <button type="submit" className={css.primaryBtn} disabled={caseTitle.trim() === ''}>保存</button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Case Modal */}
      {deletingCase !== null && (
        <div className={css.modalBackdrop} onClick={() => { setDeletingCase(null) }}>
          <div className={css.modal} role="dialog" aria-modal="true" onClick={(e) => { e.stopPropagation() }}>
            <h2 className={css.modalTitle}>删除测试用例</h2>
            <div style={{ fontSize: 13 }}>确认删除「<strong>{deletingCase.id} {deletingCase.title}</strong>」吗？</div>
            <div className={css.modalFooter}>
              <button type="button" className={css.secondaryBtn} onClick={() => { setDeletingCase(null) }}>取消</button>
              <button
                type="button"
                className={css.dangerBtn}
                onClick={() => {
                  setCases(prev => prev.filter(item => item.id !== deletingCase.id))
                  setToast(`已删除 ${deletingCase.id}`)
                  setDeletingCase(null)
                }}
              >
                确认删除
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Execution Log Modal */}
      {viewingLogCase !== null && (
        <div className={css.modalBackdrop} onClick={() => { setViewingLogCase(null) }}>
          <div className={css.modal} role="dialog" aria-modal="true" onClick={(e) => { e.stopPropagation() }}>
            <div className={css.modalHeader}>
              <h2 className={css.modalTitle}>执行日志 — {viewingLogCase.id}</h2>
              <button type="button" className={`${css.iconBtn} ${css.iconBtnBare}`} aria-label="关闭" onClick={() => { setViewingLogCase(null) }}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>
            <pre className={css.logPre}>{viewingLogCase.log}</pre>
            <div className={css.modalFooter}>
              <button type="button" className={css.primaryBtn} onClick={() => { setViewingLogCase(null) }}>关闭</button>
            </div>
          </div>
        </div>
      )}

      {/* Test Command Config Modal */}
      {configModalOpen && (
        <div className={css.modalBackdrop} onClick={() => { setConfigModalOpen(false) }}>
          <div className={css.modal} role="dialog" aria-modal="true" onClick={(e) => { e.stopPropagation() }}>
            <h2 className={css.modalTitle}>自动化测试命令设置</h2>
            <div className={css.field}>
              <label className={css.label} htmlFor="xwork-test-cmd">测试执行命令</label>
              <input id="xwork-test-cmd" className={css.input} value={testCommand} onChange={(e) => { setTestCommand(e.target.value) }} />
            </div>
            <div className={css.modalFooter}>
              <button type="button" className={css.primaryBtn} onClick={() => { setConfigModalOpen(false); setToast('已保存测试命令配置（原型演示）') }}>
                完成
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Failure -> Pre-filled Bug Modal */}
      {bugFromFailCase !== null && (
        <div className={css.modalBackdrop} onClick={() => { setBugFromFailCase(null) }}>
          <div className={css.modal} role="dialog" aria-modal="true" onClick={(e) => { e.stopPropagation() }}>
            <h2 className={css.modalTitle}>用例失败 — 提交缺陷（Bug）</h2>
            <div style={{ fontSize: 12.5, color: '#6b7280' }}>
              关联用例：<strong>{bugFromFailCase.id}</strong>（{bugFromFailCase.title}）。提交后将在质量管理中入库（同用例自动去重）并自动生成待启动的 fix 任务。
            </div>
            <div className={css.field}>
              <label className={css.label} htmlFor="xwork-bug-actual">实际结果 / 失败说明</label>
              <textarea
                id="xwork-bug-actual"
                className={css.textarea}
                placeholder="补充复现现象或错误日志…"
                value={bugNote}
                onChange={(e) => { setBugNote(e.target.value) }}
                autoFocus
              />
            </div>
            <div className={css.modalFooter}>
              <button type="button" className={css.secondaryBtn} onClick={() => { setBugFromFailCase(null) }}>仅标记失败</button>
              <button
                type="button"
                className={css.primaryBtn}
                onClick={() => {
                  setToast(`已提交缺陷并自动创建待启动 fix 任务（关联 ${bugFromFailCase.id}，原型演示）`)
                  setBugFromFailCase(null)
                }}
              >
                提交 Bug 并建 fix
              </button>
            </div>
          </div>
        </div>
      )}

      {toast !== null && <div className={css.toast} role="status">{toast}</div>}
    </div>
  )
}
