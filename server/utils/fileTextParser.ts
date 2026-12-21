import { extname } from 'node:path'
import { extractPdfTextFromBuffer } from './pdfParser'

export interface ParsedFileTextResult {
  pages: number
  text: string
  method: 'text' | 'ocr' | 'plain' | 'srt'
}

const SRT_TIMESTAMP_RE = /^\d{1,2}:\d{2}:\d{2}[.,]\d{1,3}\s*-->\s*\d{1,2}:\d{2}:\d{2}[.,]\d{1,3}(?:.*)?$/

/** 判断一段文本是否像 SRT 字幕格式。 */
export function looksLikeSrt(raw: string): boolean {
  const lines = raw
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
  let hits = 0
  for (const line of lines) {
    if (SRT_TIMESTAMP_RE.test(line.trim())) {
      hits += 1
      if (hits >= 1) return true
    }
  }
  return false
}

/** 将 SRT 字幕转为普通纯文本（去除序号、时间轴及样式标签）。 */
export function srtToPlainText(raw: string): string {
  const lines = raw
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')

  const out: string[] = []
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim()
    if (!trimmed) continue
    if (SRT_TIMESTAMP_RE.test(trimmed)) continue
    // 跳过紧邻时间轴的纯数字序号行
    if (/^\d+$/.test(trimmed)) {
      const next = (lines[i + 1] ?? '').trim()
      if (SRT_TIMESTAMP_RE.test(next)) continue
    }
    const cleaned = trimmed
      .replace(/\{\\[^}]*\}/g, '')
      .replace(/<[^>]+>/g, '')
      .trim()
    if (cleaned) out.push(cleaned)
  }

  return out.join('\n')
}

/** 按文件类型统一解析 Buffer 为普通文本。 */
export async function parseFileBuffer(
  buf: Buffer,
  fileName: string,
  existingPath?: string,
): Promise<ParsedFileTextResult> {
  const ext = extname(fileName).toLowerCase()
  const isPdfMagic = buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-'
  if (isPdfMagic || ext === '.pdf') {
    const parsed = await extractPdfTextFromBuffer(buf, existingPath)
    return { pages: parsed.pages, text: parsed.text, method: parsed.method }
  }
  const decoded = buf.toString('utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  if (ext === '.srt' || looksLikeSrt(decoded)) {
    return { pages: 0, text: srtToPlainText(decoded), method: 'srt' }
  }
  return { pages: 0, text: decoded, method: 'plain' }
}
