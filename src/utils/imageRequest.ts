import type { PlanStep } from '../types/plan'

export const resolveExactImageSize = (r: string, c: string): string => {
  const table: Record<string, Record<string, string>> = {
    '1K': {
      '1:1': '1024x1024',
      '4:3': '1152x864',
      '3:4': '864x1152',
      '16:9': '1280x720',
      '9:16': '720x1280',
      '3:2': '1248x832',
      '2:3': '832x1248',
    },
    '2K': {
      '1:1': '2048x2048',
      '4:3': '2048x1536',
      '3:4': '1536x2048',
      '16:9': '2560x1440',
      '9:16': '1440x2560',
      '3:2': '2304x1536',
      '2:3': '1536x2304',
    },
    '4K': {
      '1:1': '4096x4096',
      '4:3': '4096x3072',
      '3:4': '3072x4096',
      '16:9': '3840x2160',
      '9:16': '2160x3840',
      '3:2': '3840x2560',
      '2:3': '2560x3840',
    },
  }
  const tier = table[c] ?? table['1K']
  if (tier[r]) return tier[r]
  // 动态解析任意自定义比例（如 21:9 / 5:4），按 16 像素对齐
  const m = r.match(/^(\d+(?:\.\d+)?)\s*[:xX]\s*(\d+(?:\.\d+)?)$/)
  if (m) {
    const rw = Number(m[1])
    const rh = Number(m[2])
    if (rw > 0 && rh > 0) {
      const baseArea = c === '4K' ? 3840 * 2160 : c === '2K' ? 2048 * 1536 : 1024 * 1024
      const h = Math.max(256, Math.round(Math.sqrt(baseArea * (rh / rw)) / 16) * 16)
      const w = Math.max(256, Math.round((h * (rw / rh)) / 16) * 16)
      return `${w}x${h}`
    }
  }
  return tier['1:1']
}

export function imageInputs(step: PlanStep, resolvedInputs: Record<string, string>, builtinPrompt = '') {
  const refImages: string[] = []
  for (const [k, v] of Object.entries(resolvedInputs ?? {})) {
    if ((k === 'images' || k.startsWith('images#')) && typeof v === 'string' && v.trim()) {
      for (const part of v.split(/\r?\n/)) {
        if (part.trim()) refImages.push(part.trim())
      }
    }
  }
  const staticRefs = String(step.params.refImages ?? '')
  if (staticRefs) {
    try {
      const parsed = JSON.parse(staticRefs) as string[]
      if (Array.isArray(parsed)) {
        for (const u of parsed) {
          if (typeof u === 'string' && u.trim()) refImages.push(u.trim())
        }
      }
    } catch {
      /* ignore */
    }
  }
  const basePrompt = [builtinPrompt, String(step.params.basePrompt ?? '').trim()].filter(Boolean).join('\n')
  const dynPrompt = (resolvedInputs.prompt ?? '').trim()
  let finalPrompt = dynPrompt
  if (basePrompt) {
    if (!dynPrompt) {
      finalPrompt = basePrompt
    } else if (/\{\{\s*(?:输入|input|prompt|desc|提示词)\s*\}\}/i.test(basePrompt)) {
      finalPrompt = basePrompt.replace(/\{\{\s*(?:输入|input|prompt|desc|提示词)\s*\}\}/gi, dynPrompt)
    } else if (dynPrompt.includes(basePrompt)) {
      finalPrompt = dynPrompt
    } else {
      finalPrompt = `${basePrompt}\n${dynPrompt}`
    }
  }
  return { finalPrompt, refImages }
}
