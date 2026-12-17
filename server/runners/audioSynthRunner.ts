import { writeFile } from 'node:fs/promises'
import { extname } from 'node:path'
import {
  cacheMediaBuffer,
  registerExistingMediaFile,
  resolveStructuredMaterialPath,
} from '../storage/mediaCache'

export type SfxPreset =
  | 'whoosh'
  | 'pop'
  | 'chime'
  | 'click'
  | 'riser'
  | 'success'
  | 'impact'
  | 'typing'

export type BgmStyle =
  | 'lofi'
  | 'tech'
  | 'ambient'
  | 'upbeat'
  | 'cinematic'
  | 'suspense'

export const SFX_PRESETS: readonly SfxPreset[] = [
  'whoosh',
  'pop',
  'chime',
  'click',
  'riser',
  'success',
  'impact',
  'typing',
] as const

export const BGM_STYLES: readonly BgmStyle[] = [
  'lofi',
  'tech',
  'ambient',
  'upbeat',
  'cinematic',
  'suspense',
] as const

const SAMPLE_RATE = 44100
const MAX_SFX_SEC = 4
const MAX_BGM_SEC = 120

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12)
}

function encodeStereoWav(left: Float32Array, right: Float32Array, sampleRate = SAMPLE_RATE): Buffer {
  const numFrames = Math.min(left.length, right.length)
  const numChannels = 2
  const bitsPerSample = 16
  const blockAlign = (numChannels * bitsPerSample) / 8
  const byteRate = sampleRate * blockAlign
  const dataSize = numFrames * blockAlign
  const buf = Buffer.alloc(44 + dataSize)

  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + dataSize, 4)
  buf.write('WAVE', 8)
  buf.write('fmt ', 12)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20) // PCM
  buf.writeUInt16LE(numChannels, 22)
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(byteRate, 28)
  buf.writeUInt16LE(blockAlign, 32)
  buf.writeUInt16LE(bitsPerSample, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(dataSize, 40)

  let offset = 44
  for (let i = 0; i < numFrames; i += 1) {
    const l = Math.max(-1, Math.min(1, left[i]))
    const r = Math.max(-1, Math.min(1, right[i]))
    buf.writeInt16LE(Math.round(l * 32767), offset)
    buf.writeInt16LE(Math.round(r * 32767), offset + 2)
    offset += 4
  }
  return buf
}

function normalizeStereo(left: Float32Array, right: Float32Array, targetPeak = 0.78): void {
  let peak = 0
  for (let i = 0; i < left.length; i += 1) {
    const al = Math.abs(left[i])
    const ar = Math.abs(right[i])
    if (al > peak) peak = al
    if (ar > peak) peak = ar
  }
  if (peak < 1e-6) return
  const gain = targetPeak / peak
  for (let i = 0; i < left.length; i += 1) {
    left[i] *= gain
    right[i] *= gain
  }
}

