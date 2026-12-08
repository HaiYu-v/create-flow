import { listPythonScriptsInDir, runPythonScript } from '../../runners/pythonScriptRunner'
import type { PlanStep } from '../../../src/types/plan'
import type { AutoExecuteResult, ExecutorContext, NodeExecutor } from '../llmClient'
import { paramStr } from '../llmClient'
import {
  readJevOptionsFromStep,
  runJevBatchEvaluation,
  type JevEvalOptions,
  type JevMode,
} from './jev'

type FilterEngine = 'python' | 'jev' | 'hybrid'

interface BoundFilterTool {
  toolKind: string
  nodeId: string
  name: string
  scriptsDir?: string
  scripts?: string
  step?: PlanStep
}

function parseBoundTools(step: PlanStep): BoundFilterTool[] {
  const raw = paramStr(step, 'agentToolsJson', '')
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? (parsed as BoundFilterTool[]) : []
  } catch {
    return []
  }
}

async function resolvePythonCodeFromBoundTools(
  boundTools: BoundFilterTool[],
  selectedScriptName: string,
  fallbackCode: string,
): Promise<{ code: string; dir?: string; nodeId?: string }> {
  const pyTool = boundTools.find((t) => t.toolKind === 'python-scripts')
  if (!pyTool) return { code: fallbackCode }

  const wantName = selectedScriptName.trim()
  // 1. 优先从磁盘脚本目录读取
  try {
    const { scripts: diskScripts } = await listPythonScriptsInDir(pyTool.scriptsDir, pyTool.nodeId)
    if (diskScripts.length > 0) {
      const matched =
        (wantName ? diskScripts.find((s) => s.name === wantName || s.id === wantName) : undefined) ??
        diskScripts[0]
      if (matched?.code?.trim()) {
        return { code: matched.code, dir: pyTool.scriptsDir, nodeId: pyTool.nodeId }
      }
    }
  } catch {
    /* ignore */
  }
  // 2. 兜底从节点内联 scripts JSON 读取
  if (pyTool.scripts) {
    try {
      const list = JSON.parse(pyTool.scripts) as Array<{ name?: string; code?: string }>
      if (Array.isArray(list) && list.length > 0) {
        const matched =
          (wantName ? list.find((s) => s.name === wantName) : undefined) ?? list[0]
        if (matched?.code?.trim()) {
          return { code: matched.code, dir: pyTool.scriptsDir, nodeId: pyTool.nodeId }
        }
      }
    } catch {
      /* ignore */
    }
  }
  return { code: fallbackCode, dir: pyTool.scriptsDir, nodeId: pyTool.nodeId }
}

const PY_MARKER = '__CF_FILTER_RESULT__:'

function parseInputItems(rawText: string): {
  items: unknown[]
  wasArray: boolean
  wasLines: boolean
} {
  const trimmed = rawText.trim()
  if (
    (trimmed.startsWith('[') && trimmed.endsWith(']')) ||
    (trimmed.startsWith('{') && trimmed.endsWith('}'))
  ) {
    try {
      const parsed = JSON.parse(trimmed) as unknown
      if (Array.isArray(parsed)) {
        return { items: parsed, wasArray: true, wasLines: false }
      }
      return { items: [parsed], wasArray: false, wasLines: false }
    } catch {
      /* fallback to text */
    }
  }
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  if (lines.length > 1) {
    return { items: lines, wasArray: false, wasLines: true }
  }
  return { items: trimmed ? [trimmed] : [], wasArray: false, wasLines: false }
}

function formatItemList(items: unknown[], wasArray: boolean, wasLines: boolean): string {
  if (wasArray) return JSON.stringify(items, null, 2)
  if (wasLines) {
    return items.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join('\n')
  }
  if (items.length === 0) return ''
  if (items.length === 1) {
    const first = items[0]
    return typeof first === 'string' ? first : JSON.stringify(first, null, 2)
  }
  return JSON.stringify(items, null, 2)
}

