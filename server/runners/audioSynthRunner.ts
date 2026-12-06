import { cacheMediaBuffer } from '../storage/mediaCache'

export type SfxPreset =
  | 'whoosh'
  | 'pop'
  | 'chime'
  | 'click'
  | 'riser'
  | 'success'
  | 'impact'
  | 'typing'

const SAMPLE_RATE = 44100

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

/**
 * 程序化合成常用转场与交互音效（whoosh / pop / chime / click / riser / success / impact / typing）。
 */
export async function generateSynthSfx(opts?: {
  preset?: string
  durationSec?: number
}): Promise<{ url: string; preset: SfxPreset; durationSec: number }> {
  const raw = String(opts?.preset ?? 'whoosh').trim().toLowerCase()
  const preset: SfxPreset = (
    ['whoosh', 'pop', 'chime', 'click', 'riser', 'success', 'impact', 'typing'].includes(raw)
      ? raw
      : 'whoosh'
  ) as SfxPreset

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
  const durationSec = Math.max(0.1, Math.min(4, Number(opts?.durationSec) || defaultDur[preset]))
  const totalSamples = Math.floor(durationSec * SAMPLE_RATE)
  const left = new Float32Array(totalSamples)
  const right = new Float32Array(totalSamples)

  // 可复现伪随机白噪声
  let seed = 1337
  const rand = () => {
    seed = (seed * 16807) % 2147483647
    return (seed / 1073741823.5) - 1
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
      const env = (frac ** 1.4) * (frac > 0.92 ? (1 - frac) / 0.08 : 1)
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

  normalizeStereo(left, right, 0.78)
  const wav = encodeStereoWav(left, right)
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
