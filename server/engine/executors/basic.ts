import { assembleJson, tryParseJsonObjectOrArray } from '../../../src/utils/jsonBuilderCore'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { resolveCachedMediaLocalPath } from '../../storage/mediaCache'
import { normalizeArtifactRefsInJson, normalizeArtifactRefsInString } from '../../storage/artifactStore'
import {
  dedupeJsonValueByUniqueKeys,
  extractStrictJson,
  mergeArraysWithUniqueKeys,
  parseVisualConfigUniqueKeys,
} from '../../agent/index'
import { listTasks } from '../../storage/taskStore'
import { exportArgumentDagMarkdown, parseArgumentDag } from '../../../src/utils/argumentDag'
import { looksLikeSrt, parseFileBuffer, srtToPlainText } from '../../utils/fileTextParser'
import {
  formatFileName,
  inferExtFromMime,
  paramStr,
  resolveSaveFileDir,
  type AutoExecuteResult,
  type ExecutorContext,
  type NodeExecutor,
} from '../llmClient'

async function execTextInput(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs, runId, onStreamText, onStepOutputs, runSubStep } = ctx
  void step; void resolvedInputs; void runId; void onStreamText; void onStepOutputs; void runSubStep
      const rawItems = paramStr(step, 'items')
      if (rawItems) {
        try {
          const parsed = JSON.parse(rawItems) as unknown
          if (Array.isArray(parsed) && parsed.length >= 2) {
            const kvMap: Record<string, string> = {}
            parsed.forEach((entry, idx) => {
              if (!entry || typeof entry !== 'object') return
              const obj = entry as Record<string, unknown>
              const k = String(obj.key ?? '').trim() || `${step.title.trim() || step.id}_${idx + 1}`
              kvMap[k] = String(obj.value ?? '')
            })
            const jsonText = JSON.stringify(kvMap, null, 2)
            return {
              handled: true,
              outputs: { TEXT: jsonText, ...kvMap },
              previewText: jsonText,
            }
          }
        } catch {
          /* fall back to single text */
        }
      }
      const text = String(step.params?.text ?? '')
      return { handled: true, outputs: { TEXT: text }, previewText: text }
}

async function execImageInput(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs, runId, onStreamText, onStepOutputs, runSubStep } = ctx
  void step; void resolvedInputs; void runId; void onStreamText; void onStepOutputs; void runSubStep
      const rawItems = paramStr(step, 'items')
      if (rawItems) {
        try {
          const parsed = JSON.parse(rawItems) as unknown
          if (Array.isArray(parsed) && parsed.length >= 2) {
            const kvMap: Record<string, string> = {}
            let firstImg = ''
            parsed.forEach((entry, idx) => {
              if (!entry || typeof entry !== 'object') return
              const obj = entry as Record<string, unknown>
              const k = String(obj.key ?? '').trim() || `${step.title.trim() || step.id}_${idx + 1}`
              const v = String(obj.value ?? '')
              kvMap[k] = v
              if (!firstImg && v.trim()) firstImg = v.trim()
            })
            return {
              handled: true,
              outputs: { IMAGE: firstImg, IMAGES_JSON: JSON.stringify(kvMap), ...kvMap },
              previewUrl: firstImg || undefined,
            }
          }
        } catch {
          /* fall back to single file */
        }
      }
      const file = String(step.params?.file ?? '')
      return { handled: true, outputs: { IMAGE: file }, previewUrl: file || undefined }
}