export function renderSfxWavBuffer(opts?: {
  preset?: string
  durationSec?: number
  volume?: number
}): { wav: Buffer; preset: SfxPreset; durationSec: number } {
  const raw = String(opts?.preset ?? 'whoosh').trim().toLowerCase()
  const preset: SfxPreset = (SFX_PRESETS as readonly string[]).includes(raw)
    ? (raw as SfxPreset)
    : 'whoosh'

  const defaultDur: Record<SfxPreset, number> = {
    whoosh: 0.65,
    pop: 0.22,
    chime: 0.85,
    click: 0.12,
    riser: 1.2,
    success: 0.75,
    impact: 0.6,
    typing: 0.55,
  }
  const reqDur = opts?.durationSec != null ? Number(opts.durationSec) : defaultDur[preset]
  if (Number.isFinite(reqDur) && reqDur > MAX_SFX_SEC) {
    throw new Error(`音效时长超限：单条 SFX 最长 ${MAX_SFX_SEC} 秒（当前请求 ${reqDur}s）`)
  }
  const durationSec = Math.max(0.1, Math.min(MAX_SFX_SEC, Number.isFinite(reqDur) && reqDur > 0 ? reqDur : defaultDur[preset]))
  const volume = Math.max(0.1, Math.min(1, Number(opts?.volume) || 0.85))
  const totalSamples = Math.floor(durationSec * SAMPLE_RATE)
  const left = new Float32Array(totalSamples)
  const right = new Float32Array(totalSamples)

  let seed = 1337
  const rand = () => {
    seed = (seed * 16807) % 2147483647
    return seed / 1073741823.5 - 1
  }

  if (preset === 'whoosh') {
    let lpL = 0
    let lpR = 0
    for (let i = 0; i < totalSamples; i += 1) {
      const frac = i / totalSamples
      const env = Math.sin(Math.PI * frac) ** 1.6
      const cutoff = 280 + 2600 * Math.sin(Math.PI * frac)
      const alpha = Math.min(0.95, (2 * Math.PI * cutoff) / (SAMPLE_RATE + 2 * Math.PI * cutoff))
      lpL += alpha * (rand() - lpL)
      lpR += alpha * (rand() - lpR)
      const pan = 0.25 + 0.5 * frac
      left[i] = lpL * env * (1 - pan)
      right[i] = lpR * env * pan
    }
  } else if (preset === 'pop') {
    let phase = 0
    for (let i = 0; i < totalSamples; i += 1) {
      const t = i / SAMPLE_RATE
      const freq = 260 + 520 * Math.exp(-t * 36)
      phase += (2 * Math.PI * freq) / SAMPLE_RATE
      const env = Math.min(1, t / 0.004) * Math.exp(-t * 22)
      const s = Math.sin(phase) * env
      left[i] = s
      right[i] = s
    }
  } else if (preset === 'chime') {
    const notes = [midiToHz(72), midiToHz(76), midiToHz(79), midiToHz(84)]
    for (let i = 0; i < totalSamples; i += 1) {
      const t = i / SAMPLE_RATE
      const atk = Math.min(1, t / 0.006)
      const dec = Math.exp(-t * 4.2)
      let v = 0
      for (let n = 0; n < notes.length; n += 1) {
        v += Math.sin(2 * Math.PI * notes[n] * t) / (n + 1)
      }
      left[i] = v * atk * dec
      right[i] = v * atk * dec
    }
  } else if (preset === 'click') {
    for (let i = 0; i < totalSamples; i += 1) {
      const t = i / SAMPLE_RATE
      const env = Math.exp(-t * 95)
      const s = (Math.sin(2 * Math.PI * 1650 * t) * 0.65 + rand() * 0.35) * env
      left[i] = s
      right[i] = s
    }
  } else if (preset === 'riser') {
    let phase = 0
    let lp = 0
    for (let i = 0; i < totalSamples; i += 1) {
      const frac = i / totalSamples
      const freq = 140 + 620 * frac * frac
      phase += (2 * Math.PI * freq) / SAMPLE_RATE
      const env = frac ** 1.4 * (frac > 0.92 ? (1 - frac) / 0.08 : 1)
      lp += 0.12 * (rand() - lp)
      const s = (Math.sin(phase) * 0.65 + lp * 0.35) * env
      left[i] = s
      right[i] = s
    }
  } else if (preset === 'success') {
    const split = Math.floor(totalSamples * 0.28)
    for (let i = 0; i < totalSamples; i += 1) {
      const t = i / SAMPLE_RATE
      let s = 0
      if (i < split) {
        s += Math.sin(2 * Math.PI * midiToHz(72) * t) * Math.min(1, t / 0.008) * Math.exp(-t * 6)
      } else {
        const t2 = (i - split) / SAMPLE_RATE
        s +=
          (Math.sin(2 * Math.PI * midiToHz(76) * t2) * 0.65 +
            Math.sin(2 * Math.PI * midiToHz(79) * t2) * 0.55) *
          Math.min(1, t2 / 0.008) *
          Math.exp(-t2 * 4.5)
      }
      left[i] = s
      right[i] = s
    }
  } else if (preset === 'impact') {
    let phase = 0
    let lp = 0
    for (let i = 0; i < totalSamples; i += 1) {
      const t = i / SAMPLE_RATE
      const freq = 42 + 120 * Math.exp(-t * 24)
      phase += (2 * Math.PI * freq) / SAMPLE_RATE
      lp += 0.08 * (rand() - lp)
      const env = Math.min(1, t / 0.005) * Math.exp(-t * 6.5)
      const s = (Math.sin(phase) * 0.8 + lp * 0.35) * env
      left[i] = s
      right[i] = s
    }
  } else if (preset === 'typing') {
    const hits = 5
    const gap = Math.floor(totalSamples / hits)
    for (let h = 0; h < hits; h += 1) {
      const start = h * gap
      const len = Math.min(Math.floor(0.045 * SAMPLE_RATE), totalSamples - start)
      const pitch = 1200 + (h % 3) * 260
      for (let i = 0; i < len; i += 1) {
        const t = i / SAMPLE_RATE
        const s = (Math.sin(2 * Math.PI * pitch * t) * 0.4 + rand() * 0.6) * Math.exp(-t * 85)
        left[start + i] += s
        right[start + i] += s
      }
    }
  }

  normalizeStereo(left, right, 0.78 * volume)
  return { wav: encodeStereoWav(left, right), preset, durationSec }
}

