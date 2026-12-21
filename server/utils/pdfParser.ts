import { extractText } from 'unpdf'

export interface ParsedPdfResult {
  pages: number
  text: string
  pageTexts: string[]
}

/**
 * 从 PDF Buffer 中提取全部内嵌文本（按页提取并清理多余空行）。
 */
export async function extractPdfTextFromBuffer(buffer: Buffer | Uint8Array): Promise<ParsedPdfResult> {
  const bytes = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength).slice()
  const { totalPages, text } = await extractText(bytes, { mergePages: false })
  const rawPages = Array.isArray(text) ? text : [text]
  const pageTexts = rawPages.map((p) => String(p ?? '').replace(/\r\n/g, '\n').trim())
  const merged = pageTexts
    .filter((p) => p.length > 0)
    .join('\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return {
    pages: totalPages,
    text: merged,
    pageTexts,
  }
}
