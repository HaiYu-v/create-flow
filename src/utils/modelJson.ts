export const REQUIRE_JSON_SYSTEM_RULE = [
  '【输出格式强制要求 · 下游已接入 JSON 预览】',
  '下游已连接「JSON 预览」组件，你的最终输出必须是严格合法的纯 JSON 字符串（推荐对象数组 `[ { ... }, ... ]` 或包含数组字段的对象 `{ "items": [ ... ] }`，便于表格可视化展示）。',
  '严禁在输出中包含 Markdown 代码块标记（如 ```json）或任何 JSON 之外的解释文字。',
].join('\n')

/**
 * Scan balanced top-level `{...}` / `[...]` substrings while respecting JSON string quotes and escapes.
 */
function scanBalancedJsonCandidates(text: string): string[] {
  const candidates: string[] = []
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch !== '{' && ch !== '[') {
      i += 1
      continue
    }
    const stack: string[] = [ch === '{' ? '}' : ']']
    let inString = false
    let escaped = false
    let j = i + 1
    for (; j < text.length && stack.length > 0; j += 1) {
      const c = text[j]
      if (inString) {
        if (escaped) {
          escaped = false
        } else if (c === '\\') {
          escaped = true
        } else if (c === '"') {
          inString = false
        }
        continue
      }
      if (c === '"') {
        inString = true
      } else if (c === '{') {
        stack.push('}')
      } else if (c === '[') {
        stack.push(']')
      } else if (c === '}' || c === ']') {
        if (stack[stack.length - 1] === c) {
          stack.pop()
        } else {
          break
        }
      }
    }
    if (stack.length === 0) {
      candidates.push(text.slice(i, j))
      i = j
    } else {
      i += 1
    }
  }
  return candidates
}

/**
 * 修复大模型输出 JSON 中最常见的语法瑕疵：
 * 1) 字符串内部未转义的双引号（如 `"输出"具体内容"结论"`）
 * 2) 字符串内部未转义的裸换行/制表符
 * 3) 非法反斜杠转义（如 Windows 路径 `E:\foo`）
 * 4) 对象/数组末尾多余逗号
 */
export function repairLlmJson(input: string): string {
  let out = ''
  let inString = false
  let escaped = false
  const len = input.length

  const peekNextNonWs = (from: number): string => {
    for (let k = from; k < len; k += 1) {
      const ch = input[k]
      if (ch !== ' ' && ch !== '\t' && ch !== '\r' && ch !== '\n') return ch
    }
    return ''
  }

  for (let i = 0; i < len; i += 1) {
    const ch = input[i]
    if (inString) {
      if (escaped) {
        out += ch
        escaped = false
        continue
      }
      if (ch === '\\') {
        const next = i + 1 < len ? input[i + 1] : ''
        if ('"\\/bfnrtu'.includes(next)) {
          out += ch
          escaped = true
        } else {
          // 非法反斜杠转义（如 Windows 路径未双写），自动补全转义
          out += '\\\\'
        }
        continue
      }
      if (ch === '\n') {
        out += '\\n'
        continue
      }
      if (ch === '\r') {
        out += '\\r'
        continue
      }
      if (ch === '\t') {
        out += '\\t'
        continue
      }
      if (ch === '"') {
        const nextNonWs = peekNextNonWs(i + 1)
        // 合法字符串结束引号后面只能是 : , } ] 或文本末尾
        if (
          nextNonWs === '' ||
          nextNonWs === ':' ||
          nextNonWs === ',' ||
          nextNonWs === '}' ||
          nextNonWs === ']'
        ) {
          inString = false
          out += ch
        } else {
          out += '\\"'
        }
        continue
      }
      out += ch
    } else {
      if (ch === '"') {
        inString = true
      }
      out += ch
    }
  }

  // 去除对象/数组末尾多余逗号
  return out.replace(/,\s*([}\]])/g, '$1')
}

/**
 * Extracts and validates strict JSON from model text (tolerating multiple markdown code fences
 * such as plain ASCII tables before a ```json block, unescaped inner quotes, or leading/trailing prose).
 */
export function extractStrictJson(
  raw: string,
): { ok: true; formatted: string; value: unknown } | { ok: false } {
  const trimmed = raw.trim()
  if (!trimmed) return { ok: false }

  const tryParse = (candidate: string): { ok: true; formatted: string; value: unknown } | null => {
    const attempt = (str: string) => {
      try {
        const parsed = JSON.parse(str) as unknown
        if (parsed !== null && typeof parsed === 'object') {
          return { ok: true as const, formatted: JSON.stringify(parsed, null, 2), value: parsed }
        }
        return null
      } catch {
        return null
      }
    }
    return attempt(candidate) ?? attempt(repairLlmJson(candidate))
  }

  // 1. Direct parse
  const direct = tryParse(trimmed)
  if (direct) return direct

  // 2. Scan ALL fenced code blocks: prioritize ```json blocks (last to first), then untagged ``` blocks
  const jsonFences: string[] = []
  const otherFences: string[] = []
  const fenceRegex = /```([^\n`]*)\r?\n?([\s\S]*?)```/g
  for (const m of trimmed.matchAll(fenceRegex)) {
    const lang = (m[1] ?? '').trim().toLowerCase()
    const body = (m[2] ?? '').trim()
    if (!body) continue
    if (lang === 'json' || lang === 'jsonc' || lang === 'json5') {
      jsonFences.push(body)
    } else {
      otherFences.push(body)
    }
  }
  for (let i = jsonFences.length - 1; i >= 0; i -= 1) {
    const fenced = tryParse(jsonFences[i])
    if (fenced) return fenced
  }
  for (let i = otherFences.length - 1; i >= 0; i -= 1) {
    const fenced = tryParse(otherFences[i])
    if (fenced) return fenced
  }

  // 3. Scan balanced {...} / [...] candidates, preferring the longest valid JSON payload
  const balanced = scanBalancedJsonCandidates(trimmed)
  let best: { ok: true; formatted: string; value: unknown; len: number } | null = null
  for (const cand of balanced) {
    const parsed = tryParse(cand)
    if (parsed && (!best || cand.length >= best.len)) {
      best = { ...parsed, len: cand.length }
    }
  }
  if (best) return { ok: true, formatted: best.formatted, value: best.value }

  return { ok: false }
}

