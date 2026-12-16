import { useState } from 'react'
import { AiChatPanel, type AiChatMessage } from './AiChatPanel.tsx'
import { MarkdownContent } from './MarkdownContent.tsx'
import {
  DEMO_REQUIREMENT_TITLE,
  DEMO_REQUIREMENT_VERSIONS,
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

/**
 * Requirement-management workspace: version list on the left, the selected
 * version's Markdown document in the middle, and a reusable AI chat panel on
 * the right. The page renders static demo data until the document backend and
 * AI change workflow exist.
 * @returns the three-column requirements workspace.
 */
export function RequirementsWorkspace() {
  const [selectedVersionId, setSelectedVersionId] = useState<string>(() => DEMO_REQUIREMENT_VERSIONS[0]?.id ?? '')
  const [draft, setDraft] = useState('')

  const selectedVersion = DEMO_REQUIREMENT_VERSIONS.find(version => version.id === selectedVersionId)
    ?? DEMO_REQUIREMENT_VERSIONS[0]
  if (selectedVersion === undefined) return null

  const handleSend = (): void => {
    // The AI chat workflow is not wired yet; the composer stays disabled on this page.
    setDraft('')
  }

  return (
    <div className={css.layout}>
      <aside className={css.versionPane} aria-label="版本列表">
        <div className={css.paneHeader}>
          <span className={css.paneTitle}>版本列表</span>
          <span className={css.countBadge}>{DEMO_REQUIREMENT_VERSIONS.length}</span>
        </div>
        <div className={css.versionList}>
          {DEMO_REQUIREMENT_VERSIONS.map(version => (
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
    </div>
  )
}
