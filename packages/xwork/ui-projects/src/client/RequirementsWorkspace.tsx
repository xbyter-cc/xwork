import { useEffect, useMemo, useState, type SyntheticEvent } from 'react'
import { AiChatPanel, type AiChatMessage } from './AiChatPanel.tsx'
import { MarkdownContent } from './MarkdownContent.tsx'
import {
  buildDemoPrototypeFiles,
  buildDemoSectionItems,
  computeLineDiff,
  DEMO_REQUIREMENT_VERSIONS,
  type DemoAcceptanceCriterion,
  type DemoAiSuggestion,
  type DemoCardSectionKey,
  type DemoChatEntry,
  type DemoDocRevision,
  type DemoPrototypeFile,
  type DemoRequirementDoc,
  type DemoRequirementStatus,
  type DemoRequirementVersion,
  type DemoSectionItem,
  type DemoVersionStatus,
} from './requirementsDemo.ts'
import css from './RequirementsWorkspace.module.css'

type DocSectionTab = 'doc' | 'fragments' | 'prototype' | 'dev-split' | 'test-cases'

const DOC_SECTION_TABS: readonly { id: DocSectionTab; label: string }[] = [
  { id: 'doc', label: '需求文档' },
  { id: 'fragments', label: '需求碎片' },
  { id: 'prototype', label: '原型设计' },
  { id: 'dev-split', label: '开发分解' },
  { id: 'test-cases', label: '测试用例' },
]

const VERSION_STATUS_META: Record<DemoVersionStatus, { label: string; styleKey: keyof typeof css }> = {
  planning: { label: '规划中', styleKey: 'statusNeutral' },
  developing: { label: '开发中', styleKey: 'statusInfo' },
  testing: { label: '测试中', styleKey: 'statusPurple' },
  released: { label: '已发布', styleKey: 'statusSuccess' },
  archived: { label: '已归档', styleKey: 'statusNeutral' },
}

const REQ_STATUS_META: Record<DemoRequirementStatus, { label: string; styleKey: keyof typeof css }> = {
  draft: { label: '草稿', styleKey: 'statusNeutral' },
  reviewing: { label: '评审中', styleKey: 'statusInfo' },
  approved: { label: '已定稿', styleKey: 'statusSuccess' },
  changed: { label: '已变更', styleKey: 'statusWarning' },
  done: { label: '已完成', styleKey: 'statusPurple' },
}

function versionStatusClass(status: DemoVersionStatus): string {
  return css[VERSION_STATUS_META[status].styleKey] ?? ''
}

function reqStatusClass(status: DemoRequirementStatus): string {
  return css[REQ_STATUS_META[status].styleKey] ?? ''
}

const DEMO_CHAT_MODELS: readonly string[] = [
  'Gemini 4 Neon',
  'Gemini 4 Carbon',
  'Claude Sonnet 5.5',
]

const DEMO_CHAT_EFFORTS: readonly { value: string; label: string }[] = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'xhigh', label: 'XHigh' },
  { value: 'max', label: 'Max' },
]

const CARD_SECTION_LABELS: Record<DemoCardSectionKey, string> = {
  fragments: '需求碎片',
  'dev-split': '开发分解',
  'test-cases': '测试用例',
}

function formatMonthDayTime(): string {
  const now = new Date()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  const hours = String(now.getHours()).padStart(2, '0')
  const minutes = String(now.getMinutes()).padStart(2, '0')
  return `${month}-${day} ${hours}:${minutes}`
}