/**
 * 程序化合成纯离线背景音乐（BGM），纯 PCM 数学合成，零联网、零外部进程。
 */
export function renderBgmWavBuffer(opts?: {
  style?: string
  durationSec?: number
  bpm?: number
  volume?: number
  fadeInSec?: number
  fadeOutSec?: number
}): { wav: Buffer; style: BgmStyle; durationSec: number; bpm: number } {
  const rawStyle = String(opts?.style ?? 'lofi').trim().toLowerCase()
  const style: BgmStyle = (BGM_STYLES as readonly string[]).includes(rawStyle)
    ? (rawStyle as BgmStyle)
    : 'lofi'

  const reqDur = opts?.durationSec != null ? Number(opts.durationSec) : 30
  if (Number.isFinite(reqDur) && reqDur > MAX_BGM_SEC) {
    throw new Error(`BGM 时长超限：单次最多生成 ${MAX_BGM_SEC} 秒（当前请求 ${reqDur}s）`)
  }
  const durationSec = Math.max(5, Math.min(MAX_BGM_SEC, Number.isFinite(reqDur) && reqDur > 0 ? reqDur : 30))

  const defaultBpm: Record<BgmStyle, number> = {
    lofi: 82,
    tech: 112,
    ambient: 72,
    upbeat: 122,
    cinematic: 76,
    suspense: 92,
  }
  const bpm = Math.max(60, Math.min(160, Math.round(Number(opts?.bpm) || defaultBpm[style])))
  const volume = Math.max(0.1, Math.min(1, Number(opts?.volume) || 0.75))
  const fadeInSec = Math.max(0, Math.min(durationSec * 0.3, Number(opts?.fadeInSec ?? 1.2)))
  const fadeOutSec = Math.max(0, Math.min(durationSec * 0.35, Number(opts?.fadeOutSec ?? 1.8)))

  // 每种风格的 4 小节和弦进行（MIDI 音高）
  const progressions: Record<BgmStyle, number[][]> = {
    lofi: [
      [53, 57, 60, 64], // Fmaj7
      [52, 55, 59, 62], // Em7
      [50, 53, 57, 60], // Dm7
      [48, 52, 55, 59], // Cmaj7
    ],
    tech: [
      [57, 60, 64, 67], // Am7
      [53, 57, 60, 64], // Fmaj7
      [48, 52, 55, 60], // C
      [55, 59, 62, 67], // G
    ],
    ambient: [
      [48, 55, 60, 64, 67], // C9
      [45, 52, 57, 60, 64], // Am7
      [41, 48, 53, 57, 60], // Fmaj7
      [43, 50, 55, 59, 62], // G6
    ],
    upbeat: [
      [48, 52, 55, 60], // C
      [55, 59, 62, 67], // G
      [57, 60, 64, 69], // Am
      [53, 57, 60, 65], // F
    ],
    cinematic: [
      [38, 45, 50, 53, 57], // Dm
      [34, 41, 46, 50, 53], // Bb
      [36, 43, 48, 52, 55], // C
      [33, 40, 45, 48, 52], // Am
    ],
    suspense: [
      [36, 43, 48, 51], // Cm
      [36, 42, 48, 51], // Cdim
      [35, 43, 47, 50], // G/B
      [36, 43, 48, 51], // Cm
    ],
  }

  const chords = progressions[style]
  const beatSec = 60 / bpm
  const barSec = beatSec * 4
  const totalSamples = Math.floor(durationSec * SAMPLE_RATE)
  const left = new Float32Array(totalSamples)
  const right = new Float32Array(totalSamples)

  let seed = 4242
  const rand = () => {
    seed = (seed * 16807) % 2147483647
    return seed / 1073741823.5 - 1
  }

  const hasBeat = style === 'lofi' || style === 'tech' || style === 'upbeat'
  const hasArp = style === 'tech' || style === 'upbeat' || style === 'lofi'
  const isDark = style === 'cinematic' || style === 'suspense'

  let lpHat = 0
  for (let i = 0; i < totalSamples; i += 1) {
    const t = i / SAMPLE_RATE
    const barIdx = Math.floor(t / barSec) % chords.length
    const barPos = (t % barSec) / barSec
    const beatPos = (t % beatSec) / beatSec
    const chord = chords[barIdx]

    // 1. 温暖立体声 Pad / 电钢和弦铺底
    const chordEnv = Math.min(1, barPos * 8) * (barPos > 0.92 ? (1 - barPos) / 0.08 : 1)
    let padL = 0
    let padR = 0
    for (let n = 0; n < chord.length; n += 1) {
      const hz = midiToHz(chord[n])
      const detune = n % 2 === 0 ? 1.0018 : 0.9982
      const waveL = Math.sin(2 * Math.PI * hz * t) + 0.22 * Math.sin(2 * Math.PI * hz * 2 * t)
      const waveR = Math.sin(2 * Math.PI * hz * detune * t) + 0.22 * Math.sin(2 * Math.PI * hz * 2 * detune * t)
      const weight = 0.22 / Math.sqrt(chord.length)
      padL += waveL * weight
      padR += waveR * weight
    }
    const padGain = isDark ? 0.65 : 0.48
    let sigL = padL * chordEnv * padGain
    let sigR = padR * chordEnv * padGain

    // 2. 低音 Bass 根音
    const bassHz = midiToHz(chord[0] - 12)
    const bassEnv = isDark
      ? 0.55 + 0.45 * Math.sin(Math.PI * barPos)
      : Math.exp(-beatPos * 2.4)
    const bass = Math.sin(2 * Math.PI * bassHz * t) * 0.26 * bassEnv
    sigL += bass
    sigR += bass

    // 3. 轻快分解琶音 / 拨弦旋律
    if (hasArp) {
      const stepSec = beatSec / 2
      const stepIdx = Math.floor(t / stepSec)
      const stepPos = (t % stepSec) / stepSec
      const noteMidi = chord[stepIdx % chord.length] + 12
      const noteHz = midiToHz(noteMidi)
      const pluckEnv = Math.min(1, stepPos / 0.03) * Math.exp(-stepPos * (style === 'lofi' ? 4.2 : 5.8))
      const pluck = (Math.sin(2 * Math.PI * noteHz * t) * 0.8 + Math.sin(2 * Math.PI * noteHz * 2 * t) * 0.2) * 0.16 * pluckEnv
      const pan = stepIdx % 2 === 0 ? 0.35 : 0.65
      sigL += pluck * (1 - pan) * 1.4
      sigR += pluck * pan * 1.4
    }

    // 4. 柔和律动鼓组（底鼓 + 轻踩镲）
    if (hasBeat) {
      const beatInBar = Math.floor((t % barSec) / beatSec)
      const tInBeat = t % beatSec
      // Kick on 1 & 3
      if (beatInBar === 0 || beatInBar === 2) {
        const kickFreq = 46 + 90 * Math.exp(-tInBeat * 34)
        const kick = Math.sin(2 * Math.PI * kickFreq * tInBeat) * Math.exp(-tInBeat * 14) * 0.28
        sigL += kick
        sigR += kick
      }
      // Soft hi-hat on 8th notes
      const tEighth = t % (beatSec / 2)
      lpHat = lpHat * 0.55 + rand() * 0.45
      const hat = (rand() - lpHat) * Math.exp(-tEighth * 65) * (style === 'upbeat' ? 0.09 : 0.05)
      sigL += hat * 0.9
      sigR += hat * 1.1
    } else if (style === 'suspense') {
      // 悬疑心跳脉冲
      const pulse = Math.sin(2 * Math.PI * 52 * t) * Math.exp(-beatPos * 9) * 0.25
      sigL += pulse
      sigR += pulse
    }

    // 5. 全局淡入淡出包络
    let fade = 1
    if (fadeInSec > 0 && t < fadeInSec) fade *= t / fadeInSec
    if (fadeOutSec > 0 && durationSec - t < fadeOutSec) {
      fade *= Math.max(0, (durationSec - t) / fadeOutSec)
    }

    left[i] = sigL * fade
    right[i] = sigR * fade
  }

  normalizeStereo(left, right, 0.72 * volume)
  return { wav: encodeStereoWav(left, right), style, durationSec, bpm }
}

