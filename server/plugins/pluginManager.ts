import { spawn, type ChildProcess } from 'node:child_process'
import { connect as netConnect } from 'node:net'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, isAbsolute, join, normalize, relative, resolve } from 'node:path'
import type { Database } from '../storage/db'
import { createAppTempDir, resolveMediaDir } from '../storage/mediaCache'
import { registerNodeExecutor, unregisterNodeExecutor } from '../engine/executors/index'
import type { AutoExecuteResult, ExecutorContext } from '../engine/llmClient'
import type {
  InstalledPluginRecord,
  PluginManifest,
  PluginNodeManifest,
  PluginProxyAutostartManifest,
  PluginProxyManifest,
  PluginSidebarMenuManifest,
} from '../../src/types/plugin'
import { makePluginNodeKind } from '../../src/types/plugin'
import type { NodeCategory, PortDef, PortType, WidgetDef, WidgetValue } from '../../src/types/graph'

interface PersistedPluginEntry {
  id: string
  enabled: boolean
  sourceType: 'directory' | 'zip' | 'builtin-dir'
  sourcePath: string
  installDir: string
  config: Record<string, WidgetValue>
  installedAt: string
}

interface PersistedPluginsState {
  entries: Record<string, PersistedPluginEntry>
}

const KV_KEY = 'plugins_state'
const VALID_CATEGORIES = new Set<NodeCategory>(['input', 'generate', 'transform', 'output'])
const VALID_PORTS = new Set<PortType>([
  'TEXT',
  'IMAGE',
  'AUDIO',
  'VIDEO',
  'HTML',
  'FILE',
  'MEDIA',
  'TOOL',
  'CONFIG',
])

let customPluginsDir = ''
let dbRef: Database | null = null
let cachedPlugins: InstalledPluginRecord[] = []
const registeredKinds = new Set<string>()

export function defaultPluginsDir(): string {
  return join(process.cwd(), 'plugins')
}

export function setCustomPluginsDir(dir?: string) {
  customPluginsDir = (dir ?? '').trim()
}

export function resolvePluginsDir(): string {
  const dir = customPluginsDir || defaultPluginsDir()
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true })
  }
  return dir
}

function loadState(): PersistedPluginsState {
  if (!dbRef) return { entries: {} }
  const raw = dbRef.loadKv<PersistedPluginsState>(KV_KEY)
  if (!raw || typeof raw !== 'object' || !raw.entries || typeof raw.entries !== 'object') {
    return { entries: {} }
  }
  return raw
}

function saveState(state: PersistedPluginsState) {
  if (!dbRef) return
  dbRef.saveKv(KV_KEY, state)
}

function normalizePort(raw: unknown): PortDef | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const id = String(r.id ?? '').trim()
  const label = String(r.label ?? id).trim()
  const rawType = String(r.type ?? 'TEXT').toUpperCase() as PortType
  if (!id) return null
  return {
    id,
    label: label || id,
    type: VALID_PORTS.has(rawType) ? rawType : 'TEXT',
    optional: Boolean(r.optional),
    placement: r.placement === 'top' ? 'top' : undefined,
  }
}

function normalizeWidget(raw: unknown): WidgetDef | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const key = String(r.key ?? '').trim()
  if (!key) return null
  const kind = String(r.kind ?? 'text') as WidgetDef['kind']
  const defVal =
    typeof r.default === 'string' || typeof r.default === 'number' || typeof r.default === 'boolean'
      ? r.default
      : kind === 'toggle'
        ? false
        : kind === 'number' || kind === 'slider'
          ? 0
          : ''
  return {
    key,
    label: String(r.label ?? key),
    kind,
    default: defVal,
    min: typeof r.min === 'number' ? r.min : undefined,
    max: typeof r.max === 'number' ? r.max : undefined,
    step: typeof r.step === 'number' ? r.step : undefined,
    options: Array.isArray(r.options) ? r.options.map((x) => String(x)) : undefined,
    placeholder: typeof r.placeholder === 'string' ? r.placeholder : undefined,
    hint: typeof r.hint === 'string' ? r.hint : undefined,
    rows: typeof r.rows === 'number' ? r.rows : undefined,
  }
}

