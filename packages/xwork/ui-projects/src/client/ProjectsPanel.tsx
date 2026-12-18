import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type ClipboardEvent, type ReactElement } from 'react'
import type { InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  abortRequirement,
  addPendingMessage,
  createProject,
  createRequirement,
  deletePendingMessage,
  deleteProject,
  deleteRequirement,
  executePendingMessages,
  fetchProjects,
  fetchRequirement,
  fetchRequirements,
  fetchTools,
  subscribeRequirementStream,
  updatePendingMessage,
  updateProject,
  uploadImageAttachment,
  type AiToolDescriptor,
  type AiToolId,
  type DevTaskKind,
  type EffortLevel,
  type ProjectRecord,
  type RequirementPendingMessage,
  type RequirementRecord,
  type RequirementStatus,
  type RequirementStep,
  type UploadedAttachment,
} from './api.ts'
import { GitReviewModal } from './GitReviewModal.tsx'
import { MarkdownContent } from './MarkdownContent.tsx'
import { QualityWorkspace } from './QualityWorkspace.tsx'
import { DEMO_REQUIREMENT_VERSIONS } from './requirementsDemo.ts'
import { RequirementsWorkspace } from './RequirementsWorkspace.tsx'
import { TestingWorkspace } from './TestingWorkspace.tsx'
import css from './Projects.module.css'

export interface ProjectsPanelInjected {
  pickDirectory: () => Promise<string | null>
  launchDshAgentSession: (cwd: string, prompt: string) => Promise<string>
  openDshSession: (sessionId: string) => void
}

export type ProjectsPanelProps = PropsRuntime<'main'> & InjectFace<ProjectsPanelInjected>

function devTaskKindLabel(kind: DevTaskKind | undefined): string {
  switch (kind) {
    case 'fix': return '修复'
    case 'test': return '测试'
    case 'feature':
    case undefined:
      return '功能'
  }
}

function devTaskKindClass(kind: DevTaskKind | undefined): string {
  switch (kind) {
    case 'fix': return css.kindFix ?? ''
    case 'test': return css.kindTest ?? ''
    case 'feature':
    case undefined:
      return css.kindFeature ?? ''
  }
}

const EFFORT_OPTIONS: readonly { value: EffortLevel; label: string }[] = [
  { value: 'low', label: 'Low (快速)' },
  { value: 'medium', label: 'Medium (均衡)' },
  { value: 'high', label: 'High (深度)' },
  { value: 'xhigh', label: 'XHigh (极致)' },
  { value: 'max', label: 'Max (最高)' },
]

function statusDotClass(status: RequirementStatus): string {
  switch (status) {
    case 'running': return css.statusRunning ?? ''
    case 'completed': return css.statusCompleted ?? ''
    case 'failed': return css.statusFailed ?? ''
    case 'aborted': return css.statusAborted ?? ''
    case 'idle': return css.statusIdle ?? ''
  }
}

function statusLabel(status: RequirementStatus): string {
  switch (status) {
    case 'running': return '执行中'
    case 'completed': return '已完成'
    case 'failed': return '失败'
    case 'aborted': return '已中止'
    case 'idle': return '待执行'
  }
}

