import { useEffect, useState, type SyntheticEvent } from 'react'
import { AiChatPanel, type AiChatMessage } from './AiChatPanel.tsx'
import { MarkdownContent } from './MarkdownContent.tsx'
import {
  DEMO_REQUIREMENT_TITLE,
  DEMO_REQUIREMENT_VERSIONS,
  type DemoRequirementVersion,
  type DemoRequirementVersionStatus,
} from './requirementsDemo.ts'
import css from './RequirementsWorkspace.module.css'

const DEMO_CHAT_MESSAGES: readonly AiChatMessage[] = [
  {
    id: 'demo-greeting',
    role: 'assistant',
    author: 'AI 助手',
    content: '你好，我是需求文档 AI 助手。告诉我你希望补充或调整的内容，我会修改当前版本文档。',
  },
  {
    id: 'demo-user-request',
    role: 'user',
    content: '补充一条需求：登录页需要支持暗色模式。',
  },
  {
    id: 'demo-assistant-reply',
    role: 'assistant',
    author: 'AI 助手',
    content: `已根据你的要求更新当前需求文档，主要变更如下：

1. 在「功能需求」中新增 **3.4 登录页外观**，明确暗色模式的触发方式与默认行为。
2. 在「验收标准」中补充暗色模式相关验收项。

| 变更位置 | 变更内容 |
| --- | --- |
| 3.4 登录页外观 | 新增外观模式说明 |
| 4. 验收标准 | 新增第 4 条验收项 |

> 当前 v1.3 为草稿版本，确认无误后可发布。`,
  },
]

function versionStatusLabel(status: DemoRequirementVersionStatus): string {
  switch (status) {
    case 'draft': return '草稿'
    case 'published': return '已发布'
    case 'archived': return '已归档'
  }
}