async function execPdfInput(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs } = ctx
  const incoming = (resolvedInputs.file ?? resolvedInputs.in ?? '').trim()

  // 优先处理上游输入口传入的文件/内容
  if (incoming) {
    // 1. 本地缓存媒体 URL（/api/media/...）
    const cachedLocal = resolveCachedMediaLocalPath(incoming)
    if (cachedLocal && existsSync(cachedLocal)) {
      const buf = await readFile(cachedLocal)
      const parsed = await parseFileBuffer(buf, cachedLocal, cachedLocal)
      return {
        handled: true,
        outputs: { TEXT: parsed.text, FILE: cachedLocal },
        previewText: parsed.text || undefined,
        logMessage: parsed.text.trim()
          ? `已解析输入文件（${parsed.pages > 0 ? `${parsed.pages} 页，` : ''}${parsed.text.length} 字）`
          : '输入文件未包含可提取文本',
      }
    }

    // 2. Data URL
    if (incoming.startsWith('data:')) {
      const b64Match = incoming.match(/^data:([^;]+);base64,(.+)$/s)
      if (b64Match) {
        const mime = b64Match[1].toLowerCase()
        const ext = mime.includes('pdf') ? '.pdf' : mime.includes('subrip') || mime.includes('srt') ? '.srt' : '.txt'
        const buf = Buffer.from(b64Match[2], 'base64')
        const parsed = await parseFileBuffer(buf, `input${ext}`)
        return {
          handled: true,
          outputs: { TEXT: parsed.text },
          previewText: parsed.text || undefined,
          logMessage: parsed.text.trim()
            ? `已解析输入文件（${parsed.pages > 0 ? `${parsed.pages} 页，` : ''}${parsed.text.length} 字）`
            : '输入文件未包含可提取文本',
        }
      }
    }

    // 3. HTTP(S) URL
    if (/^https?:\/\/\S+$/i.test(incoming)) {
      const resp = await fetch(incoming)
      if (!resp.ok) {
        throw new Error(`下载上游文件失败（HTTP ${resp.status}）`)
      }
      const cleanUrl = incoming.split(/[?#]/)[0]
      const buf = Buffer.from(await resp.arrayBuffer())
      const parsed = await parseFileBuffer(buf, cleanUrl)
      return {
        handled: true,
        outputs: { TEXT: parsed.text, FILE: incoming },
        previewText: parsed.text || undefined,
        logMessage: parsed.text.trim()
          ? `已解析远程文件（${parsed.pages > 0 ? `${parsed.pages} 页，` : ''}${parsed.text.length} 字）`
          : '远程文件未包含可提取文本',
      }
    }

    // 4. 本机文件路径
    if (!incoming.includes('\n') && incoming.length < 500 && existsSync(incoming)) {
      const buf = await readFile(incoming)
      const parsed = await parseFileBuffer(buf, incoming, incoming)
      return {
        handled: true,
        outputs: { TEXT: parsed.text, FILE: incoming },
        previewText: parsed.text || undefined,
        logMessage: parsed.text.trim()
          ? `已解析输入文件（${parsed.pages > 0 ? `${parsed.pages} 页，` : ''}${parsed.text.length} 字）`
          : '输入文件未包含可提取文本',
      }
    }

    // 5. 直接传入的内联文本 / SRT 内容
    const plain = looksLikeSrt(incoming) ? srtToPlainText(incoming) : incoming
    return {
      handled: true,
      outputs: { TEXT: plain },
      previewText: plain || undefined,
      logMessage: looksLikeSrt(incoming)
        ? `已将 SRT 转为纯文本（${plain.length} 字）`
        : `已输出文本（${plain.length} 字）`,
    }
  }

  // 无上游输入：使用节点内选择/拖入的文件
  const filePath = paramStr(step, 'filePath').trim()
  let text = String(step.params?.text ?? '')
  let pages = Number(step.params?.pages ?? 0)
  if (!text.trim() && filePath && existsSync(filePath)) {
    const buf = await readFile(filePath)
    const parsed = await parseFileBuffer(buf, filePath, filePath)
    text = parsed.text
    pages = parsed.pages
  }
  return {
    handled: true,
    outputs: {
      TEXT: text,
      ...(filePath ? { FILE: filePath } : {}),
    },
    previewText: text || undefined,
    logMessage: text.trim()
      ? `文件已输出（${pages > 0 ? `${pages} 页，` : ''}${text.length} 字）`
      : '文件未包含可提取文本',
  }
}

async function execPromptTemplate(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs, runId, onStreamText, onStepOutputs, runSubStep } = ctx
  void step; void resolvedInputs; void runId; void onStreamText; void onStepOutputs; void runSubStep
      const template = String(step.params?.template ?? '')
      const defaultInput = resolvedInputs.text ?? Object.values(resolvedInputs)[0] ?? ''
      let hasPlaceholder = false
      const rendered = template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (match, rawKey: string) => {
        const key = rawKey.trim()
        if (key === '输入') {
          if (Object.keys(resolvedInputs).length === 0) return match
          hasPlaceholder = true
          return defaultInput
        }
        if (Object.prototype.hasOwnProperty.call(resolvedInputs, key)) {
          hasPlaceholder = true
          return resolvedInputs[key] ?? ''
        }
        return match
      })

      const finalText = hasPlaceholder
        ? rendered
        : defaultInput
          ? `${template}\n${defaultInput}`
          : template
      return { handled: true, outputs: { TEXT: finalText }, previewText: finalText }
}