/**
 * 原有分镜-canvas 使用的程序化音效合成（保留完全兼容）
 */
export async function generateSynthSfx(opts?: {
  preset?: string
  durationSec?: number
}): Promise<{ url: string; preset: SfxPreset; durationSec: number }> {
  const { wav, preset, durationSec } = renderSfxWavBuffer(opts)
  const url = await cacheMediaBuffer({
    buffer: wav,
    kind: 'audio',
    mime: 'audio/wav',
    prompt: `SFX · ${preset}`,
    model: 'local-audio-synth',
    nodeTitle: `sfx-${preset}.wav`,
  })
  return { url, preset, durationSec }
}

/**
 * 沙箱化 SFX 音效生成：纯内存合成 WAV 并强制按统一素材规则落盘到素材目录
 */
export async function generateSandboxedSfx(opts: {
  preset: string
  durationSec?: number
  volume?: number
  outputFilename?: string
  workflowName?: string
  dataFlow?: string
  componentName?: string
  componentId?: string
  batchTimestamp?: string
}): Promise<{
  fullPath: string
  relativePath: string
  dirPath: string
  timestamp: string
  mediaUrl: string
  preset: SfxPreset
  durationSec: number
  sizeBytes: number
}> {
  const { wav, preset, durationSec } = renderSfxWavBuffer({
    preset: opts.preset,
    durationSec: opts.durationSec,
    volume: opts.volume,
  })
  const baseName = (opts.outputFilename ?? '').trim() || `sfx_${preset}.wav`
  const finalName = extname(baseName).toLowerCase() === '.wav' ? baseName : `${baseName.replace(/\.[^.]+$/, '')}.wav`
  const resolved = resolveStructuredMaterialPath({
    workflowName: opts.workflowName,
    dataFlow: opts.dataFlow,
    componentName: opts.componentName,
    componentId: opts.componentId,
    filename: finalName,
    timestamp: opts.batchTimestamp,
  })
  await writeFile(resolved.fullPath, wav)
  const mediaUrl = registerExistingMediaFile({
    fullPath: resolved.fullPath,
    relativePath: resolved.relativePath,
    prompt: `SFX · ${preset}`,
    model: 'sfx-sandbox',
    nodeTitle: opts.componentName || 'SFX 音效',
  })
  return {
    ...resolved,
    mediaUrl,
    preset,
    durationSec,
    sizeBytes: wav.length,
  }
}