async function runPythonFilter(
  items: unknown[],
  userCode: string,
  timeoutSec: number,
  extraOpts?: { dir?: string; nodeId?: string },
): Promise<{ passed: unknown[]; rejected: unknown[] }> {
  const code = userCode.trim()
  if (!code) {
    return { passed: items, rejected: [] }
  }

  const wrapper = `import sys, json, os, re, math
if hasattr(sys.stdin, "reconfigure"):
    sys.stdin.reconfigure(encoding="utf-8")
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

raw_in = sys.stdin.read()
items = json.loads(raw_in) if raw_in.strip() else []

${code}

passed = []
rejected = []

if "filter_items" in globals() and callable(globals()["filter_items"]):
    res = filter_items(items)
    if isinstance(res, dict) and "passed" in res:
        passed = list(res.get("passed") or [])
        rejected = list(res.get("rejected") or [])
    elif isinstance(res, list):
        passed = res
        passed_ids = {id(x) for x in passed}
        rejected = [x for x in items if id(x) not in passed_ids]
    else:
        raise ValueError("filter_items 必须返回 list 或 {passed, rejected} 字典")
elif "keep" in globals() and callable(globals()["keep"]):
    for idx, it in enumerate(items):
        r = keep(it, idx)
        if isinstance(r, tuple) and len(r) >= 2:
            ok, reason = bool(r[0]), str(r[1])
        else:
            ok, reason = bool(r), ""
        if ok:
            passed.append(it)
        else:
            if isinstance(it, dict):
                copy_it = dict(it)
                copy_it["_filterStage"] = "python"
                if reason:
                    copy_it["_filterReason"] = reason
                rejected.append(copy_it)
            else:
                rejected.append(it)
else:
    raise ValueError("请定义 def keep(item, index): 或 def filter_items(items): 函数")

print("${PY_MARKER}" + json.dumps({"passed": passed, "rejected": rejected}, ensure_ascii=False))
`

  const res = await runPythonScript(wrapper, {
    stdin: JSON.stringify(items),
    timeoutMs: Math.max(5, Math.min(300, timeoutSec)) * 1000,
    ...(extraOpts?.dir ? { dir: extraOpts.dir } : {}),
    ...(extraOpts?.nodeId ? { nodeId: extraOpts.nodeId } : {}),
  })

  if (!res.ok) {
    const errText = (res.stderr || res.stdout || `退出码 ${res.exitCode}`).trim()
    throw new Error(`Python 过滤脚本执行失败：${errText.slice(0, 600)}`)
  }

  const lines = res.stdout.split(/\r?\n/)
  const markerLine = [...lines].reverse().find((l) => l.startsWith(PY_MARKER))
  if (!markerLine) {
    throw new Error('Python 过滤脚本未输出有效结果')
  }
  const parsed = JSON.parse(markerLine.slice(PY_MARKER.length)) as {
    passed?: unknown[]
    rejected?: unknown[]
  }
  return {
    passed: Array.isArray(parsed.passed) ? parsed.passed : [],
    rejected: Array.isArray(parsed.rejected) ? parsed.rejected : [],
  }
}