async function execPreview(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs, runId, onStreamText, onStepOutputs, runSubStep } = ctx
  void step; void resolvedInputs; void runId; void onStreamText; void onStepOutputs; void runSubStep
      let image = resolvedInputs.image
      let images: string[] = []
      let video = resolvedInputs.video
      let audio = resolvedInputs.audio
      let html = resolvedInputs.html
      let text = resolvedInputs.text
      const unified = resolvedInputs.in

      const isSingleImageToken = (raw: string): boolean => {
        const t = raw.trim()
        if (!t || /\s/.test(t)) return false
        const low = t.toLowerCase()
        const clean = low.split(/[?#]/)[0]
        return (
          low.startsWith('data:image/') ||
          /^(?:https?:\/\/[^\s]+)?\/api\/media\/(?:ima|img)-[a-z0-9_-]+$/i.test(clean) ||
          /\.(png|jpg|jpeg|webp|gif|svg|bmp|avif)$/.test(clean)
        )
      }

      if (unified && !image && !video && !audio && !html && !text) {
        const trimmed = unified.trim()
        const lines = trimmed
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
        const isSingleToken = Boolean(trimmed) && !/\s/.test(trimmed)
        const lower = trimmed.toLowerCase()
        const cleanUrl = lower.split(/[?#]/)[0]
        if (lines.length > 1 && lines.every((l) => isSingleImageToken(l))) {
          images = lines
          image = lines[0]
        } else if (
          isSingleToken &&
          (lower.startsWith('data:video/') ||
            /^(?:https?:\/\/[^\s]+)?\/api\/media\/vid-[a-z0-9_-]+$/i.test(cleanUrl) ||
            /\.(mp4|webm|mov|m4v)$/.test(cleanUrl))
        ) {
          video = trimmed
        } else if (
          isSingleToken &&
          (lower.startsWith('data:audio/') ||
            /^(?:https?:\/\/[^\s]+)?\/api\/media\/aud-[a-z0-9_-]+$/i.test(cleanUrl) ||
            /\.(mp3|wav|ogg|m4a|flac)$/.test(cleanUrl))
        ) {
          audio = trimmed
        } else if (
          isSingleToken &&
          (lower.startsWith('data:text/html') ||
            /^(?:https?:\/\/[^\s]+)?\/api\/media\/htm-[a-z0-9_-]+$/i.test(cleanUrl) ||
            /\.html?$/.test(cleanUrl))
        ) {
          html = trimmed
        } else if (isSingleImageToken(trimmed)) {
          image = trimmed
        } else {
          text = unified
        }
      }

      const passthrough = video || html || (images.length > 1 ? images.join('\n') : image) || audio || text || unified || ''
      return {
        handled: true,
        outputs: {
          ...(passthrough ? { OUT: passthrough } : {}),
          ...(image ? { IMAGE: image } : {}),
          ...(images.length > 1 ? { IMAGES: JSON.stringify(images) } : {}),
          ...(video ? { VIDEO: video } : {}),
          ...(audio ? { AUDIO: audio } : {}),
          ...(html ? { HTML: html } : {}),
          ...(text ? { TEXT: text } : {}),
        },
        previewUrl: image || '',
        previewText: text || '',
        logMessage: video
          ? '已更新视频预览'
          : images.length > 1
            ? `已更新图片预览（${images.length} 张）`
            : image
              ? '已更新图片预览'
              : audio
                ? '已更新语音预览'
                : '已更新文本预览',
      }
}

function enforceLockedJsonPreviewFields(
  value: unknown,
  visualConfigRaw: string,
  nodeTitle: string,
): { ok: true; value: unknown } | { ok: false; error: string } {
  if (!visualConfigRaw.trim()) return { ok: true, value }
  try {
    const cfg = JSON.parse(visualConfigRaw) as {
      locked?: unknown
      sourcePath?: string
      selectedFields?: unknown
      fieldLabels?: Record<string, string>
    }
    if (cfg?.locked !== true || !Array.isArray(cfg.selectedFields) || cfg.selectedFields.length === 0) {
      return { ok: true, value }
    }
    const lockedFields = cfg.selectedFields
      .map((f) => (typeof f === 'string' ? f.trim() : ''))
      .filter(Boolean)
    if (lockedFields.length === 0) return { ok: true, value }
    const allowedTopKeys = new Set(lockedFields.map((f) => f.split('.')[0]))

    const filterArray = (arr: unknown[]): { ok: true; arr: unknown[] } | { ok: false; error: string } => {
      let matchedAny = false
      let hadObject = false
      const extraKeys = new Set<string>()
      const next = arr.map((item) => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) return item
        hadObject = true
        const filtered: Record<string, unknown> = {}
        for (const [k, v] of Object.entries(item as Record<string, unknown>)) {
          if (allowedTopKeys.has(k)) {
            filtered[k] = v
            matchedAny = true
          } else {
            extraKeys.add(k)
          }
        }
        return filtered
      })
      if (hadObject && !matchedAny && extraKeys.size > 0) {
        const allowedDesc = lockedFields
          .map((f) => {
            const label = cfg.fieldLabels?.[f]?.trim()
            return label ? `${f}(${label})` : f
          })
          .join('、')
        return {
          ok: false,
          error: `JSON 预览「${nodeTitle}」已锁定字段，禁止新增列（上游输出字段 ${Array.from(extraKeys).slice(0, 6).join('、')} 均不在锁定列中）。请按已锁定字段输出：${allowedDesc}`,
        }
      }
      return { ok: true, arr: next }
    }

    if (Array.isArray(value)) {
      const res = filterArray(value)
      return 'error' in res ? { ok: false, error: res.error } : { ok: true, value: res.arr }
    }
    if (value && typeof value === 'object') {
      const cloned = JSON.parse(JSON.stringify(value)) as Record<string, unknown>
      const sourcePath = typeof cfg.sourcePath === 'string' ? cfg.sourcePath.trim() : ''
      if (sourcePath) {
        const segs = sourcePath.split('.').filter(Boolean)
        let cur: Record<string, unknown> = cloned
        for (let i = 0; i < segs.length - 1; i += 1) {
          const nextObj = cur[segs[i]]
          if (!nextObj || typeof nextObj !== 'object' || Array.isArray(nextObj)) return { ok: true, value }
          cur = nextObj as Record<string, unknown>
        }
        const last = segs[segs.length - 1]
        if (Array.isArray(cur[last])) {
          const res = filterArray(cur[last] as unknown[])
          if ('error' in res) return { ok: false, error: res.error }
          cur[last] = res.arr
          return { ok: true, value: cloned }
        }
      } else {
        for (const [k, v] of Object.entries(cloned)) {
          if (Array.isArray(v)) {
            const res = filterArray(v)
            if ('error' in res) return { ok: false, error: res.error }
            cloned[k] = res.arr
            return { ok: true, value: cloned }
          }
        }
      }
    }
  } catch {
    /* ignore malformed visualConfig */
  }
  return { ok: true, value }
}

async function execJsonPreview(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs, runId, onStreamText, onStepOutputs, runSubStep } = ctx
  void runId; void onStreamText; void onStepOutputs; void runSubStep
      const isCacheMode = step.params?.cacheMode === true
      const existingRaw = isCacheMode ? paramStr(step, '__existingCacheJson', '').trim() : ''
      const raw = (resolvedInputs.in ?? resolvedInputs.text ?? '').trim()
      const visualCfgOut = (resolvedInputs.visualConfig ?? '').trim() || paramStr(step, 'visualConfig')

      if (isCacheMode && !raw) {
        const normalizedExisting = existingRaw
          ? (() => {
              const ex = extractStrictJson(existingRaw)
              return ex.ok
                ? JSON.stringify(normalizeArtifactRefsInJson(ex.value), null, 2)
                : normalizeArtifactRefsInString(existingRaw)
            })()
          : ''
        return {
          handled: true,
          outputs: {
            ...(normalizedExisting ? { OUT: normalizedExisting, JSON: normalizedExisting, TEXT: normalizedExisting } : {}),
            ...(visualCfgOut ? { VISUAL_CONFIG: visualCfgOut } : {}),
          },
          previewText: normalizedExisting || undefined,
          logMessage: normalizedExisting ? '缓存模式：保留已有数据' : '缓存为空',
        }
      }

      const extracted = extractStrictJson(raw)
      const { uniqueKeys, sourcePath } = parseVisualConfigUniqueKeys(visualCfgOut)
      let nextValue: unknown = extracted.ok ? extracted.value : undefined
      let formatted = extracted.ok ? extracted.formatted : normalizeArtifactRefsInString(raw)
      let dedupRemoved = 0
      if (extracted.ok) {
        const enforced = enforceLockedJsonPreviewFields(extracted.value, visualCfgOut, step.title || 'JSON 预览')
        if ('error' in enforced) {
          throw new Error(enforced.error)
        }
        const deduped = dedupeJsonValueByUniqueKeys(enforced.value, uniqueKeys, sourcePath)
        nextValue = normalizeArtifactRefsInJson(deduped.value)
        dedupRemoved = deduped.removed
        formatted = JSON.stringify(nextValue, null, 2)
      }

      let logMessage = extracted.ok
        ? dedupRemoved > 0
          ? `已更新 JSON 预览（按唯一键去重 ${dedupRemoved} 条）`
          : '已更新 JSON 预览'
        : '已更新文本预览'
      if (isCacheMode && existingRaw && extracted.ok) {
        const existingExtracted = extractStrictJson(existingRaw)
        if (existingExtracted.ok && Array.isArray(existingExtracted.value) && Array.isArray(nextValue)) {
          const normalizedExistingList = normalizeArtifactRefsInJson(existingExtracted.value)
          if (nextValue.length === 0) {
            formatted = JSON.stringify(normalizedExistingList, null, 2)
            logMessage = `缓存模式：上游为空，已保留原有 ${normalizedExistingList.length} 条数据`
          } else {
            const { items: merged, added, skipped } = mergeArraysWithUniqueKeys(
              normalizedExistingList,
              nextValue,
              uniqueKeys,
            )
            formatted = JSON.stringify(normalizeArtifactRefsInJson(merged), null, 2)
            logMessage = `缓存模式：已追加 ${added} 条${skipped > 0 ? `（去重跳过 ${skipped} 条）` : ''}（共 ${merged.length} 条）`
          }
        }
      }

      return {
        handled: true,
        outputs: {
          ...(formatted ? { OUT: formatted, JSON: formatted, TEXT: formatted } : {}),
          ...(visualCfgOut ? { VISUAL_CONFIG: visualCfgOut } : {}),
        },
        previewText: formatted || undefined,
        logMessage,
      }
}

