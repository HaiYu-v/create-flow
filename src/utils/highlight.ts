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

const PY_KEYWORDS = new Set([
  'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del',
  'elif', 'else', 'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in',
  'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try', 'while',
  'with', 'yield', 'match', 'case',
])

const PY_LITERALS = new Set(['True', 'False', 'None', 'self', 'cls'])

const PY_BUILTINS = new Set([
  'abs', 'all', 'any', 'bool', 'bytes', 'callable', 'chr', 'classmethod', 'dict', 'dir',
  'divmod', 'enumerate', 'eval', 'exec', 'filter', 'float', 'format', 'frozenset',
  'getattr', 'globals', 'hasattr', 'hash', 'hex', 'id', 'input', 'int', 'isinstance',
  'issubclass', 'iter', 'len', 'list', 'locals', 'map', 'max', 'min', 'next', 'object',
  'open', 'ord', 'pow', 'print', 'property', 'range', 'repr', 'reversed', 'round', 'set',
  'setattr', 'slice', 'sorted', 'staticmethod', 'str', 'sum', 'super', 'tuple', 'type',
  'vars', 'zip', 'Exception', 'ValueError', 'TypeError', 'KeyError', 'RuntimeError',
  'IndexError', 'AttributeError', 'OSError', 'FileNotFoundError',
])

/**
 * Lightweight, XSS-safe Python syntax highlighter for Markdown ```python blocks.
 */
export function highlightPython(code: string): string {
  const pattern =
    /(#[^\n]*)|([fFrRbBuU]{0,2}(?:"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'))|(@[A-Za-z_][\w.]*)|(\b(?:def|class)\b)(\s+)([A-Za-z_]\w*)|(\b0[xXoObB][\da-fA-F_]+\b|\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|(\b[A-Za-z_]\w*\b)/g
  let out = ''
  let cursor = 0
  let match: RegExpExecArray | null

  while ((match = pattern.exec(code)) !== null) {
    out += escapeHtml(code.slice(cursor, match.index))
    if (match[1]) {
      out += `<span class="py-comment">${escapeHtml(match[1])}</span>`
    } else if (match[2]) {
      out += `<span class="py-str">${escapeHtml(match[2])}</span>`
    } else if (match[3]) {
      out += `<span class="py-deco">${escapeHtml(match[3])}</span>`
    } else if (match[4]) {
      out += `<span class="py-kw">${escapeHtml(match[4])}</span>${escapeHtml(match[5])}<span class="py-fn">${escapeHtml(match[6])}</span>`
    } else if (match[7]) {
      out += `<span class="py-num">${escapeHtml(match[7])}</span>`
    } else if (match[8]) {
      const word = match[8]
      if (PY_KEYWORDS.has(word)) {
        out += `<span class="py-kw">${escapeHtml(word)}</span>`
      } else if (PY_LITERALS.has(word)) {
        out += `<span class="py-lit">${escapeHtml(word)}</span>`
      } else if (PY_BUILTINS.has(word)) {
        out += `<span class="py-builtin">${escapeHtml(word)}</span>`
      } else {
        out += escapeHtml(word)
      }
    }
    cursor = pattern.lastIndex
  }

  out += escapeHtml(code.slice(cursor))
  return out
}
