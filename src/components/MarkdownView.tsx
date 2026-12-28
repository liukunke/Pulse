import type { ReactNode } from 'react'

/** Safe, dependency-free Markdown renderer for AI analysis text.
 *  Uses React nodes only (no dangerouslySetInnerHTML). */
export function MarkdownView({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const blocks: ReactNode[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]

    if (!line.trim()) {
      i++
      continue
    }

    // Table block
    if (line.trim().startsWith('|')) {
      const rows: string[][] = []
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        const cells = lines[i]
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim())
        rows.push(cells)
        i++
      }
      const header = rows[0] || []
      const body = rows.slice(1).filter((r) => !r.every((c) => /^:?-{2,}:?$/.test(c)))
      blocks.push(
        <div key={blocks.length} className="my-2 overflow-x-auto rounded-lg border border-subtle">
          <table className="w-full border-collapse text-[11px]">
            <thead className="bg-[#f4f3ee] text-mid">
              <tr>
                {header.map((cell, idx) => (
                  <th key={idx} className="whitespace-nowrap px-2.5 py-1.5 text-left font-medium">
                    {inline(cell)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {body.map((row, rIdx) => (
                <tr key={rIdx} className="border-t border-subtle">
                  {row.map((cell, cIdx) => (
                    <td key={cIdx} className="px-2.5 py-1.5 align-top text-ink">
                      {inline(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
      continue
    }

    const heading = line.match(/^(#{1,4})\s+(.*)$/)
    if (heading) {
      const level = heading[1].length
      const cls =
        level === 1
          ? 'mt-3 mb-2 text-[15px] font-semibold text-ink'
          : level === 2
            ? 'mt-4 mb-1.5 border-b border-subtle pb-1 text-[13px] font-semibold text-ink'
            : 'mt-3 mb-1 text-xs font-semibold text-ink'
      blocks.push(
        <div key={blocks.length} className={cls}>
          {inline(heading[2])}
        </div>
      )
      i++
      continue
    }

    if (/^(-{3,}|\*{3,})$/.test(line.trim())) {
      blocks.push(<hr key={blocks.length} className="my-3 border-subtle" />)
      i++
      continue
    }

    if (/^\s*([-*+]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\.\s+/.test(line)
      const items: string[] = []
      while (i < lines.length && /^\s*([-*+]|\d+\.)\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*(?:[-*+]|\d+\.)\s+/, ''))
        i++
      }
      const Tag = ordered ? 'ol' : 'ul'
      blocks.push(
        <Tag key={blocks.length} className="my-1.5 ml-4 list-disc space-y-1 text-[11px] leading-relaxed text-ink">
          {items.map((item, idx) => (
            <li key={idx}>{inline(item)}</li>
          ))}
        </Tag>
      )
      continue
    }

    if (line.trim().startsWith('>')) {
      blocks.push(
        <blockquote key={blocks.length} className="my-2 border-l-2 border-brand/60 pl-2.5 text-[11px] text-mid">
          {inline(line.trim().replace(/^>\s?/, ''))}
        </blockquote>
      )
      i++
      continue
    }

    const paragraph: string[] = []
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith('|') &&
      !/^#{1,4}\s+/.test(lines[i]) &&
      !/^\s*([-*+]|\d+\.)\s+/.test(lines[i]) &&
      !/^(-{3,}|\*{3,})$/.test(lines[i].trim()) &&
      !lines[i].trim().startsWith('>')
    ) {
      paragraph.push(lines[i].trim())
      i++
    }
    blocks.push(
      <p key={blocks.length} className="my-1.5 text-[11px] leading-relaxed text-ink">
        {inline(paragraph.join(' '))}
      </p>
    )
  }

  return <div className="break-words">{blocks}</div>
}

function inline(text: string): ReactNode[] {
  return text
    .split(/(`[^`]+`|\*\*[^*]+\*\*)/g)
    .filter((part) => part !== '')
    .map((part, idx) => {
      if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
        return (
          <code key={idx} className="rounded bg-[#f4f3ee] px-1 py-0.5 font-mono text-[10px] text-brand">
            {part.slice(1, -1)}
          </code>
        )
      }
      if (part.startsWith('**') && part.endsWith('**') && part.length >= 4) {
        return <strong key={idx} className="font-semibold text-ink">{part.slice(2, -2)}</strong>
      }
      return part
    })
}
