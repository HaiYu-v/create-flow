import { getCurrentNodeDirScope } from '../storage/mediaCache'
import { spawn } from 'node:child_process'
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts'

const TTS_TRIM_FILTER =
  'silenceremove=start_periods=1:start_duration=0:start_threshold=-40dB:start_silence=0.1:detection=peak,areverse,silenceremove=start_periods=1:start_duration=0:start_threshold=-40dB:start_silence=0.1:detection=peak,areverse'

/** 用 ffmpeg silenceremove 自动裁掉 TTS 音频首尾静音（前后各保留 100ms 自然缓冲），失败时静默回退原音频 */
export function trimTtsSilence(input: Buffer): Promise<Buffer> {
  if (input.byteLength === 0) return Promise.resolve(input)
  return new Promise((resolve) => {
    const child = spawn(
      'ffmpeg',
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        'pipe:0',
        '-af',
        TTS_TRIM_FILTER,
        '-c:a',
        'libmp3lame',
        '-b:a',
        '64k',
        '-f',
        'mp3',
        'pipe:1',
      ],
      { windowsHide: true, signal: getCurrentNodeDirScope()?.signal },
    )
    const chunks: Buffer[] = []
    let settled = false
    const done = (out: Buffer) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(out)
    }
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL')
      } catch {
        /* ignore */
      }
      done(input)
    }, 15_000)

    child.stdout.on('data', (d: Buffer) => chunks.push(d))
    child.on('error', () => done(input))
    child.on('close', (code) => {
      if (code === 0 && chunks.length > 0) {
        const out = Buffer.concat(chunks)
        if (out.byteLength > 256) {
          done(out)
          return
        }
      }
      done(input)
    })
    child.stdin.on('error', () => {
      /* ignore EPIPE if ffmpeg exits early */
    })
    child.stdin.end(input)
  })
}

export interface TtsVoiceInfo {
  id: string
  name: string
  locale: string
  gender: string
}

const ZH_VOICE_LABELS: Record<string, string> = {
  'zh-CN-XiaoxiaoNeural': '晓晓（女 · 温暖自然）',
  'zh-CN-XiaoyiNeural': '晓伊（女 · 活泼亲切）',
  'zh-CN-YunjianNeural': '云健（男 · 沉稳激情）',
  'zh-CN-YunxiNeural': '云希（男 · 阳光青年）',
  'zh-CN-YunxiaNeural': '云夏（男 · 少年可爱）',
  'zh-CN-YunyangNeural': '云扬（男 · 新闻播音）',
  'zh-CN-liaoning-XiaobeiNeural': '晓北（女 · 东北方言）',
  'zh-CN-shaanxi-XiaoniNeural': '晓妮（女 · 陕西方言）',
  'zh-HK-HiuGaaiNeural': '晓佳（女 · 粤语）',
  'zh-HK-HiuMaanNeural': '晓曼（女 · 粤语）',
  'zh-HK-WanLungNeural': '云龙（男 · 粤语）',
  'zh-TW-HsiaoChenNeural': '晓臻（女 · 台湾）',
  'zh-TW-HsiaoYuNeural': '晓雨（女 · 台湾）',
  'zh-TW-YunJheNeural': '云哲（男 · 台湾）',
}

let cachedVoices: TtsVoiceInfo[] | null = null
let cachedAt = 0
const VOICE_TTL_MS = 10 * 60 * 1000

function localeRank(locale: string): number {
  const lc = locale.toLowerCase()
  if (lc === 'zh-cn') return 0
  if (lc.startsWith('zh-')) return 1
  if (lc === 'en-us') return 2
  if (lc.startsWith('en-')) return 3
  if (lc.startsWith('ja-')) return 4
  return 5
}

export async function listEdgeVoices(forceRefresh = false): Promise<TtsVoiceInfo[]> {
  if (!forceRefresh && cachedVoices && Date.now() - cachedAt < VOICE_TTL_MS) {
    return cachedVoices
  }
  const tts = new MsEdgeTTS()
  const raw = await tts.getVoices()
  const list: TtsVoiceInfo[] = raw
    .filter((v) => Boolean(v.ShortName))
    .map((v) => {
      const id = v.ShortName
      const locale = v.Locale || ''
      const gender = v.Gender || ''
      const friendly =
        ZH_VOICE_LABELS[id] ||
        `${id}${gender ? ` (${gender === 'Female' ? '女' : gender === 'Male' ? '男' : gender})` : ''}`
      return {
        id,
        name: friendly,
        locale,
        gender,
      }
    })
    .sort((a, b) => {
      const ra = localeRank(a.locale)
      const rb = localeRank(b.locale)
      if (ra !== rb) return ra - rb
      return a.id.localeCompare(b.id)
    })

  cachedVoices = list
  cachedAt = Date.now()
  return list
}

export async function synthesizeEdgeTts(options: {
  text: string
  voice?: string
  rate?: string
  pitch?: string
  volume?: string
}): Promise<Buffer> {
  const text = options.text.trim()
  if (!text) {
    throw new Error('合成文本不能为空')
  }
  const voice = options.voice?.trim() || 'zh-CN-XiaoxiaoNeural'
  const tts = new MsEdgeTTS()
  await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3)
  const prosody: { rate?: string; pitch?: string; volume?: string } = {}
  if (options.rate?.trim()) prosody.rate = options.rate.trim()
  if (options.pitch?.trim()) prosody.pitch = options.pitch.trim()
  if (options.volume?.trim()) prosody.volume = options.volume.trim()

  const { audioStream } = tts.toStream(text, Object.keys(prosody).length > 0 ? prosody : undefined)
  const chunks: Buffer[] = []
  for await (const chunk of audioStream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  const buf = Buffer.concat(chunks)
  if (buf.byteLength === 0) {
    throw new Error('Edge TTS 未返回有效音频数据')
  }
  return await trimTtsSilence(buf)
}

export async function synthesizeOpenAiTts(options: {
  text: string
  baseURL: string
  apiKey: string
  model?: string
  voice?: string
}): Promise<Buffer> {
  const text = options.text.trim()
  if (!text) throw new Error('合成文本不能为空')
  const base = options.baseURL.trim().replace(/\/+$/, '')
  if (!base) throw new Error('请填写 TTS API 地址')
  const endpoint = base.endsWith('/audio/speech') ? base : `${base}/audio/speech`

  const resp = await fetch(endpoint, {
    signal: getCurrentNodeDirScope()?.signal,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(options.apiKey ? { Authorization: `Bearer ${options.apiKey}` } : {}),
    },
    body: JSON.stringify({
      model: options.model?.trim() || 'tts-1',
      voice: options.voice?.trim() || 'alloy',
      input: text,
      response_format: 'mp3',
    }),
  })

  if (!resp.ok) {
    const detail = await resp.text().catch(() => `HTTP ${resp.status}`)
    throw new Error(`TTS API 返回错误 (${resp.status}): ${detail.slice(0, 200)}`)
  }
  const arr = await resp.arrayBuffer()
  const buf = Buffer.from(arr)
  if (buf.byteLength === 0) {
    throw new Error('TTS API 未返回有效音频数据')
  }
  return await trimTtsSilence(buf)
}
