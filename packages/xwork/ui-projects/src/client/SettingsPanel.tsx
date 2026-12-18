import { useCallback, useEffect, useState } from 'react'
import type { InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  detectTools,
  fetchTools,
  updateToolEffort,
  updateToolModels,
  type AiToolDescriptor,
  type AiToolId,
  type EffortLevel,
} from './api.ts'
import css from './Projects.module.css'

export const XWORK_SETTINGS_PANEL_ID = 'xwork-settings'

export interface SettingsPanelInjected {
  openNativeDshSettings: () => void
}

export type SettingsPanelProps = PropsRuntime<'main'> & InjectFace<SettingsPanelInjected>

type SettingsMenuKey = 'ai-tools' | 'system'

const EFFORT_LABELS: Record<EffortLevel, string> = {
  low: 'Low (快速)',
  medium: 'Medium (均衡)',
  high: 'High (深度)',
  xhigh: 'XHigh (极致)',
  max: 'Max (最高)',
}

function effortLabel(level: EffortLevel): string {
  return EFFORT_LABELS[level]
}

function formatCheckedAt(iso: string | undefined): string | null {
  if (iso === undefined) return null
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

/** Left-menu + right-content Settings page with AI tool catalog & auto-detection. */
export function SettingsPanel({ openNativeDshSettings }: SettingsPanelProps) {
  const [activeMenu, setActiveMenu] = useState<SettingsMenuKey>('ai-tools')
  const [tools, setTools] = useState<AiToolDescriptor[]>([])
  const [loading, setLoading] = useState(true)
  const [detecting, setDetecting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [modelDrafts, setModelDrafts] = useState<Partial<Record<AiToolId, string>>>({})
  const [savingToolId, setSavingToolId] = useState<AiToolId | null>(null)

  const loadTools = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const list = await fetchTools()
      setTools(list)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadTools()
  }, [loadTools])

  const handleAutoDetect = async (): Promise<void> => {
    setDetecting(true)
    setError(null)
    try {
      const list = await detectTools()
      setTools(list)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setDetecting(false)
    }
  }

  const handleCopyCommand = async (toolId: string, command: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(command)
      setCopiedId(toolId)
      setTimeout(() => {
        setCopiedId(prev => (prev === toolId ? null : prev))
      }, 2000)
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  }

  const handleAddModel = async (tool: AiToolDescriptor): Promise<void> => {
    const draft = (modelDrafts[tool.id] ?? '').trim()
    if (draft === '') return
    const nextModels = [...new Set([...tool.defaultModels, draft])]
    setSavingToolId(tool.id)
    setError(null)
    try {
      const updated = await updateToolModels(tool.id, nextModels)
      setTools(updated)
      setModelDrafts(prev => ({ ...prev, [tool.id]: '' }))
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSavingToolId(null)
    }
  }

  const handleRemoveModel = async (tool: AiToolDescriptor, modelToRemove: string): Promise<void> => {
    const nextModels = tool.defaultModels.filter(m => m !== modelToRemove)
    setSavingToolId(tool.id)
    setError(null)
    try {
      const updated = await updateToolModels(tool.id, nextModels)
      setTools(updated)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSavingToolId(null)
    }
  }

  const handleMoveModel = async (tool: AiToolDescriptor, index: number, direction: -1 | 1): Promise<void> => {
    const targetIndex = index + direction
    if (targetIndex < 0 || targetIndex >= tool.defaultModels.length) return
    const nextModels = [...tool.defaultModels]
    const [moved] = nextModels.splice(index, 1)
    if (moved === undefined) return
    nextModels.splice(targetIndex, 0, moved)
    setSavingToolId(tool.id)
    setError(null)
    try {
      const updated = await updateToolModels(tool.id, nextModels)
      setTools(updated)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSavingToolId(null)
    }
  }

  const handleResetModels = async (toolId: AiToolId): Promise<void> => {
    setSavingToolId(toolId)
    setError(null)
    try {
      const updated = await updateToolModels(toolId, [])
      setTools(updated)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSavingToolId(null)
    }
  }

  const handleChangeDefaultEffort = async (toolId: AiToolId, effort: EffortLevel): Promise<void> => {
    setSavingToolId(toolId)
    setError(null)
    try {
      const updated = await updateToolEffort(toolId, effort)
      setTools(updated)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSavingToolId(null)
    }
  }

  const handleResetDefaultEffort = async (toolId: AiToolId): Promise<void> => {
    setSavingToolId(toolId)
    setError(null)
    try {
      const updated = await updateToolEffort(toolId, '')
      setTools(updated)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSavingToolId(null)
    }
  }

  const availableCount = tools.filter(item => item.installed).length
  const lastChecked = formatCheckedAt(tools[0]?.checkedAt)

  return (
    <div className={css.page} data-inline-leading>
      <header className={css.header}>
        <div className={css.headerLeft}>
          <div className={css.titleRow}>
            <h1 className={css.title}>设置</h1>
            <span className={css.titleDesc}>管理本机可用 AI 工具与工作台偏好</span>
          </div>
        </div>
      </header>

      <div className={css.settingsLayout}>
        <aside className={css.settingsNav} aria-label="设置菜单">
          <div className={css.settingsNavTitle}>配置项</div>
          <button
            type="button"
            className={css.settingsNavItem}
            data-active={activeMenu === 'ai-tools'}
            onClick={() => { setActiveMenu('ai-tools') }}
          >
            AI 工具
          </button>
          <button
            type="button"
            className={css.settingsNavItem}
            data-active={activeMenu === 'system'}
            onClick={() => { setActiveMenu('system') }}
          >
            DSH 系统设置
          </button>
        </aside>

        <main className={css.settingsContent}>
          {activeMenu === 'ai-tools' ? (
            <>
              <div className={css.settingsSectionHeader}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 16 }}>AI 工具列表</h2>
                  <p className={css.subtitle}>
                    {loading
                      ? '正在加载工具状态...'
                      : `已检测到 ${availableCount} / ${tools.length} 个可用工具${lastChecked !== null ? ` · 上次检测 ${lastChecked}` : ''}`}
                  </p>
                </div>
                <button
                  type="button"
                  className={css.primaryBtn}
                  disabled={detecting || loading}
                  onClick={() => { void handleAutoDetect() }}
                >
                  {detecting ? '正在检测...' : '自动检测'}
                </button>
              </div>

              {error !== null && <div className={css.errorBanner} style={{ margin: 0 }}>{error}</div>}

              {loading ? (
                <div className={css.emptyState}>正在扫描本机 AI 工具...</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {tools.map(tool => (
                    <div key={tool.id} className={css.toolCard}>
                      <div className={css.toolCardHeader}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <strong style={{ fontSize: 15 }}>{tool.label}</strong>
                          <span className={css.badge}>
                            <span className={`${css.statusDot} ${tool.installed ? css.statusCompleted : css.statusAborted}`} />
                            {tool.installed ? '可用' : '未检测到'}
                          </span>
                          {tool.version !== undefined && <span className={css.badge}>v{tool.version.replace(/^v/iu, '')}</span>}
                        </div>
                        <span className={css.badge}>{tool.kind === 'dsh' ? '内置引擎' : '本地 CLI'}</span>
                      </div>

                      {tool.binaryPath !== undefined && (
                        <div className={css.cardPath}>路径：{tool.binaryPath}</div>
                      )}

                      {tool.detail !== undefined && (
                        <div className={css.subtitle} style={{ whiteSpace: 'normal' }}>{tool.detail}</div>
                      )}

                      <div className={css.cardMeta}>
                        <span className={css.badge}>
                          模型来源：{tool.modelsSource === 'custom' ? '自定义配置' : '内置预设'}
                        </span>
                        <span className={css.badge}>默认级别：{effortLabel(tool.defaultEffort)}</span>
                        <span className={css.badge}>支持级别：{tool.efforts.join(' / ')}</span>
                      </div>

                      <div className={css.field}>
                        <label className={css.label} htmlFor={`xwork-tool-effort-${tool.id}`}>
                          默认推理级别（新建开发时默认使用）
                        </label>
                        <div className={css.inputRow}>
                          <select
                            id={`xwork-tool-effort-${tool.id}`}
                            className={css.select}
                            style={{ maxWidth: 220 }}
                            value={tool.defaultEffort}
                            disabled={savingToolId === tool.id}
                            onChange={(e) => { void handleChangeDefaultEffort(tool.id, e.target.value as EffortLevel) }}
                          >
                            {tool.efforts.map(level => (
                              <option key={level} value={level}>{effortLabel(level)}</option>
                            ))}
                          </select>
                          {tool.effortSource === 'custom' && (
                            <button
                              type="button"
                              className={css.secondaryBtn}
                              disabled={savingToolId === tool.id}
                              onClick={() => { void handleResetDefaultEffort(tool.id) }}
                            >
                              恢复默认
                            </button>
                          )}
                        </div>
                      </div>

                      <div className={css.field}>
                        <div className={css.label}>模型列表（按顺序展示，第 1 个为默认模型，可左右调整顺序）</div>
                        <div className={css.cardMeta}>
                          {tool.defaultModels.length === 0 ? (
                            <span className={css.subtitle}>暂无预设模型（可在下方手动添加）</span>
                          ) : tool.defaultModels.map((model, idx) => (
                            <span key={model} className={css.badge}>
                              {idx === 0 && (
                                <span style={{ color: 'var(--dsw-alias-brand-primary, #2563eb)', fontWeight: 600 }}>默认</span>
                              )}
                              {model}
                              {idx > 0 && (
                                <button
                                  type="button"
                                  title="向前移动"
                                  aria-label={`前移模型 ${model}`}
                                  disabled={savingToolId === tool.id}
                                  style={{ border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', padding: '0 0 0 4px', fontSize: 11 }}
                                  onClick={() => { void handleMoveModel(tool, idx, -1) }}
                                >
                                  ←
                                </button>
                              )}
                              {idx < tool.defaultModels.length - 1 && (
                                <button
                                  type="button"
                                  title="向后移动"
                                  aria-label={`后移模型 ${model}`}
                                  disabled={savingToolId === tool.id}
                                  style={{ border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', padding: '0 0 0 3px', fontSize: 11 }}
                                  onClick={() => { void handleMoveModel(tool, idx, 1) }}
                                >
                                  →
                                </button>
                              )}
                              <button
                                type="button"
                                title="移除模型"
                                aria-label={`移除模型 ${model}`}
                                disabled={savingToolId === tool.id}
                                style={{ border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', padding: '0 0 0 4px', fontSize: 12 }}
                                onClick={() => { void handleRemoveModel(tool, model) }}
                              >
                                ×
                              </button>
                            </span>
                          ))}
                        </div>
                        <div className={css.inputRow}>
                          <input
                            className={css.input}
                            placeholder={`为 ${tool.label} 手动添加模型名，例如：Gemini 4 Neon`}
                            value={modelDrafts[tool.id] ?? ''}
                            onChange={(e) => { setModelDrafts(prev => ({ ...prev, [tool.id]: e.target.value })) }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault()
                                void handleAddModel(tool)
                              }
                            }}
                          />
                          <button
                            type="button"
                            className={css.secondaryBtn}
                            disabled={savingToolId === tool.id || (modelDrafts[tool.id] ?? '').trim() === ''}
                            onClick={() => { void handleAddModel(tool) }}
                          >
                            添加模型
                          </button>
                          {tool.modelsSource === 'custom' && (
                            <button
                              type="button"
                              className={css.secondaryBtn}
                              disabled={savingToolId === tool.id}
                              onClick={() => { void handleResetModels(tool.id) }}
                            >
                              恢复默认
                            </button>
                          )}
                        </div>
                      </div>

                      {!tool.installed && tool.installHint !== undefined && (
                        <div className={css.installCmdBox}>
                          <span>{tool.installHint}</span>
                          <button
                            type="button"
                            className={css.secondaryBtn}
                            onClick={() => { void handleCopyCommand(tool.id, tool.installHint ?? '') }}
                          >
                            {copiedId === tool.id ? '已复制' : '复制命令'}
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            <>
              <div className={css.settingsSectionHeader}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 16 }}>DSH 系统设置</h2>
                  <p className={css.subtitle}>配置 DeepSeek / 第三方模型 API Key、主题外观、语言与快捷键</p>
                </div>
              </div>
              <div className={css.toolCard}>
                <div style={{ fontSize: 13, lineHeight: 1.6 }}>
                  DSH 原生设置面板管理内置 Agent 所使用的模型提供方、API Key、界面主题与全局快捷键。
                </div>
                <div>
                  <button type="button" className={css.primaryBtn} onClick={openNativeDshSettings}>
                    打开 DSH 原生设置弹窗
                  </button>
                </div>
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  )
}