export function validateManifest(raw: unknown): PluginManifest {
  if (!raw || typeof raw !== 'object') {
    throw new Error('plugin.json 格式无效：根节点必须是对象')
  }
  const obj = raw as Record<string, unknown>
  const id = String(obj.id ?? '').trim()
  if (!id || !/^[a-zA-Z0-9._-]+$/.test(id)) {
    throw new Error('plugin.json 缺少有效的 id（仅允许字母、数字、点、下划线和连字符）')
  }
  const name = String(obj.name ?? '').trim()
  if (!name) throw new Error('plugin.json 缺少插件名称 name')
  const version = String(obj.version ?? '1.0.0').trim()
  const rawNodes = Array.isArray(obj.nodes) ? obj.nodes : []
  const nodes: PluginNodeManifest[] = []

  for (const item of rawNodes) {
    if (!item || typeof item !== 'object') continue
    const n = item as Record<string, unknown>
    const key = String(n.key ?? '').trim()
    const title = String(n.title ?? n.label ?? '').trim()
    if (!key || !title) continue
    const cat = String(n.category ?? 'transform') as NodeCategory
    const uiRaw = n.uiView && typeof n.uiView === 'object' ? (n.uiView as Record<string, unknown>) : null
    nodes.push({
      key,
      title,
      description: typeof n.description === 'string' ? n.description : undefined,
      category: VALID_CATEGORIES.has(cat) ? cat : 'transform',
      width: typeof n.width === 'number' ? n.width : 260,
      inputs: (Array.isArray(n.inputs) ? n.inputs : [])
        .map(normalizePort)
        .filter((p): p is PortDef => Boolean(p)),
      outputs: (Array.isArray(n.outputs) ? n.outputs : [])
        .map(normalizePort)
        .filter((p): p is PortDef => Boolean(p)),
      widgets: (Array.isArray(n.widgets) ? n.widgets : [])
        .map(normalizeWidget)
        .filter((w): w is WidgetDef => Boolean(w)),
      runner:
        n.runner === 'node' || n.runner === 'python' || n.runner === 'http'
          ? n.runner
          : 'passthrough',
      entry: typeof n.entry === 'string' ? n.entry.trim() : undefined,
      uiView: uiRaw
        ? {
            mode: uiRaw.mode === 'inline' ? 'inline' : 'modal',
            buttonLabel: typeof uiRaw.buttonLabel === 'string' ? uiRaw.buttonLabel : undefined,
            route: typeof uiRaw.route === 'string' ? uiRaw.route : undefined,
            height: typeof uiRaw.height === 'number' ? uiRaw.height : undefined,
            width: typeof uiRaw.width === 'number' ? uiRaw.width : undefined,
            nativeViewport: uiRaw.nativeViewport === true ? true : undefined,
            flushContent: uiRaw.flushContent === true ? true : undefined,
          }
        : undefined,
    })
  }

  const rawSidebarMenus = Array.isArray(obj.sidebarMenus) ? obj.sidebarMenus : []
  const sidebarMenus: PluginSidebarMenuManifest[] = []
  for (const item of rawSidebarMenus) {
    if (!item || typeof item !== 'object') continue
    const m = item as Record<string, unknown>
    const key = String(m.key ?? '').trim()
    const title = String(m.title ?? key).trim()
    if (!key) continue
    sidebarMenus.push({
      key,
      title: title || key,
      icon: typeof m.icon === 'string' && m.icon.trim() ? m.icon.trim() : undefined,
      route: typeof m.route === 'string' && m.route.trim() ? m.route.trim() : undefined,
    })
  }

  let proxy: PluginProxyManifest | undefined
  if (obj.proxy && typeof obj.proxy === 'object') {
    const p = obj.proxy as Record<string, unknown>
    const runtimeFile = typeof p.runtimeFile === 'string' && p.runtimeFile.trim() ? p.runtimeFile.trim() : undefined
    const baseUrl = typeof p.baseUrl === 'string' && p.baseUrl.trim() ? p.baseUrl.trim() : undefined
    let autostart: PluginProxyAutostartManifest | undefined
    if (p.autostart && typeof p.autostart === 'object') {
      const a = p.autostart as Record<string, unknown>
      const command = typeof a.command === 'string' ? a.command.trim() : ''
      if (command) {
        const env: Record<string, string> = {}
        if (a.env && typeof a.env === 'object') {
          for (const [ek, ev] of Object.entries(a.env as Record<string, unknown>)) {
            if (typeof ev === 'string') env[ek] = ev
          }
        }
        autostart = {
          command,
          args: Array.isArray(a.args) ? a.args.map(String) : undefined,
          env: Object.keys(env).length > 0 ? env : undefined,
          readyTimeoutMs:
            typeof a.readyTimeoutMs === 'number' && a.readyTimeoutMs > 0
              ? a.readyTimeoutMs
              : undefined,
        }
      }
    }
    if (runtimeFile || baseUrl) {
      proxy = {
        runtimeFile,
        baseUrl,
        tokenHeader: typeof p.tokenHeader === 'string' && p.tokenHeader.trim() ? p.tokenHeader.trim() : undefined,
        tokenQuery: typeof p.tokenQuery === 'string' && p.tokenQuery.trim() ? p.tokenQuery.trim() : undefined,
        autostart,
      }
    }
  }

  const uiRaw = obj.ui && typeof obj.ui === 'object' ? (obj.ui as Record<string, unknown>) : null
  const configSchema = Array.isArray(obj.configSchema)
    ? obj.configSchema.map(normalizeWidget).filter((w): w is WidgetDef => Boolean(w))
    : undefined

  return {
    id,
    name,
    version,
    description: typeof obj.description === 'string' ? obj.description : undefined,
    author: typeof obj.author === 'string' ? obj.author : undefined,
    ui: uiRaw && typeof uiRaw.entry === 'string' ? { entry: uiRaw.entry.trim() } : undefined,
    sidebarMenus: sidebarMenus.length > 0 ? sidebarMenus : undefined,
    proxy,
    configSchema,
    nodes,
  }
}