/**
 * 沙箱化 BGM 背景音乐生成：纯内存合成 WAV 并强制按统一素材规则落盘到素材目录
 */
export async function generateSandboxedBgm(opts: {
  style: string
  durationSec?: number
  bpm?: number
  volume?: number
  fadeInSec?: number
  fadeOutSec?: number
  outputFilename?: string
  workflowName?: string
  dataFlow?: string
  componentName?: string
  componentId?: string
  batchTimestamp?: string
}): Promise<{
  fullPath: string
  relativePath: string
  dirPath: string
  timestamp: string
  mediaUrl: string
  style: BgmStyle
  durationSec: number
  bpm: number
  sizeBytes: number
}> {
  const { wav, style, durationSec, bpm } = renderBgmWavBuffer({
    style: opts.style,
    durationSec: opts.durationSec,
    bpm: opts.bpm,
    volume: opts.volume,
    fadeInSec: opts.fadeInSec,
    fadeOutSec: opts.fadeOutSec,
  })
  const baseName = (opts.outputFilename ?? '').trim() || `bgm_${style}_${Math.round(durationSec)}s.wav`
  const finalName = extname(baseName).toLowerCase() === '.wav' ? baseName : `${baseName.replace(/\.[^.]+$/, '')}.wav`
  const resolved = resolveStructuredMaterialPath({
    workflowName: opts.workflowName,
    dataFlow: opts.dataFlow,
    componentName: opts.componentName,
    componentId: opts.componentId,
    filename: finalName,
    timestamp: opts.batchTimestamp,
  })
  await writeFile(resolved.fullPath, wav)
  const mediaUrl = registerExistingMediaFile({
    fullPath: resolved.fullPath,
    relativePath: resolved.relativePath,
    prompt: `BGM · ${style} (${bpm} BPM, ${durationSec}s)`,
    model: 'bgm-sandbox',
    nodeTitle: opts.componentName || 'SFX 音效',
  })
  return {
    ...resolved,
    mediaUrl,
    style,
    durationSec,
    bpm,
    sizeBytes: wav.length,
  }
}
