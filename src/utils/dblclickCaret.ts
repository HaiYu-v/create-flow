/**
 * 双击预览进入编辑时，将光标定位到双击所在行并滚动到可视区域。
 * 同时兼容纯文本（whitespace-pre-wrap）与 Markdown 渲染预览。
 */

function normalizeMdText(text: string): string {
  return text
    .replace(/^\s*(?:>\s*)+/, '')
    .replace(/^\s*#{1,6}\s+/, '')
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s+/, '')
    .replace(/^\s*[-*+]\s+/, '')
    .replace(/^\s*\d+[.)]\s+/, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[`*_~]/g, '')
    .replace(/^\s*\|\s*|\s*\|\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

function getCaretPoint(x: number, y: number): { node: Node; offset: number } | null {
  const doc = document as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
  }
  if (typeof doc.caretRangeFromPoint === 'function') {
    const range = doc.caretRangeFromPoint(x, y)
    if (range?.startContainer) {
      return { node: range.startContainer, offset: range.startOffset }
    }
  }
  if (typeof doc.caretPositionFromPoint === 'function') {
    const pos = doc.caretPositionFromPoint(x, y)
    if (pos?.offsetNode) {
      return { node: pos.offsetNode, offset: pos.offset }
    }
  }
  return null
}

function getOffsetInPlainContainer(container: HTMLElement, targetNode: Node, targetOffset: number): number | null {
  if (!container.contains(targetNode)) return null
  let total = 0
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT)
  let current = walker.nextNode()
  while (current) {
    if (current === targetNode) {
      return total + targetOffset
    }
    total += current.textContent?.length ?? 0
    current = walker.nextNode()
  }
  return null
}

function getLineStarts(rawText: string): { lines: string[]; starts: number[] } {
  const lines = rawText.split('\n')
  const starts: number[] = []
  let pos = 0
  for (const line of lines) {
    starts.push(pos)
    pos += line.length + 1
  }
  return { lines, starts }
}

/**
 * 计算文本中某段纯文本子串对应的字符偏移（忽略常见 Markdown 行内标记）
 */
function findApproxOffsetInRawLine(rawLine: string, anchor: string, anchorOffsetInNode = 0): number | null {
  const cleanAnchor = anchor.trim()
  if (!cleanAnchor) return null

  // 先尝试直接精确匹配
  const exactIdx = rawLine.indexOf(cleanAnchor)
  if (exactIdx >= 0) {
    const leadingTrim = anchor.indexOf(cleanAnchor)
    const innerOffset = Math.max(0, Math.min(cleanAnchor.length, anchorOffsetInNode - Math.max(0, leadingTrim)))
    return exactIdx + innerOffset
  }

  // 再尝试用锚点前后片段匹配（处理行内有 ** / ` / []() 穿插的情况）
  const normAnchor = normalizeMdText(cleanAnchor)
  if (!normAnchor) return null
  const sliceLen = Math.min(12, normAnchor.length)
  const relIdx = Math.max(0, Math.min(normAnchor.length, Math.round((anchorOffsetInNode / Math.max(1, anchor.length)) * normAnchor.length)))
  const probeStart = Math.max(0, Math.min(normAnchor.length - sliceLen, relIdx - Math.floor(sliceLen / 2)))
  const probe = normAnchor.slice(probeStart, probeStart + sliceLen)
  if (probe.length >= 2) {
    const rawProbeIdx = rawLine.toLowerCase().indexOf(probe)
    if (rawProbeIdx >= 0) {
      return rawProbeIdx + Math.max(0, relIdx - probeStart)
    }
  }

  return null
}

/**
 * 根据双击事件，计算原始文本中对应的字符偏移量。
 */
export function resolveDblClickOffset(ev: MouseEvent | undefined, rawText: string): number {
  if (!rawText) return 0
  if (!ev) return rawText.length

  const { lines, starts } = getLineStarts(rawText)
  const container = (ev.currentTarget as HTMLElement | null) ?? null

  // 1. 计算垂直点击位置对应的预估行号（既作回退，也用于多行相同内容时的就近消歧）
  let estimatedLine = 0
  if (container) {
    const rect = container.getBoundingClientRect()
    const totalH = Math.max(1, container.scrollHeight)
    const relY = ev.clientY - rect.top + container.scrollTop
    const ratio = Math.max(0, Math.min(1, relY / totalH))
    estimatedLine = Math.min(lines.length - 1, Math.max(0, Math.round(ratio * (lines.length - 1))))
  }

  const caret = getCaretPoint(ev.clientX, ev.clientY)

  // 2. 纯文本或语法高亮 <pre>（DOM textContent 与 rawText 完全一致时，直接取精确字符位置）
  if (caret && container) {
    const fullText = container.textContent ?? ''
    if (fullText.trim() === rawText.trim()) {
      const startInContainer = fullText.indexOf(rawText)
      if (startInContainer >= 0) {
        const exact = getOffsetInPlainContainer(container, caret.node, caret.offset)
        if (exact !== null) {
          return Math.max(0, Math.min(rawText.length, exact - startInContainer))
        }
      }
    }
  }

  // 3. Markdown / 富文本预览：提取点击处文本锚点，匹配原始文本所在行
  const caretText = caret?.node.nodeType === Node.TEXT_NODE ? (caret.node.textContent ?? '') : ''
  const caretOffset = caret?.node.nodeType === Node.TEXT_NODE ? caret.offset : 0
  const candidates: string[] = []
  if (caretText) {
    if (caretText.includes('\n')) {
      const before = caretText.slice(0, caretOffset)
      const subLineIdx = before.split('\n').length - 1
      const subLine = (caretText.split('\n')[subLineIdx] ?? '').trim()
      if (subLine) candidates.push(subLine)
    }
    const trimmed = caretText.trim()
    if (trimmed) candidates.push(trimmed)
  }

  const targetEl = ev.target instanceof HTMLElement ? ev.target : (ev.target as Node | null)?.parentElement ?? null
  if (targetEl) {
    const block = targetEl.closest('p, li, h1, h2, h3, h4, h5, h6, pre, code, blockquote, tr, td, th, dt, dd') as HTMLElement | null
    if (block && (!container || (container.contains(block) && block !== container))) {
      const blockText = (block.innerText || block.textContent || '').trim()
      if (blockText) {
        const firstLine = blockText.split('\n').map((s) => s.trim()).find(Boolean)
        if (firstLine) candidates.push(firstLine)
        if (blockText !== firstLine) candidates.push(blockText)
      }
    }
  }

  const normalizedCandidates = Array.from(
    new Set(candidates.map(normalizeMdText).filter((s) => s.length > 0))
  )

  if (normalizedCandidates.length > 0) {
    let bestLineIdx = -1
    let bestScore = 0
    let bestDist = Infinity

    for (let i = 0; i < lines.length; i++) {
      const normLine = normalizeMdText(lines[i] ?? '')
      if (!normLine) continue

      let lineScore = 0
      for (const cand of normalizedCandidates) {
        if (normLine === cand) {
          lineScore = Math.max(lineScore, 3)
        } else if (cand.length >= 2 && normLine.includes(cand)) {
          lineScore = Math.max(lineScore, 2)
        } else if (normLine.length >= 4 && cand.includes(normLine)) {
          lineScore = Math.max(lineScore, 1)
        }
      }

      if (lineScore > 0) {
        const dist = Math.abs(i - estimatedLine)
        if (lineScore > bestScore || (lineScore === bestScore && dist < bestDist)) {
          bestScore = lineScore
          bestDist = dist
          bestLineIdx = i
        }
      }
    }

    if (bestLineIdx >= 0) {
      const rawLine = lines[bestLineIdx] ?? ''
      let inLineOffset = 0
      if (caretText) {
        const hit = findApproxOffsetInRawLine(rawLine, caretText, caretOffset)
        if (hit !== null) {
          inLineOffset = hit
        }
      }
      return (starts[bestLineIdx] ?? 0) + Math.max(0, Math.min(rawLine.length, inLineOffset))
    }
  }

  // 4. 兜底：按点击垂直比例定位到对应行首
  return starts[estimatedLine] ?? 0
}

function unwrapTextarea(target: unknown): HTMLTextAreaElement | null {
  if (!target) return null
  if (target instanceof HTMLTextAreaElement) return target
  const obj = target as Record<string, any>
  if (obj.resizableTextArea?.textArea instanceof HTMLTextAreaElement) {
    return obj.resizableTextArea.textArea
  }
  if (obj.$el instanceof HTMLTextAreaElement) {
    return obj.$el
  }
  if (obj.$el && typeof obj.$el.querySelector === 'function') {
    const found = obj.$el.querySelector('textarea')
    if (found instanceof HTMLTextAreaElement) return found
  }
  return null
}

function measureCaretTop(ta: HTMLTextAreaElement, offset: number): number {
  const style = window.getComputedStyle(ta)
  const mirror = document.createElement('div')
  const props = [
    'boxSizing',
    'width',
    'fontFamily',
    'fontSize',
    'fontWeight',
    'fontStyle',
    'letterSpacing',
    'lineHeight',
    'textIndent',
    'paddingTop',
    'paddingRight',
    'paddingBottom',
    'paddingLeft',
    'borderTopWidth',
    'borderRightWidth',
    'borderBottomWidth',
    'borderLeftWidth',
    'wordBreak',
    'overflowWrap',
    'tabSize',
  ] as const

  for (const prop of props) {
    mirror.style[prop] = style[prop]
  }
  mirror.style.position = 'fixed'
  mirror.style.top = '-9999px'
  mirror.style.left = '-9999px'
  mirror.style.visibility = 'hidden'
  mirror.style.whiteSpace = 'pre-wrap'
  mirror.style.overflowWrap = 'break-word'
  mirror.style.height = 'auto'
  mirror.style.width = `${ta.clientWidth}px`

  const before = ta.value.slice(0, offset)
  mirror.textContent = before
  const marker = document.createElement('span')
  marker.textContent = '\u200b'
  mirror.appendChild(marker)

  document.body.appendChild(mirror)
  const top = marker.offsetTop
  document.body.removeChild(mirror)
  return top
}

/**
 * 聚焦 textarea（兼容原生 textarea 与 Ant Design Vue a-textarea），
 * 将光标定位到指定偏移量，并将所在视觉行滚动到鼠标点击位置附近。
 */
export function focusTextareaAtOffset(
  target: unknown,
  offset: number,
  preferredRelY?: number,
): void {
  const apply = () => {
    const ta = unwrapTextarea(target)
    if (!ta) return

    const clamped = Math.max(0, Math.min(offset, ta.value.length))
    ta.focus({ preventScroll: true })
    ta.setSelectionRange(clamped, clamped)

    if (ta.scrollHeight > ta.clientHeight) {
      const caretY = measureCaretTop(ta, clamped)
      const anchorY =
        typeof preferredRelY === 'number' && Number.isFinite(preferredRelY)
          ? Math.max(24, Math.min(ta.clientHeight - 24, preferredRelY))
          : ta.clientHeight * 0.35
      ta.scrollTop = Math.max(0, caretY - anchorY)
    }
  }

  apply()
  // 二次校准：防止 Ant Design 受控更新或浏览器 dblclick 默认行为把光标重置
  requestAnimationFrame(apply)
}