export async function executeDataFilter(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs } = ctx
  const rawInput = (
    resolvedInputs.data ??
    Object.values(resolvedInputs).find((v) => typeof v === 'string' && v.trim().length > 0) ??
    ''
  ).trim()

  if (!rawInput) {
    throw new Error('待过滤数据为空，请连接上游输入节点')
  }

  const rawEngine = paramStr(step, 'engine', 'python').toLowerCase()
  const engine: FilterEngine =
    rawEngine === 'jev' || rawEngine === 'hybrid' ? rawEngine : 'python'
  const timeoutSec = Math.max(5, Math.min(300, Number(step.params?.timeoutSec ?? 60) || 60))
  const rawConcurrency = Number(step.params?.concurrency ?? 3)
  const concurrency = Math.max(
    1,
    Math.min(8, Number.isFinite(rawConcurrency) ? Math.round(rawConcurrency) : 3),
  )

  const boundTools = parseBoundTools(step)
  const selectedScriptName = paramStr(step, 'selectedScriptName', '')
  const boundJevTool = boundTools.find((t) => t.toolKind === 'jev-judge' && t.step)

  const resolveJevOptions = (): JevEvalOptions => {
    const nodeTopK = Number(step.params?.topK ?? 0)
    if (boundJevTool?.step) {
      const fromTool = readJevOptionsFromStep(boundJevTool.step)
      return {
        ...fromTool,
        ...(Number.isFinite(nodeTopK) && nodeTopK > 0 ? { topK: Math.round(nodeTopK) } : {}),
      }
    }
    const jevModeRaw = paramStr(step, 'jevMode', 'score').toLowerCase()
    const jevMode: JevMode =
      jevModeRaw === 'choice' || jevModeRaw === 'multi' || jevModeRaw === 'noul'
        ? jevModeRaw
        : 'score'
    const jevStep = {
      ...step,
      params: {
        ...step.params,
        mode: jevMode,
      },
    }
    return readJevOptionsFromStep(jevStep)
  }

  const { items, wasArray, wasLines } = parseInputItems(rawInput)
  const total = items.length

  let passed: unknown[] = []
  let rejected: unknown[] = []
  let pyPassedCount: number | undefined

  if (engine === 'python') {
    const pyResolved = await resolvePythonCodeFromBoundTools(
      boundTools,
      selectedScriptName,
      paramStr(step, 'pythonCode', ''),
    )
    const pyRes = await runPythonFilter(items, pyResolved.code, timeoutSec, {
      dir: pyResolved.dir,
      nodeId: pyResolved.nodeId,
    })
    passed = pyRes.passed
    rejected = pyRes.rejected
  } else {
    const jevOpts = resolveJevOptions()

    if (engine === 'jev') {
      const batch = await runJevBatchEvaluation(items, jevOpts, concurrency)
      passed = batch.passedItems
      rejected = batch.failedItems
    } else {
      // hybrid: 先 Python 初筛，再 Jev 精筛
      const pyResolved = await resolvePythonCodeFromBoundTools(
        boundTools,
        selectedScriptName,
        paramStr(step, 'pythonCode', ''),
      )
      const pyRes = await runPythonFilter(items, pyResolved.code, timeoutSec, {
        dir: pyResolved.dir,
        nodeId: pyResolved.nodeId,
      })
      pyPassedCount = pyRes.passed.length
      if (pyRes.passed.length > 0) {
        const batch = await runJevBatchEvaluation(pyRes.passed, jevOpts, concurrency)
        passed = batch.passedItems
        rejected = [...pyRes.rejected, ...batch.failedItems]
      } else {
        passed = []
        rejected = pyRes.rejected
      }
    }
  }

  const summary = {
    engine,
    total,
    ...(pyPassedCount !== undefined ? { pyPassedCount } : {}),
    passedCount: passed.length,
    rejectedCount: rejected.length,
    passed,
    rejected,
  }

  const outputs: Record<string, string> = {
    JSON: JSON.stringify(summary, null, 2),
  }
  const inactivePorts: string[] = []
  if (passed.length > 0) {
    outputs.PASSED = formatItemList(passed, wasArray, wasLines)
  } else {
    outputs.PASSED = wasArray ? '[]' : ''
    inactivePorts.push('PASSED')
  }
  if (rejected.length > 0) {
    outputs.REJECTED = formatItemList(rejected, wasArray, wasLines)
  } else {
    outputs.REJECTED = wasArray ? '[]' : ''
    inactivePorts.push('REJECTED')
  }

  const logMessage =
    engine === 'hybrid'
      ? `两层过滤完成：${total} → Py初筛 ${pyPassedCount ?? 0} → Jev精选 ${passed.length}`
      : `${engine === 'python' ? 'Python' : 'Jev'} 过滤完成：通过 ${passed.length}/${total}`

  return {
    handled: true,
    outputs,
    inactivePorts,
    previewText: outputs.JSON,
    logMessage,
  }
}

export const dataFilterExecutors: Record<string, NodeExecutor> = {
  'data-filter': executeDataFilter,
}
