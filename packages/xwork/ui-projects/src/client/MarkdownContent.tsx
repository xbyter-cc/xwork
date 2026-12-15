import { Fragment, useMemo, useState, type ReactNode } from 'react'
import css from './Projects.module.css'

function CodeBlock({ language, code }: { readonly language: string; readonly code: string }) {
  const [copied, setCopied] = useState(false)

  const handleCopy = (): void => {
    void navigator.clipboard.writeText(code).then(() => {
      setCopied(true)
      setTimeout(() => { setCopied(false) }, 1500)
    }).catch(() => undefined)
  }

  return (
    <div className={css.mdCodeBlock}>
      <div className={css.mdCodeHeader}>
        <span className={css.mdCodeLang}>{language || 'text'}</span>
        <button type="button" className={css.mdCodeCopyBtn} onClick={handleCopy}>
          {copied ? '已复制' : '复制'}
        </button>
      </div>
      <pre className={css.mdCodePre}><code>{code}</code></pre>
    </div>
  )
}

function renderInline(text: string): ReactNode[] {
  const nodes: ReactNode[] = []
  // Match inline code, links, bold, strikethrough, italic
  const tokenRegex = new RegExp(
    '(`[^`\\n]+`)|(\\[([^\\]\\n]+)\\]\\((https?:\\/\\/[^\\s)]+|file:\\/\\/[^\\s)]+)\\))|(\\*\\*([^*\\n]+)\\*\\*)|(~~([^~\\n]+)~~)|(\\*([^*\\n]+)\\*)',
    'gu',
  )
  let lastIndex = 0
  let match: RegExpExecArray | null = tokenRegex.exec(text)
  let key = 0

  while (match !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index))
    }

    if (match[1] !== undefined) {
      nodes.push(<code key={key++} className={css.mdInlineCode}>{match[1].slice(1, -1)}</code>)
    } else if (match[2] !== undefined && match[3] !== undefined && match[4] !== undefined) {
      nodes.push(
        <a
          key={key++}
          href={match[4]}
          target="_blank"
          rel="noopener noreferrer"
          className={css.mdLink}
        >
          {match[3]}
        </a>,
      )
    } else if (match[5] !== undefined && match[6] !== undefined) {
      nodes.push(<strong key={key++}>{match[6]}</strong>)
    } else if (match[7] !== undefined && match[8] !== undefined) {
      nodes.push(<del key={key++}>{match[8]}</del>)
    } else if (match[9] !== undefined && match[10] !== undefined) {
      nodes.push(<em key={key++}>{match[10]}</em>)
    }

    lastIndex = match.index + match[0].length
    match = tokenRegex.exec(text)
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex))
  }
  return nodes
}

function isTableSeparator(line: string): boolean {
  return /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/u.test(line)
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/u, '').replace(/\|$/u, '')
  return trimmed.split('|').map(cell => cell.trim())
}

