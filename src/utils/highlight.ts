const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

function escapeHtml(input: string): string {
  return input.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char)
}

/**
 * Minimal JSON tokenizer for the code viewer. Escapes first, wraps second, so
 * arbitrary workflow content can never inject markup.
 */
export function highlightJson(json: string): string {
  const pattern = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?)/g
  let out = ''
  let cursor = 0
  let match: RegExpExecArray | null

  while ((match = pattern.exec(json)) !== null) {
    out += escapeHtml(json.slice(cursor, match.index))
    if (match[1]) {
      if (match[2]) {
        out += `<span class="tok-key">${escapeHtml(match[1])}</span>`
        out += `<span class="tok-punc">${escapeHtml(match[2])}</span>`
      } else {
        out += `<span class="tok-str">${escapeHtml(match[1])}</span>`
      }
    } else if (match[3]) {
      out += `<span class="tok-lit">${match[3]}</span>`
    } else if (match[4]) {
      out += `<span class="tok-num">${match[4]}</span>`
    }
    cursor = pattern.lastIndex
  }

  out += escapeHtml(json.slice(cursor))
  return out
}