function readManifestFromDir(dir: string): PluginManifest {
  const manifestPath = join(dir, 'plugin.json')
  if (!existsSync(manifestPath)) {
    throw new Error(`目录中未找到 plugin.json：${dir}`)
  }
  const parsed = JSON.parse(readFileSync(manifestPath, 'utf-8')) as unknown
  return validateManifest(parsed)
}

function findPluginRootDir(inputDir: string): string {
  const abs = resolve(inputDir)
  if (!existsSync(abs) || !statSync(abs).isDirectory()) {
    throw new Error(`目录不存在：${abs}`)
  }
  if (existsSync(join(abs, 'plugin.json'))) return abs
  const distPlugin = join(abs, 'dist-plugin')
  if (existsSync(join(distPlugin, 'plugin.json'))) return distPlugin
  // 检查单层子目录（常见于 ZIP 解压后的顶层包目录）
  const entries = readdirSync(abs, { withFileTypes: true }).filter((d) => d.isDirectory())
  if (entries.length === 1) {
    const nested = join(abs, entries[0]!.name)
    if (existsSync(join(nested, 'plugin.json'))) return nested
  }
  throw new Error(`未在目录中找到 plugin.json（可选择插件目录或项目根目录下的 dist-plugin）：${abs}`)
}

function runCommandAsync(
  command: string,
  args: string[],
  opts?: { cwd?: string; stdinText?: string; timeoutMs?: number },
): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      cwd: opts?.cwd,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      try {
        child.kill()
      } catch {
        /* ignore */
      }
      rejectPromise(new Error(`插件执行超时（>${Math.round((opts?.timeoutMs ?? 120_000) / 1000)}s）`))
    }, opts?.timeoutMs ?? 120_000)

    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf-8')
    })
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf-8')
    })
    child.on('error', (err) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      rejectPromise(err)
    })
    child.on('close', (code) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolvePromise({ stdout, stderr, code: code ?? 0 })
    })
    if (opts?.stdinText !== undefined) {
      child.stdin.write(opts.stdinText)
    }
    child.stdin.end()
  })
}