function formatMonthDay(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${month}-${day}`
}

function ReqListToggleButton({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const label = collapsed ? '展开开发列表' : '收起开发列表'
  return (
    <span
      className={`${css.iconTooltipWrap} ${collapsed ? css.iconTooltipWrapLeft : ''}`}
      data-tooltip={label}
    >
      <button
        type="button"
        className={css.reqListToggleBtn}
        aria-label={label}
        aria-expanded={!collapsed}
        onClick={onToggle}
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          {collapsed
            ? <path d="m9 18 6-6-6-6" />
            : <path d="m15 18-6-6 6-6" />}
        </svg>
      </button>
    </span>
  )
}

type ProjectSection = 'home' | 'requirements' | 'development' | 'testing' | 'quality'
type ProjectModule = Exclude<ProjectSection, 'home'>

interface ProjectModuleDescriptor {
  readonly id: ProjectModule
  readonly title: string
  readonly description: string
}

const PROJECT_MODULES: readonly ProjectModuleDescriptor[] = [
  { id: 'requirements', title: '需求管理', description: '收集、整理和跟踪项目需求' },
  { id: 'development', title: '开发管理', description: '管理开发任务，查看进度与代码变更' },
  { id: 'testing', title: '测试管理', description: '规划测试用例，跟踪测试执行' },
  { id: 'quality', title: '质量管理', description: '检查代码质量，跟踪问题与改进' },
]

function isProjectSection(value: unknown): value is ProjectSection {
  return value === 'home'
    || value === 'requirements'
    || value === 'development'
    || value === 'testing'
    || value === 'quality'
}

function BackArrowIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M19 12H5" />
      <path d="m12 19-7-7 7-7" />
    </svg>
  )
}

function RequirementsModuleIcon() {
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="8" y="2" width="8" height="4" rx="1" />
      <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
      <path d="M8 11h8" />
      <path d="M8 15h8" />
      <path d="M8 19h5" />
    </svg>
  )
}

function DevelopmentModuleIcon() {
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="16 18 22 12 16 6" />
      <polyline points="8 6 2 12 8 18" />
      <line x1="14" y1="4" x2="10" y2="20" />
    </svg>
  )
}

function TestingModuleIcon() {
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 3h6" />
      <path d="M10 3v6.343a2 2 0 0 1-.343 1.148L4.5 17.5a2 2 0 0 0 1.633 3.148h11.734a2 2 0 0 0 1.633-3.148l-5.157-7.009A2 2 0 0 1 14 9.343V3" />
      <path d="M7.5 15h9" />
    </svg>
  )
}

function QualityModuleIcon() {
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  )
}

const PROJECT_MODULE_ICONS: Record<ProjectModule, () => ReactElement> = {
  requirements: RequirementsModuleIcon,
  development: DevelopmentModuleIcon,
  testing: TestingModuleIcon,
  quality: QualityModuleIcon,
}

function ProjectSettingsIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  )
}

function ProjectHeaderActions({
  project,
  activeSection,
  onSelectModule,
  onEditProject,
}: {
  project: ProjectRecord
  activeSection: ProjectSection
  onSelectModule: (module: ProjectModule) => void
  onEditProject: (project: ProjectRecord) => void
}) {
  return (
    <div className={css.projectHeaderActions}>
      {PROJECT_MODULES.map((mod) => {
        const Icon = PROJECT_MODULE_ICONS[mod.id]
        const isActive = activeSection === mod.id
        return (
          <span key={mod.id} className={css.iconTooltipWrap} data-tooltip={mod.title}>
            <button
              type="button"
              className={`${css.iconActionBtn} ${css.projectHeaderIconBtn}`}
              data-active={isActive}
              aria-label={mod.title}
              aria-current={isActive ? 'page' : undefined}
              onClick={() => { onSelectModule(mod.id) }}
            >
              <Icon />
            </button>
          </span>
        )
      })}
      <span className={css.projectHeaderDivider} aria-hidden="true" />
      <span className={css.iconTooltipWrap} data-tooltip="项目配置">
        <button
          type="button"
          className={`${css.iconActionBtn} ${css.projectHeaderIconBtn}`}
          aria-label="项目配置"
          onClick={() => { onEditProject(project) }}
        >
          <ProjectSettingsIcon />
        </button>
      </span>
    </div>
  )
}

function ProjectHeaderTitle({ name, path }: { name: string; path: string }) {
  return (
    <div className={css.titleRow}>
      <h1 className={css.title}>{name}</h1>
      <span className={`${css.titleDesc} ${css.titlePath}`} title={path}>{path}</span>
    </div>
  )
}

function ProjectModuleHub({
  project,
  onBack,
  onOpenModule,
  onEditProject,
}: {
  project: ProjectRecord
  onBack: () => void
  onOpenModule: (module: ProjectModule) => void
  onEditProject: (project: ProjectRecord) => void
}) {
  return (
    <>
      <header className={css.header}>
        <div className={css.headerLeft}>
          <span className={`${css.iconTooltipWrap} ${css.iconTooltipWrapLeft}`} data-tooltip="返回项目列表">
            <button type="button" className={css.iconActionBtn} aria-label="返回项目列表" onClick={onBack}>
              <BackArrowIcon />
            </button>
          </span>
          <ProjectHeaderTitle name={project.name} path={project.workspaceDir} />
        </div>
        <ProjectHeaderActions
          project={project}
          activeSection="home"
          onSelectModule={onOpenModule}
          onEditProject={onEditProject}
        />
      </header>

      <div className={css.hubWrap}>
        <div className={css.hubIntro}>
          <h2 className={css.hubHeading}>选择管理模块</h2>
          <p className={css.hubSubheading}>进入对应模块开始工作</p>
        </div>
        <div className={css.hubGrid}>
          {PROJECT_MODULES.map((module) => {
            const Icon = PROJECT_MODULE_ICONS[module.id]
            return (
              <button
                key={module.id}
                type="button"
                className={css.hubCard}
                data-section={module.id}
                onClick={() => { onOpenModule(module.id) }}
              >
                <span className={css.hubIcon}>
                  <Icon />
                </span>
                <span className={css.hubCardBody}>
                  <span className={css.hubCardTitle}>{module.title}</span>
                  <span className={css.hubCardDesc}>{module.description}</span>
                </span>
                <svg className={css.hubArrow} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="m9 18 6-6-6-6" />
                </svg>
              </button>
            )
          })}
        </div>
      </div>
    </>
  )
}

function ThinkingStepsBox({
  steps,
  running,
}: {
  steps: readonly RequirementStep[]
  running: boolean
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const stickToBottom = useRef(true)

  const handleScroll = (): void => {
    const el = scrollRef.current
    if (el === null) return
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight
    stickToBottom.current = distance < 24
  }

  const lastStep = steps[steps.length - 1]
  const contentFingerprint = `${steps.length}:${lastStep?.status ?? ''}:${lastStep?.detail?.length ?? 0}:${lastStep?.output?.length ?? 0}`

  useEffect(() => {
    const el = scrollRef.current
    if (el === null || !stickToBottom.current) return
    el.scrollTop = el.scrollHeight
  }, [contentFingerprint])

  return (
    <div className={css.stepsBox}>
      <div className={css.stepsHeader}>
        <span>思考与执行过程 ({steps.length} 步)</span>
        <span>{running ? '实时更新中...' : '已结束'}</span>
      </div>
      <div ref={scrollRef} className={css.stepsScroll} onScroll={handleScroll}>
        {steps.map((step) => {
          const hasDetails = step.detail !== undefined || step.output !== undefined
          const dotClass = step.status === 'running'
            ? (css.statusRunning ?? '')
            : step.status === 'failed'
              ? (css.statusFailed ?? '')
              : (css.statusCompleted ?? '')
          return (
            <details key={step.id} className={css.stepItem}>
              <summary className={css.stepSummary}>
                <span className={css.stepCaret} aria-hidden="true">{hasDetails ? '▶' : '•'}</span>
                <span className={`${css.statusDot} ${dotClass}`} />
                <span className={css.stepTitle}>{step.title}</span>
                {step.summary !== undefined && <span className={css.stepSummaryText}>{step.summary}</span>}
                {step.durationSeconds !== undefined && (
                  <span className={css.stepDuration}>{step.durationSeconds.toFixed(1)}s</span>
                )}
              </summary>
              {hasDetails && (
                <div className={css.stepBody}>
                  {step.detail !== undefined && (
                    <div>
                      <div className={css.label} style={{ marginBottom: 4 }}>
                        {step.kind === 'thinking' ? '思考内容' : '参数 / 详情'}
                      </div>
                      <pre className={css.stepCode}>{step.detail}</pre>
                    </div>
                  )}
                  {step.output !== undefined && (
                    <div>
                      <div className={css.label} style={{ marginBottom: 4 }}>执行结果</div>
                      <pre className={css.stepCode}>{step.output}</pre>
                    </div>
                  )}
                </div>
              )}
            </details>
          )
        })}
      </div>
    </div>
  )
}

function SparkleIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true" style={{ flexShrink: 0 }}>
      <path
        d="M12 2L14.6 9.4L22 12L14.6 14.6L12 22L9.4 14.6L2 12L9.4 9.4L12 2Z"
        fill="url(#ag-sparkle-grad)"
      />
      <defs>
        <linearGradient id="ag-sparkle-grad" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
          <stop stopColor="#60a5fa" />
          <stop offset="0.5" stopColor="#a78bfa" />
          <stop offset="1" stopColor="#34d399" />
        </linearGradient>
      </defs>
    </svg>
  )
}

function AntigravityComposer({
  value,
  onChange,
  placeholder,
  disabled,
  running,
  uploading,
  attachments,
  onPaste,
  onPickFiles,
  onRemoveAttachment,
  tools,
  tool,
  onToolChange,
  model,
  modelOptions,
  onModelChange,
  effort,
  effortOptions,
  onEffortChange,
  onSubmit,
  onSendAndExecute,
  onAbort,
  showToolSelector,
}: {
  value: string
  onChange: (next: string) => void
  placeholder: string
  disabled: boolean
  running?: boolean
  uploading: boolean
  attachments: readonly UploadedAttachment[]
  onPaste: (e: ClipboardEvent<HTMLTextAreaElement>) => void
  onPickFiles: (files: FileList) => void
  onRemoveAttachment: (id: string) => void
  tools: readonly AiToolDescriptor[]
  tool: AiToolId
  onToolChange?: (next: AiToolId) => void
  model: string
  modelOptions: readonly string[]
  onModelChange?: (next: string) => void
  effort: EffortLevel
  effortOptions?: readonly { value: EffortLevel; label: string }[]
  onEffortChange?: (next: EffortLevel) => void
  onSubmit: () => void
  onSendAndExecute?: () => void
  onAbort?: () => void
  showToolSelector?: boolean
}) {
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const canSend = !disabled && !uploading && (value.trim() !== '' || attachments.length > 0)

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>): void => {
    if (e.target.files !== null && e.target.files.length > 0) {
      onPickFiles(e.target.files)
    }
    e.target.value = ''
  }

  return (
    <div className={css.agComposer}>
      {attachments.length > 0 && (
        <div className={css.agThumbBar}>
          {attachments.map(att => (
            <div key={att.id} className={css.agThumbWrap} title={att.path}>
              <img src={att.previewUrl} alt={att.filename} className={css.agThumbImg} />
              <button
                type="button"
                className={css.agThumbRemove}
                aria-label="移除图片"
                onClick={() => { onRemoveAttachment(att.id) }}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}

      <textarea
        className={css.agTextarea}
        rows={2}
        placeholder={uploading ? '正在保存图片...' : placeholder}
        value={value}
        disabled={disabled}
        onChange={(e) => { onChange(e.target.value) }}
        onPaste={onPaste}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
          if (e.metaKey || e.ctrlKey) {
            if (canSend) {
              e.preventDefault()
              ;(onSendAndExecute ?? onSubmit)()
            }
            return
          }
          if (!e.shiftKey && !e.altKey && canSend) {
            e.preventDefault()
            onSubmit()
          }
        }}
      />

      <div className={css.agBottomBar}>
        <div className={css.agBottomLeft}>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            style={{ display: 'none' }}
            onChange={handleFileChange}
          />
          <button
            type="button"
            className={css.agIconBtn}
            title="添加图片（支持 ⌘V 粘贴）"
            aria-label="添加图片"
            disabled={disabled}
            onClick={() => { fileInputRef.current?.click() }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>

          <SparkleIcon />

          {showToolSelector && onToolChange !== undefined && (
            <select
              aria-label="AI 工具"
              className={css.agInlineSelect}
              value={tool}
              disabled={disabled}
              onChange={(e) => { onToolChange(e.target.value as AiToolId) }}
            >
              {tools.map(t => (
                <option key={t.id} value={t.id}>
                  {t.label}{t.installed ? '' : ' (未检测)'}
                </option>
              ))}
            </select>
          )}

          <select
            aria-label="模型"
            className={css.agInlineSelect}
            value={model}
            disabled={disabled || onModelChange === undefined}
            onChange={(e) => { onModelChange?.(e.target.value) }}
          >
            {modelOptions.length === 0 ? (
              <option value="">Default</option>
            ) : (
              modelOptions.map(m => <option key={m} value={m}>{m}</option>)
            )}
          </select>

          <select
            aria-label="推理级别"
            className={`${css.agInlineSelect} ${css.agInlineSelectMuted}`}
            value={effort}
            disabled={disabled || onEffortChange === undefined}
            onChange={(e) => { onEffortChange?.(e.target.value as EffortLevel) }}
          >
            {(effortOptions ?? EFFORT_OPTIONS).map((opt) => {
              const shortLabel = opt.value === 'xhigh'
                ? 'XHigh'
                : `${opt.value.slice(0, 1).toUpperCase()}${opt.value.slice(1)}`
              return (
                <option key={opt.value} value={opt.value}>{shortLabel}</option>
              )
            })}
          </select>
        </div>

        <div className={css.agBottomRight}>
          {running && onAbort !== undefined && (
            <button
              type="button"
              className={css.agStopBtn}
              title="停止"
              aria-label="停止"
              onClick={onAbort}
            >
              <svg width="11" height="11" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
                <rect x="2" y="2" width="8" height="8" rx="1.5" />
              </svg>
            </button>
          )}
          <button
            type="button"
            className={css.agSendBtn}
            title={running ? '发送（加入待执行队列）' : '发送 (Enter)，⌘+Enter 发送并执行'}
            aria-label="发送"
            disabled={!canSend}
            onClick={onSubmit}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5 12h14" />
              <path d="m13 6 6 6-6 6" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  )
}

const NAV_STATE_STORAGE_KEY = 'xwork:projects:nav-state'

interface PersistedProjectsNavState {
  selectedProjectId: string | null
  selectedReqId: string | null
  creatingReq: boolean
  projectSection: ProjectSection
}

interface PersistedProjectsViewState extends PersistedProjectsNavState {
  tools: AiToolDescriptor[]
  projects: ProjectRecord[]
  requirementsProjectId: string | null
  requirements: RequirementRecord[]
  initialized: boolean
}

function loadPersistedNavState(): PersistedProjectsNavState {
  try {
    const raw = globalThis.sessionStorage.getItem(NAV_STATE_STORAGE_KEY)
    if (raw === null) {
      return { selectedProjectId: null, selectedReqId: null, creatingReq: false, projectSection: 'home' }
    }
    const parsed = JSON.parse(raw) as Partial<PersistedProjectsNavState>
    const selectedProjectId = typeof parsed.selectedProjectId === 'string' && parsed.selectedProjectId !== ''
      ? parsed.selectedProjectId
      : null
    const selectedReqId = selectedProjectId !== null && typeof parsed.selectedReqId === 'string' && parsed.selectedReqId !== ''
      ? parsed.selectedReqId
      : null
    const creatingReq = selectedProjectId !== null && parsed.creatingReq === true
    const projectSection = selectedProjectId !== null && isProjectSection(parsed.projectSection)
      ? parsed.projectSection
      : 'home'
    return { selectedProjectId, selectedReqId, creatingReq, projectSection }
  } catch {
    return { selectedProjectId: null, selectedReqId: null, creatingReq: false, projectSection: 'home' }
  }
}

function savePersistedNavState(state: PersistedProjectsNavState): void {
  try {
    globalThis.sessionStorage.setItem(NAV_STATE_STORAGE_KEY, JSON.stringify(state))
  } catch {
    // Ignore storage write errors in restricted contexts.
  }
}

const persistedViewState: PersistedProjectsViewState = {
  ...loadPersistedNavState(),
  tools: [],
  projects: [],
  requirementsProjectId: null,
  requirements: [],
  initialized: false,
}

export function ProjectsPanel({ pickDirectory, openDshSession }: ProjectsPanelProps) {
  const [tools, setTools] = useState<AiToolDescriptor[]>(() => persistedViewState.tools)
  const [projects, setProjects] = useState<ProjectRecord[]>(() => persistedViewState.projects)
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(() => persistedViewState.selectedProjectId)
  const [requirements, setRequirements] = useState<RequirementRecord[]>(() => (
    persistedViewState.selectedProjectId !== null
    && persistedViewState.requirementsProjectId === persistedViewState.selectedProjectId
      ? persistedViewState.requirements
      : []
  ))
  const [selectedReqId, setSelectedReqId] = useState<string | null>(() => persistedViewState.selectedReqId)
  const [creatingReq, setCreatingReq] = useState<boolean>(() => persistedViewState.creatingReq)
  const [projectSection, setProjectSection] = useState<ProjectSection>(() => persistedViewState.projectSection)
  const [reqListCollapsed, setReqListCollapsed] = useState(false)
  const [devExpandedVersions, setDevExpandedVersions] = useState<readonly string[]>(() => [
    ...DEMO_REQUIREMENT_VERSIONS.slice(0, 2).map(v => v.label),
    '__unassigned__',
  ])
  const [devSearchModalOpen, setDevSearchModalOpen] = useState(false)
  const [devSearchQuery, setDevSearchQuery] = useState('')
  const [editingDevTask, setEditingDevTask] = useState<RequirementRecord | null>(null)
  const [editDevTitle, setEditDevTitle] = useState('')
  const [editDevVersionId, setEditDevVersionId] = useState('')
  const [editDevKind, setEditDevKind] = useState<DevTaskKind>('feature')
  const [deletingDevTask, setDeletingDevTask] = useState<RequirementRecord | null>(null)
  const [gitReviewOpen, setGitReviewOpen] = useState(false)
  const [loading, setLoading] = useState<boolean>(() => !persistedViewState.initialized)
  const [error, setError] = useState<string | null>(null)

  // Project create/edit modal state
  const [projectModalOpen, setProjectModalOpen] = useState(false)
  const [editingProject, setEditingProject] = useState<ProjectRecord | null>(null)
  const [projName, setProjName] = useState('')
  const [projDesc, setProjDesc] = useState('')
  const [projDir, setProjDir] = useState('')
  const [projUseWorktree, setProjUseWorktree] = useState(true)
  const [projTool, setProjTool] = useState<AiToolId>('codex')
  const [projModel, setProjModel] = useState('')

  // New requirement form state
  const [reqTitle, setReqTitle] = useState('')
  const [reqVersionId, setReqVersionId] = useState<string>(() => DEMO_REQUIREMENT_VERSIONS[0]?.label ?? '')
  const [reqKind, setReqKind] = useState<DevTaskKind>('feature')
  const [reqLinkedDocId, setReqLinkedDocId] = useState<string>('')
  const [reqTool, setReqTool] = useState<AiToolId>('antigravity')
  const [reqModel, setReqModel] = useState('')
  const [reqEffort, setReqEffort] = useState<EffortLevel>('medium')
  const [reqUseWorktreeMode, setReqUseWorktreeMode] = useState<'default' | 'worktree' | 'direct'>('default')
  const [reqPrompt, setReqPrompt] = useState('')
  const [reqAttachments, setReqAttachments] = useState<UploadedAttachment[]>([])
  const [submitting, setSubmitting] = useState(false)
  const reqToolTouchedRef = useRef(false)
  const reqModelTouchedRef = useRef(false)
  const reqEffortTouchedRef = useRef(false)

  // Follow-up prompt & pending message editing state
  const [followUpPrompt, setFollowUpPrompt] = useState('')
  const [followUpAttachments, setFollowUpAttachments] = useState<UploadedAttachment[]>([])
  const [uploadingImage, setUploadingImage] = useState(false)
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null)
  const [editingMessageContent, setEditingMessageContent] = useState('')
  const [mutatingMessageId, setMutatingMessageId] = useState<string | null>(null)
  const reqDetailScrollRef = useRef<HTMLDivElement | null>(null)

  const selectedProject = useMemo(
    () => projects.find(item => item.id === selectedProjectId) ?? null,
    [projects, selectedProjectId],
  )
  const selectedRequirement = useMemo(
    () => requirements.find(item => item.id === selectedReqId) ?? null,
    [requirements, selectedReqId],
  )

  const toolMap = useMemo(() => new Map(tools.map(t => [t.id, t])), [tools])

  const loadInitial = useCallback(async () => {
    if (!persistedViewState.initialized) {
      setLoading(true)
    }
    setError(null)
    try {
      const [loadedTools, loadedProjects] = await Promise.all([fetchTools(), fetchProjects()])
      persistedViewState.initialized = true
      setTools(loadedTools)
      setProjects(loadedProjects)
      setSelectedProjectId((prev) => {
        if (prev !== null && !loadedProjects.some(item => item.id === prev)) {
          return null
        }
        return prev
      })
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadInitial()
  }, [loadInitial])

  useEffect(() => {
    persistedViewState.selectedProjectId = selectedProjectId
    persistedViewState.selectedReqId = selectedReqId
    persistedViewState.creatingReq = creatingReq
    persistedViewState.projectSection = projectSection
    savePersistedNavState({ selectedProjectId, selectedReqId, creatingReq, projectSection })
  }, [selectedProjectId, selectedReqId, creatingReq, projectSection])

  useEffect(() => {
    persistedViewState.tools = tools
  }, [tools])

  useEffect(() => {
    persistedViewState.projects = projects
  }, [projects])

  useEffect(() => {
    if (selectedProjectId !== null) {
      persistedViewState.requirementsProjectId = selectedProjectId
      persistedViewState.requirements = requirements
    } else {
      persistedViewState.requirementsProjectId = null
      persistedViewState.requirements = []
    }
  }, [selectedProjectId, requirements])

  const refreshTools = useCallback(async () => {
    try {
      const latest = await fetchTools()
      setTools(latest)
      return latest
    } catch {
      return undefined
    }
  }, [])

  // Sync default tool, model, and effort from Settings when tools load or selected project changes in empty-requirements state
  useEffect(() => {
    if (selectedProject !== null && requirements.length === 0) {
      const toolMeta = toolMap.get(selectedProject.defaultTool)
      setReqTool(selectedProject.defaultTool)
      setReqModel(selectedProject.defaultModel ?? toolMeta?.defaultModels[0] ?? '')
      setReqEffort(toolMeta?.defaultEffort ?? 'medium')
      setReqUseWorktreeMode('default')
    }
  }, [selectedProject, requirements.length, toolMap])

  const buildPromptWithAttachments = (text: string, attachments: readonly UploadedAttachment[]): string => {
    const base = text.trim()
    if (attachments.length === 0) return base
    const lines = attachments.map(att => `- ${att.path}`).join('\n')
    return base === '' ? `[附带图片]\n${lines}` : `${base}\n\n[附带图片]\n${lines}`
  }

  const uploadImagesToTarget = async (files: File[], target: 'req' | 'followup'): Promise<void> => {
    const imageFiles = files.filter(file => file.type.startsWith('image/'))
    if (imageFiles.length === 0) return
    setUploadingImage(true)
    setError(null)
    try {
      const uploaded = await Promise.all(imageFiles.map(file => uploadImageAttachment(file)))
      if (target === 'req') {
        setReqAttachments(prev => [...prev, ...uploaded])
      } else {
        setFollowUpAttachments(prev => [...prev, ...uploaded])
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setUploadingImage(false)
    }
  }

  const handlePasteImages = async (
    event: ClipboardEvent<HTMLTextAreaElement>,
    target: 'req' | 'followup',
  ): Promise<void> => {
    const items = event.clipboardData.items
    const imageFiles: File[] = []
    for (const item of Array.from(items)) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile()
        if (file !== null) imageFiles.push(file)
      }
    }
    if (imageFiles.length === 0) return
    event.preventDefault()
    await uploadImagesToTarget(imageFiles, target)
  }

  useEffect(() => {
    if (selectedProjectId === null) {
      setRequirements([])
      setSelectedReqId(null)
      setCreatingReq(false)
      setProjectSection('home')
      return
    }
    let cancelled = false
    void refreshTools()
    setError(null)
    void fetchRequirements(selectedProjectId)
      .then((list) => {
        if (cancelled) return
        setRequirements(list)
        setSelectedReqId(prev => (prev !== null && list.some(item => item.id === prev) ? prev : list[0]?.id ?? null))
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setError(err instanceof Error ? err.message : String(err))
      })
    return () => {
      cancelled = true
    }
  }, [selectedProjectId, refreshTools])

  useEffect(() => {
    setEditingMessageId(null)
    setEditingMessageContent('')
  }, [selectedReqId])

  // Poll live requirement state/output reliably over HTTP (works on both Electron dsh-app:// and Web)
  useEffect(() => {
    if (projectSection !== 'development') return
    if (selectedReqId === null) return
    if (selectedRequirement === null) return

    let disposed = false
    const syncOnce = async (): Promise<void> => {
      try {
        const latest = await fetchRequirement(selectedReqId)
        if (!disposed) {
          setRequirements(prev => prev.map(item => (item.id === latest.id ? latest : item)))
        }
      } catch {
        // Ignore transient polling failures.
      }
    }

    if (selectedRequirement.status === 'running') {
      void syncOnce()
      const timer = setInterval(() => { void syncOnce() }, 300)
      return () => {
        disposed = true
        clearInterval(timer)
      }
    }

    const unsubscribe = subscribeRequirementStream(selectedReqId, (event) => {
      if (event.requirement !== undefined) {
        const snapshot = event.requirement
        setRequirements(prev => prev.map(item => (item.id === snapshot.id ? snapshot : item)))
        return
      }
      if (event.type === 'delta' && event.turnId !== undefined && event.text !== undefined) {
        const { turnId, text } = event
        setRequirements(prev => prev.map((item) => {
          if (item.id !== event.requirementId) return item
          return {
            ...item,
            turns: item.turns.map(turn => (turn.id === turnId ? { ...turn, output: turn.output + text } : turn)),
          }
        }))
      }
    })
    return () => {
      disposed = true
      unsubscribe()
    }
  }, [projectSection, selectedReqId, selectedRequirement?.tool, selectedRequirement?.status])

  const firstModelForTool = useCallback(
    (toolId: AiToolId, list?: readonly AiToolDescriptor[]): string => {
      const meta = list !== undefined ? list.find(item => item.id === toolId) : toolMap.get(toolId)
      return meta?.defaultModels[0] ?? ''
    },
    [toolMap],
  )

  const defaultEffortForTool = useCallback(
    (toolId: AiToolId, list?: readonly AiToolDescriptor[]): EffortLevel => {
      const meta = list !== undefined ? list.find(item => item.id === toolId) : toolMap.get(toolId)
      return meta?.defaultEffort ?? 'medium'
    },
    [toolMap],
  )

  const openCreateProjectModal = (): void => {
    void refreshTools()
    setEditingProject(null)
    setProjName('')
    setProjDesc('')
    setProjDir('')
    setProjUseWorktree(true)
    const defaultTool: AiToolId = 'antigravity'
    setProjTool(defaultTool)
    setProjModel(firstModelForTool(defaultTool))
    setProjectModalOpen(true)
  }

  const openEditProjectModal = useCallback((project: ProjectRecord): void => {
    void refreshTools()
    setEditingProject(project)
    setProjName(project.name)
    setProjDesc(project.description ?? '')
    setProjDir(project.workspaceDir)
    setProjUseWorktree(project.useWorktree !== false)
    setProjTool(project.defaultTool)
    setProjModel(project.defaultModel ?? firstModelForTool(project.defaultTool))
    setProjectModalOpen(true)
  }, [refreshTools, firstModelForTool])

  const handlePickDir = async (): Promise<void> => {
    try {
      const picked = await pickDirectory()
      if (picked !== null && picked.trim() !== '') {
        setProjDir(picked)
        if (projName.trim() === '') {
          const folderName = picked.split(/[\\/]/u).filter(Boolean).pop()
          if (folderName !== undefined) setProjName(folderName)
        }
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleSaveProject = async (): Promise<void> => {
    setError(null)
    try {
      if (editingProject === null) {
        const created = await createProject({
          name: projName,
          description: projDesc,
          workspaceDir: projDir,
          useWorktree: projUseWorktree,
          defaultTool: projTool,
          ...(projModel.trim() === '' ? {} : { defaultModel: projModel.trim() }),
        })
        setProjects(prev => [created, ...prev])
      } else {
        const updated = await updateProject(editingProject.id, {
          name: projName,
          description: projDesc,
          workspaceDir: projDir,
          useWorktree: projUseWorktree,
          defaultTool: projTool,
          defaultModel: projModel,
        })
        setProjects(prev => prev.map(item => (item.id === updated.id ? updated : item)))
      }
      setProjectModalOpen(false)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleDeleteProject = async (project: ProjectRecord): Promise<void> => {
    setError(null)
    try {
      await deleteProject(project.id)
      setProjects(prev => prev.filter(item => item.id !== project.id))
      if (selectedProjectId === project.id) setSelectedProjectId(null)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const openNewRequirementForm = (presetVersionId?: string): void => {
    if (selectedProject === null) return
    const defaultTool = selectedProject.defaultTool
    const projectModel = selectedProject.defaultModel
    reqToolTouchedRef.current = false
    reqModelTouchedRef.current = false
    reqEffortTouchedRef.current = false
    setCreatingReq(true)
    setReqTitle('')
    setReqVersionId(
      presetVersionId === '__unassigned__'
        ? ''
        : (presetVersionId ?? DEMO_REQUIREMENT_VERSIONS[0]?.label ?? ''),
    )
    setReqKind('feature')
    setReqLinkedDocId('')
    setReqTool(defaultTool)
    setReqModel(projectModel ?? firstModelForTool(defaultTool))
    setReqEffort(defaultEffortForTool(defaultTool))
    setReqUseWorktreeMode('default')
    setReqPrompt('')
    setReqAttachments([])
    void refreshTools().then((latest) => {
      if (latest === undefined || reqToolTouchedRef.current) return
      if (!reqModelTouchedRef.current) {
        setReqModel(projectModel ?? firstModelForTool(defaultTool, latest))
      }
      if (!reqEffortTouchedRef.current) {
        setReqEffort(defaultEffortForTool(defaultTool, latest))
      }
    })
  }

  const handleCreateRequirement = async (execute = false): Promise<void> => {
    const composedPrompt = buildPromptWithAttachments(reqPrompt, reqAttachments)
    if (selectedProject === null || composedPrompt === '') return
    setSubmitting(true)
    setError(null)
    try {
      const title = reqTitle.trim() !== ''
        ? reqTitle.trim()
        : (reqPrompt.trim() !== '' ? reqPrompt.trim().slice(0, 48) : '图片开发')
      const linkedVersion = DEMO_REQUIREMENT_VERSIONS.find(v => v.label === reqVersionId)
      const linkedDoc = linkedVersion?.documents.find(d => d.id === reqLinkedDocId)
      const sourceLabel = linkedDoc === undefined ? undefined : `需求：${linkedDoc.title}`
      const created = await createRequirement(selectedProject.id, {
        ...(reqVersionId.trim() === '' ? {} : { versionId: reqVersionId.trim() }),
        kind: reqKind,
        ...(sourceLabel === undefined ? {} : { sourceLabel }),
        title,
        tool: reqTool,
        ...(reqModel.trim() === '' ? {} : { model: reqModel.trim() }),
        effort: reqEffort,
        ...(reqUseWorktreeMode === 'default' ? {} : { useWorktree: reqUseWorktreeMode === 'worktree' }),
        initialPrompt: composedPrompt,
      })
      setRequirements(prev => [created, ...prev])
      const createdGroupKey = created.versionId === undefined || created.versionId.trim() === ''
        ? '__unassigned__'
        : created.versionId
      setDevExpandedVersions(prev => (prev.includes(createdGroupKey) ? prev : [createdGroupKey, ...prev]))
      setSelectedReqId(created.id)
      setCreatingReq(false)
      setReqLinkedDocId('')
      setReqUseWorktreeMode('default')
      setReqAttachments([])
      if (execute) {
        const running = await executePendingMessages(created.id)
        setRequirements(prev => prev.map(item => (item.id === running.id ? running : item)))
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  const handleSendFollowUp = async (execute = false): Promise<void> => {
    const composedPrompt = buildPromptWithAttachments(followUpPrompt, followUpAttachments)
    if (selectedRequirement === null || composedPrompt === '') return
    const shouldExecute = execute && selectedRequirement.status !== 'running'
    setSubmitting(true)
    setError(null)
    try {
      const updated = await addPendingMessage(selectedRequirement.id, composedPrompt)
      setRequirements(prev => prev.map(item => (item.id === updated.id ? updated : item)))
      setFollowUpPrompt('')
      setFollowUpAttachments([])
      requestAnimationFrame(() => {
        const el = reqDetailScrollRef.current
        if (el !== null) el.scrollTop = el.scrollHeight
      })
      if (shouldExecute) {
        const running = await executePendingMessages(selectedRequirement.id)
        setRequirements(prev => prev.map(item => (item.id === running.id ? running : item)))
        setEditingMessageId(null)
        setEditingMessageContent('')
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  const handleStartEditMessage = (message: RequirementPendingMessage): void => {
    setEditingMessageId(message.id)
    setEditingMessageContent(message.content)
    setError(null)
  }

  const handleCancelEditMessage = (): void => {
    setEditingMessageId(null)
    setEditingMessageContent('')
  }

  const handleSaveEditMessage = async (messageId: string): Promise<void> => {
    if (selectedRequirement === null || editingMessageContent.trim() === '') return
    setMutatingMessageId(messageId)
    setError(null)
    try {
      const updated = await updatePendingMessage(selectedRequirement.id, messageId, editingMessageContent)
      setRequirements(prev => prev.map(item => (item.id === updated.id ? updated : item)))
      setEditingMessageId(null)
      setEditingMessageContent('')
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setMutatingMessageId(null)
    }
  }

  const handleDeletePendingMessage = async (messageId: string): Promise<void> => {
    if (selectedRequirement === null) return
    setMutatingMessageId(messageId)
    setError(null)
    try {
      const updated = await deletePendingMessage(selectedRequirement.id, messageId)
      setRequirements(prev => prev.map(item => (item.id === updated.id ? updated : item)))
      if (editingMessageId === messageId) {
        setEditingMessageId(null)
        setEditingMessageContent('')
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setMutatingMessageId(null)
    }
  }

  const handleExecutePending = async (): Promise<void> => {
    if (selectedRequirement === null || selectedRequirement.status === 'running') return
    setSubmitting(true)
    setError(null)
    try {
      const updated = await executePendingMessages(selectedRequirement.id)
      setRequirements(prev => prev.map(item => (item.id === updated.id ? updated : item)))
      setEditingMessageId(null)
      setEditingMessageContent('')
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  const handleAbort = async (): Promise<void> => {
    if (selectedRequirement === null) return
    try {
      await abortRequirement(selectedRequirement.id)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleDeleteRequirement = async (requirement: RequirementRecord): Promise<void> => {
    try {
      await deleteRequirement(requirement.id)
      setRequirements((prev) => {
        const next = prev.filter(item => item.id !== requirement.id)
        if (selectedReqId === requirement.id) setSelectedReqId(next[0]?.id ?? null)
        return next
      })
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const activeToolInfo = toolMap.get(reqTool)
  const reqModelOptions = useMemo(() => {
    const list = activeToolInfo?.defaultModels ?? []
    if (reqModel.trim() !== '' && !list.includes(reqModel)) return [reqModel, ...list]
    return list
  }, [activeToolInfo, reqModel])
  const reqEffortOptions = useMemo(() => {
    const supported = activeToolInfo?.efforts
    if (supported === undefined || supported.length === 0) return EFFORT_OPTIONS
    const filtered = EFFORT_OPTIONS.filter(opt => supported.includes(opt.value))
    return filtered.length > 0 ? filtered : EFFORT_OPTIONS
  }, [activeToolInfo])
  const projToolInfo = toolMap.get(projTool)
  const projModelOptions = useMemo(() => {
    const list = projToolInfo?.defaultModels ?? []
    if (projModel.trim() !== '' && !list.includes(projModel)) return [projModel, ...list]
    return list
  }, [projToolInfo, projModel])

  const onReqPaste = useCallback((e: ClipboardEvent<HTMLTextAreaElement>) => {
    void handlePasteImages(e, 'req')
  }, [])
  const onReqPickFiles = useCallback((files: FileList) => {
    void uploadImagesToTarget(Array.from(files), 'req')
  }, [])
  const onReqRemoveAttachment = useCallback((id: string) => {
    setReqAttachments(prev => prev.filter(item => item.id !== id))
  }, [])
  const onReqToolChange = useCallback((nextTool: AiToolId) => {
    reqToolTouchedRef.current = true
    reqModelTouchedRef.current = false
    reqEffortTouchedRef.current = false
    setReqTool(nextTool)
    setReqModel(firstModelForTool(nextTool))
    setReqEffort(defaultEffortForTool(nextTool))
  }, [firstModelForTool, defaultEffortForTool])
  const onReqModelChange = useCallback((nextModel: string) => {
    reqModelTouchedRef.current = true
    setReqModel(nextModel)
  }, [])
  const onReqEffortChange = useCallback((nextEffort: EffortLevel) => {
    reqEffortTouchedRef.current = true
    setReqEffort(nextEffort)
  }, [])
  const onReqSubmit = useCallback(() => {
    void handleCreateRequirement()
  }, [handleCreateRequirement])
  const onReqSendAndExecute = useCallback(() => {
    void handleCreateRequirement(true)
  }, [handleCreateRequirement])

  const onFollowUpPaste = useCallback((e: ClipboardEvent<HTMLTextAreaElement>) => {
    void handlePasteImages(e, 'followup')
  }, [])
  const onFollowUpPickFiles = useCallback((files: FileList) => {
    void uploadImagesToTarget(Array.from(files), 'followup')
  }, [])
  const onFollowUpRemoveAttachment = useCallback((id: string) => {
    setFollowUpAttachments(prev => prev.filter(item => item.id !== id))
  }, [])
  const onFollowUpSubmit = useCallback(() => {
    void handleSendFollowUp()
  }, [handleSendFollowUp])
  const onFollowUpSendAndExecute = useCallback(() => {
    void handleSendFollowUp(true)
  }, [handleSendFollowUp])
  const onFollowUpAbort = useCallback(() => {
    void handleAbort()
  }, [handleAbort])
  const onCloseGitReview = useCallback(() => {
    setGitReviewOpen(false)
  }, [])
  const onGitRequirementUpdated = useCallback((updated: RequirementRecord) => {
    setRequirements(prev => prev.map(item => (item.id === updated.id ? updated : item)))
  }, [])
  const handleSelectProject = useCallback((projectId: string) => {
    if (persistedViewState.requirementsProjectId !== projectId) {
      setRequirements([])
      setSelectedReqId(null)
      setCreatingReq(false)
    }
    setProjectSection('home')
    setSelectedProjectId(projectId)
  }, [])
  const onBackToProjects = useCallback(() => {
    setSelectedProjectId(null)
  }, [])
  const onBackToModuleHub = useCallback(() => {
    setProjectSection('home')
  }, [])
  const onCollapseReqList = useCallback(() => {
    setReqListCollapsed(true)
  }, [])
  const onExpandReqList = useCallback(() => {
    setReqListCollapsed(false)
  }, [])

  const devVersionOptions = useMemo(() => {
    const known = DEMO_REQUIREMENT_VERSIONS.map(v => v.label)
    const extras = requirements
      .map(req => req.versionId)
      .filter((v): v is string => v !== undefined && v.trim() !== '' && !known.includes(v))
    return [...known, ...new Set(extras)]
  }, [requirements])

  const devVersionGroups = useMemo(() => {
    const groups: {
      readonly key: string
      readonly label: string
      readonly items: RequirementRecord[]
    }[] = devVersionOptions.map(ver => ({
      key: ver,
      label: ver,
      items: requirements.filter(req => req.versionId === ver),
    }))
    const unassigned = requirements.filter(
      req => req.versionId === undefined || req.versionId.trim() === '',
    )
    if (unassigned.length > 0) {
      groups.push({
        key: '__unassigned__',
        label: '未归属版本',
        items: unassigned,
      })
    }
    return groups
  }, [devVersionOptions, requirements])

  const devSearchResults = useMemo(() => {
    const q = devSearchQuery.trim().toLowerCase()
    if (q === '') return requirements
    return requirements.filter((req) => {
      const haystacks = [
        req.title,
        req.versionId ?? '未归属版本',
        req.sourceLabel ?? '',
        devTaskKindLabel(req.kind),
        statusLabel(req.status),
        toolMap.get(req.tool)?.label ?? req.tool,
      ]
      return haystacks.some(text => text.toLowerCase().includes(q))
    })
  }, [requirements, devSearchQuery, toolMap])

  useEffect(() => {
    if (!devSearchModalOpen && editingDevTask === null && deletingDevTask === null) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setDevSearchModalOpen(false)
        setEditingDevTask(null)
        setDeletingDevTask(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('keydown', onKeyDown) }
  }, [devSearchModalOpen, editingDevTask, deletingDevTask])

  const openEditDevTaskModal = (req: RequirementRecord): void => {
    setEditingDevTask(req)
    setEditDevTitle(req.title)
    setEditDevVersionId(req.versionId ?? '')
    setEditDevKind(req.kind ?? 'feature')
  }

  const handleSelectSearchResult = (req: RequirementRecord): void => {
    const groupKey = req.versionId === undefined || req.versionId.trim() === ''
      ? '__unassigned__'
      : req.versionId
    setDevExpandedVersions(prev => (prev.includes(groupKey) ? prev : [groupKey, ...prev]))
    setCreatingReq(false)
    setSelectedReqId(req.id)
    setDevSearchModalOpen(false)
  }

  const toggleDevVersionExpanded = (key: string): void => {
    setDevExpandedVersions(prev => (
      prev.includes(key) ? prev.filter(item => item !== key) : [...prev, key]
    ))
  }

  const reqFormDocs = useMemo(
    () => DEMO_REQUIREMENT_VERSIONS.find(v => v.label === reqVersionId)?.documents ?? [],
    [reqVersionId],
  )

  const handleInjectLinkedDocContext = (): void => {
    const doc = reqFormDocs.find(item => item.id === reqLinkedDocId)
    if (doc === undefined) return
    const latestRev = doc.revisions.find(r => r.rev === doc.currentRev) ?? doc.revisions[doc.revisions.length - 1]
    const acLines = doc.acceptanceCriteria.map(ac => `- [${ac.id}] ${ac.text}`).join('\n')
    const contextBlock = [
      `请基于以下需求文档（${reqVersionId} / ${doc.title}）进行开发实现：`,
      '',
      latestRev?.markdown ?? '',
      ...(acLines === '' ? [] : ['', '## 验收标准', acLines]),
    ].join('\n').trim()
    setReqPrompt(prev => (prev.trim() === '' ? contextBlock : `${prev.trim()}\n\n${contextBlock}`))
    if (reqTitle.trim() === '') {
      setReqTitle(doc.title)
    }
  }

  return (
    <div className={css.page} data-inline-leading>
      {selectedProject === null ? (
        <>
          <header className={css.header}>
            <div className={css.headerLeft}>
              <div className={css.titleRow}>
                <h1 className={css.title}>项目</h1>
                <span className={css.titleDesc} title="配置本地项目工作区与默认 AI 工具（Antigravity / Codex / Claude / DSH）">
                  配置本地项目工作区与默认 AI 工具（Antigravity / Codex / Claude / DSH）
                </span>
              </div>
            </div>
            <button type="button" className={css.primaryBtn} onClick={openCreateProjectModal}>
              + 新建项目
            </button>
          </header>

          {error !== null && <div className={css.errorBanner}>{error}</div>}

          <div className={css.gridWrap}>
            {loading ? (
              <div className={css.emptyState}>正在加载项目与本机 AI 工具状态...</div>
            ) : projects.length === 0 ? (
              <div className={css.emptyState}>
                <div>还没有配置任何项目</div>
                <button type="button" className={css.primaryBtn} onClick={openCreateProjectModal}>
                  创建第一个项目
                </button>
              </div>
            ) : (
              <div className={css.grid}>
                {projects.map((project) => {
                  const defaultToolMeta = toolMap.get(project.defaultTool)
                  return (
                    <div
                      key={project.id}
                      className={css.card}
                      role="button"
                      tabIndex={0}
                      onClick={() => { handleSelectProject(project.id) }}
                      onKeyDown={(e) => { if (e.key === 'Enter') handleSelectProject(project.id) }}
                    >
                      <div className={css.cardTop}>
                        <div className={css.cardHeading}>
                          <h2 className={css.cardTitle}>{project.name}</h2>
                          <span className={css.cardPathInline} title={project.workspaceDir}>{project.workspaceDir}</span>
                        </div>
                        <div style={{ display: 'flex', gap: 6 }} onClick={(e) => { e.stopPropagation() }}>
                          <button type="button" className={css.secondaryBtn} onClick={() => { openEditProjectModal(project) }}>
                            编辑
                          </button>
                          <button type="button" className={css.dangerBtn} onClick={() => { void handleDeleteProject(project) }}>
                            删除
                          </button>
                        </div>
                      </div>
                      {project.description !== undefined && <div className={css.subtitle}>{project.description}</div>}
                      <div className={css.cardMeta}>
                        <span className={css.badge}>
                          <span className={`${css.statusDot} ${defaultToolMeta?.installed ? css.statusCompleted : css.statusAborted}`} />
                          {defaultToolMeta?.label ?? project.defaultTool}
                        </span>
                        {project.defaultModel !== undefined && <span className={css.badge}>{project.defaultModel}</span>}
                        <span className={css.badge}>默认级别: {defaultEffortForTool(project.defaultTool)}</span>
                        <span className={css.badge}>{project.useWorktree === false ? '当前分支直改' : 'Worktree 隔离'}</span>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </>
      ) : projectSection === 'home' ? (
        <ProjectModuleHub
          project={selectedProject}
          onBack={onBackToProjects}
          onOpenModule={setProjectSection}
          onEditProject={openEditProjectModal}
        />
      ) : projectSection === 'requirements' ? (
        <>
          <header className={css.header}>
            <div className={css.headerLeft}>
              <span className={`${css.iconTooltipWrap} ${css.iconTooltipWrapLeft}`} data-tooltip="返回管理模块">
                <button
                  type="button"
                  className={css.iconActionBtn}
                  aria-label="返回管理模块"
                  onClick={() => { setProjectSection('home') }}
                >
                  <BackArrowIcon />
                </button>
              </span>
              <ProjectHeaderTitle name={selectedProject.name} path={selectedProject.workspaceDir} />
            </div>
            <ProjectHeaderActions
              project={selectedProject}
              activeSection="requirements"
              onSelectModule={setProjectSection}
              onEditProject={openEditProjectModal}
            />
          </header>

          <RequirementsWorkspace />
        </>
      ) : projectSection === 'development' ? (
        <>
          <header className={css.header}>
            <div className={css.headerLeft}>
              <span className={`${css.iconTooltipWrap} ${css.iconTooltipWrapLeft}`} data-tooltip="返回管理模块">
                <button
                  type="button"
                  className={css.iconActionBtn}
                  aria-label="返回管理模块"
                  onClick={() => { setProjectSection('home') }}
                >
                  <BackArrowIcon />
                </button>
              </span>
              <ProjectHeaderTitle name={selectedProject.name} path={selectedProject.workspaceDir} />
            </div>
            <ProjectHeaderActions
              project={selectedProject}
              activeSection="development"
              onSelectModule={setProjectSection}
              onEditProject={openEditProjectModal}
            />
          </header>

          {error !== null && <div className={css.errorBanner}>{error}</div>}

          <div className={css.workspace} data-req-list-collapsed={reqListCollapsed}>
            {!reqListCollapsed && (
              <aside className={css.reqListPane}>
                <div className={css.reqListHeader}>
                  <strong className={css.reqListTitle}>开发列表 ({requirements.length})</strong>
                  <div className={css.reqListHeaderActions}>
                    <span className={css.iconTooltipWrap} data-tooltip="搜索开发任务">
                      <button
                        type="button"
                        className={css.reqListToggleBtn}
                        aria-label="搜索开发任务"
                        onClick={() => {
                          setDevSearchQuery('')
                          setDevSearchModalOpen(true)
                        }}
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <circle cx="11" cy="11" r="7" />
                          <path d="m20 20-3.5-3.5" />
                        </svg>
                      </button>
                    </span>
                    <span className={css.iconTooltipWrap} data-tooltip="新建开发">
                      <button
                        type="button"
                        className={css.reqListToggleBtn}
                        aria-label="新建开发"
                        onClick={() => { openNewRequirementForm() }}
                      >
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M12 5v14M5 12h14" />
                        </svg>
                      </button>
                    </span>
                    <ReqListToggleButton collapsed={false} onToggle={onCollapseReqList} />
                  </div>
                </div>
                <div className={css.reqList}>
                  {devVersionGroups.map((group) => {
                    const expanded = devExpandedVersions.includes(group.key)
                    return (
                      <div key={group.key} className={css.devVersionGroup}>
                        <div className={css.devVersionRow}>
                          <button
                            type="button"
                            className={css.devVersionToggle}
                            aria-expanded={expanded}
                            onClick={() => { toggleDevVersionExpanded(group.key) }}
                          >
                            <span className={css.devVersionChevron} data-expanded={expanded}>
                              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <path d="m9 6 6 6-6 6" />
                              </svg>
                            </span>
                            <span className={css.devVersionLabel}>{group.label}</span>
                            <span className={css.devVersionCount}>{group.items.length}</span>
                          </button>
                          <button
                            type="button"
                            className={css.devVersionAddBtn}
                            aria-label={`在 ${group.label} 下新建开发`}
                            title={`在 ${group.label} 下新建开发`}
                            onClick={() => { openNewRequirementForm(group.key) }}
                          >
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <path d="M12 5v14M5 12h14" />
                            </svg>
                          </button>
                        </div>

                        {expanded && (
                          <div className={css.devTaskChildren}>
                            {group.items.length === 0 ? (
                              <div className={css.devEmptyGroupHint}>暂无开发任务</div>
                            ) : group.items.map(req => (
                              <div
                                key={req.id}
                                role="button"
                                tabIndex={0}
                                className={css.reqItem}
                                data-selected={!creatingReq && selectedReqId === req.id}
                                onClick={() => { setCreatingReq(false); setSelectedReqId(req.id) }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault()
                                    setCreatingReq(false)
                                    setSelectedReqId(req.id)
                                  }
                                }}
                              >
                                <div className={css.reqItemRow1}>
                                  <span className={css.reqItemTitle} title={req.title}>{req.title}</span>
                                  <span className={css.reqItemActions}>
                                    <button
                                      type="button"
                                      className={css.reqItemActionBtn}
                                      aria-label={`修改开发任务 ${req.title}`}
                                      title="修改"
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        openEditDevTaskModal(req)
                                      }}
                                    >
                                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                        <path d="M12 20h9" />
                                        <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
                                      </svg>
                                    </button>
                                    <button
                                      type="button"
                                      className={`${css.reqItemActionBtn} ${css.reqItemActionBtnDanger}`}
                                      aria-label={`删除开发任务 ${req.title}`}
                                      title="删除"
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        setDeletingDevTask(req)
                                      }}
                                    >
                                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                        <path d="M3 6h18M8 6V4h8v2m-1 0v14H9V6" />
                                      </svg>
                                    </button>
                                  </span>
                                </div>
                                <div className={css.reqItemRow2}>
                                  <div className={css.reqItemBadges}>
                                    <span className={`${css.kindTag} ${devTaskKindClass(req.kind)}`}>
                                      {devTaskKindLabel(req.kind)}
                                    </span>
                                    <span className={css.badge}>
                                      <span className={`${css.statusDot} ${statusDotClass(req.status)}`} />
                                      {statusLabel(req.status)}
                                    </span>
                                    <span className={css.badge}>{toolMap.get(req.tool)?.label ?? req.tool}</span>
                                  </div>
                                  <span className={css.reqItemDate}>{formatMonthDay(req.createdAt)}</span>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </aside>
            )}

            <section className={css.reqDetailPane}>
              {creatingReq || selectedRequirement === null ? (
                <div className={css.reqDetailScroll}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      {reqListCollapsed && (
                        <ReqListToggleButton collapsed onToggle={onExpandReqList} />
                      )}
                      <h2 style={{ margin: 0, fontSize: 16 }}>新建开发</h2>
                    </div>
                    {requirements.length > 0 && (
                      <button type="button" className={css.secondaryBtn} onClick={() => { setCreatingReq(false) }}>
                        取消
                      </button>
                    )}
                  </div>

                  <div className={css.field}>
                    <label className={css.label} htmlFor="xwork-req-title">开发标题（可选，留空自动截取提示词）</label>
                    <input
                      id="xwork-req-title"
                      className={css.input}
                      placeholder="例如：为登录模块补充单测并更新 README"
                      value={reqTitle}
                      onChange={(e) => { setReqTitle(e.target.value) }}
                    />
                  </div>

                  <div className={css.reqFormMetaGrid}>
                    <div className={css.field}>
                      <label className={css.label} htmlFor="xwork-req-version">归属版本</label>
                      <select
                        id="xwork-req-version"
                        className={css.select}
                        value={reqVersionId}
                        onChange={(e) => {
                          setReqVersionId(e.target.value)
                          setReqLinkedDocId('')
                        }}
                      >
                        <option value="">不指定版本</option>
                        {devVersionOptions.map(ver => (
                          <option key={ver} value={ver}>{ver}</option>
                        ))}
                      </select>
                    </div>

                    <div className={css.field}>
                      <label className={css.label} htmlFor="xwork-req-kind">任务类型</label>
                      <select
                        id="xwork-req-kind"
                        className={css.select}
                        value={reqKind}
                        onChange={(e) => { setReqKind(e.target.value as DevTaskKind) }}
                      >
                        <option value="feature">功能（feature）</option>
                        <option value="fix">修复（fix）</option>
                        <option value="test">测试（test）</option>
                      </select>
                    </div>

                    <div className={css.field}>
                      <label className={css.label} htmlFor="xwork-req-worktree">Git Worktree 隔离</label>
                      <select
                        id="xwork-req-worktree"
                        className={css.select}
                        value={reqUseWorktreeMode}
                        onChange={(e) => { setReqUseWorktreeMode(e.target.value as 'default' | 'worktree' | 'direct') }}
                      >
                        <option value="default">
                          跟随项目默认（{selectedProject.useWorktree === false ? '当前分支直改' : 'Worktree 隔离'}）
                        </option>
                        <option value="worktree">启用 Git Worktree 隔离</option>
                        <option value="direct">不隔离（当前分支直改）</option>
                      </select>
                    </div>
                  </div>

                  {reqFormDocs.length > 0 && (
                    <div className={css.field}>
                      <label className={css.label} htmlFor="xwork-req-source-doc">关联需求文档（可选）</label>
                      <div className={css.inputRow}>
                        <select
                          id="xwork-req-source-doc"
                          className={css.select}
                          value={reqLinkedDocId}
                          onChange={(e) => { setReqLinkedDocId(e.target.value) }}
                        >
                          <option value="">不关联需求文档</option>
                          {reqFormDocs.map(doc => (
                            <option key={doc.id} value={doc.id}>{doc.title}</option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className={css.secondaryBtn}
                          disabled={reqLinkedDocId === ''}
                          onClick={handleInjectLinkedDocContext}
                        >
                          注入需求与 AC
                        </button>
                      </div>
                    </div>
                  )}

                  {activeToolInfo !== undefined && !activeToolInfo.installed && (
                    <div className={css.errorBanner} style={{ margin: 0 }}>
                      提示：{activeToolInfo.label} 当前未检测到本地 CLI（{activeToolInfo.detail ?? '请先安装并认证'}）。
                    </div>
                  )}

                  <AntigravityComposer
                    value={reqPrompt}
                    onChange={setReqPrompt}
                    placeholder="描述你的开发内容...（Enter 发送，⌘+Enter 发送并执行，Shift+Enter 换行；支持 ⌘V 粘贴截图）"
                    disabled={submitting}
                    uploading={uploadingImage}
                    attachments={reqAttachments}
                    onPaste={onReqPaste}
                    onPickFiles={onReqPickFiles}
                    onRemoveAttachment={onReqRemoveAttachment}
                    tools={tools}
                    tool={reqTool}
                    showToolSelector
                    onToolChange={onReqToolChange}
                    model={reqModel}
                    modelOptions={reqModelOptions}
                    onModelChange={onReqModelChange}
                    effort={reqEffort}
                    effortOptions={reqEffortOptions}
                    onEffortChange={onReqEffortChange}
                    onSubmit={onReqSubmit}
                    onSendAndExecute={onReqSendAndExecute}
                  />
                </div>
              ) : (
                <>
                  <div className={css.reqDetailHeader}>
                    {reqListCollapsed && (
                      <ReqListToggleButton collapsed onToggle={onExpandReqList} />
                    )}
                    <div className={css.reqDetailHeaderMain}>
                      <h2 className={css.reqDetailTitle} title={selectedRequirement.title}>{selectedRequirement.title}</h2>
                      <div className={css.reqDetailMeta}>
                        {selectedRequirement.versionId !== undefined && (
                          <span className={css.versionTag}>{selectedRequirement.versionId}</span>
                        )}
                        <span className={`${css.kindTag} ${devTaskKindClass(selectedRequirement.kind)}`}>
                          {devTaskKindLabel(selectedRequirement.kind)}
                        </span>
                        {selectedRequirement.sourceLabel !== undefined && (
                          <span className={css.badge} title={selectedRequirement.sourceLabel}>
                            {selectedRequirement.sourceLabel}
                          </span>
                        )}
                        <span className={css.badge}>
                          <span className={`${css.statusDot} ${statusDotClass(selectedRequirement.status)}`} />
                          {statusLabel(selectedRequirement.status)}
                        </span>
                        <span className={css.badge}>{toolMap.get(selectedRequirement.tool)?.label ?? selectedRequirement.tool}</span>
                        {selectedRequirement.model !== undefined && <span className={css.badge}>{selectedRequirement.model}</span>}
                        {selectedRequirement.effort !== undefined && <span className={css.badge}>级别: {selectedRequirement.effort}</span>}
                        {selectedRequirement.git !== undefined && selectedRequirement.git.mode !== 'none' && (() => {
                          const gitInfo = selectedRequirement.git
                          const isDirect = gitInfo.mode === 'direct'
                          return (
                            <span
                              className={`${css.badge} ${gitInfo.status === 'merged' ? css.gitMergedBadge : ''}`}
                              title={gitInfo.effectiveCwd}
                            >
                              {gitInfo.status === 'merged'
                                ? (isDirect ? '✓ 已提交' : '✓ 已合并')
                                : gitInfo.status === 'partial'
                                  ? (isDirect ? '⎇ 部分已提交' : '⎇ 部分已合并')
                                  : isDirect
                                    ? `⎇ ${gitInfo.repos[0]?.branchName ?? '当前分支'}（当前分支）`
                                    : gitInfo.mode === 'multi-worktree'
                                      ? `⎇ 多仓库隔离 (${gitInfo.repos.length})`
                                      : `⎇ ${gitInfo.repos[0]?.branchName ?? '独立分支'}`}
                            </span>
                          )
                        })()}
                        {selectedRequirement.git?.mode === 'none' && (
                          <span className={css.badge} title={selectedRequirement.git.reason ?? '非 Git 仓库'}>
                            非 Git 目录
                          </span>
                        )}
                      </div>
                    </div>
                    <div className={css.reqDetailActions}>
                      {selectedRequirement.git !== undefined && selectedRequirement.git.mode !== 'none' && (() => {
                        const isMerged = selectedRequirement.git.status === 'merged'
                        const isRunning = selectedRequirement.status === 'running'
                        const isDirect = selectedRequirement.git.mode === 'direct'
                        const gitTooltip = isDirect
                          ? (isMerged
                            ? '查看提交记录'
                            : isRunning
                              ? '查看变更 / 提交（执行中暂不可用）'
                              : '查看变更 / 提交到当前分支')
                          : (isMerged
                            ? '查看合并记录'
                            : isRunning
                              ? '查看 Git 变更 / 合并（执行中暂不可用）'
                              : '查看 Git 变更 / 合并')
                        return (
                          <span className={css.iconTooltipWrap} data-tooltip={gitTooltip}>
                            <button
                              type="button"
                              className={isMerged ? css.iconActionBtn : `${css.iconActionBtn} ${css.iconActionBtnPrimary}`}
                              disabled={isRunning}
                              aria-label={gitTooltip}
                              onClick={() => { setGitReviewOpen(true) }}
                            >
                              {isMerged ? (
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                  <circle cx="18" cy="18" r="3" />
                                  <circle cx="6" cy="6" r="3" />
                                  <path d="M6 21V9a9 9 0 0 0 9 9" />
                                </svg>
                              ) : (
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                  <circle cx="18" cy="18" r="3" />
                                  <circle cx="6" cy="6" r="3" />
                                  <path d="M13 6h3a2 2 0 0 1 2 2v7" />
                                  <line x1="6" y1="9" x2="6" y2="21" />
                                </svg>
                              )}
                            </button>
                          </span>
                        )
                      })()}
                      {selectedRequirement.tool === 'dsh-agent' && selectedRequirement.dshSessionId !== undefined && (
                        <span className={css.iconTooltipWrap} data-tooltip="在对话视图中打开">
                          <button
                            type="button"
                            className={`${css.iconActionBtn} ${css.iconActionBtnPrimary}`}
                            aria-label="在对话视图中打开"
                            onClick={() => { openDshSession(selectedRequirement.dshSessionId ?? '') }}
                          >
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <path d="M15 3h6v6" />
                              <path d="M10 14 21 3" />
                              <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                            </svg>
                          </button>
                        </span>
                      )}
                      {selectedRequirement.status === 'running' && (
                        <span className={css.iconTooltipWrap} data-tooltip="停止执行">
                          <button
                            type="button"
                            className={`${css.iconActionBtn} ${css.iconActionBtnDanger}`}
                            aria-label="停止执行"
                            onClick={() => { void handleAbort() }}
                          >
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <circle cx="12" cy="12" r="9" />
                              <rect x="9" y="9" width="6" height="6" rx="1" fill="currentColor" stroke="none" />
                            </svg>
                          </button>
                        </span>
                      )}
                      <span className={css.iconTooltipWrap} data-tooltip="删除开发">
                        <button
                          type="button"
                          className={`${css.iconActionBtn} ${css.iconActionBtnDelete}`}
                          aria-label="删除开发"
                          onClick={() => { void handleDeleteRequirement(selectedRequirement) }}
                        >
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="M3 6h18" />
                            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
                            <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                            <line x1="10" y1="11" x2="10" y2="17" />
                            <line x1="14" y1="11" x2="14" y2="17" />
                          </svg>
                        </button>
                      </span>
                    </div>
                  </div>

                  {selectedRequirement.status === 'idle'
                    && selectedRequirement.turns.length === 0
                    && (selectedRequirement.pendingMessages?.length ?? 0) > 0 && (
                    <div className={`${css.reqBanner} ${css.manualStartBanner}`}>
                      <span>
                        当前任务处于「待启动」状态（{selectedRequirement.kind === 'fix' ? 'fix 任务需人工确认后启动' : '待执行队列就绪'}）。
                      </span>
                      <button
                        type="button"
                        className={css.primaryBtn}
                        disabled={submitting}
                        onClick={() => { void handleExecutePending() }}
                      >
                        开始执行
                      </button>
                    </div>
                  )}

                  {selectedRequirement.git?.status === 'merged' && (
                    <div className={`${css.reqBanner} ${css.mergedGuideBanner}`}>
                      <span>
                        {selectedRequirement.kind === 'fix'
                          ? '修复代码已合并：关联缺陷将进入「待验证」并等待回归用例通过后关闭。'
                          : selectedRequirement.kind === 'test'
                            ? '自动化测试代码已合入：下一步可在测试管理中运行验证。'
                            : '功能代码已合并到主分支：下一步可在测试管理中执行关联用例验证。'}
                      </span>
                    </div>
                  )}

                  <div ref={reqDetailScrollRef} className={css.reqDetailScroll}>

                    {selectedRequirement.turns.length === 0 && (selectedRequirement.pendingMessages?.length ?? 0) === 0 ? (
                      <div className={css.emptyState}>在下方输入内容，发送后可修改或删除，全部完成后点击「立即执行」</div>
                    ) : (
                      <div className={css.chatThread}>
                        {selectedRequirement.turns.map(turn => (
                          <div key={turn.id} className={css.chatTurnGroup}>
                            {/* User message: right-aligned with accent border */}
                            <div className={css.chatRowUser}>
                              <div className={css.chatBubbleUser}>
                                <div className={css.chatUserText}>{turn.prompt}</div>
                              </div>
                            </div>

                            {/* AI reply: left-aligned with Markdown rendering */}
                            <div className={css.chatRowAi}>
                              <div className={css.chatBubbleAi}>
                                <div className={css.chatAiHeader}>
                                  <strong className={css.chatAiName}>
                                    {toolMap.get(selectedRequirement.tool)?.label ?? selectedRequirement.tool}
                                  </strong>
                                  <span className={css.badge}>
                                    <span className={`${css.statusDot} ${statusDotClass(turn.status)}`} />
                                    {statusLabel(turn.status)}
                                  </span>
                                </div>
                                {turn.steps !== undefined && turn.steps.length > 0 && (
                                  <ThinkingStepsBox steps={turn.steps} running={turn.status === 'running'} />
                                )}
                                <div className={css.chatAiBody}>
                                  {turn.output.trim() !== '' ? (
                                    <MarkdownContent text={turn.output} />
                                  ) : (
                                    <div className={css.chatAiPlaceholder}>
                                      {turn.status === 'running' ? 'AI 正在思考与执行工具，回复将在此流式显示...' : '（无文本输出）'}
                                    </div>
                                  )}
                                </div>
                                {turn.error !== undefined && <div className={css.turnError}>{turn.error}</div>}
                              </div>
                            </div>
                          </div>
                        ))}

                        {(selectedRequirement.pendingMessages ?? []).map((msg) => {
                          const isEditing = editingMessageId === msg.id
                          const isBusy = mutatingMessageId === msg.id || submitting || selectedRequirement.status === 'running'
                          return (
                            <div key={msg.id} className={css.chatRowUser}>
                              <div className={`${css.chatPendingWrap} ${isEditing ? css.chatPendingWrapEditing : ''}`}>
                                <div className={`${css.chatBubbleUserPending} ${isEditing ? css.chatBubbleUserEditing : ''}`}>
                                  {isEditing ? (
                                    <>
                                      <textarea
                                        className={css.chatPendingTextarea}
                                        value={editingMessageContent}
                                        disabled={mutatingMessageId === msg.id}
                                        autoFocus
                                        onChange={(e) => { setEditingMessageContent(e.target.value) }}
                                        onKeyDown={(e) => {
                                          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && editingMessageContent.trim() !== '') {
                                            e.preventDefault()
                                            void handleSaveEditMessage(msg.id)
                                          } else if (e.key === 'Escape') {
                                            e.preventDefault()
                                            handleCancelEditMessage()
                                          }
                                        }}
                                      />
                                      <div className={css.chatPendingEditActions}>
                                        <button
                                          type="button"
                                          className={css.secondaryBtn}
                                          disabled={mutatingMessageId === msg.id}
                                          onClick={handleCancelEditMessage}
                                        >
                                          取消
                                        </button>
                                        <button
                                          type="button"
                                          className={css.primaryBtn}
                                          disabled={mutatingMessageId === msg.id || editingMessageContent.trim() === ''}
                                          onClick={() => { void handleSaveEditMessage(msg.id) }}
                                        >
                                          保存
                                        </button>
                                      </div>
                                    </>
                                  ) : (
                                    <div className={css.chatUserText}>{msg.content}</div>
                                  )}
                                </div>
                                {!isEditing && (
                                  <div className={css.chatPendingActions}>
                                    <button
                                      type="button"
                                      className={css.chatPendingActionBtn}
                                      disabled={isBusy}
                                      onClick={() => { handleStartEditMessage(msg) }}
                                    >
                                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                        <path d="M12 20h9" />
                                        <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
                                      </svg>
                                      修改
                                    </button>
                                    <button
                                      type="button"
                                      className={`${css.chatPendingActionBtn} ${css.chatPendingActionBtnDanger}`}
                                      disabled={isBusy}
                                      onClick={() => { void handleDeletePendingMessage(msg.id) }}
                                    >
                                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                        <path d="M3 6h18" />
                                        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
                                        <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                                      </svg>
                                      删除
                                    </button>
                                  </div>
                                )}
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>

                  <div style={{ padding: '10px 20px 14px', borderTop: '1px solid var(--dsw-alias-border-l3, rgba(127, 127, 127, 0.16))' }}>
                    {selectedRequirement.git?.status === 'merged' && (
                      <div className={css.gitMergedNoticeBar}>
                        {selectedRequirement.git.mode === 'direct'
                          ? '该开发已在当前分支提交；可继续发送内容修改该开发，立即执行时会继续在当前分支修改。'
                          : '该开发已合并至主分支；可继续发送内容修改该开发，立即执行时会自动从主分支创建新的独立工作区。'}
                      </div>
                    )}
                    {(selectedRequirement.pendingMessages?.length ?? 0) > 0 && (
                      <div className={css.pendingExecuteBar}>
                        <span className={css.pendingExecuteHint}>
                          {selectedRequirement.status === 'running'
                            ? `AI 执行中，已排队 ${selectedRequirement.pendingMessages?.length ?? 0} 条待执行内容，当前执行完成后可立即执行`
                            : `已发送 ${selectedRequirement.pendingMessages?.length ?? 0} 条待执行内容，可继续发送、修改或删除`}
                        </span>
                        {selectedRequirement.status !== 'running' && (
                          <button
                            type="button"
                            className={css.pendingExecuteBtn}
                            disabled={
                              submitting
                              || editingMessageId !== null
                              || mutatingMessageId !== null
                            }
                            onClick={() => { void handleExecutePending() }}
                          >
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                              <polygon points="6 4 20 12 6 20 6 4" />
                            </svg>
                            立即执行
                          </button>
                        )}
                      </div>
                    )}
                    <AntigravityComposer
                      value={followUpPrompt}
                      onChange={setFollowUpPrompt}
                      placeholder={selectedRequirement.status === 'running'
                        ? 'AI 执行中，可继续输入并发送到待执行队列...（Enter 发送，Shift+Enter 换行；支持 ⌘V 粘贴截图）'
                        : '输入内容...（Enter 发送，⌘+Enter 发送并执行，Shift+Enter 换行；支持 ⌘V 粘贴截图）'}
                      disabled={submitting}
                      running={selectedRequirement.status === 'running'}
                      uploading={uploadingImage}
                      attachments={followUpAttachments}
                      onPaste={onFollowUpPaste}
                      onPickFiles={onFollowUpPickFiles}
                      onRemoveAttachment={onFollowUpRemoveAttachment}
                      tools={tools}
                      tool={selectedRequirement.tool}
                      model={selectedRequirement.model ?? firstModelForTool(selectedRequirement.tool)}
                      modelOptions={toolMap.get(selectedRequirement.tool)?.defaultModels ?? []}
                      effort={selectedRequirement.effort ?? 'medium'}
                      onSubmit={onFollowUpSubmit}
                      onSendAndExecute={onFollowUpSendAndExecute}
                      onAbort={onFollowUpAbort}
                    />
                  </div>
                </>
              )}
            </section>
          </div>
        </>
      ) : projectSection === 'testing' ? (
        <>
          <header className={css.header}>
            <div className={css.headerLeft}>
              <span className={`${css.iconTooltipWrap} ${css.iconTooltipWrapLeft}`} data-tooltip="返回管理模块">
                <button
                  type="button"
                  className={css.iconActionBtn}
                  aria-label="返回管理模块"
                  onClick={onBackToModuleHub}
                >
                  <BackArrowIcon />
                </button>
              </span>
              <ProjectHeaderTitle name={selectedProject.name} path={selectedProject.workspaceDir} />
            </div>
            <ProjectHeaderActions
              project={selectedProject}
              activeSection="testing"
              onSelectModule={setProjectSection}
              onEditProject={openEditProjectModal}
            />
          </header>

          <TestingWorkspace />
        </>
      ) : (
        <>
          <header className={css.header}>
            <div className={css.headerLeft}>
              <span className={`${css.iconTooltipWrap} ${css.iconTooltipWrapLeft}`} data-tooltip="返回管理模块">
                <button
                  type="button"
                  className={css.iconActionBtn}
                  aria-label="返回管理模块"
                  onClick={onBackToModuleHub}
                >
                  <BackArrowIcon />
                </button>
              </span>
              <ProjectHeaderTitle name={selectedProject.name} path={selectedProject.workspaceDir} />
            </div>
            <ProjectHeaderActions
              project={selectedProject}
              activeSection="quality"
              onSelectModule={setProjectSection}
              onEditProject={openEditProjectModal}
            />
          </header>

          <QualityWorkspace />
        </>
      )}

      {editingDevTask !== null && (
        <div className={css.modalBackdrop} onClick={() => { setEditingDevTask(null) }}>
          <div
            className={css.modal}
            role="dialog"
            aria-modal="true"
            aria-labelledby="xwork-edit-dev-title"
            onClick={(e) => { e.stopPropagation() }}
          >
            <h2 id="xwork-edit-dev-title" style={{ margin: 0, fontSize: 16 }}>修改开发任务</h2>

            <div className={css.field}>
              <label className={css.label} htmlFor="xwork-edit-dev-name">任务标题</label>
              <input
                id="xwork-edit-dev-name"
                className={css.input}
                value={editDevTitle}
                onChange={(e) => { setEditDevTitle(e.target.value) }}
                autoFocus
              />
            </div>

            <div className={css.formGrid} style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
              <div className={css.field}>
                <label className={css.label} htmlFor="xwork-edit-dev-version">归属版本</label>
                <select
                  id="xwork-edit-dev-version"
                  className={css.select}
                  value={editDevVersionId}
                  onChange={(e) => { setEditDevVersionId(e.target.value) }}
                >
                  <option value="">未归属版本</option>
                  {devVersionOptions.map(ver => (
                    <option key={ver} value={ver}>{ver}</option>
                  ))}
                </select>
              </div>

              <div className={css.field}>
                <label className={css.label} htmlFor="xwork-edit-dev-kind">任务类型</label>
                <select
                  id="xwork-edit-dev-kind"
                  className={css.select}
                  value={editDevKind}
                  onChange={(e) => { setEditDevKind(e.target.value as DevTaskKind) }}
                >
                  <option value="feature">功能（feature）</option>
                  <option value="fix">修复（fix）</option>
                  <option value="test">测试（test）</option>
                </select>
              </div>
            </div>

            <div className={css.fieldHint}>原型交互演示：点击保存仅关闭弹窗，暂不修改后端数据。</div>

            <div className={css.modalFooter}>
              <button type="button" className={css.secondaryBtn} onClick={() => { setEditingDevTask(null) }}>
                取消
              </button>
              <button
                type="button"
                className={css.primaryBtn}
                disabled={editDevTitle.trim() === ''}
                onClick={() => { setEditingDevTask(null) }}
              >
                保存
              </button>
            </div>
          </div>
        </div>
      )}

      {deletingDevTask !== null && (
        <div className={css.modalBackdrop} onClick={() => { setDeletingDevTask(null) }}>
          <div
            className={css.modal}
            role="dialog"
            aria-modal="true"
            aria-labelledby="xwork-delete-dev-title"
            onClick={(e) => { e.stopPropagation() }}
          >
            <h2 id="xwork-delete-dev-title" style={{ margin: 0, fontSize: 16 }}>删除开发任务</h2>
            <div style={{ fontSize: 13, lineHeight: 1.5 }}>
              确认删除开发任务「<strong>{deletingDevTask.title}</strong>」吗？
            </div>
            <div className={css.fieldHint}>原型交互演示：点击确认仅关闭弹窗，不会真实删除任务。</div>
            <div className={css.modalFooter}>
              <button type="button" className={css.secondaryBtn} onClick={() => { setDeletingDevTask(null) }}>
                取消
              </button>
              <button
                type="button"
                className={css.dangerBtn}
                onClick={() => { setDeletingDevTask(null) }}
              >
                确认删除
              </button>
            </div>
          </div>
        </div>
      )}

      {devSearchModalOpen && (
        <div className={css.modalBackdrop} onClick={() => { setDevSearchModalOpen(false) }}>
          <div
            className={css.modal}
            role="dialog"
            aria-modal="true"
            aria-labelledby="xwork-dev-search-title"
            onClick={(e) => { e.stopPropagation() }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <h2 id="xwork-dev-search-title" style={{ margin: 0, fontSize: 16 }}>搜索开发任务</h2>
              <button
                type="button"
                className={css.reqListToggleBtn}
                aria-label="关闭搜索弹窗"
                onClick={() => { setDevSearchModalOpen(false) }}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>

            <input
              className={css.input}
              placeholder="输入关键词搜索标题、版本、类型、状态或来源…"
              value={devSearchQuery}
              onChange={(e) => { setDevSearchQuery(e.target.value) }}
              autoFocus
            />

            <div className={css.devSearchResults}>
              {devSearchResults.length === 0 ? (
                <div className={css.emptyState} style={{ padding: '24px 12px', fontSize: 12.5 }}>
                  未找到匹配的开发任务
                </div>
              ) : devSearchResults.map(req => (
                <button
                  key={req.id}
                  type="button"
                  className={css.devSearchItem}
                  onClick={() => { handleSelectSearchResult(req) }}
                >
                  <div className={css.reqItemTitle}>{req.title}</div>
                  {req.sourceLabel !== undefined && (
                    <div className={css.reqSourceLine}>{req.sourceLabel}</div>
                  )}
                  <div className={css.cardMeta}>
                    <span className={css.versionTag}>{req.versionId ?? '未归属版本'}</span>
                    <span className={`${css.kindTag} ${devTaskKindClass(req.kind)}`}>
                      {devTaskKindLabel(req.kind)}
                    </span>
                    <span className={css.badge}>
                      <span className={`${css.statusDot} ${statusDotClass(req.status)}`} />
                      {statusLabel(req.status)}
                    </span>
                    <span className={css.badge}>{toolMap.get(req.tool)?.label ?? req.tool}</span>
                    <span className={css.reqItemDate}>{formatMonthDay(req.createdAt)}</span>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {gitReviewOpen && selectedRequirement !== null && (
        <GitReviewModal
          requirement={selectedRequirement}
          onClose={onCloseGitReview}
          onRequirementUpdated={onGitRequirementUpdated}
        />
      )}

      {projectModalOpen && (
        <div className={css.modalBackdrop} onClick={() => { setProjectModalOpen(false) }}>
          <div className={css.modal} onClick={(e) => { e.stopPropagation() }}>
            <h2 style={{ margin: 0, fontSize: 16 }}>{editingProject === null ? '新建项目' : '编辑项目'}</h2>

            <div className={css.field}>
              <label className={css.label} htmlFor="xwork-proj-dir">本地工作区目录</label>
              <div className={css.inputRow}>
                <input
                  id="xwork-proj-dir"
                  className={css.input}
                  placeholder="/Users/you/work/my-repo"
                  value={projDir}
                  onChange={(e) => { setProjDir(e.target.value) }}
                />
                <button type="button" className={css.secondaryBtn} onClick={() => { void handlePickDir() }}>
                  选择目录
                </button>
              </div>
            </div>

            <div className={css.field}>
              <label className={css.checkboxRow} htmlFor="xwork-proj-worktree">
                <input
                  id="xwork-proj-worktree"
                  type="checkbox"
                  checked={projUseWorktree}
                  onChange={(e) => { setProjUseWorktree(e.target.checked) }}
                />
                <span className={css.checkboxText}>
                  <span className={css.checkboxTitle}>默认启用 Git Worktree 隔离</span>
                  <span className={css.fieldHint}>
                    作为新建开发时的默认选项（新建开发时可单独覆写）。开启：在独立 Worktree 和分支中修改，审核后合并到当前分支；关闭：直接在工作区当前分支修改。
                  </span>
                </span>
              </label>
            </div>

            <div className={css.field}>
              <label className={css.label} htmlFor="xwork-proj-name">项目名称</label>
              <input
                id="xwork-proj-name"
                className={css.input}
                placeholder="例如：my-service"
                value={projName}
                onChange={(e) => { setProjName(e.target.value) }}
              />
            </div>

            <div className={css.field}>
              <label className={css.label} htmlFor="xwork-proj-desc">项目简介（可选）</label>
              <input
                id="xwork-proj-desc"
                className={css.input}
                placeholder="简要说明仓库用途"
                value={projDesc}
                onChange={(e) => { setProjDesc(e.target.value) }}
              />
            </div>

            <div className={css.formGrid} style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
              <div className={css.field}>
                <label className={css.label} htmlFor="xwork-proj-tool">默认 AI 工具</label>
                <select
                  id="xwork-proj-tool"
                  className={css.select}
                  value={projTool}
                  onChange={(e) => {
                    const nextTool = e.target.value as AiToolId
                    setProjTool(nextTool)
                    setProjModel(firstModelForTool(nextTool))
                  }}
                >
                  {tools.map(t => (
                    <option key={t.id} value={t.id}>
                      {t.label} {t.installed ? '✓' : '(未检测到)'}
                    </option>
                  ))}
                </select>
              </div>
              <div className={css.field}>
                <label className={css.label} htmlFor="xwork-proj-model">默认模型</label>
                <select
                  id="xwork-proj-model"
                  className={css.select}
                  value={projModel}
                  onChange={(e) => { setProjModel(e.target.value) }}
                >
                  {projModelOptions.length === 0 ? (
                    <option value="">默认模型</option>
                  ) : (
                    projModelOptions.map(m => <option key={m} value={m}>{m}</option>)
                  )}
                </select>
              </div>
            </div>

            <div className={css.modalFooter}>
              <button type="button" className={css.secondaryBtn} onClick={() => { setProjectModalOpen(false) }}>
                取消
              </button>
              <button
                type="button"
                className={css.primaryBtn}
                disabled={projName.trim() === '' || projDir.trim() === ''}
                onClick={() => { void handleSaveProject() }}
              >
                保存
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
