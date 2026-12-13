export interface DecodedWaveform {
  peaks: number[]
  durationMs: number
}

const waveformCache = new Map<string, DecodedWaveform>()
const inflight = new Map<string, Promise<DecodedWaveform | null>>()

function downsamplePeaks(channelData: Float32Array, barCount: number): number[] {
  const total = channelData.length
  if (total === 0) return Array(barCount).fill(0.1)
  const step = Math.max(1, Math.floor(total / barCount))
  const raw: number[] = []
  let maxPeak = 0.001
  for (let i = 0; i < barCount; i++) {
    const start = i * step
    const end = Math.min(total, start + step)
    let peak = 0
    for (let j = start; j < end; j += Math.max(1, Math.floor(step / 64))) {
      const v = Math.abs(channelData[j])
      if (v > peak) peak = v
    }
    raw.push(peak)
    if (peak > maxPeak) maxPeak = peak
  }
  return raw.map((p) => Math.max(0.08, Math.min(1, p / maxPeak)))
}

/** 解码音频 URL，提取归一化峰值数组（用于波形渲染）与真实音频时长（带内存缓存） */
export async function loadAudioWaveform(url: string, barCount = 80): Promise<DecodedWaveform | null> {
  const key = `${url}|${barCount}`
  const hit = waveformCache.get(key)
  if (hit) return hit
  const pending = inflight.get(key)
  if (pending) return pending

  const job = (async (): Promise<DecodedWaveform | null> => {
    try {
      const res = await fetch(url)
      if (!res.ok) return null
      const buf = await res.arrayBuffer()
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      const ctx = new AudioCtx()
      try {
        const audioBuf = await ctx.decodeAudioData(buf.slice(0))
        const ch = audioBuf.getChannelData(0)
        const result: DecodedWaveform = {
          peaks: downsamplePeaks(ch, barCount),
          durationMs: Math.max(200, Math.round(audioBuf.duration * 1000)),
        }
        waveformCache.set(key, result)
        return result
      } finally {
        void ctx.close().catch(() => {})
      }
    } catch {
      return null
    } finally {
      inflight.delete(key)
    }
  })()

  inflight.set(key, job)
  return job
}

export function getCachedWaveform(url: string, barCount = 80): DecodedWaveform | null {
  return waveformCache.get(`${url}|${barCount}`) ?? null
}
