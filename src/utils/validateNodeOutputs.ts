export function validateTypedOutputs(stepTitle: string, outputs: Record<string, string>) {
  const check = (port: 'VIDEO' | 'HTML' | 'IMAGE' | 'AUDIO', raw?: string) => {
    const val = (raw ?? '').trim()
    if (!val) return
    const firstLine = val.split(/\r?\n/)[0].trim()
    const lower = firstLine.toLowerCase()
    const clean = lower.split(/[?#]/)[0]
    const isHtml =
      lower.startsWith('data:text/html') ||
      /\/api\/media\/htm-/i.test(clean) ||
      /\.html?$/.test(clean) ||
      /^<!doctype\s+html|^<html[\s>]/i.test(firstLine)
    const isVideo =
      lower.startsWith('data:video/') ||
      /\/api\/media\/vid-/i.test(clean) ||
      /\.(mp4|webm|mov|m4v|mkv|avi)$/.test(clean)
    const isAudio =
      lower.startsWith('data:audio/') ||
      /\/api\/media\/aud-/i.test(clean) ||
      /\.(mp3|wav|ogg|m4a|flac|aac)$/.test(clean)
    const isImage =
      lower.startsWith('data:image/') ||
      /\/api\/media\/(?:ima|img)-/i.test(clean) ||
      /\.(png|jpg|jpeg|webp|gif|svg|bmp|avif)$/.test(clean)

    if (port === 'VIDEO' && (isHtml || isImage || isAudio)) {
      throw new Error(`端口类型校验失败：节点「${stepTitle}」的 VIDEO 输出口禁止输出非视频数据（${firstLine.slice(0, 80)}）`)
    }
    if (port === 'HTML' && (isVideo || isImage || isAudio)) {
      throw new Error(`端口类型校验失败：节点「${stepTitle}」的 HTML 输出口禁止输出非 HTML 数据（${firstLine.slice(0, 80)}）`)
    }
    if (port === 'IMAGE' && (isHtml || isVideo || isAudio)) {
      throw new Error(`端口类型校验失败：节点「${stepTitle}」的 IMAGE 输出口禁止输出非图片数据（${firstLine.slice(0, 80)}）`)
    }
    if (port === 'AUDIO' && (isHtml || isVideo || isImage)) {
      throw new Error(`端口类型校验失败：节点「${stepTitle}」的 AUDIO 输出口禁止输出非音频数据（${firstLine.slice(0, 80)}）`)
    }
  }
  check('VIDEO', outputs.VIDEO)
  check('HTML', outputs.HTML)
  check('IMAGE', outputs.IMAGE)
  check('AUDIO', outputs.AUDIO)
}