async function execSaveFile(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs, runId, onStreamText, onStepOutputs, runSubStep } = ctx
  void step; void resolvedInputs; void runId; void onStreamText; void onStepOutputs; void runSubStep
      const nodeDir = String(step.params?.directory ?? '').trim()
      const dir = resolveSaveFileDir(nodeDir)
      const naming = String(step.params?.naming ?? '{date}-{index}')
      await mkdir(dir, { recursive: true })

      // 收集所有连入的多媒体 / 文件（支持多连接 files#... 端口，同时兼容旧版 image/video/audio/html/text 端口）
      const incomingItems: Array<{ slot: string; value: string }> = []
      const seenValues = new Set<string>()
      const addCandidate = (slot: string, raw?: string) => {
        const val = (raw ?? '').trim()
        if (!val) return
        // 支持多行纯媒体地址列表（例如 ReAct「结果」端口输出多张图片 URL）
        const lines = val
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
        if (
          lines.length > 1 &&
          lines.every(
            (l) =>
              !/\s/.test(l) &&
              (/^(?:https?:\/\/|\/api\/media\/|data:(?:image|video|audio|text\/html))/i.test(l) ||
                /^[a-zA-Z]:[\\/]/.test(l)),
          )
        ) {
          lines.forEach((line, idx) => {
            if (!seenValues.has(line)) {
              seenValues.add(line)
              incomingItems.push({ slot: `${slot}#${idx + 1}`, value: line })
            }
          })
          return
        }
        if (seenValues.has(val)) return
        seenValues.add(val)
        incomingItems.push({ slot, value: val })
      }

      for (const [k, v] of Object.entries(resolvedInputs)) {
        if (k.startsWith('files#') || k === 'files') {
          addCandidate(k, v)
        }
      }
      for (const legacyKey of ['video', 'html', 'audio', 'image', 'text', 'in']) {
        if (resolvedInputs[legacyKey]) {
          addCandidate(legacyKey, resolvedInputs[legacyKey])
        }
      }

      if (incomingItems.length === 0) {
        throw new Error('「保存文件」未收到任何可保存的输入内容')
      }

      const savedPaths: string[] = []
      const usedPaths = new Set<string>()
      const allocPath = (ext: string, idx: number): string => {
        let candidate = join(dir, formatFileName(naming, ext, incomingItems.length > 1 ? idx : undefined))
        let dup = 2
        while (usedPaths.has(candidate)) {
          candidate = join(dir, formatFileName(`${naming}-${dup}`, ext, incomingItems.length > 1 ? idx : undefined))
          dup += 1
        }
        usedPaths.add(candidate)
        return candidate
      }

      for (let i = 0; i < incomingItems.length; i += 1) {
        const val = incomingItems[i].value
        const seq = i + 1

        // 1. 本地缓存媒体 URL（/api/media/...）直接从磁盘读取保存，保留真实扩展名（mp4 / html / png / mp3 等）
        const localCached = resolveCachedMediaLocalPath(val)
        if (localCached && existsSync(localCached)) {
          const extMatch = localCached.match(/\.([a-zA-Z0-9]{1,8})$/)
          const ext = extMatch ? extMatch[1].toLowerCase() : 'bin'
          const filePath = allocPath(ext, seq)
          await writeFile(filePath, await readFile(localCached))
          savedPaths.push(filePath)
          continue
        }

        // 2. Data URL（支持视频 / 音频 / 图片 / HTML / 任意二进制）
        if (val.startsWith('data:')) {
          const b64Match = val.match(/^data:([^;]+);base64,(.+)$/s)
          if (b64Match) {
            const ext = inferExtFromMime(b64Match[1], 'bin')
            const filePath = allocPath(ext, seq)
            await writeFile(filePath, Buffer.from(b64Match[2], 'base64'))
            savedPaths.push(filePath)
            continue
          }
          const rawMatch = val.match(/^data:([^,;]+),(.*)$/s)
          if (rawMatch) {
            const ext = inferExtFromMime(rawMatch[1], 'txt')
            const filePath = allocPath(ext, seq)
            await writeFile(filePath, decodeURIComponent(rawMatch[2]), 'utf-8')
            savedPaths.push(filePath)
            continue
          }
        }

        // 3. 远程 HTTP(S) URL
        if (/^https?:\/\/\S+$/i.test(val)) {
          const resp = await fetch(val)
          if (resp.ok) {
            const ct = resp.headers.get('content-type') || ''
            const cleanUrl = val.split(/[?#]/)[0]
            const urlExtMatch = cleanUrl.match(/\.([a-zA-Z0-9]{1,6})$/)
            const ext = inferExtFromMime(ct, urlExtMatch ? urlExtMatch[1].toLowerCase() : 'bin')
            const arr = await resp.arrayBuffer()
            const filePath = allocPath(ext, seq)
            await writeFile(filePath, Buffer.from(arr))
            savedPaths.push(filePath)
            continue
          }
        }

        // 4. 本机已有文件路径直接复制
        if (!val.includes('\n') && val.length < 320 && existsSync(val)) {
          try {
            const buf = await readFile(val)
            const extMatch = val.match(/\.([a-zA-Z0-9]{1,8})$/)
            const ext = extMatch ? extMatch[1].toLowerCase() : 'bin'
            const filePath = allocPath(ext, seq)
            await writeFile(filePath, buf)
            savedPaths.push(filePath)
            continue
          } catch {
            /* fall through to text save */
          }
        }

        // 5. 原始 HTML / JSON / 文本内容
        let ext = 'txt'
        if (/^\s*(?:<!doctype\s+html|<html[\s>])/i.test(val)) {
          ext = 'html'
        } else if ((val.startsWith('{') && val.endsWith('}')) || (val.startsWith('[') && val.endsWith(']'))) {
          try {
            JSON.parse(val)
            ext = 'json'
          } catch {
            ext = 'txt'
          }
        }
        const filePath = allocPath(ext, seq)
        await writeFile(filePath, val, 'utf-8')
        savedPaths.push(filePath)
      }

      return {
        handled: true,
        outputs: {
          FILE: savedPaths[0],
          FILES: JSON.stringify(savedPaths),
        },
        previewText: savedPaths.join('\n'),
        logMessage:
          savedPaths.length === 1
            ? `已保存文件到 ${savedPaths[0]}`
            : `已保存 ${savedPaths.length} 个文件到 ${dir}`,
      }
}

async function execTextTree(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs, runId, onStreamText, onStepOutputs, runSubStep } = ctx
  void step; void resolvedInputs; void runId; void onStreamText; void onStepOutputs; void runSubStep
      interface TreeNode {
        id: string
        title: string
        content: string
        locked?: boolean
        children?: TreeNode[]
      }
      const rawJson = paramStr(step, 'treeJson', '[]')
      let nodes: TreeNode[] = []
      try {
        const parsed = JSON.parse(rawJson) as unknown
        if (Array.isArray(parsed)) nodes = parsed as TreeNode[]
      } catch {
        nodes = []
      }
      const renderMd = (list: TreeNode[], depth = 1): string[] => {
        const out: string[] = []
        for (const item of list) {
          const hashes = '#'.repeat(Math.min(6, depth))
          if (item.title?.trim()) out.push(`${hashes} ${item.title.trim()}`)
          if (item.content?.trim()) out.push(item.content.trim())
          if (Array.isArray(item.children) && item.children.length > 0) {
            out.push(...renderMd(item.children, depth + 1))
          }
        }
        return out
      }
      const markdown = renderMd(nodes).join('\n\n')
      const jsonOut = JSON.stringify(nodes, null, 2)
      return {
        handled: true,
        outputs: { TEXT: markdown, JSON: jsonOut, OUT: markdown },
        previewText: markdown || jsonOut,
        logMessage: `文本树已输出（${markdown.length} 字）`,
      }
}

