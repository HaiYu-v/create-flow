import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { detectInstalledBrowsers } from './siteSessionRunner'

function findChromiumExecutable(): string | null {
  const browsers = detectInstalledBrowsers()
  const chrome = browsers.find((b) => b.id === 'chrome' && b.installed && b.executablePath)
  if (chrome?.executablePath) return chrome.executablePath
  const edge = browsers.find((b) => b.id === 'edge' && b.installed && b.executablePath)
  if (edge?.executablePath) return edge.executablePath
  const anyInstalled = browsers.find((b) => b.installed && b.executablePath)
  return anyInstalled?.executablePath ?? null
}

function runBrowserPrintPdf(
  executablePath: string,
  htmlPath: string,
  outputPath: string,
  timeoutMs = 60_000,
): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolvePromise) => {
    const fileUrl = pathToFileURL(htmlPath).href
    const args = [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--allow-file-access-from-files',
      '--no-pdf-header-footer',
      `--print-to-pdf=${outputPath}`,
      fileUrl,
    ]
    const child = spawn(executablePath, args, {
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    let stderr = ''
    let settled = false
    const finish = (res: { code: number | null; stderr: string }) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolvePromise(res)
    }
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        /* ignore */
      }
      finish({ code: null, stderr: `${stderr}\nPDF export timed out` })
    }, timeoutMs)

    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf-8')
    })
    child.on('error', (err) => {
      finish({ code: null, stderr: err.message })
    })
    child.on('close', (code) => {
      finish({ code, stderr })
    })
  })
}

export async function exportHtmlToPdf(opts: {
  html: string
  outputPath: string
}): Promise<{ path: string; size: number }> {
  const executablePath = findChromiumExecutable()
  if (!executablePath) {
    throw new Error('未检测到本机 Chrome 或 Edge 浏览器，无法渲染导出 PDF')
  }

  const outputPath = resolve(opts.outputPath)
  mkdirSync(dirname(outputPath), { recursive: true })

  const tempDir = join(tmpdir(), 'create-flow-pdf')
  mkdirSync(tempDir, { recursive: true })
  const tempHtmlPath = join(
    tempDir,
    `export-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.html`,
  )

  try {
    writeFileSync(tempHtmlPath, opts.html, 'utf8')
    const { code, stderr } = await runBrowserPrintPdf(executablePath, tempHtmlPath, outputPath)
    if (!existsSync(outputPath)) {
      throw new Error(stderr.trim() || `导出 PDF 失败（退出码 ${code ?? 'unknown'}）`)
    }
    const size = statSync(outputPath).size
    if (size === 0) {
      throw new Error('导出的 PDF 文件为空')
    }
    return { path: outputPath, size }
  } finally {
    try {
      rmSync(tempHtmlPath, { force: true })
    } catch {
      /* ignore */
    }
  }
}
