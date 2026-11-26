import type { ReactNode } from 'react'

function renderInline(text: string): ReactNode[] {
  const nodes: ReactNode[] = []
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\)|【[^】]{2,12}】)/g
  let lastIndex = 0
  let match: RegExpExecArray | null
  let key = 0

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index))
    }
    const token = match[0]
    if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={key++} className="font-semibold text-[#181a1f]">
          {token.slice(2, -2)}
        </strong>,
      )
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={key++}
          className="rounded-md bg-[#edf0f5] px-1.5 py-0.5 font-mono text-[0.86em] text-[#0b57d0]"
        >
          {token.slice(1, -1)}
        </code>,
      )
    } else if (token.startsWith('[')) {
      const split = token.indexOf('](')
      const label = token.slice(1, split)
      const href = token.slice(split + 2, -1)
      nodes.push(
        <a
          key={key++}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-[#0b57d0] underline decoration-[#0b57d0]/35 underline-offset-2 transition-colors hover:decoration-[#0b57d0]"
        >
          {label}
        </a>,
      )
    } else if (token.startsWith('【') && token.endsWith('】')) {
      nodes.push(
        <span
          key={key++}
          className="mr-1 inline-block rounded-md bg-[#e8f0fe] px-2 py-0.5 text-[0.88em] font-semibold text-[#0b57d0]"
        >
          {token.slice(1, -1)}
        </span>,
      )
    }
    lastIndex = pattern.lastIndex
  }
  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex))
  }
  return nodes
}

export default function MarkdownView({
  content,
  compact = false,
}: {
  content: string
  compact?: boolean
}) {
  const lines = content.replace(/\r\n/g, '\n').split('\n')
  const blocks: ReactNode[] = []
  let i = 0
  let key = 0

  while (i < lines.length) {
    const line = lines[i]
    const trimmed = line.trim()

    if (!trimmed) {
      i++
      continue
    }

    if (trimmed.startsWith('```')) {
      const codeLines: string[] = []
      i++
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i])
        i++
      }
      if (i < lines.length) i++
      blocks.push(
        <pre
          key={key++}
          className="my-3 overflow-x-auto rounded-xl border border-[#e6e9ef] bg-[#f7f8fa] px-4 py-3 font-mono text-[12.5px] leading-[1.65] text-[#1f2328]"
        >
          <code>{codeLines.join('\n')}</code>
        </pre>,
      )
      continue
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push(<hr key={key++} className="my-4 border-t border-[#e8eaef]" />)
      i++
      continue
    }

    const heading = trimmed.match(/^(#{1,4})\s+(.+)$/)
    if (heading) {
      const level = heading[1].length
      const text = heading[2]
      const cls =
        level === 1
          ? 'mt-5 mb-2 text-[19px] font-semibold tracking-[-0.015em] text-[#181a1f]'
          : level === 2
            ? 'mt-4 mb-2 text-[16.5px] font-semibold tracking-[-0.01em] text-[#181a1f]'
            : 'mt-3.5 mb-1.5 text-[14.5px] font-semibold text-[#1f2328]'
      blocks.push(
        <div key={key++} className={cls}>
          {renderInline(text)}
        </div>,
      )
      i++
      continue
    }

    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = []
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''))
        i++
      }
      blocks.push(
        <blockquote
          key={key++}
          className="my-3 border-l-[3px] border-[#0b57d0]/45 bg-[#f7f9fc] py-2 pr-3 pl-4 text-[13.5px] leading-[1.75] text-[#444746]"
        >
          {quoteLines.map((qLine, idx) => (
            <p key={idx} className={idx > 0 ? 'mt-1.5' : ''}>
              {renderInline(qLine)}
            </p>
          ))}
        </blockquote>,
      )
      continue
    }

    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = []
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''))
        i++
      }
      blocks.push(
        <ul
          key={key++}
          className={`my-2.5 list-disc space-y-1.5 pl-5 ${compact ? 'text-[13.5px] leading-[1.72]' : 'text-[15px] leading-[1.82]'} text-[#24272c]`}
        >
          {items.map((item, idx) => (
            <li key={idx} className="marker:text-[#9aa0a6]">
              {renderInline(item)}
            </li>
          ))}
        </ul>,
      )
      continue
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = []
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''))
        i++
      }
      blocks.push(
        <ol
          key={key++}
          className={`my-2.5 list-decimal space-y-1.5 pl-5 ${compact ? 'text-[13.5px] leading-[1.72]' : 'text-[15px] leading-[1.82]'} text-[#24272c]`}
        >
          {items.map((item, idx) => (
            <li key={idx} className="marker:text-[#80868b]">
              {renderInline(item)}
            </li>
          ))}
        </ol>,
      )
      continue
    }

    const paraLines: string[] = []
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith('```') &&
      !lines[i].trim().startsWith('>') &&
      !/^(#{1,4}\s+|[-*•]\s+|\d+\.\s+|-{3,}$)/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim())
      i++
    }
    blocks.push(
      <p
        key={key++}
        className={`my-2.5 break-words ${compact ? 'text-[13.5px] leading-[1.75]' : 'text-[15px] leading-[1.85]'} text-[#24272c]`}
      >
        {renderInline(paraLines.join(' '))}
      </p>,
    )
  }

  return <div className="markdown-body">{blocks}</div>
}
