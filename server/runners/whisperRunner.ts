import { spawn } from 'node:child_process'
import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { createMediaTempDir } from '../storage/mediaCache'
import { extname, join } from 'node:path'
import { resolveCachedMediaLocalPath } from '../storage/mediaCache'
import { resolveFfmpeg } from './videoDownloadRunner'

export interface SubtitleSegment {
  index: number
  start: number
  end: number
  startLabel: string
  endLabel: string
  text: string
}

export interface WhisperTranscribeResult {
  model: string
  device: string
  computeType: string
  language: string
  languageProbability: number
  duration: number
  text: string
  srt: string
  segments: SubtitleSegment[]
}

export function formatSrtTime(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0)
  const totalMs = Math.round(safe * 1000)
  const h = Math.floor(totalMs / 3_600_000)
  const m = Math.floor((totalMs % 3_600_000) / 60_000)
  const s = Math.floor((totalMs % 60_000) / 1000)
  const ms = totalMs % 1000
  const pad2 = (n: number) => String(n).padStart(2, '0')
  const pad3 = (n: number) => String(n).padStart(3, '0')
  return `${pad2(h)}:${pad2(m)}:${pad2(s)},${pad3(ms)}`
}

export function formatShortTime(sec: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0))
  const h = Math.floor(safe / 3600)
  const m = Math.floor((safe % 3600) / 60)
  const s = safe % 60
  const pad2 = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`
}

async function resolveMediaLocalFile(source: string, stageDir: string): Promise<string> {
  const trimmed = source.trim()
  if (!trimmed) {
    throw new Error('缺少音视频输入（请连入视频/音频节点或提供本地路径/链接）')
  }

  const cachedPath = resolveCachedMediaLocalPath(trimmed)
  if (cachedPath && existsSync(cachedPath)) return cachedPath

  const unquoted = trimmed.replace(/^["']|["']$/g, '')
  if (existsSync(unquoted)) return unquoted

  if (/^https?:\/\//i.test(trimmed)) {
    const resp = await fetch(trimmed, {
      redirect: 'follow',
      signal: AbortSignal.timeout(120_000),
    })
    if (!resp.ok) throw new Error(`下载音视频失败：HTTP ${resp.status}`)
    const buf = Buffer.from(await resp.arrayBuffer())
    let ext = '.mp4'
    try {
      const parsedExt = extname(new URL(trimmed).pathname)
      if (parsedExt && parsedExt.length <= 6) ext = parsedExt
    } catch {
      /* ignore */
    }
    const out = join(stageDir, `input${ext}`)
    writeFileSync(out, buf)
    return out
  }

  throw new Error(`无法读取音视频文件：${trimmed.slice(0, 120)}`)
}

async function extractMono16kWav(inputPath: string, outWavPath: string, signal?: AbortSignal): Promise<void> {
  const ff = await resolveFfmpeg()
  if (!ff) {
    throw new Error('未检测到 FFmpeg，无法提取音轨')
  }
  await new Promise<void>((resolvePromise, rejectPromise) => {
    const child = spawn(
      ff.cmd,
      [...ff.prefixArgs, '-y', '-i', inputPath, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', outWavPath],
      { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] },
    )
    let stderr = ''
    const onAbort = () => {
      try {
        child.kill()
      } catch {
        /* ignore */
      }
      rejectPromise(new Error('已中止音频提取'))
    }
    signal?.addEventListener('abort', onAbort)
    child.stderr?.on('data', (c: Buffer) => {
      stderr += c.toString('utf-8')
    })
    child.on('error', (err) => {
      signal?.removeEventListener('abort', onAbort)
      rejectPromise(new Error(`FFmpeg 启动失败：${err.message}`))
    })
    child.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort)
      if (code === 0 && existsSync(outWavPath)) {
        resolvePromise()
      } else {
        rejectPromise(new Error(`FFmpeg 提取音轨失败（exit=${code}）：${stderr.slice(-400)}`))
      }
    })
  })
}

const WHISPER_PY_SCRIPT = `
import glob, json, os, site, sys, wave

# 自动把 site-packages/nvidia/*/bin 加入 Windows DLL 搜索路径（解决 cublas64_12.dll / cudnn64_9.dll 找不到）
if os.name == "nt":
    _dll_dirs = []
    for _sp in list(site.getsitepackages()) + [site.getusersitepackages()]:
        if not _sp:
            continue
        for _b in glob.glob(os.path.join(_sp, "nvidia", "*", "bin")):
            if os.path.isdir(_b) and _b not in _dll_dirs:
                _dll_dirs.append(_b)
                try:
                    os.add_dll_directory(_b)
                except Exception:
                    pass
    if _dll_dirs:
        os.environ["PATH"] = os.pathsep.join(_dll_dirs) + os.pathsep + os.environ.get("PATH", "")