function parseMarkdownBlocks(source: string): ReactNode[] {
  const lines = source.replace(/\r\n/gu, '\n').split('\n')
  const blocks: ReactNode[] = []
  let i = 0
  let blockKey = 0

  while (i < lines.length) {
    const line = lines[i] ?? ''

    // Blank line
    if (line.trim() === '') {
      i++
      continue
    }

    // Fenced code block (``` or ~~~)
    const fenceMatch = /^\s*(```|~~~)\s*([a-zA-Z0-9_+#.-]*)\s*$/u.exec(line)
    if (fenceMatch !== null) {
      const fence = fenceMatch[1] ?? '```'
      const lang = fenceMatch[2] ?? ''
      i++
      const codeLines: string[] = []
      while (i < lines.length) {
        const cur = lines[i] ?? ''
        if (cur.trimStart().startsWith(fence)) break
        codeLines.push(cur)
        i++
      }
      if (i < lines.length) i++ // consume closing fence
      blocks.push(<CodeBlock key={blockKey++} language={lang} code={codeLines.join('\n')} />)
      continue
    }

    // Horizontal rule
    if (/^\s*(?:---+|___+|\*\*\*+)\s*$/u.test(line)) {
      blocks.push(<hr key={blockKey++} className={css.mdHr} />)
      i++
      continue
    }

    // Heading (# .. ######)
    const headingMatch = /^\s*(#{1,6})\s+(.*)$/u.exec(line)
    if (headingMatch !== null) {
      const level = (headingMatch[1] ?? '#').length
      const content = renderInline(headingMatch[2] ?? '')
      const cls = level === 1 ? css.mdH1 : level === 2 ? css.mdH2 : level === 3 ? css.mdH3 : css.mdH4
      blocks.push(<div key={blockKey++} className={cls} role="heading" aria-level={level}>{content}</div>)
      i++
      continue
    }

    // GFM Table
    const nextLine = lines[i + 1]
    if (line.includes('|') && nextLine !== undefined && isTableSeparator(nextLine)) {
      const headers = splitTableRow(line)
      i += 2
      const rows: string[][] = []
      while (i < lines.length) {
        const rowLine = lines[i] ?? ''
        if (!rowLine.includes('|') || rowLine.trim() === '') break
        rows.push(splitTableRow(rowLine))
        i++
      }
      blocks.push(
        <div key={blockKey++} className={css.mdTableWrap}>
          <table className={css.mdTable}>
            <thead>
              <tr>
                {headers.map((h, idx) => <th key={idx}>{renderInline(h)}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {headers.map((_, cIdx) => <td key={cIdx}>{renderInline(row[cIdx] ?? '')}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      )
      continue
    }

    // Blockquote
    if (/^\s*>\s?/u.test(line)) {
      const quoteLines: string[] = []
      while (i < lines.length) {
        const cur = lines[i] ?? ''
        if (!/^\s*>\s?/u.test(cur)) break
        quoteLines.push(cur.replace(/^\s*>\s?/u, ''))
        i++
      }
      blocks.push(
        <blockquote key={blockKey++} className={css.mdBlockquote}>
          {quoteLines.map((ql, idx) => (
            <Fragment key={idx}>
              {idx > 0 && <br />}
              {renderInline(ql)}
            </Fragment>
          ))}
        </blockquote>,
      )
      continue
    }

    // Unordered list
    if (/^\s*[-*+]\s+/u.test(line)) {
      const items: string[] = []
      while (i < lines.length) {
        const cur = lines[i] ?? ''
        if (!/^\s*[-*+]\s+/u.test(cur)) break
        items.push(cur.replace(/^\s*[-*+]\s+/u, ''))
        i++
      }
      blocks.push(
        <ul key={blockKey++} className={css.mdList}>
          {items.map((item, idx) => <li key={idx}>{renderInline(item)}</li>)}
        </ul>,
      )
      continue
    }

    // Ordered list
    if (/^\s*\d+\.\s+/u.test(line)) {
      const items: string[] = []
      while (i < lines.length) {
        const cur = lines[i] ?? ''
        if (!/^\s*\d+\.\s+/u.test(cur)) break
        items.push(cur.replace(/^\s*\d+\.\s+/u, ''))
        i++
      }
      blocks.push(
        <ol key={blockKey++} className={css.mdOrderedList}>
          {items.map((item, idx) => <li key={idx}>{renderInline(item)}</li>)}
        </ol>,
      )
      continue
    }

    // Paragraph (accumulate consecutive plain lines)
    const paraLines: string[] = [line]
    i++
    while (i < lines.length) {
      const cur = lines[i] ?? ''
      const peek = lines[i + 1]
      if (
        cur.trim() === ''
        || /^\s*(?:```|~~~|#{1,6}\s|>\s?|[-*+]\s+|\d+\.\s+|(?:---+|___+|\*\*\*+)\s*$)/u.test(cur)
        || (cur.includes('|') && peek !== undefined && isTableSeparator(peek))
      ) {
        break
      }
      paraLines.push(cur)
      i++
    }
    blocks.push(
      <p key={blockKey++} className={css.mdParagraph}>
        {paraLines.map((pl, idx) => (
          <Fragment key={idx}>
            {idx > 0 && <br />}
            {renderInline(pl)}
          </Fragment>
        ))}
      </p>,
    )
  }

  return blocks
}

export function MarkdownContent({ text }: { readonly text: string }) {
  const rendered = useMemo(() => parseMarkdownBlocks(text), [text])
  return <div className={css.mdRoot}>{rendered}</div>
}
