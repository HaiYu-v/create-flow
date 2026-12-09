/**
 * 扫描文本中所有括号平衡的 `{...}` / `[...]` 子串（正确跳过字符串字面量与转义字符）。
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
 * 从可能混杂说明文字、Markdown 表格或多个代码块的字符串中提取合法的 JSON 对象/数组。
 * 优先级：整段直接解析 → 最后一个合法 ```json 代码块 → 最后一个合法 ``` 代码块 → 文本中最长的平衡 JSON 片段。
 */
export function extractEmbeddedJson(
  raw: string,
): { ok: true; value: unknown; formatted: string } | { ok: false } {
  const trimmed = raw.trim()
  if (!trimmed) return { ok: false }

  const tryParse = (
    candidate: string,
  ): { ok: true; value: unknown; formatted: string } | null => {
    try {
      const parsed = JSON.parse(candidate) as unknown
      if (parsed !== null && typeof parsed === 'object') {
        return { ok: true, value: parsed, formatted: JSON.stringify(parsed, null, 2) }
      }
      return null
    } catch {
      return null
    }
  }

  // 1. 整段直接解析
  if (trimmed[0] === '{' || trimmed[0] === '[') {
    const direct = tryParse(trimmed)
    if (direct) return direct
  }

  // 2. 扫描全部 Markdown 代码块：优先 ```json（从后往前），再尝试无标注代码块
  const jsonFences: string[] = []
  const otherFences: string[] = []
  for (const m of trimmed.matchAll(/```([^\n`]*)\r?\n?([\s\S]*?)```/g)) {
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
    const res = tryParse(jsonFences[i])
    if (res) return res
  }
  for (let i = otherFences.length - 1; i >= 0; i -= 1) {
    const res = tryParse(otherFences[i])
    if (res) return res
  }

  // 3. 扫描文本中的平衡 `{...}` / `[...]` 候选，取最长有效 JSON
  const balanced = scanBalancedJsonCandidates(trimmed)
  let best: { ok: true; value: unknown; formatted: string; len: number } | null = null
  for (const cand of balanced) {
    const parsed = tryParse(cand)
    if (parsed && (!best || cand.length >= best.len)) {
      best = { ...parsed, len: cand.length }
    }
  }
  if (best) return { ok: true, value: best.value, formatted: best.formatted }

  return { ok: false }
}