wav_path = sys.argv[1]
model_name = sys.argv[2] or "small"
lang_arg = sys.argv[3].strip()
beam_size = int(sys.argv[4]) if len(sys.argv) > 4 and sys.argv[4].isdigit() else 5
vad_filter = (sys.argv[5].lower() == "true") if len(sys.argv) > 5 else True
initial_prompt = sys.argv[6] if len(sys.argv) > 6 else ""

def emit_progress(msg):
    print("__PROGRESS__" + msg, flush=True)

try:
    import numpy as np
    import ctranslate2
    from faster_whisper import WhisperModel
except ImportError as e:
    print(json.dumps({"error": f"本机 Python 缺少 faster-whisper / ctranslate2 / numpy：{e}"}, ensure_ascii=False))
    sys.exit(2)

cuda_count = 0
try:
    cuda_count = ctranslate2.get_cuda_device_count()
except Exception:
    cuda_count = 0

if cuda_count <= 0:
    print(json.dumps({"error": "未检测到可用 CUDA 显卡（ctranslate2.get_cuda_device_count() == 0）"}, ensure_ascii=False))
    sys.exit(3)

supported = set()
try:
    supported = set(ctranslate2.get_supported_compute_types("cuda"))
except Exception:
    supported = {"int8", "float32"}

# 自动选择当前显卡支持的最优计算精度（如 GTX 1060 支持 int8 / float32，RTX 显卡支持 float16 / int8_float16）
compute_type = "float32"
for cand in ("float16", "int8_float16", "int8", "int8_float32", "float32"):
    if cand in supported:
        compute_type = cand
        break

emit_progress(f"正在加载 Whisper 模型 {model_name}（CUDA · {compute_type}）…")
try:
    model = WhisperModel(model_name, device="cuda", compute_type=compute_type, local_files_only=True)
except Exception:
    emit_progress(f"本地缓存未命中，正在下载/加载 {model_name}（CUDA · {compute_type}）…")
    model = WhisperModel(model_name, device="cuda", compute_type=compute_type)

with wave.open(wav_path, "rb") as wf:
    raw_pcm = wf.readframes(wf.getnframes())
audio_np = np.frombuffer(raw_pcm, dtype=np.int16).astype(np.float32) / 32768.0

emit_progress("显卡识别字幕中…")
kwargs = {
    "beam_size": beam_size,
    "vad_filter": vad_filter,
}
if lang_arg and lang_arg.lower() != "auto":
    kwargs["language"] = lang_arg
if initial_prompt.strip():
    kwargs["initial_prompt"] = initial_prompt.strip()

segments_iter, info = model.transcribe(audio_np, **kwargs)
duration = float(getattr(info, "duration", 0.0) or 0.0)
language = str(getattr(info, "language", "") or "")
lang_prob = float(getattr(info, "language_probability", 0.0) or 0.0)

segments = []
for idx, seg in enumerate(segments_iter, start=1):
    txt = (seg.text or "").strip()
    if not txt:
        continue
    segments.append({
        "index": len(segments) + 1,
        "start": round(float(seg.start), 3),
        "end": round(float(seg.end), 3),
        "text": txt,
    })
    if duration > 0 and len(segments) % 5 == 0:
        pct = min(99, int((float(seg.end) / duration) * 100))
        emit_progress(f"显卡识别中 {pct}%（已识别 {len(segments)} 条字幕）…")