async function execTaskList(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs, runId, onStreamText, onStepOutputs, runSubStep } = ctx
  void step; void resolvedInputs; void runId; void onStreamText; void onStepOutputs; void runSubStep
      const tableName = paramStr(step, 'tableName') || step.title || '任务列表'
      const stateFilter = paramStr(step, 'stateFilter')
      const items = listTasks({
        tableName,
        state: stateFilter && stateFilter !== 'all' ? stateFilter : undefined,
      })
      const jsonStr = JSON.stringify(items, null, 2)
      return {
        handled: true,
        outputs: { JSON: jsonStr, TEXT: jsonStr, OUT: jsonStr },
        previewText: jsonStr,
        logMessage: `任务列表「${tableName}」共 ${items.length} 条任务`,
      }
}

async function execArgumentDag(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step } = ctx
  const dag = parseArgumentDag(paramStr(step, 'dagJson'))
  const textOut = dag.article.trim() || exportArgumentDagMarkdown(dag)
  const jsonOut = JSON.stringify(dag, null, 2)
  return {
    handled: true,
    outputs: { TEXT: textOut, JSON: jsonOut, OUT: textOut },
    previewText: textOut || jsonOut,
    logMessage: `论点树已输出（${dag.nodes.length} 节点 · ${textOut.length} 字）`,
  }
}

