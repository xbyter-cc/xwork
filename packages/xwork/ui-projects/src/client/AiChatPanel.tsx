import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { MarkdownContent } from './MarkdownContent.tsx'
import css from './AiChatPanel.module.css'

/** A single message shown in an {@link AiChatPanel} thread. */
export interface AiChatMessage {
  /** Unique key for the message. */
  readonly id: string
  /** Who sent the message. */
  readonly role: 'user' | 'assistant'
  /** Message body; assistant messages render as Markdown, user messages as plain text. */
  readonly content: string
  /** Assistant display name; defaults to `AI`. */
  readonly author?: string
  /** Optional status text shown beside the assistant name. */
  readonly statusLabel?: string
  /** Optional controls rendered under the assistant message, such as apply or discard actions. */
  readonly actions?: ReactNode
}

/** Controlled composer shown at the bottom of an {@link AiChatPanel}. */
export interface AiChatComposerProps {
  /** Current textarea value. */
  readonly value: string
  /** Called whenever the textarea value changes. */
  readonly onChange: (value: string) => void
  /** Called when the user sends the current value. */
  readonly onSend: () => void
  /** Placeholder shown while the textarea is empty. */
  readonly placeholder?: string
  /** Disables the textarea and send button while keeping the thread visible. */
  readonly disabled?: boolean
  /** Shows a sending state and disables the send button. */
  readonly sending?: boolean
  /** Hint text below the composer box. */
  readonly hint?: string
  /** Optional model selector options shown in the bottom-left bar. */
  readonly model?: string
  readonly modelOptions?: readonly string[]
  readonly onModelChange?: (model: string) => void
  /** Optional effort selector shown in the bottom-left bar. */
  readonly effort?: string
  readonly effortOptions?: readonly { value: string; label: string }[]
  readonly onEffortChange?: (effort: string) => void
  /** Optional click handler for the left '+' attachment button. */
  readonly onAddAttachment?: () => void
}

/** Props of {@link AiChatPanel}. */
export interface AiChatPanelProps {
  /** Panel heading. */
  readonly title: string
  /** Optional description below the heading. */
  readonly subtitle?: string
  /** Messages in chronological order. */
  readonly messages: readonly AiChatMessage[]
  /** Text shown when there are no messages. */
  readonly emptyText?: string
  /** Controlled composer state and callbacks. */
  readonly composer: AiChatComposerProps
  /** Optional controls rendered on the right side of the header. */
  readonly headerActions?: ReactNode
}

/**
 * Generic AI chat pane: a heading, a scrollable message thread that renders
 * assistant replies as Markdown, and a controlled composer. It carries no
 * domain state, so pages can reuse it for any "chat with AI and apply changes"
 * workflow and supply per-message actions through {@link AiChatMessage.actions}.
 * @param props - Panel content and composer callbacks.
 * @returns the chat panel element.
 */
export function AiChatPanel({
  title,
  subtitle,
  messages,
  emptyText = '暂无对话',
  composer,
  headerActions,
}: AiChatPanelProps) {
  const threadRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const thread = threadRef.current
    if (thread !== null) {
      thread.scrollTop = thread.scrollHeight
    }
  }, [messages])

  const canSend = composer.disabled !== true
    && composer.sending !== true
    && composer.value.trim() !== ''

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      if (canSend) {
        composer.onSend()
      }
    }
  }

  return (
    <div className={css.panel}>
      <header className={css.header}>
        <div className={css.headerMain}>
          <div className={css.title}>{title}</div>
          {subtitle !== undefined && <div className={css.subtitle}>{subtitle}</div>}
        </div>
        {headerActions !== undefined && <div className={css.headerActions}>{headerActions}</div>}
      </header>

      <div ref={threadRef} className={css.thread}>
        {messages.length === 0 ? (
          <div className={css.empty}>{emptyText}</div>
        ) : messages.map(message => (
          message.role === 'user' ? (
            <div key={message.id} className={css.rowUser}>
              <div className={css.bubbleUser}>
                <div className={css.userText}>{message.content}</div>
              </div>
            </div>
          ) : (
            <div key={message.id} className={css.rowAssistant}>
              <div className={css.bubbleAssistant}>
                <div className={css.assistantHeader}>
                  <span className={css.assistantName}>{message.author ?? 'AI'}</span>
                  {message.statusLabel !== undefined && <span className={css.statusLabel}>{message.statusLabel}</span>}
                </div>
                <div className={css.assistantBody}>
                  {message.content.trim() !== ''
                    ? <MarkdownContent text={message.content} />
                    : <div className={css.emptyBody}>暂无内容</div>}
                </div>
                {message.actions !== undefined && <div className={css.messageActions}>{message.actions}</div>}
              </div>
            </div>
          )
        ))}
      </div>

      <div className={css.composer}>
        <div className={css.composerBox}>
          <textarea
            className={css.textarea}
            value={composer.value}
            onChange={(event) => { composer.onChange(event.target.value) }}
            onKeyDown={handleKeyDown}
            placeholder={composer.placeholder}
            disabled={composer.disabled === true || composer.sending === true}
            rows={2}
            aria-label={composer.placeholder ?? '输入消息'}
          />
          <div className={css.composerBottomBar}>
            <div className={css.composerBottomLeft}>
              <button
                type="button"
                className={css.composerIconBtn}
                title="添加附件"
                aria-label="添加附件"
                disabled={composer.disabled === true || composer.sending === true}
                onClick={composer.onAddAttachment}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 5v14M5 12h14" />
                </svg>
              </button>

              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0, opacity: 0.72 }}>
                <path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z" />
              </svg>

              {composer.modelOptions !== undefined && composer.modelOptions.length > 0 && (
                <select
                  aria-label="模型"
                  className={css.inlineSelect}
                  value={composer.model ?? composer.modelOptions[0] ?? ''}
                  disabled={composer.disabled === true || composer.onModelChange === undefined}
                  onChange={(event) => { composer.onModelChange?.(event.target.value) }}
                >
                  {composer.modelOptions.map(m => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>
              )}

              {composer.effortOptions !== undefined && composer.effortOptions.length > 0 && (
                <select
                  aria-label="推理级别"
                  className={`${css.inlineSelect} ${css.inlineSelectMuted}`}
                  value={composer.effort ?? composer.effortOptions[0]?.value ?? ''}
                  disabled={composer.disabled === true || composer.onEffortChange === undefined}
                  onChange={(event) => { composer.onEffortChange?.(event.target.value) }}
                >
                  {composer.effortOptions.map(opt => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
              )}
            </div>

            <div className={css.composerBottomRight}>
              <button
                type="button"
                className={css.sendBtn}
                title="发送 (Enter)"
                aria-label="发送"
                disabled={!canSend}
                onClick={composer.onSend}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M5 12h14" />
                  <path d="m13 6 6 6-6 6" />
                </svg>
              </button>
            </div>
          </div>
        </div>
        {composer.hint !== undefined && <span className={css.hint}>{composer.hint}</span>}
      </div>
    </div>
  )
}