function versionStatusClass(status: DemoRequirementVersionStatus): string {
  switch (status) {
    case 'draft': return css.statusDraft ?? ''
    case 'published': return css.statusPublished ?? ''
    case 'archived': return css.statusArchived ?? ''
  }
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

/**
 * Requirement-management workspace: version list on the left, the selected
 * version's Markdown document in the middle, and a reusable AI chat panel on
 * the right. The page renders static demo data until the document backend and
 * AI change workflow exist.
 * @returns the three-column requirements workspace.
 */
export function RequirementsWorkspace() {
  const [versions, setVersions] = useState<readonly DemoRequirementVersion[]>(() => [...DEMO_REQUIREMENT_VERSIONS])
  const [selectedVersionId, setSelectedVersionId] = useState<string>(() => DEMO_REQUIREMENT_VERSIONS[0]?.id ?? '')
  const [draft, setDraft] = useState('')

  const [addModalOpen, setAddModalOpen] = useState(false)
  const [newLabel, setNewLabel] = useState('')
  const [newStatus, setNewStatus] = useState<DemoRequirementVersionStatus>('draft')
  const [newBaseVersionId, setNewBaseVersionId] = useState<string>('')
  const [newSummary, setNewSummary] = useState('')

  useEffect(() => {
    if (!addModalOpen) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setAddModalOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('keydown', onKeyDown) }
  }, [addModalOpen])

  const selectedVersion = versions.find(version => version.id === selectedVersionId)
    ?? versions[0]
  if (selectedVersion === undefined) return null

  const openAddModal = (): void => {
    setNewLabel(suggestNextVersionLabel(versions))
    setNewStatus('draft')
    setNewBaseVersionId(selectedVersion.id)
    setNewSummary('')
    setAddModalOpen(true)
  }

  const closeAddModal = (): void => {
    setAddModalOpen(false)
  }

  const handleAddVersionSubmit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const trimmedLabel = newLabel.trim()
    if (trimmedLabel === '') return

    const baseVersion = newBaseVersionId === ''
      ? undefined
      : versions.find(version => version.id === newBaseVersionId)
    const trimmedSummary = newSummary.trim()
    const nextVersion: DemoRequirementVersion = {
      id: `${trimmedLabel}-${String(Date.now())}`,
      label: trimmedLabel,
      status: newStatus,
      updatedAt: formatToday(),
      summary: trimmedSummary === '' ? '新版本需求文档' : trimmedSummary,
      markdown: baseVersion?.markdown ?? `## 1. 背景与目标\n\n待补充 ${trimmedLabel} 版本需求说明。`,
    }

    setVersions(prev => [nextVersion, ...prev])
    setSelectedVersionId(nextVersion.id)
    setAddModalOpen(false)
  }

  const handleSend = (): void => {
    // The AI chat workflow is not wired yet; the composer stays disabled on this page.
    setDraft('')
  }

  return (
    <div className={css.layout}>
      <aside className={css.versionPane} aria-label="版本列表">
        <div className={css.paneHeader}>
          <div className={css.paneHeaderLeft}>
            <span className={css.paneTitle}>版本列表</span>
            <span className={css.countBadge}>{versions.length}</span>
          </div>
          <button
            type="button"
            className={css.addVersionBtn}
            aria-label="新增版本"
            title="新增版本"
            onClick={openAddModal}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
        </div>
        <div className={css.versionList}>
          {versions.map(version => (
            <button
              key={version.id}
              type="button"
              className={css.versionItem}
              data-selected={version.id === selectedVersion.id}
              onClick={() => { setSelectedVersionId(version.id) }}
            >
              <span className={css.versionItemTop}>
                <span className={css.versionLabel}>{version.label}</span>
                <span className={`${css.statusTag} ${versionStatusClass(version.status)}`}>
                  {versionStatusLabel(version.status)}
                </span>
              </span>
              <span className={css.versionSummary}>{version.summary}</span>
              <span className={css.versionDate}>{version.updatedAt}</span>
            </button>
          ))}
        </div>
      </aside>

      <section className={css.docPane} aria-label="需求文档">
        <header className={css.docHeader}>
          <div className={css.docHeaderMain}>
            <h2 className={css.docTitle} title={DEMO_REQUIREMENT_TITLE}>{DEMO_REQUIREMENT_TITLE}</h2>
            <div className={css.docMeta}>
              <span className={css.docVersion}>{selectedVersion.label}</span>
              <span className={`${css.statusTag} ${versionStatusClass(selectedVersion.status)}`}>
                {versionStatusLabel(selectedVersion.status)}
              </span>
              <span className={css.docUpdated}>更新于 {selectedVersion.updatedAt}</span>
            </div>
          </div>
          <span className={css.docModeTag}>文档预览</span>
        </header>
        <div className={css.docScroll}>
          <article className={css.docPaper}>
            <MarkdownContent text={selectedVersion.markdown} />
          </article>
        </div>
      </section>

      <aside className={css.chatPane} aria-label="AI 对话">
        <AiChatPanel
          title="AI 助手"
          subtitle="通过对话修改当前需求文档"
          messages={DEMO_CHAT_MESSAGES}
          emptyText="开始和 AI 对话，修改当前需求文档"
          composer={{
            value: draft,
            onChange: setDraft,
            onSend: handleSend,
            placeholder: '描述你希望 AI 如何修改当前文档…',
            disabled: true,
            hint: 'AI 对话与文档修改功能将在后续版本接入',
          }}
        />
      </aside>

      {addModalOpen && (
        <div className={css.modalBackdrop} onClick={closeAddModal}>
          <form
            className={css.modal}
            role="dialog"
            aria-modal="true"
            aria-labelledby="xwork-add-version-title"
            onClick={(event) => { event.stopPropagation() }}
            onSubmit={handleAddVersionSubmit}
          >
            <div className={css.modalHeader}>
              <h2 id="xwork-add-version-title" className={css.modalTitle}>新增版本</h2>
              <button
                type="button"
                className={css.modalCloseBtn}
                aria-label="关闭弹窗"
                onClick={closeAddModal}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className={css.field}>
              <label className={css.label} htmlFor="xwork-version-label">版本号</label>
              <input
                id="xwork-version-label"
                className={css.input}
                placeholder="例如：v1.4"
                value={newLabel}
                onChange={(event) => { setNewLabel(event.target.value) }}
                autoFocus
                required
              />
            </div>

            <div className={css.fieldRow}>
              <div className={css.field}>
                <label className={css.label} htmlFor="xwork-version-status">版本状态</label>
                <select
                  id="xwork-version-status"
                  className={css.select}
                  value={newStatus}
                  onChange={(event) => { setNewStatus(event.target.value as DemoRequirementVersionStatus) }}
                >
                  <option value="draft">草稿</option>
                  <option value="published">已发布</option>
                  <option value="archived">已归档</option>
                </select>
              </div>

              <div className={css.field}>
                <label className={css.label} htmlFor="xwork-version-base">基于版本</label>
                <select
                  id="xwork-version-base"
                  className={css.select}
                  value={newBaseVersionId}
                  onChange={(event) => { setNewBaseVersionId(event.target.value) }}
                >
                  <option value="">空白文档</option>
                  {versions.map(version => (
                    <option key={version.id} value={version.id}>
                      {version.label}（{versionStatusLabel(version.status)}）
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className={css.field}>
              <label className={css.label} htmlFor="xwork-version-summary">版本说明</label>
              <textarea
                id="xwork-version-summary"
                className={css.textarea}
                placeholder="简要说明本版本的主要变更内容"
                value={newSummary}
                onChange={(event) => { setNewSummary(event.target.value) }}
              />
            </div>

            <div className={css.modalFooter}>
              <button type="button" className={css.secondaryBtn} onClick={closeAddModal}>
                取消
              </button>
              <button type="submit" className={css.primaryBtn} disabled={newLabel.trim() === ''}>
                添加版本
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}