async function execJsonBuilder(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs } = ctx
  const titles: Record<string, string> = JSON.parse(paramStr(step, '__sourceTitles', '{}'))
  const values = new Map<string, unknown>()
  const fields: Array<{ sourceNodeId: string; label: string }> = []
  // 一个连线可同时拥有端口名、节点名等别名，只按实际来源端口组装一次。
  const links = Object.entries(step.inputs).filter(([key]) => key.startsWith('in#'))
  for (const [key, [id, port]] of links) {
    const raw = resolvedInputs[key]
    if (raw === undefined) continue
    const sourceNodeId = id + '::' + port
    if (values.has(sourceNodeId)) continue
    const parsed = tryParseJsonObjectOrArray(raw)
    const value = parsed.ok ? parsed.value : raw
    values.set(sourceNodeId, value)
    if (!values.has(id)) values.set(id, value)
    const title = titles[id] || id
    const multiple = links.some(([, [otherId, otherPort]]) => otherId === id && otherPort !== port)
    fields.push({ sourceNodeId, label: multiple ? title + '.' + port : title })
  }
  const legacyValue = !links.length && Object.values(resolvedInputs).find((val) => val.trim())
  const json = legacyValue || assembleJson(step.params.schemaJson, fields, values).json || '{}'
  return {
    handled: true,
    outputs: { JSON: json, OUT: json, TEXT: json },
    previewText: json,
    logMessage: 'JSON 组装已输出',
  }
}

export const basicExecutors: Record<string, NodeExecutor> = {
  'text-input': execTextInput,
  'image-input': execImageInput,
  'pdf-input': execPdfInput,
  'json-builder': execJsonBuilder,
  'prompt-template': execPromptTemplate,
  preview: execPreview,
  'json-preview': execJsonPreview,
  'save-file': execSaveFile,
  'text-tree': execTextTree,
  'argument-dag': execArgumentDag,
  'task-list': execTaskList,
}