async function extractZipToDir(zipPath: string, destDir: string): Promise<void> {
  mkdirSync(destDir, { recursive: true })
  if (process.platform === 'win32') {
    try {
      const r = await runCommandAsync('tar.exe', ['-xf', zipPath, '-C', destDir], { timeoutMs: 60_000 })
      if (r.code === 0) return
    } catch {
      /* fallback */
    }
    const r = await runCommandAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`,
      ],
      { timeoutMs: 60_000 },
    )
    if (r.code !== 0) {
      throw new Error(r.stderr.trim() || '解压 ZIP 失败')
    }
    return
  }
  const r = await runCommandAsync('unzip', ['-o', zipPath, '-d', destDir], { timeoutMs: 60_000 })
  if (r.code !== 0) {
    throw new Error(r.stderr.trim() || '解压 ZIP 失败')
  }
}

function buildPluginExecutor(plugin: InstalledPluginRecord, node: PluginNodeManifest) {
  return async (ctx: ExecutorContext): Promise<AutoExecuteResult> => {
    const params = ctx.step.params ?? {}

    if (!node.runner || node.runner === 'passthrough') {
      const outputs: Record<string, string> = {}
      // 1. 优先读取前端工作台通过节点保存下来的交互输出
      const rawSaved = params.__pluginOutputs
      if (typeof rawSaved === 'string' && rawSaved.trim()) {
        try {
          const parsed = JSON.parse(rawSaved) as Record<string, unknown>
          for (const [k, v] of Object.entries(parsed)) {
            if (typeof v === 'string' && v.trim()) outputs[k] = v
          }
        } catch {
          /* ignore */
        }
      }
      // 2. 用上游输入补充未覆盖的同名输出口
      for (const outPort of node.outputs) {
        if (outputs[outPort.id]) continue
        if (ctx.resolvedInputs[outPort.id]) {
          outputs[outPort.id] = ctx.resolvedInputs[outPort.id]!
        } else if (node.inputs.length === 1) {
          const onlyIn = ctx.resolvedInputs[node.inputs[0]!.id]
          if (onlyIn && outPort.type === node.inputs[0]!.type) {
            outputs[outPort.id] = onlyIn
          }
        }
      }
      const firstImg = node.outputs.find((p) => p.type === 'IMAGE' && outputs[p.id])
      const firstText = node.outputs.find((p) => p.type === 'TEXT' && outputs[p.id])
      return {
        handled: true,
        outputs,
        previewUrl: firstImg ? outputs[firstImg.id] : undefined,
        previewText: firstText ? outputs[firstText.id] : undefined,
        logMessage: `插件节点 ${plugin.manifest.name} / ${node.title} 执行完成`,
      }
    }

    const payload = {
      pluginId: plugin.id,
      nodeKey: node.key,
      inputs: ctx.resolvedInputs,
      widgets: params,
      config: plugin.config ?? {},
      context: {
        runId: ctx.runId,
        resourcesDir: resolveMediaDir(),
        pluginDir: plugin.installDir,
        uiEntryUrl: plugin.uiEntryUrl ?? '',
        hostBaseUrl: String(params.__hostBaseUrl ?? `http://127.0.0.1:${process.env.PORT || '8188'}`),
      },
    }

    if (node.runner === 'http') {
      const targetUrl = node.entry
      if (!targetUrl) {
        throw new Error(`插件节点 ${node.title} 缺少 http entry 地址`)
      }
      const res = await fetch(targetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!res.ok) {
        throw new Error(`插件 HTTP 调用失败 (${res.status})：${await res.text()}`)
      }
      const data = (await res.json()) as {
        outputs?: Record<string, string>
        previewUrl?: string
        previewText?: string
        logMessage?: string
      }
      return {
        handled: true,
        outputs: data.outputs ?? {},
        previewUrl: data.previewUrl,
        previewText: data.previewText,
        logMessage: data.logMessage ?? `插件节点 ${node.title} 执行完成`,
      }
    }

    // node / python 子进程执行
    if (!node.entry) {
      throw new Error(`插件节点 ${node.title} 缺少脚本入口 entry`)
    }
    const scriptPath = resolve(plugin.installDir, node.entry)
    if (!existsSync(scriptPath)) {
      throw new Error(`插件脚本不存在：${scriptPath}`)
    }
    const bin = node.runner === 'python' ? (process.platform === 'win32' ? 'python' : 'python3') : process.execPath
    const args = [scriptPath]
    const result = await runCommandAsync(bin, args, {
      cwd: plugin.installDir,
      stdinText: JSON.stringify(payload),
      timeoutMs: 120_000,
    })
    if (result.code !== 0) {
      throw new Error(result.stderr.trim() || result.stdout.trim() || `插件脚本退出码 ${result.code}`)
    }
    const trimmed = result.stdout.trim()
    if (!trimmed) {
      return { handled: true, outputs: {}, logMessage: `插件节点 ${node.title} 执行完成` }
    }
    let parsed: {
      outputs?: Record<string, string>
      previewUrl?: string
      previewText?: string
      logMessage?: string
    }
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      const lastLine = trimmed.split(/\r?\n/).reverse().find((line) => line.trim().startsWith('{'))
      if (!lastLine) {
        throw new Error(`插件脚本输出不是有效的 JSON：${trimmed.slice(0, 200)}`)
      }
      parsed = JSON.parse(lastLine)
    }
    return {
      handled: true,
      outputs: parsed.outputs ?? {},
      previewUrl: parsed.previewUrl,
      previewText: parsed.previewText,
      logMessage: parsed.logMessage ?? `插件节点 ${node.title} 执行完成`,
    }
  }
}

export function syncPluginExecutors() {
  for (const kind of registeredKinds) {
    unregisterNodeExecutor(kind)
  }
  registeredKinds.clear()

  for (const plugin of cachedPlugins) {
    if (!plugin.enabled || plugin.error) continue
    for (const node of plugin.manifest.nodes) {
      const kind = makePluginNodeKind(plugin.id, node.key)
      registerNodeExecutor(kind, buildPluginExecutor(plugin, node))
      registeredKinds.add(kind)
    }
  }
}