function formatToday(): string {
  const now = new Date()
  const year = String(now.getFullYear())
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function suggestNextVersionLabel(versions: readonly DemoRequirementVersion[]): string {
  for (const version of versions) {
    const match = /^v(\d+)\.(\d+)$/u.exec(version.label.trim())
    if (match !== null) {
      const major = match[1]
      const minor = Number(match[2])
      if (major !== undefined && Number.isFinite(minor)) {
        return `v${major}.${String(minor + 1)}`
      }
    }
  }
  return 'v1.0'
}

function buildDocMarkdown(title: string, summary: string, template: 'standard' | 'blank'): string {
  if (template === 'blank') {
    return `# ${title}\n\n${summary === '' ? '待补充需求内容。' : summary}`
  }
  return `## 1. 背景与目标

${summary === '' ? `说明「${title}」的业务背景与核心目标。` : summary}

## 2. 功能需求

- 待补充核心功能点 1
- 待补充核心功能点 2

## 3. 边界与异常处理

- 待补充边界条件说明`
}

function getLatestRevision(doc: DemoRequirementDoc): DemoDocRevision {
  const found = doc.revisions.find(item => item.rev === doc.currentRev)
  return found ?? doc.revisions[doc.revisions.length - 1] ?? {
    rev: 1,
    updatedAt: doc.updatedAt,
    summary: doc.summary,
    author: '人工编辑',
    markdown: '',
  }
}

interface SplitTaskDraft {
  readonly id: string
  readonly title: string
  readonly description: string
  readonly selected: boolean
}

interface GeneratedCaseDraft {
  readonly id: string
  readonly acId: string
  readonly title: string
  readonly type: 'auto' | 'manual'
  readonly selected: boolean
}

function buildSplitTasksForDoc(doc: DemoRequirementDoc): SplitTaskDraft[] {
  const acSummary = doc.acceptanceCriteria.map(ac => ac.id).join(', ') || '核心流程'
  return [
    {
      id: 'split-1',
      title: `实现「${doc.title}」核心后端接口与数据模型`,
      description: `覆盖 ${acSummary} 的服务端逻辑与校验`,
      selected: true,
    },
    {
      id: 'split-2',
      title: `实现「${doc.title}」前端页面与交互状态`,
      description: '完成页面组件、异常提示与状态同步',
      selected: true,
    },
    {
      id: 'split-3',
      title: `补充「${doc.title}」关键路径单元测试`,
      description: '针对主要边界条件补充自动化断言',
      selected: false,
    },
  ]
}

function buildTestCasesForDoc(doc: DemoRequirementDoc): GeneratedCaseDraft[] {
  if (doc.acceptanceCriteria.length === 0) {
    return [
      {
        id: 'tc-1',
        acId: 'AC-1',
        title: `验证「${doc.title}」主流程正常通过`,
        type: 'auto',
        selected: true,
      },
    ]
  }
  return doc.acceptanceCriteria.map((ac, idx) => ({
    id: `tc-${String(idx + 1)}`,
    acId: ac.id,
    title: `验证：${ac.text}`,
    type: idx % 2 === 0 ? 'auto' : 'manual',
    selected: true,
  }))
}

/**
 * Full interactive prototype for the Requirement-Management workspace:
 * - Two-level Version -> Requirement Doc tree with unified statuses & CRUD
 * - Preview / Edit tabs, Revision history & diff comparison, Status workflow
 * - Structured Acceptance Criteria (AC) with manual add/delete & AI extraction
 * - Right AI Requirement Assistant with Option-A Diff suggestion review & accept
 * - Downstream entry modals for Split Dev Tasks and Generate Test Cases
 * @returns the three-column requirements workspace.
 */
export function RequirementsWorkspace() {
  const [versions, setVersions] = useState<readonly DemoRequirementVersion[]>(() => [...DEMO_REQUIREMENT_VERSIONS])
  const [expandedVersionIds, setExpandedVersionIds] = useState<readonly string[]>(() => {
    const first = DEMO_REQUIREMENT_VERSIONS[0]?.id
    const second = DEMO_REQUIREMENT_VERSIONS[1]?.id
    return [first, second].filter((id): id is string => id !== undefined)
  })
  const [selectedVersionId, setSelectedVersionId] = useState<string>(() => DEMO_REQUIREMENT_VERSIONS[0]?.id ?? '')
  const [selectedDocId, setSelectedDocId] = useState<string>(() => DEMO_REQUIREMENT_VERSIONS[0]?.documents[0]?.id ?? '')
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)

  // Middle pane mode & editor state
  const [activeSectionTab, setActiveSectionTab] = useState<DocSectionTab>('doc')
  const [middleTab, setMiddleTab] = useState<'preview' | 'edit'>('preview')
  const [editorText, setEditorText] = useState('')
  const [reviewingSuggestionId, setReviewingSuggestionId] = useState<string | null>(null)

  // Prototype design tab state (prototype interaction only)
  const [protoMode, setProtoMode] = useState<'fresh' | 'custom'>('fresh')
  const [protoCustomDir, setProtoCustomDir] = useState('')
  const [protoViewMode, setProtoViewMode] = useState<'preview' | 'source'>('preview')
  const [protoSettingsModalOpen, setProtoSettingsModalOpen] = useState(false)
  const [protoFilesByDoc, setProtoFilesByDoc] = useState<Record<string, readonly DemoPrototypeFile[]>>({})
  const [activeProtoFileName, setActiveProtoFileName] = useState<string>('index.html')

  // AC input state
  const [newAcText, setNewAcText] = useState('')

  // Right AI chat composer state
  const [chatDraft, setChatDraft] = useState('')
  const [chatModel, setChatModel] = useState<string>('Gemini 4 Neon')
  const [chatEffort, setChatEffort] = useState<string>('medium')

  // Toast feedback
  const [toast, setToast] = useState<string | null>(null)

  // Version modal (create or edit)
  const [versionModalMode, setVersionModalMode] = useState<'create' | 'edit' | null>(null)
  const [editingVersionId, setEditingVersionId] = useState<string | null>(null)
  const [verLabel, setVerLabel] = useState('')
  const [verStatus, setVerStatus] = useState<DemoVersionStatus>('planning')
  const [verGoal, setVerGoal] = useState('')
  const [verBaseId, setVerBaseId] = useState('')

  // Doc modal (create or edit)
  const [docModalMode, setDocModalMode] = useState<'create' | 'edit' | null>(null)
  const [docModalVersionId, setDocModalVersionId] = useState<string | null>(null)
  const [editingDocId, setEditingDocId] = useState<string | null>(null)
  const [docTitleInput, setDocTitleInput] = useState('')
  const [docSummaryInput, setDocSummaryInput] = useState('')
  const [docTemplateInput, setDocTemplateInput] = useState<'standard' | 'blank'>('standard')

  // Revision history modal
  const [revModalOpen, setRevModalOpen] = useState(false)
  const [compareFromRev, setCompareFromRev] = useState<number>(1)
  const [compareToRev, setCompareToRev] = useState<number>(1)

  // Generic card-list tabs state (需求碎片 / 开发分解 / 测试用例)
  const [sectionItemsByDoc, setSectionItemsByDoc] = useState<
    Record<string, Record<DemoCardSectionKey, readonly DemoSectionItem[]>>
  >({})
  const [itemModal, setItemModal] = useState<{
    readonly mode: 'create' | 'edit'
    readonly section: DemoCardSectionKey
    readonly editingId?: string
  } | null>(null)
  const [itemTitleInput, setItemTitleInput] = useState('')
  const [itemContentInput, setItemContentInput] = useState('')
  const [deletingItem, setDeletingItem] = useState<{
    readonly section: DemoCardSectionKey
    readonly item: DemoSectionItem
  } | null>(null)

  // Downstream prototype modals
  const [splitTasksModalOpen, setSplitTasksModalOpen] = useState(false)
  const [splitTasksDraft, setSplitTasksDraft] = useState<readonly SplitTaskDraft[]>([])
  const [genTestsModalOpen, setGenTestsModalOpen] = useState(false)
  const [genTestsDraft, setGenTestsDraft] = useState<readonly GeneratedCaseDraft[]>([])

  const showToast = (message: string): void => {
    setToast(message)
  }

  useEffect(() => {
    if (toast === null) return
    const timer = window.setTimeout(() => { setToast(null) }, 2600)
    return () => { window.clearTimeout(timer) }
  }, [toast])

  const anyModalOpen = versionModalMode !== null
    || docModalMode !== null
    || revModalOpen
    || splitTasksModalOpen
    || genTestsModalOpen
    || protoSettingsModalOpen
    || itemModal !== null
    || deletingItem !== null

  useEffect(() => {
    if (!anyModalOpen) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setVersionModalMode(null)
        setDocModalMode(null)
        setRevModalOpen(false)
        setSplitTasksModalOpen(false)
        setGenTestsModalOpen(false)
        setProtoSettingsModalOpen(false)
        setItemModal(null)
        setDeletingItem(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('keydown', onKeyDown) }
  }, [anyModalOpen])

  const selectedVersion = versions.find(version => version.id === selectedVersionId) ?? versions[0]
  const selectedDoc = selectedVersion === undefined
    ? null
    : (selectedVersion.documents.find(doc => doc.id === selectedDocId) ?? selectedVersion.documents[0] ?? null)

  const latestRevision = selectedDoc === null ? null : getLatestRevision(selectedDoc)

  const reviewingSuggestion: DemoAiSuggestion | null = useMemo(() => {
    if (selectedDoc === null || reviewingSuggestionId === null) return null
    for (const msg of selectedDoc.chatMessages) {
      if (msg.suggestion?.id === reviewingSuggestionId) {
        return msg.suggestion
      }
    }
    return null
  }, [selectedDoc, reviewingSuggestionId])

  const suggestionDiffLines = useMemo(() => {
    if (latestRevision === null || reviewingSuggestion === null) return []
    return computeLineDiff(latestRevision.markdown, reviewingSuggestion.proposedMarkdown)
  }, [latestRevision, reviewingSuggestion])

  const revisionDiffLines = useMemo(() => {
    if (selectedDoc === null || !revModalOpen) return []
    const fromRev = selectedDoc.revisions.find(r => r.rev === compareFromRev)
    const toRev = selectedDoc.revisions.find(r => r.rev === compareToRev)
    if (fromRev === undefined || toRev === undefined) return []
    return computeLineDiff(fromRev.markdown, toRev.markdown)
  }, [selectedDoc, revModalOpen, compareFromRev, compareToRev])

  if (selectedVersion === undefined) return null

  const updateDoc = (
    versionId: string,
    docId: string,
    updater: (doc: DemoRequirementDoc) => DemoRequirementDoc,
  ): void => {
    setVersions(prev => prev.map(version => (
      version.id !== versionId
        ? version
        : {
          ...version,
          documents: version.documents.map(doc => (doc.id === docId ? updater(doc) : doc)),
        }
    )))
  }

  const toggleVersionExpanded = (versionId: string): void => {
    setExpandedVersionIds(prev => (
      prev.includes(versionId)
        ? prev.filter(id => id !== versionId)
        : [...prev, versionId]
    ))
  }

  const handleSelectDoc = (versionId: string, docId: string): void => {
    setSelectedVersionId(versionId)
    setSelectedDocId(docId)
    setMiddleTab('preview')
    setReviewingSuggestionId(null)
    setActiveProtoFileName('index.html')
  }

  // Version create/edit
  const openCreateVersionModal = (): void => {
    setVersionModalMode('create')
    setEditingVersionId(null)
    setVerLabel(suggestNextVersionLabel(versions))
    setVerStatus('planning')
    setVerGoal('')
    setVerBaseId(selectedVersion.id)
  }

  const openEditVersionModal = (version: DemoRequirementVersion): void => {
    setVersionModalMode('edit')
    setEditingVersionId(version.id)
    setVerLabel(version.label)
    setVerStatus(version.status)
    setVerGoal(version.goal)
    setVerBaseId('')
  }

  const handleVersionSubmit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const trimmedLabel = verLabel.trim()
    if (trimmedLabel === '') return
    const today = formatToday()

    if (versionModalMode === 'edit' && editingVersionId !== null) {
      setVersions(prev => prev.map(version => (
        version.id === editingVersionId
          ? { ...version, label: trimmedLabel, status: verStatus, goal: verGoal.trim(), updatedAt: today }
          : version
      )))
      setVersionModalMode(null)
      showToast(`已更新版本 ${trimmedLabel}`)
      return
    }

    const baseVersion = verBaseId === '' ? undefined : versions.find(v => v.id === verBaseId)
    const stamp = String(Date.now())
    const nextDocs: DemoRequirementDoc[] = baseVersion !== undefined
      ? baseVersion.documents.map((doc, idx) => ({
        ...doc,
        id: `${trimmedLabel}-doc-${stamp}-${String(idx)}`,
        status: 'draft',
        updatedAt: today,
      }))
      : []

    const nextVersion: DemoRequirementVersion = {
      id: `${trimmedLabel}-${stamp}`,
      label: trimmedLabel,
      status: verStatus,
      goal: verGoal.trim() === '' ? '新迭代版本目标' : verGoal.trim(),
      updatedAt: today,
      documents: nextDocs,
    }
    setVersions(prev => [nextVersion, ...prev])
    setExpandedVersionIds(prev => (prev.includes(nextVersion.id) ? prev : [nextVersion.id, ...prev]))
    setSelectedVersionId(nextVersion.id)
    setSelectedDocId(nextDocs[0]?.id ?? '')
    setMiddleTab('preview')
    setReviewingSuggestionId(null)
    setVersionModalMode(null)
    showToast(`已新增版本 ${trimmedLabel}`)
  }

  // Doc create/edit/delete
  const openCreateDocModal = (versionId: string): void => {
    setDocModalMode('create')
    setDocModalVersionId(versionId)
    setEditingDocId(null)
    setDocTitleInput('')
    setDocSummaryInput('')
    setDocTemplateInput('standard')
  }

  const openEditDocModal = (versionId: string, doc: DemoRequirementDoc): void => {
    setDocModalMode('edit')
    setDocModalVersionId(versionId)
    setEditingDocId(doc.id)
    setDocTitleInput(doc.title)
    setDocSummaryInput(doc.summary)
  }

  const handleDeleteDoc = (versionId: string, doc: DemoRequirementDoc): void => {
    setVersions(prev => prev.map(version => (
      version.id !== versionId
        ? version
        : { ...version, documents: version.documents.filter(item => item.id !== doc.id) }
    )))
    if (selectedDoc?.id === doc.id) {
      setSelectedDocId('')
      setMiddleTab('preview')
      setReviewingSuggestionId(null)
    }
    showToast(`已删除需求文档「${doc.title}」`)
  }

  const handleDocSubmit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault()
    if (docModalVersionId === null) return
    const trimmedTitle = docTitleInput.trim()
    if (trimmedTitle === '') return
    const trimmedSummary = docSummaryInput.trim()
    const today = formatToday()

    if (docModalMode === 'edit' && editingDocId !== null) {
      updateDoc(docModalVersionId, editingDocId, doc => ({
        ...doc,
        title: trimmedTitle,
        summary: trimmedSummary,
        updatedAt: today,
      }))
      setDocModalMode(null)
      showToast(`已重命名文档为「${trimmedTitle}」`)
      return
    }

    const nextDoc: DemoRequirementDoc = {
      id: `doc-${String(Date.now())}`,
      title: trimmedTitle,
      status: 'draft',
      updatedAt: today,
      summary: trimmedSummary === '' ? '待补充需求说明' : trimmedSummary,
      currentRev: 1,
      revisions: [
        {
          rev: 1,
          updatedAt: today,
          summary: '初始化文档',
          author: '人工编辑',
          markdown: buildDocMarkdown(trimmedTitle, trimmedSummary, docTemplateInput),
        },
      ],
      acceptanceCriteria: [],
      linkedDevTaskCount: 0,
      linkedTestCaseCount: 0,
      chatMessages: [
        {
          id: `welcome-${String(Date.now())}`,
          role: 'assistant',
          content: `已创建「${trimmedTitle}」。告诉我你想补充的需求细节，我会为你生成可审查的修改建议 Diff。`,
        },
      ],
    }

    setVersions(prev => prev.map(version => (
      version.id === docModalVersionId
        ? { ...version, updatedAt: today, documents: [nextDoc, ...version.documents] }
        : version
    )))
    setExpandedVersionIds(prev => (
      prev.includes(docModalVersionId) ? prev : [...prev, docModalVersionId]
    ))
    setSelectedVersionId(docModalVersionId)
    setSelectedDocId(nextDoc.id)
    setMiddleTab('preview')
    setReviewingSuggestionId(null)
    setDocModalMode(null)
    showToast(`已创建需求文档「${trimmedTitle}」`)
  }

  // Edit tab save -> create new revision & trigger 'changed' if already approved/done
  const switchToEditTab = (): void => {
    if (latestRevision === null) return
    setReviewingSuggestionId(null)
    setEditorText(latestRevision.markdown)
    setMiddleTab('edit')
  }

  const handleSaveEditor = (): void => {
    if (selectedDoc === null || latestRevision === null) return
    if (editorText === latestRevision.markdown) {
      setMiddleTab('preview')
      return
    }
    const today = formatToday()
    const nextRevNum = selectedDoc.currentRev + 1
    const wasLocked = selectedDoc.status === 'approved' || selectedDoc.status === 'done'
    updateDoc(selectedVersion.id, selectedDoc.id, doc => ({
      ...doc,
      status: wasLocked ? 'changed' : doc.status,
      updatedAt: today,
      currentRev: nextRevNum,
      revisions: [
        ...doc.revisions,
        {
          rev: nextRevNum,
          updatedAt: today,
          summary: '人工编辑正文',
          author: '人工编辑',
          markdown: editorText,
        },
      ],
    }))
    setMiddleTab('preview')
    showToast(
      wasLocked
        ? `已保存为 rev.${String(nextRevNum)}，需求状态自动转为「已变更」`
        : `已保存为 rev.${String(nextRevNum)}`,
    )
  }

  const handleChangeDocStatus = (nextStatus: DemoRequirementStatus): void => {
    if (selectedDoc === null) return
    updateDoc(selectedVersion.id, selectedDoc.id, doc => ({
      ...doc,
      status: nextStatus,
      updatedAt: formatToday(),
    }))
    showToast(`需求状态已更新为「${REQ_STATUS_META[nextStatus].label}」`)
  }

  // Revision history modal
  const openRevisionModal = (): void => {
    if (selectedDoc === null) return
    const revs = selectedDoc.revisions
    const lastRev = revs[revs.length - 1]?.rev ?? 1
    const prevRev = revs.length >= 2 ? (revs[revs.length - 2]?.rev ?? lastRev) : lastRev
    setCompareFromRev(prevRev)
    setCompareToRev(lastRev)
    setRevModalOpen(true)
  }

  // Acceptance Criteria operations
  const handleAddAc = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault()
    if (selectedDoc === null) return
    const trimmed = newAcText.trim()
    if (trimmed === '') return
    const nextNum = selectedDoc.acceptanceCriteria.length + 1
    const nextItem: DemoAcceptanceCriterion = {
      id: `AC-${String(nextNum)}`,
      text: trimmed,
    }
    updateDoc(selectedVersion.id, selectedDoc.id, doc => ({
      ...doc,
      acceptanceCriteria: [...doc.acceptanceCriteria, nextItem],
      updatedAt: formatToday(),
    }))
    setNewAcText('')
  }

  const handleRemoveAc = (acId: string): void => {
    if (selectedDoc === null) return
    updateDoc(selectedVersion.id, selectedDoc.id, doc => ({
      ...doc,
      acceptanceCriteria: doc.acceptanceCriteria.filter(item => item.id !== acId),
      updatedAt: formatToday(),
    }))
  }

  const handleAiExtractAc = (): void => {
    if (selectedDoc === null) return
    const nextIdx = selectedDoc.acceptanceCriteria.length + 1
    const extracted: DemoAcceptanceCriterion = {
      id: `AC-${String(nextIdx)}`,
      text: `（AI 提取）${selectedDoc.title} 异常场景给出明确错误提示且支持安全重试`,
    }
    updateDoc(selectedVersion.id, selectedDoc.id, doc => ({
      ...doc,
      acceptanceCriteria: [...doc.acceptanceCriteria, extracted],
      updatedAt: formatToday(),
    }))
    showToast(`AI 已从正文提取并新增 ${extracted.id}（原型演示）`)
  }

  // AI chat & Option A diff suggestion accept/reject
  const handleAcceptSuggestion = (suggestion: DemoAiSuggestion): void => {
    if (selectedDoc === null) return
    const today = formatToday()
    const nextRevNum = selectedDoc.currentRev + 1
    const wasLocked = selectedDoc.status === 'approved' || selectedDoc.status === 'done'

    updateDoc(selectedVersion.id, selectedDoc.id, doc => ({
      ...doc,
      status: wasLocked ? 'changed' : doc.status,
      updatedAt: today,
      currentRev: nextRevNum,
      revisions: [
        ...doc.revisions,
        {
          rev: nextRevNum,
          updatedAt: today,
          summary: suggestion.summary,
          author: '采纳 AI 建议',
          markdown: suggestion.proposedMarkdown,
        },
      ],
      chatMessages: doc.chatMessages.map(msg => (
        msg.suggestion?.id === suggestion.id
          ? { ...msg, suggestion: { ...msg.suggestion, status: 'accepted' } }
          : msg
      )),
    }))
    setReviewingSuggestionId(null)
    setMiddleTab('preview')
    showToast(
      wasLocked
        ? `已采纳 AI 建议并生成 rev.${String(nextRevNum)}（状态变为「已变更」）`
        : `已采纳 AI 建议并生成 rev.${String(nextRevNum)}`,
    )
  }

  const handleRejectSuggestion = (suggestionId: string): void => {
    if (selectedDoc === null) return
    updateDoc(selectedVersion.id, selectedDoc.id, doc => ({
      ...doc,
      chatMessages: doc.chatMessages.map(msg => (
        msg.suggestion?.id === suggestionId
          ? { ...msg, suggestion: { ...msg.suggestion, status: 'rejected' } }
          : msg
      )),
    }))
    if (reviewingSuggestionId === suggestionId) {
      setReviewingSuggestionId(null)
    }
    showToast('已拒绝该条 AI 修改建议')
  }

  const protoFiles: readonly DemoPrototypeFile[] = selectedDoc === null
    ? []
    : (protoFilesByDoc[selectedDoc.id] ?? buildDemoPrototypeFiles(selectedDoc.title))
  const activeProtoFile = protoFiles.find(file => file.name === activeProtoFileName) ?? protoFiles[0] ?? null
  const protoDefaultDir = selectedDoc === null
    ? ''
    : `.xwork/prototypes/${selectedVersion.label}/${selectedDoc.id}/`
  const protoEffectiveDir = protoMode === 'fresh'
    ? protoDefaultDir
    : (protoCustomDir.trim() === '' ? '（未指定文件夹）' : protoCustomDir.trim())

  const handlePickCustomProtoDir = (): void => {
    if (selectedDoc === null) return
    const demoDir = `/Users/you/work/project/prototypes/${selectedDoc.id}`
    setProtoCustomDir(demoDir)
    showToast(`已选择文件夹：${demoDir}（原型演示）`)
  }

  const handleCreateProtoPage = (): void => {
    if (selectedDoc === null) return
    const nextIdx = protoFiles.length + 1
    const nextName = `page-${String(nextIdx)}.html`
    const nextFile: DemoPrototypeFile = {
      name: nextName,
      html: `<!doctype html>\n<html lang="zh-CN">\n<head><meta charset="utf-8" /><title>${nextName}</title></head>\n<body style="font-family:-apple-system,sans-serif;padding:32px;color:#111827">\n  <h2>${selectedDoc.title} — ${nextName}</h2>\n  <p>空白交互原型页面，请在右侧对话中告诉 AI 需要生成的界面内容。</p>\n</body>\n</html>`,
    }
    setProtoFilesByDoc(prev => ({
      ...prev,
      [selectedDoc.id]: [...protoFiles, nextFile],
    }))
    setActiveProtoFileName(nextName)
    showToast(`已新建原型文件 ${nextName}（保存至 ${protoEffectiveDir}）`)
  }

  const handleSendChat = (): void => {
    if (selectedDoc === null || latestRevision === null) return
    const text = chatDraft.trim()
    if (text === '') return

    const stamp = String(Date.now())
    const userMsg: DemoChatEntry = {
      id: `user-${stamp}`,
      role: 'user',
      content: text,
    }

    if (activeSectionTab === 'prototype' && activeProtoFile !== null) {
      const safeNote = text.replace(/[<>&"]/gu, '')
      const injectedBanner = `<div style="position:fixed;left:12px;right:12px;bottom:12px;padding:8px 12px;border-radius:8px;background:#2563eb;color:#fff;font-size:12px;box-shadow:0 4px 14px rgba(37,99,235,.3)">AI 已更新原型：${safeNote}</div>`
      const updatedHtml = activeProtoFile.html.includes('</body>')
        ? activeProtoFile.html.replace('</body>', `${injectedBanner}\n</body>`)
        : `${activeProtoFile.html}\n${injectedBanner}`
      setProtoFilesByDoc(prev => ({
        ...prev,
        [selectedDoc.id]: protoFiles.map(file => (
          file.name === activeProtoFile.name ? { ...file, html: updatedHtml } : file
        )),
      }))
      const protoReply: DemoChatEntry = {
        id: `ai-${stamp}`,
        role: 'assistant',
        content: `已根据你的要求更新 HTML 原型 **${activeProtoFile.name}**，并自动保存至 \`${protoEffectiveDir}\`（原型演示）。左侧预览已刷新。`,
      }
      updateDoc(selectedVersion.id, selectedDoc.id, doc => ({
        ...doc,
        chatMessages: [...doc.chatMessages, userMsg, protoReply],
      }))
      setChatDraft('')
      showToast(`已更新 ${activeProtoFile.name}（原型演示）`)
      return
    }

    const proposedMarkdown = `${latestRevision.markdown}\n\n### 补充要求\n\n- ${text}\n- 需在验收标准中补充对应边界验证项`
    const suggestion: DemoAiSuggestion = {
      id: `sug-${stamp}`,
      summary: `根据对话补充需求条款：「${text.slice(0, 32)}${text.length > 32 ? '…' : ''}」`,
      proposedMarkdown,
      status: 'pending',
    }
    const assistantMsg: DemoChatEntry = {
      id: `ai-${stamp}`,
      role: 'assistant',
      content: '已根据你的说明整理出修改建议，未直接覆盖正文。点击下方「查看 Diff」可在中间文档区核对差异后再决定是否采纳。',
      suggestion,
    }

    updateDoc(selectedVersion.id, selectedDoc.id, doc => ({
      ...doc,
      chatMessages: [...doc.chatMessages, userMsg, assistantMsg],
    }))
    setChatDraft('')
  }

  const currentDocSectionMap = selectedDoc === null
    ? null
    : (sectionItemsByDoc[selectedDoc.id] ?? buildDemoSectionItems(selectedDoc.title))

  const updateSectionItems = (
    section: DemoCardSectionKey,
    updater: (items: readonly DemoSectionItem[]) => readonly DemoSectionItem[],
  ): void => {
    if (selectedDoc === null) return
    setSectionItemsByDoc((prev) => {
      const existing = prev[selectedDoc.id] ?? buildDemoSectionItems(selectedDoc.title)
      return {
        ...prev,
        [selectedDoc.id]: {
          ...existing,
          [section]: updater(existing[section]),
        },
      }
    })
  }

  const openCreateItemModal = (section: DemoCardSectionKey): void => {
    setItemModal({ mode: 'create', section })
    setItemTitleInput('')
    setItemContentInput('')
  }

  const openEditItemModal = (section: DemoCardSectionKey, item: DemoSectionItem): void => {
    setItemModal({ mode: 'edit', section, editingId: item.id })
    setItemTitleInput(item.title)
    setItemContentInput(item.content)
  }

  const handleItemModalSubmit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault()
    if (itemModal === null) return
    const trimmedTitle = itemTitleInput.trim()
    if (trimmedTitle === '') return
    const trimmedContent = itemContentInput.trim()
    const timeStr = formatMonthDayTime()

    if (itemModal.mode === 'edit' && itemModal.editingId !== undefined) {
      const targetId = itemModal.editingId
      updateSectionItems(itemModal.section, items => items.map(item => (
        item.id === targetId
          ? { ...item, title: trimmedTitle, content: trimmedContent, time: timeStr }
          : item
      )))
      showToast(`已更新${CARD_SECTION_LABELS[itemModal.section]}`)
    } else {
      const nextItem: DemoSectionItem = {
        id: `${itemModal.section}-${String(Date.now())}`,
        title: trimmedTitle,
        content: trimmedContent,
        time: timeStr,
      }
      updateSectionItems(itemModal.section, items => [nextItem, ...items])
      showToast(`已新增${CARD_SECTION_LABELS[itemModal.section]}`)
    }
    setItemModal(null)
  }

  const confirmDeleteItem = (): void => {
    if (deletingItem === null) return
    const { section, item } = deletingItem
    updateSectionItems(section, items => items.filter(entry => entry.id !== item.id))
    setDeletingItem(null)
    showToast(`已删除「${item.title}」`)
  }

  // Downstream modals
  const openSplitTasksModal = (): void => {
    if (selectedDoc === null) return
    setSplitTasksDraft(buildSplitTasksForDoc(selectedDoc))
    setSplitTasksModalOpen(true)
  }

  const confirmSplitTasks = (): void => {
    if (selectedDoc === null) return
    const count = splitTasksDraft.filter(t => t.selected).length
    if (count === 0) return
    updateDoc(selectedVersion.id, selectedDoc.id, doc => ({
      ...doc,
      linkedDevTaskCount: doc.linkedDevTaskCount + count,
    }))
    setSplitTasksModalOpen(false)
    showToast(`已拆分并创建 ${String(count)} 个开发任务（原型演示）`)
  }

  const openGenTestsModal = (): void => {
    if (selectedDoc === null) return
    setGenTestsDraft(buildTestCasesForDoc(selectedDoc))
    setGenTestsModalOpen(true)
  }

  const confirmGenTests = (): void => {
    if (selectedDoc === null) return
    const count = genTestsDraft.filter(t => t.selected).length
    if (count === 0) return
    updateDoc(selectedVersion.id, selectedDoc.id, doc => ({
      ...doc,
      linkedTestCaseCount: doc.linkedTestCaseCount + count,
    }))
    setGenTestsModalOpen(false)
    showToast(`已生成并入库 ${String(count)} 条测试用例（原型演示）`)
  }

  const canTriggerDownstream = selectedDoc !== null
    && (selectedDoc.status === 'approved' || selectedDoc.status === 'done')

  const chatPanelMessages: AiChatMessage[] = selectedDoc === null
    ? []
    : selectedDoc.chatMessages.map((entry): AiChatMessage => {
      if (entry.role === 'user') {
        return { id: entry.id, role: 'user', content: entry.content }
      }
      const sug = entry.suggestion
      return {
        id: entry.id,
        role: 'assistant',
        author: '需求助手',
        content: entry.content,
        ...(sug === undefined
          ? {}
          : {
            actions: (
              <div className={css.suggestionCard}>
                <div className={css.suggestionSummary}>
                  <strong>修改建议：</strong>{sug.summary}
                </div>
                <div className={css.suggestionBtns}>
                  {sug.status === 'pending' ? (
                    <>
                      <button
                        type="button"
                        className={css.protoIconBtn}
                        data-active={reviewingSuggestionId === sug.id}
                        aria-label="查看 Diff"
                        data-tooltip={reviewingSuggestionId === sug.id ? '正在查看 Diff' : '查看 Diff'}
                        data-tooltip-align="left"
                        onClick={() => {
                          setActiveSectionTab('doc')
                          setMiddleTab('preview')
                          setReviewingSuggestionId(sug.id)
                        }}
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M12 3v18M5 8h4M7 6v4M15 16h4" />
                        </svg>
                      </button>
                      <button
                        type="button"
                        className={`${css.protoIconBtn} ${css.protoIconBtnPrimary}`}
                        aria-label="采纳修改建议"
                        data-tooltip="采纳"
                        data-tooltip-align="left"
                        onClick={() => { handleAcceptSuggestion(sug) }}
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                      </button>
                      <button
                        type="button"
                        className={`${css.protoIconBtn} ${css.protoIconBtnDanger}`}
                        aria-label="拒绝修改建议"
                        data-tooltip="拒绝"
                        data-tooltip-align="left"
                        onClick={() => { handleRejectSuggestion(sug.id) }}
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M18 6 6 18M6 6l12 12" />
                        </svg>
                      </button>
                    </>
                  ) : (
                    <span className={`${css.statusTag} ${sug.status === 'accepted' ? css.statusSuccess : css.statusNeutral}`}>
                      {sug.status === 'accepted' ? '已采纳' : '已拒绝'}
                    </span>
                  )}
                </div>
              </div>
            ),
          }),
      }
    })

  const docModalTargetVersion = docModalVersionId === null
    ? null
    : versions.find(v => v.id === docModalVersionId) ?? null

  return (
    <div className={css.layout} data-sidebar-collapsed={sidebarCollapsed}>
      {/* Left: Two-level Version -> Requirement Doc Tree */}
      {!sidebarCollapsed && (
        <aside className={css.versionPane} aria-label="版本与需求文档列表">
          <div className={css.paneHeader}>
            <div className={css.paneHeaderLeft}>
              <span className={css.paneTitle}>版本与需求</span>
              <span className={css.countBadge}>{versions.length}</span>
            </div>
            <div className={css.paneHeaderActions}>
              <button
                type="button"
                className={css.iconBtn}
                aria-label="新增版本"
                data-tooltip="新增版本"
                onClick={openCreateVersionModal}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 5v14M5 12h14" />
                </svg>
              </button>
              <button
                type="button"
                className={css.iconBtn}
                aria-label="收起版本与需求列表"
                data-tooltip="收起列表"
                aria-expanded="true"
                onClick={() => { setSidebarCollapsed(true) }}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="m15 18-6-6 6-6" />
                </svg>
              </button>
            </div>
          </div>

          <div className={css.versionList}>
            {versions.map((version) => {
              const expanded = expandedVersionIds.includes(version.id)
              const isActiveVersion = version.id === selectedVersion.id
              return (
                <div key={version.id} className={css.versionGroup}>
                  <div className={css.versionRow} data-active={isActiveVersion}>
                    <button
                      type="button"
                      className={css.versionToggle}
                      aria-expanded={expanded}
                      title={version.goal}
                      onClick={() => { toggleVersionExpanded(version.id) }}
                    >
                      <span className={css.chevron} data-expanded={expanded}>
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="m9 6 6 6-6 6" />
                        </svg>
                      </span>
                      <span className={css.versionLabel}>{version.label}</span>
                      <span className={`${css.statusTag} ${versionStatusClass(version.status)}`}>
                        {VERSION_STATUS_META[version.status].label}
                      </span>
                      <span className={css.versionDocCount}>{version.documents.length}</span>
                    </button>

                    <div className={css.rowHoverActions}>
                      <button
                        type="button"
                        className={css.subtleActionBtn}
                        aria-label={`编辑版本 ${version.label}`}
                        data-tooltip="编辑版本"
                        onClick={() => { openEditVersionModal(version) }}
                      >
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M12 20h9" />
                          <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
                        </svg>
                      </button>
                      <button
                        type="button"
                        className={`${css.subtleActionBtn} ${css.alwaysVisibleAddBtn}`}
                        aria-label={`在 ${version.label} 下新建需求文档`}
                        data-tooltip="新建需求文档"
                        onClick={() => { openCreateDocModal(version.id) }}
                      >
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M12 5v14M5 12h14" />
                        </svg>
                      </button>
                    </div>
                  </div>

                  {expanded && (
                    <div className={css.docChildren}>
                      {version.documents.length === 0 ? (
                        <div className={css.emptyDocsHint}>暂无文档，点击右侧 + 新建</div>
                      ) : version.documents.map((doc) => {
                        const isSelected = isActiveVersion && selectedDoc?.id === doc.id
                        return (
                          <div key={doc.id} className={css.docItemRow} data-selected={isSelected}>
                            <button
                              type="button"
                              className={css.docItem}
                              onClick={() => { handleSelectDoc(version.id, doc.id) }}
                            >
                              <svg className={css.docItemIcon} width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                                <path d="M14 2v6h6" />
                              </svg>
                              <span className={css.docItemBody}>
                                <span className={css.docItemTitle} title={doc.title}>{doc.title}</span>
                                <span className={css.docItemMeta}>
                                  <span className={`${css.statusTag} ${reqStatusClass(doc.status)}`}>
                                    {REQ_STATUS_META[doc.status].label}
                                  </span>
                                  <span>rev.{doc.currentRev}</span>
                                </span>
                              </span>
                            </button>

                            <div className={css.rowHoverActions}>
                              <button
                                type="button"
                                className={css.subtleActionBtn}
                                aria-label={`编辑文档 ${doc.title}`}
                                data-tooltip="重命名文档"
                                onClick={() => { openEditDocModal(version.id, doc) }}
                              >
                                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                  <path d="M12 20h9" />
                                  <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
                                </svg>
                              </button>
                              <button
                                type="button"
                                className={css.subtleActionBtn}
                                aria-label={`删除文档 ${doc.title}`}
                                data-tooltip="删除文档"
                                onClick={() => { handleDeleteDoc(version.id, doc) }}
                              >
                                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                  <path d="M3 6h18M8 6V4h8v2m-1 0v14H9V6" />
                                </svg>
                              </button>
                            </div>
                          </div>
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

      {/* Middle: Document Preview / Edit / Diff + Acceptance Criteria */}
      <section className={css.docPane} aria-label="需求文档">
        {selectedDoc === null || latestRevision === null ? (
          <div className={css.docEmptyState}>
            {sidebarCollapsed && (
              <button
                type="button"
                className={css.secondaryBtn}
                onClick={() => { setSidebarCollapsed(false) }}
              >
                展开版本与需求列表
              </button>
            )}
            <div>当前版本 {selectedVersion.label} 还没有需求文档</div>
            <button
              type="button"
              className={css.primaryBtn}
              onClick={() => { openCreateDocModal(selectedVersion.id) }}
            >
              新建需求文档
            </button>
          </div>
        ) : (
          <>
            <header className={css.docHeader}>
              <div className={css.docHeaderTop}>
                <div className={css.docHeaderMain}>
                  <div className={css.docTitleRow}>
                    {sidebarCollapsed && (
                      <button
                        type="button"
                        className={css.iconBtn}
                        aria-label="展开版本与需求列表"
                        data-tooltip="展开列表"
                        data-tooltip-align="left"
                        aria-expanded="false"
                        onClick={() => { setSidebarCollapsed(false) }}
                      >
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="m9 18 6-6-6-6" />
                        </svg>
                      </button>
                    )}
                    <h2 className={css.docTitle} title={selectedDoc.title}>{selectedDoc.title}</h2>
                  </div>
                </div>

                {/* Status & downstream icon actions */}
                <div className={css.toolbarActions}>
                  <button
                    type="button"
                    className={css.protoIconBtn}
                    disabled={!canTriggerDownstream}
                    aria-label="拆分开发任务"
                    data-tooltip={canTriggerDownstream ? '拆分开发任务' : '定稿后可拆分开发任务'}
                    onClick={openSplitTasksModal}
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <circle cx="18" cy="18" r="3" />
                      <circle cx="6" cy="6" r="3" />
                      <path d="M13 6h3a2 2 0 0 1 2 2v7" />
                      <line x1="6" y1="9" x2="6" y2="21" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className={css.protoIconBtn}
                    disabled={!canTriggerDownstream}
                    aria-label="生成测试用例"
                    data-tooltip={canTriggerDownstream ? '生成测试用例' : '定稿后可生成测试用例'}
                    onClick={openGenTestsModal}
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M9 3h6" />
                      <path d="M10 3v6.343a2 2 0 0 1-.343 1.148L4.5 17.5a2 2 0 0 0 1.633 3.148h11.734a2 2 0 0 0 1.633-3.148l-5.157-7.009A2 2 0 0 1 14 9.343V3" />
                      <path d="M7.5 15h9" />
                    </svg>
                  </button>
                  {selectedDoc.status === 'draft' && (
                    <button
                      type="button"
                      className={css.protoIconBtn}
                      aria-label="提交评审"
                      data-tooltip="提交评审"
                      onClick={() => { handleChangeDocStatus('reviewing') }}
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="m22 2-7 20-4-9-9-4Z" />
                        <path d="M22 2 11 13" />
                      </svg>
                    </button>
                  )}
                  {selectedDoc.status === 'reviewing' && (
                    <>
                      <button
                        type="button"
                        className={css.protoIconBtn}
                        aria-label="退回草稿"
                        data-tooltip="退回草稿"
                        onClick={() => { handleChangeDocStatus('draft') }}
                      >
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M9 14 4 9l5-5" />
                          <path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11" />
                        </svg>
                      </button>
                      <button
                        type="button"
                        className={`${css.protoIconBtn} ${css.protoIconBtnPrimary}`}
                        aria-label="定稿"
                        data-tooltip="定稿"
                        onClick={() => { handleChangeDocStatus('approved') }}
                      >
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <circle cx="12" cy="12" r="9" />
                          <path d="m9 12 2 2 4-4" />
                        </svg>
                      </button>
                    </>
                  )}
                  {selectedDoc.status === 'changed' && (
                    <button
                      type="button"
                      className={`${css.protoIconBtn} ${css.protoIconBtnPrimary}`}
                      aria-label="重新定稿"
                      data-tooltip="重新定稿"
                      onClick={() => { handleChangeDocStatus('approved') }}
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <circle cx="12" cy="12" r="9" />
                        <path d="m9 12 2 2 4-4" />
                      </svg>
                    </button>
                  )}
                  {selectedDoc.status === 'approved' && (
                    <button
                      type="button"
                      className={css.protoIconBtn}
                      aria-label="标记完成"
                      data-tooltip="标记完成"
                      onClick={() => { handleChangeDocStatus('done') }}
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                        <polyline points="22 4 12 14.01 9 11.01" />
                      </svg>
                    </button>
                  )}
                </div>
              </div>

              <div className={css.docSectionTabs} role="tablist" aria-label="需求工作区选项卡">
                {DOC_SECTION_TABS.map(tab => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={activeSectionTab === tab.id}
                    className={css.docSectionTab}
                    data-active={activeSectionTab === tab.id}
                    onClick={() => { setActiveSectionTab(tab.id) }}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </header>

            {selectedDoc.status === 'changed' && (
              <div className={css.changedBanner}>
                <span>
                  该需求在定稿后已发生变更，可能影响已关联的
                  {' '}<strong>{selectedDoc.linkedDevTaskCount}</strong>{' '}个开发任务和
                  {' '}<strong>{selectedDoc.linkedTestCaseCount}</strong>{' '}条测试用例。
                </span>
                <button
                  type="button"
                  className={css.protoIconBtn}
                  aria-label="确认无误并重新定稿"
                  data-tooltip="确认无误并重新定稿"
                  onClick={() => { handleChangeDocStatus('approved') }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                </button>
              </div>
            )}

            {reviewingSuggestion !== null && (
              <div className={css.diffBanner}>
                <span>
                  <strong>Diff 预览：</strong>{reviewingSuggestion.summary}
                </span>
                <div className={css.diffBannerActions}>
                  <button
                    type="button"
                    className={`${css.protoIconBtn} ${css.protoIconBtnPrimary}`}
                    aria-label="采纳修改"
                    data-tooltip="采纳修改"
                    onClick={() => { handleAcceptSuggestion(reviewingSuggestion) }}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className={`${css.protoIconBtn} ${css.protoIconBtnDanger}`}
                    aria-label="拒绝修改"
                    data-tooltip="拒绝"
                    onClick={() => { handleRejectSuggestion(reviewingSuggestion.id) }}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M18 6 6 18M6 6l12 12" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className={css.protoIconBtn}
                    aria-label="返回预览"
                    data-tooltip="返回预览"
                    onClick={() => { setReviewingSuggestionId(null) }}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M19 12H5M12 19l-7-7 7-7" />
                    </svg>
                  </button>
                </div>
              </div>
            )}

            {activeSectionTab === 'prototype' ? (
              <div className={css.docScrollFull}>
                <div className={css.protoWrap}>
                  <div className={css.protoTopBar}>
                    <div className={css.protoTopLeft}>
                      <select
                        className={css.protoFileSelect}
                        aria-label="选择原型页面"
                        value={activeProtoFile?.name ?? ''}
                        onChange={(event) => { setActiveProtoFileName(event.target.value) }}
                      >
                        {protoFiles.map(file => (
                          <option key={file.name} value={file.name}>{file.name}</option>
                        ))}
                      </select>
                    </div>

                    <div className={css.protoTopRight}>
                      <button
                        type="button"
                        className={css.protoIconBtn}
                        data-active={protoViewMode === 'source'}
                        aria-label={protoViewMode === 'source' ? '切换为交互预览' : '查看 HTML 源码'}
                        data-tooltip={protoViewMode === 'source' ? '交互预览' : 'HTML 源码'}
                        onClick={() => { setProtoViewMode(prev => (prev === 'preview' ? 'source' : 'preview')) }}
                      >
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <polyline points="16 18 22 12 16 6" />
                          <polyline points="8 6 2 12 8 18" />
                        </svg>
                      </button>
                      <button
                        type="button"
                        className={css.protoIconBtn}
                        aria-label="新建页面"
                        data-tooltip="新建页面"
                        onClick={handleCreateProtoPage}
                      >
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M12 5v14M5 12h14" />
                        </svg>
                      </button>
                      <button
                        type="button"
                        className={css.protoIconBtn}
                        aria-label="原型目录设置"
                        data-tooltip="设置"
                        onClick={() => { setProtoSettingsModalOpen(true) }}
                      >
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <circle cx="12" cy="12" r="3" />
                          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                        </svg>
                      </button>
                    </div>
                  </div>

                  {activeProtoFile !== null && (
                    <div className={css.protoCanvasScroll}>
                      <div className={css.protoCanvasInner}>
                        {protoViewMode === 'preview' ? (
                          <iframe
                            title={`${selectedDoc.title} - ${activeProtoFile.name}`}
                            className={css.protoIframe}
                            sandbox="allow-scripts"
                            srcDoc={activeProtoFile.html}
                          />
                        ) : (
                          <pre className={css.protoSource}>{activeProtoFile.html}</pre>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className={css.docScroll}>
                <div className={css.docContentWrap}>
                  {activeSectionTab === 'doc' ? (
                    <>
                      {reviewingSuggestion !== null ? (
                        <div className={css.diffBox}>
                          {suggestionDiffLines.map((line, idx) => (
                            <div
                              key={idx}
                              className={`${css.diffLine} ${line.kind === 'add' ? css.diffLineAdd : line.kind === 'remove' ? css.diffLineRemove : ''}`}
                            >
                              <span className={css.diffLineNum}>{line.oldLine ?? ''}</span>
                              <span className={css.diffLineNum}>{line.newLine ?? ''}</span>
                              <span className={`${css.diffSign} ${line.kind === 'add' ? css.diffSignAdd : line.kind === 'remove' ? css.diffSignRemove : ''}`}>
                                {line.kind === 'add' ? '+' : line.kind === 'remove' ? '-' : ' '}
                              </span>
                              <span>{line.text}</span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <article className={css.docPaper}>
                          <div className={css.docPaperHeader}>
                            <button
                              type="button"
                              className={css.protoIconBtn}
                              aria-label="查看修订历史"
                              data-tooltip={`修订历史 (rev.${String(selectedDoc.currentRev)})`}
                              data-tooltip-align="left"
                              onClick={openRevisionModal}
                            >
                              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <circle cx="12" cy="12" r="9" />
                                <polyline points="12 7 12 12 15 15" />
                              </svg>
                            </button>
                            <div className={css.toolbarActions} role="tablist" aria-label="文档模式切换">
                              <button
                                type="button"
                                role="tab"
                                aria-selected={middleTab === 'preview'}
                                className={css.protoIconBtn}
                                data-active={middleTab === 'preview'}
                                aria-label="预览"
                                data-tooltip="预览"
                                onClick={() => { setMiddleTab('preview') }}
                              >
                                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                  <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
                                  <circle cx="12" cy="12" r="3" />
                                </svg>
                              </button>
                              <button
                                type="button"
                                role="tab"
                                aria-selected={middleTab === 'edit'}
                                className={css.protoIconBtn}
                                data-active={middleTab === 'edit'}
                                aria-label="编辑"
                                data-tooltip="编辑"
                                onClick={switchToEditTab}
                              >
                                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                  <path d="M12 20h9" />
                                  <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
                                </svg>
                              </button>
                            </div>
                          </div>

                          {middleTab === 'edit' ? (
                            <>
                              <textarea
                                className={css.editorTextarea}
                                value={editorText}
                                onChange={(event) => { setEditorText(event.target.value) }}
                                aria-label="编辑需求 Markdown 正文"
                              />
                              <div className={css.editorFooter}>
                                <span className={css.editorHint}>
                                  保存后将生成新修订号 rev.{selectedDoc.currentRev + 1}
                                  {(selectedDoc.status === 'approved' || selectedDoc.status === 'done') ? '，状态自动变为「已变更」' : ''}
                                </span>
                                <div className={css.toolbarActions}>
                                  <button type="button" className={css.secondaryBtn} onClick={() => { setMiddleTab('preview') }}>
                                    取消
                                  </button>
                                  <button type="button" className={css.primaryBtn} onClick={handleSaveEditor}>
                                    保存为 rev.{selectedDoc.currentRev + 1}
                                  </button>
                                </div>
                              </div>
                            </>
                          ) : (
                            <MarkdownContent text={latestRevision.markdown} />
                          )}
                        </article>
                      )}

                      {/* Structured Acceptance Criteria (AC) */}
                      <section className={css.acCard} aria-label="验收标准">
                        <div className={css.acHeader}>
                          <div className={css.acTitleGroup}>
                            <h3 className={css.acTitle}>验收标准（AC）</h3>
                            <span className={css.countBadge}>{selectedDoc.acceptanceCriteria.length}</span>
                          </div>
                          <button
                            type="button"
                            className={css.protoIconBtn}
                            aria-label="AI 提取 AC"
                            data-tooltip="AI 提取 AC"
                            onClick={handleAiExtractAc}
                          >
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z" />
                            </svg>
                          </button>
                        </div>

                        {selectedDoc.acceptanceCriteria.length === 0 ? (
                          <div className={css.editorHint}>暂无验收标准，可手动添加或点击「AI 提取 AC」自动抽取。</div>
                        ) : (
                          <div className={css.acList}>
                            {selectedDoc.acceptanceCriteria.map(ac => (
                              <div key={ac.id} className={css.acRow}>
                                <span className={css.acId}>{ac.id}</span>
                                <span className={css.acText}>{ac.text}</span>
                                <button
                                  type="button"
                                  className={css.iconBtn}
                                  aria-label={`删除 ${ac.id}`}
                                  data-tooltip="删除验收标准"
                                  onClick={() => { handleRemoveAc(ac.id) }}
                                >
                                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                    <path d="M18 6 6 18M6 6l12 12" />
                                  </svg>
                                </button>
                              </div>
                            ))}
                          </div>
                        )}

                        <form className={css.acAddRow} onSubmit={handleAddAc}>
                          <input
                            className={css.input}
                            placeholder="输入新的验收标准，回车添加…"
                            value={newAcText}
                            onChange={(event) => { setNewAcText(event.target.value) }}
                          />
                          <button
                            type="submit"
                            className={css.protoIconBtn}
                            disabled={newAcText.trim() === ''}
                            aria-label="添加 AC"
                            data-tooltip="添加 AC"
                          >
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <path d="M12 5v14M5 12h14" />
                            </svg>
                          </button>
                        </form>
                      </section>

                      {/* Downstream Traceability Strip */}
                      <div className={css.traceCard}>
                        <div className={css.traceStats}>
                          <span>关联开发任务：<span className={css.traceStatStrong}>{selectedDoc.linkedDevTaskCount}</span></span>
                          <span>关联测试用例：<span className={css.traceStatStrong}>{selectedDoc.linkedTestCaseCount}</span></span>
                        </div>
                        <span>{canTriggerDownstream ? '已定稿，可流转至开发与测试' : '定稿后可拆分开发任务与生成用例'}</span>
                      </div>
                    </>
                  ) : (() => {
                    const sectionKey: DemoCardSectionKey = activeSectionTab
                    const sectionLabel = CARD_SECTION_LABELS[sectionKey]
                    const items = currentDocSectionMap?.[sectionKey] ?? []
                    return (
                      <>
                        <div className={css.sectionTopBar}>
                          <div className={css.sectionTopLeft}>
                            <h3 className={css.sectionTopTitle}>{sectionLabel}</h3>
                            <span className={css.countBadge}>{items.length}</span>
                          </div>
                          <button
                            type="button"
                            className={`${css.protoIconBtn} ${css.protoIconBtnPrimary}`}
                            aria-label={`新增${sectionLabel}`}
                            data-tooltip={`新增${sectionLabel}`}
                            onClick={() => { openCreateItemModal(sectionKey) }}
                          >
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <path d="M12 5v14M5 12h14" />
                            </svg>
                          </button>
                        </div>

                        {items.length === 0 ? (
                          <div className={css.tabPlaceholderCard}>
                            <p className={css.tabPlaceholderDesc}>暂无{sectionLabel}，点击右上角「+ 新增{sectionLabel}」录入。</p>
                          </div>
                        ) : (
                          <div className={css.sectionItemList}>
                            {items.map(item => (
                              <article key={item.id} className={css.sectionItemCard}>
                                <div className={css.sectionItemHeader}>
                                  <span className={css.sectionItemTitle} title={item.title}>{item.title}</span>
                                  <div className={css.sectionItemRight}>
                                    <span className={css.sectionItemTime}>{item.time}</span>
                                    <button
                                      type="button"
                                      className={css.iconBtn}
                                      aria-label={`修改 ${item.title}`}
                                      data-tooltip="修改"
                                      onClick={() => { openEditItemModal(sectionKey, item) }}
                                    >
                                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                        <path d="M12 20h9" />
                                        <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
                                      </svg>
                                    </button>
                                    <button
                                      type="button"
                                      className={css.iconBtn}
                                      aria-label={`删除 ${item.title}`}
                                      data-tooltip="删除"
                                      onClick={() => { setDeletingItem({ section: sectionKey, item }) }}
                                    >
                                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                        <path d="M3 6h18M8 6V4h8v2m-1 0v14H9V6" />
                                      </svg>
                                    </button>
                                  </div>
                                </div>
                                {item.content !== '' && (
                                  <div className={css.sectionItemContent}>{item.content}</div>
                                )}
                              </article>
                            ))}
                          </div>
                        )}
                      </>
                    )
                  })()}
                </div>
              </div>
            )}
          </>
        )}
      </section>

      {/* Right: AI Requirement / Prototype Assistant */}
      <aside className={css.chatPane} aria-label="AI 对话">
        <AiChatPanel
          title={activeSectionTab === 'prototype' ? '原型助手' : '需求助手'}
          subtitle={selectedDoc === null
            ? `当前版本：${selectedVersion.label}`
            : activeSectionTab === 'prototype'
              ? `HTML 原型：${activeProtoFile?.name ?? 'index.html'} · ${protoMode === 'fresh' ? '自动目录' : '指定目录'}`
              : `${selectedVersion.label} / ${selectedDoc.title}（rev.${String(selectedDoc.currentRev)}）`}
          messages={chatPanelMessages}
          emptyText={activeSectionTab === 'prototype'
            ? '描述你想要的交互原型页面，AI 将生成并更新 HTML 文件'
            : '输入需求变更想法，需求助手会生成可预览 Diff 的修改建议'}
          composer={{
            value: chatDraft,
            onChange: setChatDraft,
            onSend: handleSendChat,
            placeholder: activeSectionTab === 'prototype'
              ? '告诉 AI 要设计或修改的 HTML 交互原型…'
              : '输入修改要求（Enter 发送，Shift+Enter 换行）…',
            disabled: selectedDoc === null,
            model: chatModel,
            modelOptions: DEMO_CHAT_MODELS,
            onModelChange: setChatModel,
            effort: chatEffort,
            effortOptions: DEMO_CHAT_EFFORTS,
            onEffortChange: setChatEffort,
            onAddAttachment: () => { showToast('附件上传（原型演示）') },
            hint: activeSectionTab === 'prototype'
              ? `原型模式：${protoMode === 'fresh' ? `自动保存至 ${protoDefaultDir}` : `指定目录 ${protoEffectiveDir}`}`
              : 'AI 不会直接覆盖正文，需人工「查看 Diff」并「采纳」后生效',
          }}
        />
      </aside>

      {/* Create / Edit Version Modal */}
      {versionModalMode !== null && (
        <div className={css.modalBackdrop} onClick={() => { setVersionModalMode(null) }}>
          <form
            className={css.modal}
            role="dialog"
            aria-modal="true"
            aria-labelledby="xwork-version-modal-title"
            onClick={(event) => { event.stopPropagation() }}
            onSubmit={handleVersionSubmit}
          >
            <div className={css.modalHeader}>
              <h2 id="xwork-version-modal-title" className={css.modalTitle}>
                {versionModalMode === 'edit' ? '编辑版本' : '新增版本'}
              </h2>
              <button type="button" className={css.modalCloseBtn} aria-label="关闭弹窗" onClick={() => { setVersionModalMode(null) }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className={css.fieldRow}>
              <div className={css.field}>
                <label className={css.label} htmlFor="xwork-ver-label">版本号</label>
                <input
                  id="xwork-ver-label"
                  className={css.input}
                  placeholder="例如：v1.4"
                  value={verLabel}
                  onChange={(event) => { setVerLabel(event.target.value) }}
                  autoFocus
                  required
                />
              </div>

              <div className={css.field}>
                <label className={css.label} htmlFor="xwork-ver-status">版本状态</label>
                <select
                  id="xwork-ver-status"
                  className={css.select}
                  value={verStatus}
                  onChange={(event) => { setVerStatus(event.target.value as DemoVersionStatus) }}
                >
                  <option value="planning">规划中</option>
                  <option value="developing">开发中</option>
                  <option value="testing">测试中</option>
                  <option value="released">已发布</option>
                  <option value="archived">已归档</option>
                </select>
              </div>
            </div>

            {versionModalMode === 'create' && (
              <div className={css.field}>
                <label className={css.label} htmlFor="xwork-ver-base">基于版本</label>
                <select
                  id="xwork-ver-base"
                  className={css.select}
                  value={verBaseId}
                  onChange={(event) => { setVerBaseId(event.target.value) }}
                >
                  <option value="">空白版本</option>
                  {versions.map(version => (
                    <option key={version.id} value={version.id}>
                      {version.label}（{version.documents.length} 篇文档）
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className={css.field}>
              <label className={css.label} htmlFor="xwork-ver-goal">版本目标（goal）</label>
              <textarea
                id="xwork-ver-goal"
                className={css.textarea}
                placeholder="简要说明本迭代的核心发布目标"
                value={verGoal}
                onChange={(event) => { setVerGoal(event.target.value) }}
              />
            </div>

            <div className={css.modalFooter}>
              <button type="button" className={css.secondaryBtn} onClick={() => { setVersionModalMode(null) }}>
                取消
              </button>
              <button type="submit" className={css.primaryBtn} disabled={verLabel.trim() === ''}>
                {versionModalMode === 'edit' ? '保存修改' : '添加版本'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Create / Edit Doc Modal */}
      {docModalMode !== null && docModalTargetVersion !== null && (
        <div className={css.modalBackdrop} onClick={() => { setDocModalMode(null) }}>
          <form
            className={css.modal}
            role="dialog"
            aria-modal="true"
            aria-labelledby="xwork-doc-modal-title"
            onClick={(event) => { event.stopPropagation() }}
            onSubmit={handleDocSubmit}
          >
            <div className={css.modalHeader}>
              <h2 id="xwork-doc-modal-title" className={css.modalTitle}>
                {docModalMode === 'edit' ? '编辑需求文档' : `新建需求文档（${docModalTargetVersion.label}）`}
              </h2>
              <button type="button" className={css.modalCloseBtn} aria-label="关闭弹窗" onClick={() => { setDocModalMode(null) }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className={css.field}>
              <label className={css.label} htmlFor="xwork-doc-title">文档标题</label>
              <input
                id="xwork-doc-title"
                className={css.input}
                placeholder="例如：支付风控策略需求"
                value={docTitleInput}
                onChange={(event) => { setDocTitleInput(event.target.value) }}
                autoFocus
                required
              />
            </div>

            {docModalMode === 'create' && (
              <div className={css.field}>
                <label className={css.label} htmlFor="xwork-doc-template">文档模板</label>
                <select
                  id="xwork-doc-template"
                  className={css.select}
                  value={docTemplateInput}
                  onChange={(event) => { setDocTemplateInput(event.target.value as 'standard' | 'blank') }}
                >
                  <option value="standard">标准需求模板（背景/功能/边界）</option>
                  <option value="blank">空白文档</option>
                </select>
              </div>
            )}

            <div className={css.field}>
              <label className={css.label} htmlFor="xwork-doc-summary">需求简介（可选）</label>
              <textarea
                id="xwork-doc-summary"
                className={css.textarea}
                placeholder="简要说明该需求文档的核心目标"
                value={docSummaryInput}
                onChange={(event) => { setDocSummaryInput(event.target.value) }}
              />
            </div>

            <div className={css.modalFooter}>
              <button type="button" className={css.secondaryBtn} onClick={() => { setDocModalMode(null) }}>
                取消
              </button>
              <button type="submit" className={css.primaryBtn} disabled={docTitleInput.trim() === ''}>
                {docModalMode === 'edit' ? '保存' : '创建文档'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Revision History & Compare Modal */}
      {revModalOpen && selectedDoc !== null && (
        <div className={css.modalBackdrop} onClick={() => { setRevModalOpen(false) }}>
          <div
            className={`${css.modal} ${css.modalWide}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby="xwork-rev-modal-title"
            onClick={(event) => { event.stopPropagation() }}
          >
            <div className={css.modalHeader}>
              <h2 id="xwork-rev-modal-title" className={css.modalTitle}>
                修订历史与对比 — {selectedDoc.title}
              </h2>
              <button type="button" className={css.modalCloseBtn} aria-label="关闭弹窗" onClick={() => { setRevModalOpen(false) }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className={css.revItemList}>
              {[...selectedDoc.revisions].reverse().map(rev => (
                <div key={rev.rev} className={css.revItem}>
                  <span>
                    <strong>rev.{rev.rev}</strong> · {rev.summary}
                  </span>
                  <span className={css.docUpdated}>{rev.author} · {rev.updatedAt}</span>
                </div>
              ))}
            </div>

            <div className={css.fieldRow}>
              <div className={css.field}>
                <label className={css.label} htmlFor="xwork-rev-from">基准修订</label>
                <select
                  id="xwork-rev-from"
                  className={css.select}
                  value={compareFromRev}
                  onChange={(event) => { setCompareFromRev(Number(event.target.value)) }}
                >
                  {selectedDoc.revisions.map(rev => (
                    <option key={rev.rev} value={rev.rev}>rev.{rev.rev}（{rev.updatedAt}）</option>
                  ))}
                </select>
              </div>
              <div className={css.field}>
                <label className={css.label} htmlFor="xwork-rev-to">目标修订</label>
                <select
                  id="xwork-rev-to"
                  className={css.select}
                  value={compareToRev}
                  onChange={(event) => { setCompareToRev(Number(event.target.value)) }}
                >
                  {selectedDoc.revisions.map(rev => (
                    <option key={rev.rev} value={rev.rev}>rev.{rev.rev}（{rev.updatedAt}）</option>
                  ))}
                </select>
              </div>
            </div>

            <div className={css.diffBox}>
              {revisionDiffLines.map((line, idx) => (
                <div
                  key={idx}
                  className={`${css.diffLine} ${line.kind === 'add' ? css.diffLineAdd : line.kind === 'remove' ? css.diffLineRemove : ''}`}
                >
                  <span className={css.diffLineNum}>{line.oldLine ?? ''}</span>
                  <span className={css.diffLineNum}>{line.newLine ?? ''}</span>
                  <span className={`${css.diffSign} ${line.kind === 'add' ? css.diffSignAdd : line.kind === 'remove' ? css.diffSignRemove : ''}`}>
                    {line.kind === 'add' ? '+' : line.kind === 'remove' ? '-' : ' '}
                  </span>
                  <span>{line.text}</span>
                </div>
              ))}
            </div>

            <div className={css.modalFooter}>
              <button type="button" className={css.primaryBtn} onClick={() => { setRevModalOpen(false) }}>
                关闭
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Split Dev Tasks Prototype Modal */}
      {splitTasksModalOpen && selectedDoc !== null && (
        <div className={css.modalBackdrop} onClick={() => { setSplitTasksModalOpen(false) }}>
          <div
            className={css.modal}
            role="dialog"
            aria-modal="true"
            aria-labelledby="xwork-split-modal-title"
            onClick={(event) => { event.stopPropagation() }}
          >
            <div className={css.modalHeader}>
              <h2 id="xwork-split-modal-title" className={css.modalTitle}>拆分开发任务（AI 建议）</h2>
              <button type="button" className={css.modalCloseBtn} aria-label="关闭弹窗" onClick={() => { setSplitTasksModalOpen(false) }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className={css.editorHint}>
              确认后将批量创建开发任务，并自动注入「{selectedDoc.title}」正文与 {selectedDoc.acceptanceCriteria.length} 条 AC 作为首轮上下文。
            </div>

            {splitTasksDraft.map(task => (
              <label key={task.id} className={css.splitTaskItem}>
                <input
                  type="checkbox"
                  checked={task.selected}
                  onChange={(event) => {
                    const checked = event.target.checked
                    setSplitTasksDraft(prev => prev.map(item => (
                      item.id === task.id ? { ...item, selected: checked } : item
                    )))
                  }}
                />
                <span className={css.splitTaskBody}>
                  <span className={css.splitTaskTitle}>{task.title}</span>
                  <span className={css.splitTaskDesc}>{task.description}</span>
                </span>
              </label>
            ))}

            <div className={css.modalFooter}>
              <button type="button" className={css.secondaryBtn} onClick={() => { setSplitTasksModalOpen(false) }}>
                取消
              </button>
              <button
                type="button"
                className={css.primaryBtn}
                disabled={splitTasksDraft.every(t => !t.selected)}
                onClick={confirmSplitTasks}
              >
                批量创建（{splitTasksDraft.filter(t => t.selected).length}）
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Generate Test Cases Prototype Modal */}
      {genTestsModalOpen && selectedDoc !== null && (
        <div className={css.modalBackdrop} onClick={() => { setGenTestsModalOpen(false) }}>
          <div
            className={css.modal}
            role="dialog"
            aria-modal="true"
            aria-labelledby="xwork-tests-modal-title"
            onClick={(event) => { event.stopPropagation() }}
          >
            <div className={css.modalHeader}>
              <h2 id="xwork-tests-modal-title" className={css.modalTitle}>按 AC 生成测试用例（AI 建议）</h2>
              <button type="button" className={css.modalCloseBtn} aria-label="关闭弹窗" onClick={() => { setGenTestsModalOpen(false) }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>

            {genTestsDraft.map(tc => (
              <label key={tc.id} className={css.splitTaskItem}>
                <input
                  type="checkbox"
                  checked={tc.selected}
                  onChange={(event) => {
                    const checked = event.target.checked
                    setGenTestsDraft(prev => prev.map(item => (
                      item.id === tc.id ? { ...item, selected: checked } : item
                    )))
                  }}
                />
                <span className={css.splitTaskBody}>
                  <span className={css.splitTaskTitle}>{tc.title}</span>
                  <span className={css.splitTaskDesc}>
                    关联 {tc.acId} · 类型：{tc.type === 'auto' ? '自动化（auto）' : '人工验收（manual）'}
                  </span>
                </span>
              </label>
            ))}

            <div className={css.modalFooter}>
              <button type="button" className={css.secondaryBtn} onClick={() => { setGenTestsModalOpen(false) }}>
                取消
              </button>
              <button
                type="button"
                className={css.primaryBtn}
                disabled={genTestsDraft.every(t => !t.selected)}
                onClick={confirmGenTests}
              >
                确认入库（{genTestsDraft.filter(t => t.selected).length}）
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Prototype Directory Settings Modal */}
      {protoSettingsModalOpen && selectedDoc !== null && (
        <div className={css.modalBackdrop} onClick={() => { setProtoSettingsModalOpen(false) }}>
          <div
            className={css.modal}
            role="dialog"
            aria-modal="true"
            aria-labelledby="xwork-proto-settings-title"
            onClick={(event) => { event.stopPropagation() }}
          >
            <div className={css.modalHeader}>
              <h2 id="xwork-proto-settings-title" className={css.modalTitle}>原型设计设置</h2>
              <button
                type="button"
                className={css.modalCloseBtn}
                aria-label="关闭弹窗"
                onClick={() => { setProtoSettingsModalOpen(false) }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className={css.field}>
              <span className={css.label}>设计方式</span>
              <div className={css.tabGroup} role="tablist" aria-label="原型设计方式">
                <button
                  type="button"
                  role="tab"
                  aria-selected={protoMode === 'fresh'}
                  className={css.tabBtn}
                  data-active={protoMode === 'fresh'}
                  onClick={() => { setProtoMode('fresh') }}
                >
                  全新设计
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={protoMode === 'custom'}
                  className={css.tabBtn}
                  data-active={protoMode === 'custom'}
                  onClick={() => { setProtoMode('custom') }}
                >
                  手动指定文件夹
                </button>
              </div>
            </div>

            {protoMode === 'fresh' ? (
              <div className={css.field}>
                <span className={css.label}>默认原型目录（自动保存）</span>
                <div className={css.protoDirRow}>
                  <span className={css.protoDirPath} title={protoDefaultDir}>{protoDefaultDir}</span>
                </div>
              </div>
            ) : (
              <div className={css.field}>
                <label className={css.label} htmlFor="xwork-proto-custom-dir">项目原型文件夹路径</label>
                <div className={css.protoDirRow}>
                  <input
                    id="xwork-proto-custom-dir"
                    className={css.input}
                    placeholder="输入或选择项目中的原型文件夹路径"
                    value={protoCustomDir}
                    onChange={(event) => { setProtoCustomDir(event.target.value) }}
                  />
                  <button
                    type="button"
                    className={css.secondaryBtn}
                    onClick={handlePickCustomProtoDir}
                  >
                    选择文件夹
                  </button>
                </div>
              </div>
            )}

            <div className={css.modalFooter}>
              <button type="button" className={css.primaryBtn} onClick={() => { setProtoSettingsModalOpen(false) }}>
                完成
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit Section Item Modal (需求碎片 / 开发分解 / 测试用例) */}
      {itemModal !== null && (
        <div className={css.modalBackdrop} onClick={() => { setItemModal(null) }}>
          <form
            className={css.modal}
            role="dialog"
            aria-modal="true"
            aria-labelledby="xwork-section-item-modal-title"
            onClick={(event) => { event.stopPropagation() }}
            onSubmit={handleItemModalSubmit}
          >
            <div className={css.modalHeader}>
              <h2 id="xwork-section-item-modal-title" className={css.modalTitle}>
                {itemModal.mode === 'edit' ? `修改${CARD_SECTION_LABELS[itemModal.section]}` : `新增${CARD_SECTION_LABELS[itemModal.section]}`}
              </h2>
              <button
                type="button"
                className={css.modalCloseBtn}
                aria-label="关闭弹窗"
                onClick={() => { setItemModal(null) }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className={css.field}>
              <label className={css.label} htmlFor="xwork-section-item-title">标题</label>
              <input
                id="xwork-section-item-title"
                className={css.input}
                placeholder={`请输入${CARD_SECTION_LABELS[itemModal.section]}标题`}
                value={itemTitleInput}
                onChange={(event) => { setItemTitleInput(event.target.value) }}
                autoFocus
                required
              />
            </div>

            <div className={css.field}>
              <label className={css.label} htmlFor="xwork-section-item-content">详细内容</label>
              <textarea
                id="xwork-section-item-content"
                className={css.textarea}
                style={{ minHeight: 130 }}
                placeholder="请输入详细内容…"
                value={itemContentInput}
                onChange={(event) => { setItemContentInput(event.target.value) }}
              />
            </div>

            <div className={css.modalFooter}>
              <button type="button" className={css.secondaryBtn} onClick={() => { setItemModal(null) }}>
                取消
              </button>
              <button type="submit" className={css.primaryBtn} disabled={itemTitleInput.trim() === ''}>
                {itemModal.mode === 'edit' ? '保存修改' : '确认新增'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Section Item Confirmation Modal */}
      {deletingItem !== null && (
        <div className={css.modalBackdrop} onClick={() => { setDeletingItem(null) }}>
          <div
            className={css.modal}
            role="dialog"
            aria-modal="true"
            aria-labelledby="xwork-section-item-delete-title"
            onClick={(event) => { event.stopPropagation() }}
          >
            <div className={css.modalHeader}>
              <h2 id="xwork-section-item-delete-title" className={css.modalTitle}>
                删除{CARD_SECTION_LABELS[deletingItem.section]}
              </h2>
              <button
                type="button"
                className={css.modalCloseBtn}
                aria-label="关闭弹窗"
                onClick={() => { setDeletingItem(null) }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div style={{ fontSize: 13, lineHeight: 1.55 }}>
              确认删除「<strong>{deletingItem.item.title}</strong>」吗？
            </div>

            <div className={css.modalFooter}>
              <button type="button" className={css.secondaryBtn} onClick={() => { setDeletingItem(null) }}>
                取消
              </button>
              <button type="button" className={css.dangerBtn} onClick={confirmDeleteItem}>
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