print("__RESULT__" + json.dumps({
    "model": model_name,
    "device": "cuda",
    "computeType": compute_type,
    "language": language,
    "languageProbability": round(lang_prob, 4),
    "duration": round(duration, 3),
    "segments": segments,
}, ensure_ascii=False), flush=True)
`

export async function runLocalWhisperGpu(opts: {
  mediaSource: string
  model?: string
  language?: string
  initialPrompt?: string
  vadFilter?: boolean
  timeoutMs?: number
  signal?: AbortSignal
  onProgress?: (msg: string) => void
}): Promise<WhisperTranscribeResult> {
  const stageDir = createMediaTempDir('createflow-whisper-')
  try {
    const localFile = await resolveMediaLocalFile(opts.mediaSource, stageDir)
    const wavPath = join(stageDir, 'audio_16k.wav')
    opts.onProgress?.('正在提取 16kHz 音轨…')
    await extractMono16kWav(localFile, wavPath, opts.signal)

    const modelName = (opts.model || 'small').trim() || 'small'
    const language = (opts.language || 'auto').trim() || 'auto'
    const vadFilter = opts.vadFilter !== false
    const initialPrompt = (opts.initialPrompt || '').trim()
    const timeoutMs = Math.max(30_000, Math.min(900_000, opts.timeoutMs ?? 600_000))

    const runWithCmd = (
      cmd: string,
      extraArgs: string[] = [],
    ): Promise<{ stdout: string; stderr: string; code: number | null; enoent?: boolean }> =>
      new Promise((resolvePromise) => {
        const child = spawn(
          cmd,
          [
            ...extraArgs,
            '-c',
            WHISPER_PY_SCRIPT,
            wavPath,
            modelName,
            language,
            '5',
            vadFilter ? 'true' : 'false',
            initialPrompt,
          ],
          {
            windowsHide: true,
            env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
            stdio: ['ignore', 'pipe', 'pipe'],
          },
        )

        let stdout = ''
        let stderr = ''
        let lineBuf = ''
        let settled = false

        const finish = (res: { stdout: string; stderr: string; code: number | null; enoent?: boolean }) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          opts.signal?.removeEventListener('abort', onAbort)
          resolvePromise(res)
        }

        const onAbort = () => {
          try {
            child.kill()
          } catch {
            /* ignore */
          }
          finish({ stdout, stderr: `${stderr}\n已中止字幕识别`, code: null })
        }
        opts.signal?.addEventListener('abort', onAbort)

        const timer = setTimeout(() => {
          try {
            child.kill()
          } catch {
            /* ignore */
          }
          finish({
            stdout,
            stderr: `${stderr}\n字幕识别超过 ${Math.round(timeoutMs / 1000)} 秒已超时`,
            code: null,
          })
        }, timeoutMs)

        child.stdout?.on('data', (chunk: Buffer) => {
          const text = chunk.toString('utf-8')
          stdout += text
          lineBuf += text
          const lines = lineBuf.split(/\r?\n/)
          lineBuf = lines.pop() ?? ''
          for (const line of lines) {
            if (line.startsWith('__PROGRESS__')) {
              opts.onProgress?.(line.slice('__PROGRESS__'.length).trim())
            }
          }
        })

        child.stderr?.on('data', (chunk: Buffer) => {
          stderr += chunk.toString('utf-8')
        })

        child.on('error', (err: NodeJS.ErrnoException) => {
          if (err.code === 'ENOENT') {
            finish({ stdout: '', stderr: err.message, code: null, enoent: true })
            return
          }
          finish({ stdout, stderr: `${stderr}\n${err.message}`, code: null })
        })

        child.on('close', (code) => {
          finish({ stdout, stderr, code })
        })
      })

    let proc = await runWithCmd('python')
    if (proc.enoent) {
      proc = await runWithCmd(
        process.platform === 'win32' ? 'py' : 'python3',
        process.platform === 'win32' ? ['-3'] : [],
      )
    }
    if (proc.enoent) {
      throw new Error('未在本机找到 python / python3 / py，请确认 Python 与 faster-whisper 已安装')
    }

    const resultLine = proc.stdout
      .split(/\r?\n/)
      .reverse()
      .find((l) => l.startsWith('__RESULT__'))

    if (!resultLine) {
      // Try parsing JSON error from stdout
      const errLine = proc.stdout
        .split(/\r?\n/)
        .reverse()
        .find((l) => l.trim().startsWith('{') && l.includes('"error"'))
      if (errLine) {
        try {
          const parsed = JSON.parse(errLine) as { error?: string }
          if (parsed.error) throw new Error(parsed.error)
        } catch (e) {
          if (e instanceof Error && e.message) throw e
        }
      }
      throw new Error(proc.stderr.trim() || `Whisper 识别失败（exit=${proc.code}）`)
    }

    const raw = JSON.parse(resultLine.slice('__RESULT__'.length)) as {
      model: string
      device: string
      computeType: string
      language: string
      languageProbability: number
      duration: number
      segments: Array<{ index: number; start: number; end: number; text: string }>
    }

    const segments: SubtitleSegment[] = (raw.segments ?? []).map((s, idx) => ({
      index: idx + 1,
      start: s.start,
      end: s.end,
      startLabel: formatShortTime(s.start),
      endLabel: formatShortTime(s.end),
      text: s.text,
    }))

    const srt = segments
      .map((s) => `${s.index}\n${formatSrtTime(s.start)} --> ${formatSrtTime(s.end)}\n${s.text}`)
      .join('\n\n')

    const text = segments.map((s) => s.text).join('\n')

    return {
      model: raw.model,
      device: raw.device,
      computeType: raw.computeType,
      language: raw.language,
      languageProbability: raw.languageProbability,
      duration: raw.duration,
      text,
      srt,
      segments,
    }
  } finally {
    try {
      rmSync(stageDir, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
}