export function reloadPlugins(): InstalledPluginRecord[] {
  const dir = resolvePluginsDir()
  const state = loadState()
  const recordsById = new Map<string, InstalledPluginRecord>()

  // 1. 先加载持久化记录里的插件（包括外部目录链接的插件）
  for (const entry of Object.values(state.entries)) {
    try {
      const manifest = readManifestFromDir(entry.installDir)
      const uiEntryUrl = manifest.ui?.entry
        ? `/api/plugins/${encodeURIComponent(manifest.id)}/ui/${manifest.ui.entry.replace(/^\/+/, '')}`
        : undefined
      recordsById.set(manifest.id, {
        id: manifest.id,
        manifest,
        enabled: entry.enabled,
        sourceType: entry.sourceType,
        sourcePath: entry.sourcePath,
        installDir: entry.installDir,
        config: entry.config ?? {},
        installedAt: entry.installedAt,
        uiEntryUrl,
      })
    } catch (err) {
      recordsById.set(entry.id, {
        id: entry.id,
        manifest: {
          id: entry.id,
          name: entry.id,
          version: '0.0.0',
          nodes: [],
        },
        enabled: false,
        sourceType: entry.sourceType,
        sourcePath: entry.sourcePath,
        installDir: entry.installDir,
        config: entry.config ?? {},
        installedAt: entry.installedAt,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  // 2. 扫描 pluginsDir 下用户手动放入的插件目录
  if (existsSync(dir)) {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      if (!item.isDirectory()) continue
      const candidate = join(dir, item.name)
      if (!existsSync(join(candidate, 'plugin.json'))) continue
      try {
        const manifest = readManifestFromDir(candidate)
        if (recordsById.has(manifest.id)) continue
        const now = new Date().toISOString()
        const entry: PersistedPluginEntry = {
          id: manifest.id,
          enabled: true,
          sourceType: 'builtin-dir',
          sourcePath: candidate,
          installDir: candidate,
          config: {},
          installedAt: now,
        }
        state.entries[manifest.id] = entry
        const uiEntryUrl = manifest.ui?.entry
          ? `/api/plugins/${encodeURIComponent(manifest.id)}/ui/${manifest.ui.entry.replace(/^\/+/, '')}`
          : undefined
        recordsById.set(manifest.id, {
          id: manifest.id,
          manifest,
          enabled: true,
          sourceType: 'builtin-dir',
          sourcePath: candidate,
          installDir: candidate,
          config: {},
          installedAt: now,
          uiEntryUrl,
        })
      } catch {
        /* ignore invalid folders */
      }
    }
  }

  saveState(state)
  cachedPlugins = Array.from(recordsById.values()).sort((a, b) =>
    a.manifest.name.localeCompare(b.manifest.name, 'zh-CN'),
  )
  syncPluginExecutors()
  return cachedPlugins
}

export function initPluginManager(db: Database) {
  dbRef = db
  reloadPlugins()
}

export function listPlugins(): InstalledPluginRecord[] {
  return cachedPlugins
}

export function getPluginById(id: string): InstalledPluginRecord | undefined {
  return cachedPlugins.find((p) => p.id === id)
}

/** 供插件前端 UI 直接调用对应节点的 runner（复用与工作流执行完全相同的逻辑） */
export async function executePluginNodeDirect(opts: {
  pluginId: string
  nodeKey: string
  inputs?: Record<string, string>
  widgets?: Record<string, WidgetValue>
  hostBaseUrl?: string
}): Promise<AutoExecuteResult> {
  const plugin = getPluginById(opts.pluginId)
  if (!plugin || !plugin.enabled) {
    throw new Error(`插件未安装或未启用：${opts.pluginId}`)
  }
  const node = plugin.manifest.nodes.find((n) => n.key === opts.nodeKey)
  if (!node) {
    throw new Error(`插件 ${opts.pluginId} 中未找到节点：${opts.nodeKey}`)
  }
  const executor = buildPluginExecutor(plugin, node)
  return await executor({
    step: {
      id: `direct-${Date.now()}`,
      type: makePluginNodeKind(plugin.id, node.key),
      title: node.title,
      executor: 'auto',
      inputs: {},
      params: {
        ...(opts.widgets ?? {}),
        ...(opts.hostBaseUrl ? { __hostBaseUrl: opts.hostBaseUrl } : {}),
      },
    },
    resolvedInputs: opts.inputs ?? {},
    runId: `plugin-direct-${Date.now()}`,
  } as ExecutorContext)
}

export function installPluginFromDirectory(opts: {
  dir: string
  copy?: boolean
}): InstalledPluginRecord {
  const pluginRoot = findPluginRootDir(opts.dir)
  const manifest = readManifestFromDir(pluginRoot)
  let installDir = pluginRoot
  if (opts.copy) {
    const dest = join(resolvePluginsDir(), manifest.id)
    if (existsSync(dest)) rmSync(dest, { recursive: true, force: true })
    cpSync(pluginRoot, dest, { recursive: true })
    installDir = dest
  }
  const state = loadState()
  const prev = state.entries[manifest.id]
  state.entries[manifest.id] = {
    id: manifest.id,
    enabled: true,
    sourceType: 'directory',
    sourcePath: resolve(opts.dir),
    installDir,
    config: prev?.config ?? {},
    installedAt: new Date().toISOString(),
  }
  saveState(state)
  reloadPlugins()
  const found = getPluginById(manifest.id)
  if (!found) throw new Error('插件安装后加载失败')
  return found
}

export async function installPluginFromZipBuffer(opts: {
  zipBase64: string
  fileName?: string
}): Promise<InstalledPluginRecord> {
  const stage = createAppTempDir('cf-plugin-zip-')
  try {
    const zipPath = join(stage, 'plugin.zip')
    const extractDir = join(stage, 'extracted')
    const rawB64 = opts.zipBase64.replace(/^data:[^;]+;base64,/, '')
    writeFileSync(zipPath, Buffer.from(rawB64, 'base64'))
    await extractZipToDir(zipPath, extractDir)
    const pluginRoot = findPluginRootDir(extractDir)
    const manifest = readManifestFromDir(pluginRoot)
    const dest = join(resolvePluginsDir(), manifest.id)
    if (existsSync(dest)) rmSync(dest, { recursive: true, force: true })
    cpSync(pluginRoot, dest, { recursive: true })

    const state = loadState()
    const prev = state.entries[manifest.id]
    state.entries[manifest.id] = {
      id: manifest.id,
      enabled: true,
      sourceType: 'zip',
      sourcePath: opts.fileName || 'plugin.zip',
      installDir: dest,
      config: prev?.config ?? {},
      installedAt: new Date().toISOString(),
    }
    saveState(state)
    reloadPlugins()
    const found = getPluginById(manifest.id)
    if (!found) throw new Error('插件解压后加载失败')
    return found
  } finally {
    try {
      rmSync(stage, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
}

export function togglePlugin(id: string, enabled: boolean): InstalledPluginRecord[] {
  const state = loadState()
  const entry = state.entries[id]
  if (!entry) throw new Error(`未找到插件：${id}`)
  entry.enabled = Boolean(enabled)
  if (!entry.enabled) stopManagedProxyChild(id)
  saveState(state)
  return reloadPlugins()
}

export function updatePluginConfig(
  id: string,
  config: Record<string, WidgetValue>,
): InstalledPluginRecord[] {
  const state = loadState()
  const entry = state.entries[id]
  if (!entry) throw new Error(`未找到插件：${id}`)
  entry.config = { ...(entry.config ?? {}), ...config }
  // 配置变化后停止旧的托管后端进程，下次请求按新配置重新拉起
  stopManagedProxyChild(id)
  saveState(state)
  return reloadPlugins()
}

export function uninstallPlugin(id: string): InstalledPluginRecord[] {
  const state = loadState()
  const entry = state.entries[id]
  if (!entry) throw new Error(`未找到插件：${id}`)
  // 仅删除位于 pluginsDir 内部的副本，绝不删除用户本地引用的源码/构建目录
  const pluginsRoot = resolve(resolvePluginsDir())
  const targetDir = resolve(entry.installDir)
  const rel = relative(pluginsRoot, targetDir)
  if (rel && !rel.startsWith('..') && !isAbsolute(rel) && existsSync(targetDir)) {
    rmSync(targetDir, { recursive: true, force: true })
  }
  delete state.entries[id]
  stopManagedProxyChild(id)
  saveState(state)
  return reloadPlugins()
}

export function resolvePluginUiAsset(pluginId: string, rawSubPath: string): string | null {
  const plugin = getPluginById(pluginId)
  if (!plugin || !existsSync(plugin.installDir)) return null
  const cleanSub = normalize(decodeURIComponent(rawSubPath || '')).replace(/^(\.\.[/\\])+/, '')
  const fallbackEntry = plugin.manifest.ui?.entry || 'ui/index.html'
  const targetRel = cleanSub && cleanSub !== '.' && cleanSub !== '/' ? cleanSub : fallbackEntry
  const root = resolve(plugin.installDir)
  const fullPath = resolve(root, targetRel)
  const rel = relative(root, fullPath)
  if (rel.startsWith('..') || isAbsolute(rel)) return null
  if (existsSync(fullPath) && statSync(fullPath).isFile()) return fullPath
  // 若按相对路径找不到，尝试在 ui.entry 所在目录下解析（兼容未配置 base:'./' 的相对资源）
  if (plugin.manifest.ui?.entry) {
    const uiDir = dirname(resolve(root, plugin.manifest.ui.entry))
    const altPath = resolve(uiDir, targetRel)
    const altRel = relative(root, altPath)
    if (!altRel.startsWith('..') && !isAbsolute(altRel) && existsSync(altPath) && statSync(altPath).isFile()) {
      return altPath
    }
  }
  return null
}

const managedProxyChildren = new Map<string, ChildProcess>()
const pendingProxyStarts = new Map<string, Promise<ResolvedPluginProxyTarget>>()

function stopManagedProxyChild(pluginId: string) {
  const child = managedProxyChildren.get(pluginId)
  if (!child) return
  managedProxyChildren.delete(pluginId)
  try {
    child.kill()
  } catch {
    /* ignore */
  }
}

process.once('exit', () => {
  for (const id of Array.from(managedProxyChildren.keys())) {
    stopManagedProxyChild(id)
  }
})

function expandEnvVars(rawPath: string): string {
  return rawPath
    .replace(/%([^%]+)%/g, (_, key: string) => process.env[key] ?? '')
    .replace(/\$\{([^}]+)\}/g, (_, key: string) => process.env[key] ?? '')
}

/**
 * 展开插件配置模板与环境变量：
 * - `${config.dataDir}` -> 插件配置中的 dataDir（为空则为空串）
 * - `${config.dataDir|默认值}` -> 为空时使用默认值（默认值内也可含 %APPDATA% 等变量）
 */
function expandPluginTemplate(raw: string, plugin: InstalledPluginRecord): string {
  const withConfig = raw.replace(/\$\{config\.([^|}]+)(?:\|([^}]*))?\}/g, (_, key: string, fallback?: string) => {
    const k = key.trim()
    const val = plugin.config?.[k]
    const str = val !== undefined && val !== null ? String(val).trim() : ''
    if (str) return str
    const schemaDef = plugin.manifest.configSchema?.find((w) => w.key === k)
    const defStr = schemaDef?.default !== undefined ? String(schemaDef.default).trim() : ''
    if (defStr) return defStr
    return fallback !== undefined ? fallback : ''
  })
  return expandEnvVars(withConfig)
}

function isTcpReachable(urlStr: string, timeoutMs = 600): Promise<boolean> {
  return new Promise((resolvePromise) => {
    let parsed: URL
    try {
      parsed = new URL(urlStr)
    } catch {
      resolvePromise(false)
      return
    }
    const port = parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80
    const host = parsed.hostname || '127.0.0.1'
    const socket = netConnect({ host, port })
    let settled = false
    const done = (ok: boolean) => {
      if (settled) return
      settled = true
      try {
        socket.destroy()
      } catch {
        /* ignore */
      }
      resolvePromise(ok)
    }
    socket.setTimeout(timeoutMs)
    socket.once('connect', () => done(true))
    socket.once('timeout', () => done(false))
    socket.once('error', () => done(false))
  })
}

export interface ResolvedPluginProxyTarget {
  baseUrl: string
  token?: string
  tokenHeader?: string
  tokenQuery?: string
}

export function resolvePluginProxyTarget(pluginId: string): ResolvedPluginProxyTarget {
  const plugin = getPluginById(pluginId)
  if (!plugin || !plugin.enabled) {
    throw new Error(`插件未安装或未启用：${pluginId}`)
  }
  const proxy = plugin.manifest.proxy
  if (!proxy) {
    throw new Error(`插件未配置代理：${pluginId}`)
  }
  if (proxy.runtimeFile) {
    const filePath = resolve(expandPluginTemplate(proxy.runtimeFile, plugin))
    if (!existsSync(filePath)) {
      throw new Error(`未检测到后端运行信息（${plugin.manifest.name} 未启动）`)
    }
    const raw = JSON.parse(readFileSync(filePath, 'utf-8')) as {
      port?: number
      baseUrl?: string
      token?: string
    }
    const baseUrl =
      typeof raw.baseUrl === 'string' && raw.baseUrl.trim()
        ? raw.baseUrl.trim().replace(/\/+$/, '')
        : typeof raw.port === 'number' && raw.port > 0
          ? `http://127.0.0.1:${raw.port}`
          : ''
    if (!baseUrl) {
      throw new Error(`后端运行信息无效：${filePath}`)
    }
    return {
      baseUrl,
      token: typeof raw.token === 'string' && raw.token ? raw.token : undefined,
      tokenHeader: proxy.tokenHeader,
      tokenQuery: proxy.tokenQuery,
    }
  }
  if (proxy.baseUrl) {
    return {
      baseUrl: proxy.baseUrl.replace(/\/+$/, ''),
      tokenHeader: proxy.tokenHeader,
      tokenQuery: proxy.tokenQuery,
    }
  }
  throw new Error(`插件代理配置不完整：${pluginId}`)
}

export async function ensurePluginProxyTarget(
  pluginId: string,
  opts?: { forceRestart?: boolean },
): Promise<ResolvedPluginProxyTarget> {
  const plugin = getPluginById(pluginId)
  if (!plugin || !plugin.enabled) {
    throw new Error(`插件未安装或未启用：${pluginId}`)
  }
  const proxy = plugin.manifest.proxy
  if (!proxy) {
    throw new Error(`插件未配置代理：${pluginId}`)
  }

  // 1. 若已有可用后端且不强制重启，直接复用
  if (!opts?.forceRestart) {
    try {
      const current = resolvePluginProxyTarget(pluginId)
      if (await isTcpReachable(current.baseUrl, 500)) {
        return current
      }
    } catch {
      /* runtime.json 缺失或无效，继续尝试自启 */
    }
  }

  // 2. 若未配置自动拉起，直接按常规报错
  const autostart = proxy.autostart
  if (!autostart) {
    return resolvePluginProxyTarget(pluginId)
  }

  // 3. 并发合并：同一个插件同时多个请求只拉起一次
  const existing = pendingProxyStarts.get(pluginId)
  if (existing) return existing

  const startPromise = (async (): Promise<ResolvedPluginProxyTarget> => {
    // 清理旧的托管进程（如果已死）
    if (opts?.forceRestart) {
      stopManagedProxyChild(pluginId)
    } else {
      const prev = managedProxyChildren.get(pluginId)
      if (prev && prev.exitCode !== null) {
        managedProxyChildren.delete(pluginId)
      }
    }

    // 确认可执行文件路径
    const rawCmd = expandPluginTemplate(autostart.command, plugin)
    const cmdPath = isAbsolute(rawCmd) ? rawCmd : resolve(plugin.installDir, rawCmd)
    if (!existsSync(cmdPath)) {
      throw new Error(`未找到 ${plugin.manifest.name} 后端程序：${cmdPath}`)
    }

    // 记录启动前 runtime.json 的修改时间，防止误命中已退出的旧文件
    const runtimePath = proxy.runtimeFile ? resolve(expandPluginTemplate(proxy.runtimeFile, plugin)) : ''
    let prevMtime = 0
    if (runtimePath && existsSync(runtimePath)) {
      try {
        prevMtime = statSync(runtimePath).mtimeMs
      } catch {
        prevMtime = 0
      }
    }

    const env: NodeJS.ProcessEnv = { ...process.env }
    if (autostart.env) {
      for (const [k, v] of Object.entries(autostart.env)) {
        env[k] = expandPluginTemplate(v, plugin)
      }
    }

    const child = spawn(cmdPath, autostart.args ?? [], {
      cwd: dirname(cmdPath),
      env,
      windowsHide: true,
      stdio: 'ignore',
    })
    managedProxyChildren.set(pluginId, child)
    let spawnError: Error | null = null
    let exitedEarly = false
    child.once('error', (err) => {
      spawnError = err
      managedProxyChildren.delete(pluginId)
    })
    child.once('exit', () => {
      exitedEarly = true
      if (managedProxyChildren.get(pluginId) === child) {
        managedProxyChildren.delete(pluginId)
      }
    })

    const timeoutMs = autostart.readyTimeoutMs ?? 15_000
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (spawnError) throw spawnError
      if (exitedEarly) {
        throw new Error(`${plugin.manifest.name} 后端启动后立即退出`)
      }
      if (!runtimePath || existsSync(runtimePath)) {
        const curMtime = runtimePath ? statSync(runtimePath).mtimeMs : 1
        if (curMtime > prevMtime || !prevMtime) {
          try {
            const candidate = resolvePluginProxyTarget(pluginId)
            if (await isTcpReachable(candidate.baseUrl, 500)) {
              return candidate
            }
          } catch {
            /* 文件可能仍在写入中 */
          }
        }
      }
      await new Promise((r) => setTimeout(r, 150))
    }

    throw new Error(`等待 ${plugin.manifest.name} 后端启动超时（>${Math.round(timeoutMs / 1000)}s）`)
  })()

  pendingProxyStarts.set(pluginId, startPromise)
  try {
    return await startPromise
  } finally {
    if (pendingProxyStarts.get(pluginId) === startPromise) {
      pendingProxyStarts.delete(pluginId)
    }
  }
}
