import type { QualityCriterionItem } from '@/types/qualityJudge'

export interface QualityJudgePresetTemplate {
  id: string
  name: string
  tag: string
  description: string
  passThreshold: number
  criteria: QualityCriterionItem[]
  custom?: boolean
}

const CUSTOM_TPL_KEY = 'createflow.qualityJudgeCustomTemplates.v1'

export function loadCustomQualityTemplates(): QualityJudgePresetTemplate[] {
  try {
    const raw = localStorage.getItem(CUSTOM_TPL_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((x): x is QualityJudgePresetTemplate => Boolean(x && typeof x === 'object' && typeof (x as { id?: unknown }).id === 'string'))
      .map((x) => ({ ...x, custom: true }))
  } catch {
    return []
  }
}

export function saveCustomQualityTemplates(list: QualityJudgePresetTemplate[]): void {
  try {
    localStorage.setItem(CUSTOM_TPL_KEY, JSON.stringify(list))
  } catch {
    /* ignore */
  }
}

/**
 * 零依赖 UI 控件宽度像素质检脚本（Python 标准库 + Node 24 原生 WebSocket + 本机 Chrome/Edge 无头 CDP）
 * 支持从上游输入对象读取 { url, selector }，默认检测 http://127.0.0.1:5183 上的质量判断组件。
 */
export const UI_WIDTH_PIXEL_CHECK_PY = `import json, os, subprocess, sys

NODE_RUNNER = r"""
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const cfg = JSON.parse(process.argv[1] || '{}')
const targetUrl = cfg.url || 'http://127.0.0.1:5183'
const selector = cfg.selector || '.vue-flow__node-quality-judge'

const candidates = [
  'C:\\\\Program Files\\\\Google\\\\Chrome\\\\Application\\\\chrome.exe',
  'C:\\\\Program Files (x86)\\\\Microsoft\\\\Edge\\\\Application\\\\msedge.exe',
  'C:\\\\Program Files\\\\Microsoft\\\\Edge\\\\Application\\\\msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
]
const chromePath = candidates.find((p) => existsSync(p))
if (!chromePath) {
  console.log(JSON.stringify({ error: '未在本机找到 Chrome 或 Edge 浏览器' }))
  process.exit(0)
}

const MEASURE_JS = \`(() => {
  const root = document.querySelector(\${JSON.stringify(selector)});
  if (!root) return { error: '页面上未找到目标组件: ' + \${JSON.stringify(selector)} };

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const measureText = (el, text) => {
    const cs = getComputedStyle(el);
    ctx.font = cs.fontStyle + ' ' + cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily;
    return ctx.measureText(text).width;
  };

  const rootRect = root.getBoundingClientRect();
  const rootOverflow = root.scrollWidth > root.clientWidth + 1;
  const issues = [];
  if (rootOverflow) {
    issues.push({
      type: 'root_overflow',
      detail: '组件整卡横向溢出(scrollW=' + root.scrollWidth + 'px > clientW=' + root.clientWidth + 'px)'
    });
  }

  const controls = root.querySelectorAll('button, input, .ant-select-selection-item, .ant-segmented-item-label');
  let checked = 0;
  for (const el of controls) {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    checked += 1;
    const cs = getComputedStyle(el);
    const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
    const availW = el.clientWidth - padX;

    if (el.tagName === 'INPUT') {
      const txt = (el.value || el.placeholder || '').trim();
      if (!txt) continue;
      const textW = measureText(el, txt);
      if (textW > availW + 1) {
        issues.push({
          type: 'input_overflow',
          detail: '输入框「' + txt.slice(0, 12) + '」文字宽 ' + Math.round(textW) + 'px > 净宽 ' + Math.round(availW) + 'px'
        });
      }
      continue;
    }

    const txt = (el.innerText || '').trim();
    const isOverflow = el.scrollWidth > el.clientWidth + 1;
    const lineH = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.4;
    const isWrapped = el.tagName === 'BUTTON' && txt.length > 0 && rect.height > lineH * 1.8;
    if (isOverflow || isWrapped) {
      issues.push({
        type: isWrapped ? 'button_wrapped' : 'text_overflow',
        detail: (isWrapped ? '按钮折行' : '控件溢出') + '「' + (txt.slice(0, 12) || el.getAttribute('title') || '控件') + '」(scrollW=' + el.scrollWidth + 'px, clientW=' + el.clientWidth + 'px)'
      });
    }
  }
  return { rootW: Math.round(rootRect.width), checked, issues };
})()\`

const port = 19300 + Math.floor(Math.random() * 500)
const userDir = mkdtempSync(join(tmpdir(), 'cf-ui-check-'))
const child = spawn(chromePath, [
  '--headless=new', '--disable-gpu', '--no-sandbox',
  '--remote-debugging-port=' + port,
  '--user-data-dir=' + userDir,
  '--window-size=1440,900',
  targetUrl,
], { stdio: 'ignore' })

async function waitWs() {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch('http://127.0.0.1:' + port + '/json/list')
      const list = await r.json()
      const p = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
      if (p) return p.webSocketDebuggerUrl
    } catch {}
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error('无法连接无头浏览器 CDP')
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl)
    let id = 0
    const pending = new Map()
    ws.addEventListener('open', () => resolve({
      send(method, params = {}) {
        const reqId = ++id
        ws.send(JSON.stringify({ id: reqId, method, params }))
        return new Promise((res, rej) => pending.set(reqId, { res, rej }))
      },
      close: () => ws.close(),
    }))
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(String(ev.data))
      if (m.id && pending.has(m.id)) {
        const { res, rej } = pending.get(m.id)
        pending.delete(m.id)
        if (m.error) rej(new Error(m.error.message))
        else res(m.result)
      }
    })
    ws.addEventListener('error', reject)
  })
}

try {
  const wsUrl = await waitWs()
  const cdp = await connect(wsUrl)
  await cdp.send('Runtime.enable')
  await new Promise((r) => setTimeout(r, 2200))
  const evalRes = await cdp.send('Runtime.evaluate', { expression: MEASURE_JS, returnByValue: true })
  console.log(JSON.stringify(evalRes.result?.value || { error: '测量未返回结果' }))
  cdp.close()
} catch (err) {
  console.log(JSON.stringify({ error: err?.message || String(err) }))
} finally {
  child.kill()
  setTimeout(() => { try { rmSync(userDir, { recursive: true, force: true }) } catch {} }, 400)
}
"""

payload = json.loads(sys.stdin.read() or "{}")
items = payload.get("items", [{}])
results = []

for idx, item in enumerate(items):
    url = "http://127.0.0.1:5183"
    selector = ".vue-flow__node-quality-judge"
    if isinstance(item, dict):
        url = str(item.get("url") or url).strip()
        selector = str(item.get("selector") or selector).strip()
    elif isinstance(item, str) and item.strip().startswith("http"):
        url = item.strip()

    proc = subprocess.run(
        ["node", "--input-type=module", "-e", NODE_RUNNER, json.dumps({"url": url, "selector": selector})],
        capture_output=True, text=True, encoding="utf-8", timeout=45
    )
    out = (proc.stdout or "").strip().splitlines()
    raw_line = out[-1] if out else ""
    try:
        rep = json.loads(raw_line)
    except Exception:
        rep = {"error": f"浏览器测量失败: {(proc.stderr or raw_line)[:200]}"}

    if "error" in rep:
        results.append({"index": idx, "passed": False, "score": 1, "reason": rep["error"]})
        continue

    issues = rep.get("issues", [])
    checked = rep.get("checked", 0)
    score = max(1, 5 - len(issues))
    passed = len(issues) == 0
    reason = (
        f"共检测 {checked} 个控件（卡宽 {rep.get('rootW', 0)}px），全部无溢出/折行"
        if passed
        else f"检测 {checked} 个控件发现 {len(issues)} 处宽度问题：" + "；".join(i.get("detail", "") for i in issues[:4])
    )
    results.append({"index": idx, "passed": passed, "score": score, "reason": reason})

print(json.dumps({"results": results}, ensure_ascii=False))
`

export const QUALITY_JUDGE_PRESET_TEMPLATES: QualityJudgePresetTemplate[] = [
  {
    id: 'tpl-ui-width-pixel-check',
    name: 'UI 控件宽度像素质检',
    tag: '脚本 · 零依赖',
    description: '调用本机 Chrome/Edge 无头测量输入框文字宽与按钮溢出/折行，输出精确像素问题清单',
    passThreshold: 80,
    criteria: [
      {
        id: 'c-ui-width-pixel',
        label: '控件宽度与溢出检测',
        evaluator: 'python',
        judgeType: 'score',
        instructions:
          '检测目标组件的整卡横向溢出、输入框文字宽是否超过净可用宽、以及按钮是否溢出或意外折行（可从上游传入 { url, selector }）。',
        maxScore: 5,
        minScore: 4,
        levels: [
          '1分：存在 4 处及以上宽度溢出或折行问题',
          '3分：存在 2 处宽度问题',
          '4分：仅 1 处轻微溢出，基本可用',
          '5分：全部控件宽度合理，0 溢出 0 折行',
        ],
        options: [],
        passOptions: [],
        pythonCode: UI_WIDTH_PIXEL_CHECK_PY,
        weight: 1,
        required: true,
      },
    ],
  },
  {
    id: 'tpl-ui-composite-review',
    name: 'UI 组件复合质检（脚本 + AI + 人工）',
    tag: '复合 · 3阶段',
    description: '先用零依赖像素脚本查宽度溢出，再用 AI 评交互与信息层次，最后人工终审',
    passThreshold: 75,
    criteria: [
      {
        id: 'c-ui-width-pixel',
        label: '控件宽度像素检测',
        evaluator: 'python',
        judgeType: 'score',
        instructions: '无头浏览器实测组件内输入框与按钮宽度是否溢出或折行',
        maxScore: 5,
        minScore: 4,
        levels: ['1分：严重溢出', '4分：基本合理', '5分：全部无溢出'],
        options: [],
        passOptions: [],
        pythonCode: UI_WIDTH_PIXEL_CHECK_PY,
        weight: 2,
        required: true,
      },
      {
        id: 'g-ui-ai-ux',
        label: '交互体验评估',
        evaluator: 'agent',
        judgeType: 'score',
        instructions: '由当前智能体一次评判以下 UI/UX 子项',
        maxScore: 5,
        minScore: 3.5,
        levels: [],
        options: [],
        passOptions: [],
        weight: 2,
        required: true,
        children: [
          {
            id: 'c-ui-clarity',
            label: '界面简洁与减噪',
            evaluator: 'agent',
            inheritEvaluator: true,
            judgeType: 'score',
            instructions: '信息层次清晰、无多余嵌套边框或冗余文案',
            maxScore: 5,
            minScore: 3.5,
            levels: ['1分：杂乱堆砌', '3分：基本清晰', '5分：极简利落'],
            options: [],
            passOptions: [],
            weight: 1,
            required: true,
          },
          {
            id: 'c-ui-ergonomics',
            label: '操作顺手度',
            evaluator: 'agent',
            inheritEvaluator: true,
            judgeType: 'score',
            instructions: '高频操作零弹窗直达、破坏性操作有撤销或确认保护',
            maxScore: 5,
            minScore: 3.5,
            levels: ['1分：操作繁琐易误触', '3分：基本可用', '5分：流畅顺手'],
            options: [],
            passOptions: [],
            weight: 1,
            required: false,
          },
        ],
      },
      {
        id: 'c-ui-human-signoff',
        label: '人工视觉终审',
        evaluator: 'human',
        judgeType: 'choice',
        instructions: '人工最终确认组件视觉与交互是否达到验收标准',
        maxScore: 5,
        minScore: 3.5,
        levels: [],
        options: [
          { key: '验收通过', description: '符合预期，直接放行' },
          { key: '继续优化', description: '仍有细节需要调整' },
        ],
        passOptions: ['验收通过'],
        aiPreReview: true,
        weight: 1,
        required: true,
      },
    ],
  },
]
