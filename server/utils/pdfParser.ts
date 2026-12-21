import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { extractText } from 'unpdf'

export interface ParsedPdfResult {
  pages: number
  text: string
  pageTexts: string[]
  method: 'text' | 'ocr'
}

/** 清理 Windows 中文 OCR 在汉字与中文标点之间插入的多余空格。 */
function cleanOcrText(raw: string): string {
  const cjk = '[\\u4e00-\\u9fff\\u3000-\\u303f\\uff00-\\uffef\\u2014\\u2018\\u2019\\u201c\\u201d\\u2026]'
  const betweenCjk = new RegExp(`(?<=${cjk})[ \\t]+(?=${cjk})`, 'g')
  const beforeCjkPunct = /[ \t]+(?=[\u3000-\u303f\uff01-\uff1f\u201d\u2019])/g
  const afterCjkPunct = /(?<=[\u3001\u3002\uff0c\uff1a\uff1b\uff08\u201c\u2018])[ \t]+/g
  return raw
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) =>
      line
        .replace(betweenCjk, '')
        .replace(beforeCjkPunct, '')
        .replace(afterCjkPunct, '')
        .trim(),
    )
    .filter((line) => line.length > 0)
    .join('\n')
}

const WIN_PDF_OCR_SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'
})[0]
$asTaskAction = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction'
})[0]

function AwaitOp($WinRtTask, $ResultType) {
  $netTask = $asTaskGeneric.MakeGenericMethod($ResultType).Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
  $netTask.Result
}
function AwaitAct($WinRtTask) {
  $netTask = $asTaskAction.Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
}

$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
$null = [Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType=WindowsRuntime]
$null = [Windows.Data.Pdf.PdfPageRenderOptions, Windows.Data.Pdf, ContentType=WindowsRuntime]
$null = [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrResult, Windows.Foundation, ContentType=WindowsRuntime]

$pdfPath = $env:CREATEFLOW_PDF_PATH
if (-not $pdfPath -or -not (Test-Path -LiteralPath $pdfPath)) {
  throw "PDF file not found: $pdfPath"
}

$ocr = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if ($null -eq $ocr) {
  $langs = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages
  if ($langs.Count -gt 0) {
    $ocr = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($langs[0])
  }
}
if ($null -eq $ocr) {
  throw "Windows OCR engine unavailable"
}

$file = AwaitOp ([Windows.Storage.StorageFile]::GetFileFromPathAsync($pdfPath)) ([Windows.Storage.StorageFile])
$pdf = AwaitOp ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($file)) ([Windows.Data.Pdf.PdfDocument])
$pageCount = [int]$pdf.PageCount
$pageTexts = New-Object System.Collections.Generic.List[string]

for ($i = 0; $i -lt $pageCount; $i++) {
  $page = $pdf.GetPage($i)
  $stream = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
  try {
    $opts = New-Object Windows.Data.Pdf.PdfPageRenderOptions
    $targetWidth = [uint32]([math]::Min(2400, [math]::Max(1200, [math]::Round($page.Size.Width * 3))))
    $opts.DestinationWidth = $targetWidth
    AwaitAct ($page.RenderToStreamAsync($stream, $opts))
    $decoder = AwaitOp ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bitmap = AwaitOp ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    try {
      $res = AwaitOp ($ocr.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
      $lines = @($res.Lines | ForEach-Object { $_.Text })
      $pageTexts.Add(($lines -join "\`n"))
    } finally {
      $bitmap.Dispose()
    }
  } finally {
    $stream.Dispose()
    $page.Dispose()
  }
}

$payload = @{
  pages = $pageCount
  pageTexts = $pageTexts
}
[Console]::Out.Write(($payload | ConvertTo-Json -Compress -Depth 4))
`

async function extractPdfViaWindowsOcr(pdfPath: string): Promise<{ pages: number; pageTexts: string[] } | null> {
  if (process.platform !== 'win32') return null
  const absPath = resolve(pdfPath)
  const encoded = Buffer.from(WIN_PDF_OCR_SCRIPT, 'utf16le').toString('base64')

  return new Promise((resolvePromise) => {
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      {
        env: { ...process.env, CREATEFLOW_PDF_PATH: absPath },
        windowsHide: true,
      },
    )

    const chunks: Buffer[] = []
    const errChunks: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => errChunks.push(chunk))

    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        /* ignore */
      }
      resolvePromise(null)
    }, 120_000)

    child.on('error', () => {
      clearTimeout(timer)
      resolvePromise(null)
    })

    child.on('close', (code) => {
      clearTimeout(timer)
      if (code !== 0) {
        resolvePromise(null)
        return
      }
      try {
        const stdout = Buffer.concat(chunks).toString('utf8').trim()
        const jsonStart = stdout.indexOf('{')
        if (jsonStart < 0) {
          resolvePromise(null)
          return
        }
        const parsed = JSON.parse(stdout.slice(jsonStart)) as {
          pages?: number
          pageTexts?: string[] | string
        }
        const rawList = Array.isArray(parsed.pageTexts)
          ? parsed.pageTexts
          : typeof parsed.pageTexts === 'string'
            ? [parsed.pageTexts]
            : []
        resolvePromise({
          pages: Number(parsed.pages ?? rawList.length) || rawList.length,
          pageTexts: rawList.map((p) => cleanOcrText(String(p ?? ''))),
        })
      } catch {
        resolvePromise(null)
      }
    })
  })
}

/**
 * 从 PDF Buffer 中提取全部文本：
 * 1. 优先直接提取 PDF 内嵌文字层（零损耗、秒出）；
 * 2. 若无文字层（如 Microsoft Print To PDF 转曲或扫描版 PDF），在 Windows 上自动使用系统 PDF 渲染 + 本地 OCR 兜底。
 */
export async function extractPdfTextFromBuffer(
  buffer: Buffer | Uint8Array,
  existingFilePath?: string,
): Promise<ParsedPdfResult> {
  const bytes = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength).slice()
  const { totalPages, text } = await extractText(bytes, { mergePages: false })
  const rawPages = Array.isArray(text) ? text : [text]
  const pageTexts = rawPages.map((p) => String(p ?? '').replace(/\r\n/g, '\n').trim())
  const merged = pageTexts
    .filter((p) => p.length > 0)
    .join('\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

  if (merged.length > 0) {
    return {
      pages: totalPages,
      text: merged,
      pageTexts,
      method: 'text',
    }
  }

  // 文字层为空：尝试 Windows 原生渲染 + OCR
  let ocrResult: { pages: number; pageTexts: string[] } | null = null
  if (existingFilePath) {
    ocrResult = await extractPdfViaWindowsOcr(existingFilePath)
  } else if (process.platform === 'win32') {
    const tmpDir = await mkdtemp(join(tmpdir(), 'createflow-pdf-'))
    const tmpFile = join(tmpDir, 'doc.pdf')
    try {
      await writeFile(tmpFile, buffer)
      ocrResult = await extractPdfViaWindowsOcr(tmpFile)
    } finally {
      await rm(tmpDir, { recursive: true, force: true }).catch(() => {})
    }
  }

  if (ocrResult) {
    const ocrMerged = ocrResult.pageTexts
      .filter((p) => p.length > 0)
      .join('\n\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
    if (ocrMerged.length > 0) {
      return {
        pages: ocrResult.pages || totalPages,
        text: ocrMerged,
        pageTexts: ocrResult.pageTexts,
        method: 'ocr',
      }
    }
  }

  return {
    pages: totalPages,
    text: '',
    pageTexts,
    method: 'text',
  }
}
