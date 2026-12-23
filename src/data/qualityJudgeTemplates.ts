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
 * 支持从上游输入对象读取 { url, selector }，默认检测 http://127.0.0.1:5183 上的质量评判组件。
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

/**
 * 网页(Motion Canvas 2D) / 3D(Three.js) 卡片代码与结构检测脚本（纯 Python 标准库，零外部依赖）
 * 一次返回分组内 5 个叶子项：
 *   c-card-motion-code / c-card-craft-code / c-card-3d-spatial / c-card-text-density / c-card-real-assets
 */
export const CARD_CODE_METRICS_PY = `import json, math, re, sys

def extract_code_info(item):
    if isinstance(item, str):
        s = item.strip()
        if "makeScene2D" in s or "@motion-canvas" in s:
            return "web", s
        if "THREE." in s or "scene.add" in s:
            return "three", s
        return "", ""
    if not isinstance(item, dict):
        return "", ""
    ctype = str(item.get("cardType") or item.get("type") or "").lower()
    mc = str(item.get("motionCanvasCode") or "").strip()
    th = str(item.get("threeCode") or "").strip()
    code = str(item.get("code") or "").strip()
    if ctype == "three" and (th or code):
        return "three", th or code
    if ctype in ("web", "motion", "2d") and (mc or code):
        return "web", mc or code
    if th:
        return "three", th
    if mc:
        return "web", mc
    if code:
        return ("web" if ("makeScene2D" in code or "@motion-canvas" in code) else "three"), code
    tnodes = item.get("timelineNodes")
    if isinstance(tnodes, list):
        for ch in tnodes:
            if not isinstance(ch, dict):
                continue
            for bk in ("topBoard", "bottomBoard"):
                board = ch.get(bk)
                if isinstance(board, dict) and isinstance(board.get("cards"), list):
                    for c in board["cards"]:
                        k, v = extract_code_info(c)
                        if v:
                            return k, v
    return "", ""

def bell_utility(val, lo, hi, sigma):
    if lo <= val <= hi:
        return 1.0
    dist = (lo - val) if val < lo else (val - hi)
    return math.exp(-(dist * dist) / (2.0 * sigma * sigma))

def eval_motion(kind, code):
    if not code:
        return 3.5, True, "输入未含卡片源码，跳过静态动效检测（中性放行）"
    if kind == "three":
        has_loop = bool(re.search(r"return\\s*(?:function)?\\s*\\(\\s*\\w+", code))
        easing_hits = len(re.findall(r"easeOut|easeInOut|easeIn|smoothstep|Math\\.pow\\s*\\(", code))
        stagger_hits = len(re.findall(r"delay|stagger|offset|idx\\s*\\*|i\\s*\\*", code))
        ambient_hits = len(re.findall(r"Math\\.sin\\s*\\(|Math\\.cos\\s*\\(|%\\s*1\\b", code))
        if not has_loop:
            return 1.5, False, "3D卡缺少帧更新回调 return (t, dt) => {...}，画面为静态死图"
        score = 2.0 + min(1.2, easing_hits * 0.45) + min(1.0, stagger_hits * 0.35) + (0.8 if ambient_hits >= 1 else 0.0)
        score = round(min(5.0, max(1.0, score)), 2)
        return score, score >= 3.5, f"3D卡 · 缓动信号={easing_hits}, 错峰信号={stagger_hits}, 持续微动={'有' if ambient_hits else '无'}"
    else:
        has_anim = bool(re.search(r"yield\\*\\s*(?:all|chain|waitFor|tween|loop)|\\.opacity\\(|\\.scale\\(|\\.position\\(", code))
        easing_hits = len(re.findall(r"easeOut\\w*|easeInOut\\w*|easeIn\\w*|spring", code))
        stagger_hits = len(re.findall(r"chain\\s*\\(|waitFor\\s*\\(|delay|stagger|all\\s*\\(", code))
        ambient_hits = len(re.findall(r"loop\\s*\\(|pulse|Pulse|waitFor\\s*\\(", code))
        if not has_anim:
            return 1.5, False, "网页卡缺少 Motion Canvas 动画编排（yield* / 缓动插值）"
        score = 2.0 + min(1.2, easing_hits * 0.4) + min(1.2, stagger_hits * 0.25) + (0.6 if ambient_hits >= 1 else 0.0)
        score = round(min(5.0, max(1.0, score)), 2)
        return score, score >= 3.5, f"网页卡 · 缓动={easing_hits}, 编排/错峰={stagger_hits}, 节奏停留={'有' if ambient_hits else '无'}"

def eval_craft(kind, code):
    if not code:
        return 3.5, True, "输入未含卡片源码，跳过建模与工艺检测（中性放行）"
    notes = []
    code_no_comment = re.sub(r"//.*", "", code)
    if kind == "three":
        geo_types = set(re.findall(r"THREE\\.(Box|Cylinder|Sphere|Torus|Tube|Extrude|Lathe|Cone|Ring|Capsule|Dodecahedron|Octahedron|Icosahedron|Shape)Geometry", code_no_comment))
        rich_geo = len(re.findall(r"ExtrudeGeometry|TorusGeometry|TubeGeometry|LatheGeometry|CylinderGeometry|SphereGeometry|ConeGeometry|CapsuleGeometry|roundedRect|bevelEnabled", code_no_comment))
        group_cnt = len(re.findall(r"new\\s+THREE\\.Group\\s*\\(", code_no_comment))
        mesh_cnt = len(re.findall(r"new\\s+THREE\\.Mesh\\s*\\(", code_no_comment))
        box_cnt = len(re.findall(r"BoxGeometry", code_no_comment))
        has_aniso = bool(re.search(r"anisotropy|SRGBColorSpace|CanvasTexture", code_no_comment))
        has_floor_var = bool(re.search(r"\\b(?:floor|ground|basePlate|baseBoard|platformMesh)\\b", code_no_comment, re.I))
        has_big_plane = bool(re.search(r"PlaneGeometry\\s*\\(\\s*(?:[6-9]|\\d{2,})", code_no_comment))
        score = 2.2
        # 实体部件组合度：多种几何原语 + Group 组装，避免简单方块+文字
        score += min(1.0, len(geo_types) * 0.35)
        score += min(0.8, rich_geo * 0.25)
        score += 0.5 if group_cnt >= 2 else (0.2 if group_cnt == 1 else 0.0)
        if len(geo_types) <= 1 and rich_geo == 0:
            score -= 0.9
            notes.append("疑似简单几何体+文字敷衍，缺少真实实体部件结构")
        elif box_cnt >= 4 and rich_geo == 0:
            score -= 0.6
            notes.append("偏多裸BoxGeometry堆砌")
        if has_aniso:
            score += 0.5
        else:
            notes.append("缺少高清贴图/色彩空间设置")
        if has_floor_var or has_big_plane:
            score -= 1.2
            notes.append("疑似违规铺设大底板")
        score = round(min(5.0, max(1.0, score)), 2)
        detail = f"3D实体工艺 · 几何种类={len(geo_types)}, 精细部件={rich_geo}, Group分组={group_cnt}, Mesh={mesh_cnt}"
        if notes:
            detail += "（" + "；".join(notes) + "）"
        return score, score >= 3.0, detail
    else:
        fs_vals = set(re.findall(r"fontSize\\s*[=:]\\s*\\{?\\s*(\\d+)", code_no_comment))
        shape_cnt = len(re.findall(r"<(?:Rect|Circle|Line|Path|Spline|Polygon|Img|Icon)\\b", code_no_comment))
        has_grid_or_line = bool(re.search(r"lineDash|<Line\\b|<Path\\b", code_no_comment))
        has_radius = bool(re.search(r"radius\\s*[=:]", code_no_comment))
        has_palette = len(set(re.findall(r"#[0-9A-Fa-f]{6}\\b", code_no_comment)))
        score = 2.2
        if 2 <= len(fs_vals) <= 8:
            score += 1.0
        elif len(fs_vals) == 1:
            score -= 0.4
            notes.append("字号仅1档缺乏层级")
        if shape_cnt >= 4:
            score += 0.6
        else:
            notes.append("图形结构偏少")
        if has_grid_or_line:
            score += 0.6
        if has_radius:
            score += 0.4
        if 3 <= has_palette <= 18:
            score += 0.2
        elif has_palette > 24:
            score -= 0.5
            notes.append(f"色值过多({has_palette}种)")
        score = round(min(5.0, max(1.0, score)), 2)
        detail = f"2D结构工艺 · 图形元件={shape_cnt}, 字号档位={len(fs_vals)}, 色值数={has_palette}"
        if notes:
            detail += "（" + "；".join(notes) + "）"
        return score, score >= 3.0, detail

def extract_visible_texts(kind, code):
    code_no_comment = re.sub(r"//.*", "", code)
    texts = []
    if kind == "web":
        for m in re.finditer(r"text\\s*=\\s*\\{\\s*['\\\"\\x60]([^'\\\"\\x60]{1,200})['\\\"\\x60]\\s*\\}|text\\s*=\\s*['\\\"]([^'\\\"]{1,200})['\\\"]", code_no_comment):
            t = (m.group(1) or m.group(2) or "").strip()
            if t:
                texts.append(t)
        # 兼容数组配置项中的 title/label/sub/desc 字符串
        for m in re.finditer(r"\\b(?:title|label|sub|subtitle|desc|caption|badge|value|name)\\s*:\\s*['\\\"]([^'\\\"]{1,160})['\\\"]", code_no_comment):
            t = m.group(1).strip()
            if t and t not in texts:
                texts.append(t)
    else:
        for m in re.finditer(r"makeLabelPlane\\s*\\(\\s*['\\\"]([^'\\\"]{1,160})['\\\"](?:\\s*,\\s*['\\\"]([^'\\\"]{0,160})['\\\"])?", code_no_comment):
            if m.group(1) and m.group(1).strip():
                texts.append(m.group(1).strip())
            if m.group(2) and m.group(2).strip():
                texts.append(m.group(2).strip())
        for m in re.finditer(r"fillText\\s*\\(\\s*['\\\"]([^'\\\"]{1,160})['\\\"]", code_no_comment):
            t = m.group(1).strip()
            if t and t not in texts:
                texts.append(t)
        for m in re.finditer(r"\\b(?:title|label|sub|name|text)\\s*:\\s*['\\\"]([^'\\\"]{1,160})['\\\"]", code_no_comment):
            t = m.group(1).strip()
            if t and t not in texts:
                texts.append(t)
    return texts

def eval_text_density(kind, code):
    if not code:
        return 3.5, True, "输入未含卡片源码，跳过文字密度检测（中性放行）"
    texts = extract_visible_texts(kind, code)
    block_cnt = len(texts)
    total_chars = sum(len(t) for t in texts)
    max_len = max((len(t) for t in texts), default=0)
    # 检测无意义装饰符号/表情堆砌
    junk_sym_cnt = sum(len(re.findall(r"[=\\-*#~_]{3,}|[★☆◆◇■□●○▲△▼▽✦✧⚡🔥🚀💡🎯👉👈]+", t)) for t in texts)
    notes = []
    if block_cnt == 0:
        return 3.5, True, "未静态提取到显式文案字段（可能为动态拼接），中性放行"
    # 倒U型：3D卡更克制(<=14块/160字)，2D对比卡允许稍多(<=22块/260字)
    hi_blocks = 22 if kind == "web" else 14
    hi_chars = 260 if kind == "web" else 160
    hi_maxlen = 34 if kind == "web" else 24
    u_blocks = bell_utility(block_cnt, 2, hi_blocks, 8.0)
    u_chars = bell_utility(total_chars, 12, hi_chars, 110.0)
    u_maxlen = bell_utility(max_len, 2, hi_maxlen, 20.0)
    penalty = min(0.50, junk_sym_cnt * 0.08)
    raw_u = max(0.0, 0.35 * u_blocks + 0.40 * u_chars + 0.25 * u_maxlen - penalty)
    score = round(1.0 + 4.0 * raw_u, 2)
    if total_chars > hi_chars + 40 or block_cnt > hi_blocks + 4:
        notes.append("文案偏密集，建议精简突出核心重点")
    if max_len > hi_maxlen + 8:
        notes.append(f"存在长句段落({max_len}字)")
    if junk_sym_cnt >= 3:
        notes.append(f"冗余装饰符号较多({junk_sym_cnt}处)")
    reason = f"文本块={block_cnt}个, 总字数={total_chars}字, 最长段={max_len}字, 冗余符号={junk_sym_cnt}处"
    if notes:
        reason += "（" + "；".join(notes) + "）"
    return score, score >= 3.5, reason

def eval_real_assets(kind, code):
    if not code:
        return 3.5, True, "输入未含卡片源码，跳过真实素材检测（中性放行）"
    code_no_comment = re.sub(r"//.*", "", code)
    # 真实图片/Logo/外部或内置贴图引用
    img_refs = len(re.findall(
        r"<Img\\b|TextureLoader|loadTexture|new\\s+Image\\s*\\(|drawImage\\s*\\(|/api/media/|data:image/|https?://[^'\\\"\\s]+\\.(?:png|jpg|jpeg|webp|svg)",
        code_no_comment, re.I
    ))
    # 精细矢量图标/自定义路径（排除纯矩形框）
    vector_icons = len(re.findall(
        r"<Path\\b|SVGLoader|pathData|<svg\\b|bezierCurveTo|arc\\s*\\(|ellipse\\s*\\(",
        code_no_comment, re.I
    ))
    if img_refs >= 2:
        return 5.0, True, f"引用真实图片/Logo/贴图素材={img_refs}处，矢量图形={vector_icons}处"
    if img_refs == 1:
        return 4.5, True, f"引用真实图片/Logo/贴图素材=1处，矢量图形={vector_icons}处"
    if vector_icons >= 2:
        return 3.5, True, f"未引用外部真实图片/Logo，含自绘矢量图标/路径={vector_icons}处（建议补充真实素材提升质感）"
    return 2.0, False, "缺乏真实图片、Logo 或图标素材，仅以纯几何色块与文字构成"

def eval_spatial_layout(kind, code):
    if not code:
        return 3.5, True, "输入未含卡片源码，跳过空间尺度与防重叠检测（中性放行）"
    code_no_comment = re.sub(r"//.*", "", code)
    if kind != "three":
        # 网页卡：检查明显越出 1280x960 画布的绝对坐标
        oob = 0
        for m in re.finditer(r"\\bx\\s*=\\s*\\{\\s*(-?\\d+(?:\\.\\d+)?)\\s*\\}", code_no_comment):
            if abs(float(m.group(1))) > 620:
                oob += 1
        for m in re.finditer(r"\\by\\s*=\\s*\\{\\s*(-?\\d+(?:\\.\\d+)?)\\s*\\}", code_no_comment):
            if abs(float(m.group(1))) > 460:
                oob += 1
        if oob >= 3:
            return 2.5, False, f"网页卡存在 {oob} 处疑似超出画布安全区的定位坐标"
        return 4.5, True, f"网页卡坐标范围正常（越界点={oob}）"

    # 3D 卡：相机 fov=28, dist=6.6，z=0 可视视口宽约 4.4、高约 3.3（安全区 |x|<=2.05, |y|<=1.45）
    oversized = []
    severe_oversized = []

    def check_dim(label, val, warn_th, err_th):
        if val > err_th:
            severe_oversized.append(f"{label}={val:.2f}")
        elif val > warn_th:
            oversized.append(f"{label}={val:.2f}")

    # 1. 检测各类几何体尺寸是否过大
    for m in re.finditer(r"BoxGeometry\\s*\\(\\s*([\\d.]+)\\s*,\\s*([\\d.]+)\\s*,\\s*([\\d.]+)", code_no_comment):
        dims = [float(m.group(1)), float(m.group(2)), float(m.group(3))]
        check_dim("Box", max(dims), 1.9, 2.8)
    for m in re.finditer(r"(?:Sphere|Icosahedron|Octahedron|Dodecahedron)Geometry\\s*\\(\\s*([\\d.]+)", code_no_comment):
        check_dim("SphereR", float(m.group(1)), 0.72, 1.15)
    for m in re.finditer(r"CylinderGeometry\\s*\\(\\s*([\\d.]+)\\s*,\\s*([\\d.]+)\\s*,\\s*([\\d.]+)", code_no_comment):
        r = max(float(m.group(1)), float(m.group(2)))
        h = float(m.group(3))
        check_dim("CylR", r, 0.72, 1.15)
        check_dim("CylH", h, 2.0, 2.9)
    for m in re.finditer(r"(?:Cone|Torus)Geometry\\s*\\(\\s*([\\d.]+)", code_no_comment):
        check_dim("GeoR", float(m.group(1)), 0.85, 1.35)
    for m in re.finditer(r"roundedRectShape\\s*\\(\\s*([\\d.]+)\\s*,\\s*([\\d.]+)", code_no_comment):
        check_dim("Rect", max(float(m.group(1)), float(m.group(2))), 2.1, 3.0)
    for m in re.finditer(r"\\.scale\\.setScalar\\s*\\(\\s*([\\d.]+)\\s*\\)", code_no_comment):
        check_dim("Scale", float(m.group(1)), 1.8, 2.6)

    # 2. 收集顶层世界坐标定位点（仅统计直接挂到 root/scene 的顶层对象，避免把 Group 内部子部件局部坐标误判为重叠）
    top_vars = set()
    for m in re.finditer(r"\\b(?:root|scene)\\.add\\s*\\(([^)]+)\\)", code_no_comment):
        for tok in m.group(1).split(","):
            name = tok.strip()
            if re.match(r"^[A-Za-z_$][\\w$]*$", name):
                top_vars.add(name)

    pts = []
    for m in re.finditer(r"([A-Za-z_$][\\w$]*)\\.position\\.set\\s*\\(\\s*(-?[\\d.]+)\\s*,\\s*(-?[\\d.]+)\\s*,\\s*(-?[\\d.]+)\\s*\\)", code_no_comment):
        vname = m.group(1)
        p = (float(m.group(2)), float(m.group(3)), float(m.group(4)))
        if (not top_vars) or (vname in top_vars):
            pts.append(p)
    for m in re.finditer(r"\\{\\s*x\\s*:\\s*(-?[\\d.]+)\\s*,\\s*y\\s*:\\s*(-?[\\d.]+)(?:\\s*,\\s*z\\s*:\\s*(-?[\\d.]+))?", code_no_comment):
        pts.append((float(m.group(1)), float(m.group(2)), float(m.group(3)) if m.group(3) else 0.0))

    oob_pts = [p for p in pts if abs(p[0]) > 2.08 or abs(p[1]) > 1.48 or p[2] > 2.7 or p[2] < -1.2]

    # 3. 检测顶层物体间距过近/重叠挤压（同高度层 XY 距离 < 0.24）
    overlap_pairs = 0
    for i in range(len(pts)):
        for j in range(i + 1, len(pts)):
            dx = pts[i][0] - pts[j][0]
            dy = pts[i][1] - pts[j][1]
            dz = abs(pts[i][2] - pts[j][2])
            dxy = math.hypot(dx, dy)
            if 0.001 < dxy < 0.24 and dz < 0.24:
                overlap_pairs += 1

    notes = []
    score = 5.0
    if severe_oversized:
        score -= min(2.6, 1.4 + 0.5 * (len(severe_oversized) - 1))
        notes.append("模型严重过大(" + ",".join(severe_oversized[:3]) + ")")
    if oversized:
        score -= min(1.4, 0.55 * len(oversized))
        notes.append("模型偏大(" + ",".join(oversized[:3]) + ")")
    if oob_pts:
        score -= min(1.5, 0.45 * len(oob_pts))
        notes.append(f"{len(oob_pts)}处坐标超出可视安全区")
    if overlap_pairs >= 2:
        score -= min(1.8, 0.4 * overlap_pairs)
        notes.append(f"疑似{overlap_pairs}组近距重叠挤压")

    score = round(min(5.0, max(1.0, score)), 2)
    passed = score >= 3.5 and len(severe_oversized) == 0
    detail = f"3D空间 · 超大几何={len(severe_oversized)+len(oversized)}, 越界点={len(oob_pts)}/{len(pts)}, 近距挤压={overlap_pairs}组"
    if notes:
        detail += "（" + "；".join(notes) + "）"
    return score, passed, detail

payload = json.loads(sys.stdin.read() or "{}")
items = payload.get("items", [{}])
results = []
for idx, item in enumerate(items):
    kind, code = extract_code_info(item)
    m_score, m_ok, m_reason = eval_motion(kind, code)
    c_score, c_ok, c_reason = eval_craft(kind, code)
    s_score, s_ok, s_reason = eval_spatial_layout(kind, code)
    t_score, t_ok, t_reason = eval_text_density(kind, code)
    a_score, a_ok, a_reason = eval_real_assets(kind, code)
    results.append({
        "index": idx,
        "criteria": [
            {"criterionId": "c-card-motion-code", "passed": m_ok, "score": m_score, "reason": m_reason},
            {"criterionId": "c-card-craft-code", "passed": c_ok, "score": c_score, "reason": c_reason},
            {"criterionId": "c-card-3d-spatial", "passed": s_ok, "score": s_score, "reason": s_reason},
            {"criterionId": "c-card-text-density", "passed": t_ok, "score": t_score, "reason": t_reason},
            {"criterionId": "c-card-real-assets", "passed": a_ok, "score": a_score, "reason": a_reason},
        ],
    })
print(json.dumps({"results": results}, ensure_ascii=False))
`

/**
 * 网页/3D 卡片渲染画面像素与时序动效检测脚本（优先 Pillow + ffmpeg，内置错误兜底）
 * 一次返回分组内 3 个叶子项：c-card-layout-pixel / c-card-color-pixel / c-card-motion-pixel
 */
export const CARD_PIXEL_METRICS_PY = `import base64, io, json, math, os, subprocess, sys, tempfile, urllib.request

try:
    from PIL import Image
    HAS_PIL = True
except Exception:
    HAS_PIL = False

API_BASE = os.environ.get("CREATEFLOW_API_BASE") or f"http://127.0.0.1:{os.environ.get('CREATEFLOW_PORT', '8188')}"

def load_bytes(ref):
    if not ref or not isinstance(ref, str):
        return None
    s = ref.strip()
    if s.startswith("data:image/") and "," in s:
        return base64.b64decode(s.split(",", 1)[1])
    if os.path.isfile(s):
        with open(s, "rb") as f:
            return f.read()
    url = s
    if s.startswith("/"):
        url = API_BASE.rstrip("/") + s
    if url.startswith("http://") or url.startswith("https://"):
        try:
            with urllib.request.urlopen(url, timeout=12) as resp:
                return resp.read()
        except Exception:
            return None
    return None

def extract_media_refs(item):
    img_ref, vid_ref = "", ""
    if isinstance(item, str):
        s = item.strip()
        if any(s.lower().endswith(ext) for ext in (".mp4", ".webm", ".mov")):
            vid_ref = s
        elif any(s.lower().endswith(ext) for ext in (".png", ".jpg", ".jpeg", ".webp")) or s.startswith("data:image/") or "/api/media/" in s:
            img_ref = s
        return img_ref, vid_ref
    if not isinstance(item, dict):
        return "", ""
    for k in ("localPath", "imagePath", "imageUrl", "thumbUrl", "previewUrl", "url"):
        v = item.get(k)
        if isinstance(v, str) and v.strip():
            vl = v.strip().lower()
            if any(vl.endswith(ext) for ext in (".mp4", ".webm", ".mov")):
                if not vid_ref:
                    vid_ref = v.strip()
            else:
                if not img_ref:
                    img_ref = v.strip()
    for k in ("videoPath", "videoLocalPath", "videoUrl"):
        v = item.get(k)
        if isinstance(v, str) and v.strip() and not vid_ref:
            vid_ref = v.strip()
    return img_ref, vid_ref

def extract_video_frames(vid_ref, count=5):
    if not vid_ref or not HAS_PIL:
        return []
    local_vid = vid_ref if os.path.isfile(vid_ref) else None
    tmp_vid = None
    if not local_vid:
        raw = load_bytes(vid_ref)
        if not raw:
            return []
        fd, tmp_vid = tempfile.mkstemp(suffix=".mp4")
        os.close(fd)
        with open(tmp_vid, "wb") as f:
            f.write(raw)
        local_vid = tmp_vid
    frames = []
    tmpdir = tempfile.mkdtemp(prefix="cf_qjudge_")
    try:
        out_pat = os.path.join(tmpdir, "f_%02d.png")
        subprocess.run(
            ["ffmpeg", "-y", "-i", local_vid, "-vf", "fps=1.25,scale=320:-1", "-frames:v", str(count), out_pat],
            capture_output=True, timeout=20
        )
        for name in sorted(os.listdir(tmpdir)):
            if name.endswith(".png"):
                im = Image.open(os.path.join(tmpdir, name)).convert("RGB")
                frames.append(im)
    except Exception:
        pass
    finally:
        for name in os.listdir(tmpdir):
            try: os.remove(os.path.join(tmpdir, name))
            except Exception: pass
        try: os.rmdir(tmpdir)
        except Exception: pass
        if tmp_vid:
            try: os.remove(tmp_vid)
            except Exception: pass
    return frames

def bell_utility(val, lo, hi, sigma):
    if lo <= val <= hi:
        return 1.0
    dist = (lo - val) if val < lo else (val - hi)
    return math.exp(-(dist * dist) / (2.0 * sigma * sigma))

def rel_lum(r, g, b):
    def ch(c):
        c = c / 255.0
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4
    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b)

def analyze_image(im):
    small = im.convert("RGB").resize((240, 180))
    w, h = small.size
    px = list(small.getdata())
    # 采样四角估算背景主色
    corners = []
    for cy in (0, 1, 2, h - 3, h - 2, h - 1):
        for cx in (0, 1, 2, w - 3, w - 2, w - 1):
            corners.append(px[cy * w + cx])
    bg_r = sum(c[0] for c in corners) / len(corners)
    bg_g = sum(c[1] for c in corners) / len(corners)
    bg_b = sum(c[2] for c in corners) / len(corners)

    fg_cnt = 0
    edge_total = 0
    edge_fg = 0
    sum_x = 0.0
    sum_y = 0.0
    fg_r_sum = fg_g_sum = fg_b_sum = 0.0
    lums = []
    buckets = {}

    pad_x = max(3, int(w * 0.03))
    pad_y = max(3, int(h * 0.03))

    for y in range(h):
        row_off = y * w
        is_edge_y = (y < pad_y or y >= h - pad_y)
        for x in range(w):
            r, g, b = px[row_off + x]
            lums.append(0.299 * r + 0.587 * g + 0.114 * b)
            bk = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5)
            buckets[bk] = buckets.get(bk, 0) + 1
            dr = r - bg_r
            dg = g - bg_g
            db = b - bg_b
            is_fg = (dr * dr + dg * dg + db * db) > (22 * 22)
            if is_fg:
                fg_cnt += 1
                sum_x += x
                sum_y += y
                fg_r_sum += r
                fg_g_sum += g
                fg_b_sum += b
            if is_edge_y or x < pad_x or x >= w - pad_x:
                edge_total += 1
                if is_fg:
                    edge_fg += 1

    total = w * h
    occ = fg_cnt / total
    edge_clip = edge_fg / max(1, edge_total)
    if fg_cnt > 0:
        cx_norm = (sum_x / fg_cnt) / w
        cy_norm = (sum_y / fg_cnt) / h
        balance_offset = math.hypot(cx_norm - 0.5, cy_norm - 0.5)
        fg_lum = rel_lum(fg_r_sum / fg_cnt, fg_g_sum / fg_cnt, fg_b_sum / fg_cnt)
    else:
        balance_offset = 0.5
        fg_lum = rel_lum(bg_r, bg_g, bg_b)

    bg_lum = rel_lum(bg_r, bg_g, bg_b)
    contrast = (max(fg_lum, bg_lum) + 0.05) / (min(fg_lum, bg_lum) + 0.05)

    mean_l = sum(lums) / total
    std_l = math.sqrt(sum((v - mean_l) ** 2 for v in lums) / total)

    # 高频细碎边缘密度（辅助检测满屏密密麻麻文字/杂乱线条）
    fine_edges = 0
    for y in range(1, h - 1):
        row_off = y * w
        for x in range(1, w - 1):
            c = lums[row_off + x]
            if abs(c - lums[row_off + x - 1]) + abs(c - lums[row_off + x - w]) > 38:
                fine_edges += 1
    clutter_ratio = fine_edges / total

    # 显著主色簇（占比 >= 1.2%）
    sig_colors = sum(1 for c in buckets.values() if c / total >= 0.012)

    # 1. 构图评分（收紧上限防模型过大爆框 + 严控边缘裁切 + 重心平衡 + 防细碎拥挤）
    if occ < 0.02 or std_l < 5.0:
        layout_score = 1.0
        layout_ok = False
        layout_reason = f"疑似白屏/黑屏或几乎无内容（前景占比={occ*100:.1f}%, 亮度标准差={std_l:.1f}）"
    else:
        u_occ = bell_utility(occ, 0.24, 0.62, 0.14)
        u_clip = bell_utility(edge_clip, 0.0, 0.04, 0.07)
        u_bal = bell_utility(balance_offset, 0.0, 0.16, 0.15)
        u_clutter = bell_utility(clutter_ratio, 0.01, 0.16, 0.09)
        layout_score = round(1.0 + 4.0 * (0.40 * u_occ + 0.32 * u_clip + 0.14 * u_bal + 0.14 * u_clutter), 2)
        notes = []
        if edge_clip > 0.14:
            layout_score = min(layout_score, 2.4)
            notes.append("模型过大顶到画框边缘，存在明显裁切")
        if occ > 0.74:
            layout_score = min(layout_score, 2.6)
            notes.append("主体占满画面比例过高，缺乏留白且有压迫挤压感")
        if clutter_ratio > 0.22:
            notes.append("画面细碎边缘过密，疑似文字或元素塞满")
        layout_ok = layout_score >= 3.5 and edge_clip <= 0.14 and occ <= 0.74
        layout_reason = f"前景占比={occ*100:.1f}%, 边缘裁切={edge_clip*100:.1f}%, 重心偏移={balance_offset:.2f}, 细碎密度={clutter_ratio*100:.1f}%"
        if notes:
            layout_reason += "（" + "；".join(notes) + "）"

    # 2. 色彩与对比度评分
    if std_l < 5.0:
        color_score = 1.0
        color_ok = False
        color_reason = f"画面接近纯色（亮度标准差={std_l:.1f}）"
    else:
        u_col = bell_utility(sig_colors, 2, 6, 3.0)
        u_cr = min(1.0, max(0.0, (contrast - 1.3) / 3.2))
        color_score = round(1.0 + 4.0 * (0.52 * u_col + 0.48 * u_cr), 2)
        color_ok = color_score >= 3.5
        color_reason = f"主色簇={sig_colors}种, 对比度={contrast:.2f}:1, 亮度标准差={std_l:.1f}"

    return (layout_score, layout_ok, layout_reason), (color_score, color_ok, color_reason)

def analyze_motion_frames(frames):
    if len(frames) < 2:
        return 3.5, True, "仅传入单帧静态图，跳过时序动效曲线检测（中性放行）"
    diffs = []
    prev = list(frames[0].resize((160, 120)).getdata())
    for f in frames[1:]:
        cur = list(f.resize((160, 120)).getdata())
        d = sum(abs(a[0]-b[0]) + abs(a[1]-b[1]) + abs(a[2]-b[2]) for a, b in zip(prev, cur)) / (3.0 * len(cur))
        diffs.append(d)
        prev = cur
    avg_d = sum(diffs) / len(diffs)
    early_max = max(diffs[:max(1, len(diffs) // 2)])
    tail_d = diffs[-1]
    if avg_d < 0.35:
        return 1.0, False, f"多帧像素几乎无变化（平均帧差={avg_d:.2f}），疑似静止死图"
    if tail_d > 26.0:
        return 2.0, False, f"末段画面剧烈跳变（末帧差={tail_d:.2f}），疑似闪烁或未收敛"
    u_entry = bell_utility(early_max, 2.0, 22.0, 10.0)
    u_tail = bell_utility(tail_d, 0.15, 10.0, 8.0)
    score = round(1.0 + 4.0 * (0.6 * u_entry + 0.4 * u_tail), 2)
    reason = f"采样{len(frames)}帧 · 前段最大帧差={early_max:.2f}, 末段帧差={tail_d:.2f}, 均值={avg_d:.2f}"
    return score, score >= 3.0, reason

payload = json.loads(sys.stdin.read() or "{}")
items = payload.get("items", [{}])
results = []

for idx, item in enumerate(items):
    if not HAS_PIL:
        results.append({
            "index": idx,
            "criteria": [
                {"criterionId": "c-card-layout-pixel", "passed": True, "score": 3.5, "reason": "环境未安装 Pillow，跳过像素分析"},
                {"criterionId": "c-card-color-pixel", "passed": True, "score": 3.5, "reason": "环境未安装 Pillow，跳过像素分析"},
                {"criterionId": "c-card-motion-pixel", "passed": True, "score": 3.5, "reason": "环境未安装 Pillow，跳过像素分析"},
            ],
        })
        continue

    img_ref, vid_ref = extract_media_refs(item)
    frames = extract_video_frames(vid_ref, 5) if vid_ref else []
    target_img = None
    if img_ref:
        raw = load_bytes(img_ref)
        if raw:
            try:
                target_img = Image.open(io.BytesIO(raw)).convert("RGB")
            except Exception:
                target_img = None
    if target_img is None and frames:
        target_img = frames[-1]

    if target_img is None:
        results.append({
            "index": idx,
            "criteria": [
                {"criterionId": "c-card-layout-pixel", "passed": True, "score": 3.5, "reason": "输入未含图片/视频地址，跳过像素构图检测"},
                {"criterionId": "c-card-color-pixel", "passed": True, "score": 3.5, "reason": "输入未含图片/视频地址，跳过色彩对比度检测"},
                {"criterionId": "c-card-motion-pixel", "passed": True, "score": 3.5, "reason": "输入未含视频地址，跳过时序动效检测"},
            ],
        })
        continue

    (l_score, l_ok, l_reason), (c_score, c_ok, c_reason) = analyze_image(target_img)
    m_score, m_ok, m_reason = analyze_motion_frames(frames)
    results.append({
        "index": idx,
        "criteria": [
            {"criterionId": "c-card-layout-pixel", "passed": l_ok, "score": l_score, "reason": l_reason},
            {"criterionId": "c-card-color-pixel", "passed": c_ok, "score": c_score, "reason": c_reason},
            {"criterionId": "c-card-motion-pixel", "passed": m_ok, "score": m_score, "reason": m_reason},
        ],
    })

print(json.dumps({"results": results}, ensure_ascii=False))
`

export const QUALITY_JUDGE_PRESET_TEMPLATES: QualityJudgePresetTemplate[] = [
  {
    id: 'tpl-doc-material',
    name: '纪录片素材质检',
    tag: 'Jev · 4维度',
    description: '检查无水印、画质构图、主题贴合与纪实质感，适用于纪录片/科普视频素材筛选',
    passThreshold: 70,
    criteria: [
      {
        id: 'g-doc-material',
        label: '纪录片素材质检',
        evaluator: 'jev',
        judgeType: 'score',
        instructions: '使用 Jev 一次批量评判素材的无水印、画质构图、主题贴合与纪实质感',
        maxScore: 5,
        minScore: 3.5,
        levels: [],
        options: [],
        passOptions: [],
        weight: 1,
        required: true,
        children: [
          {
            id: 'no_watermark',
            label: '无水印',
            evaluator: 'jev',
            inheritEvaluator: true,
            judgeType: 'choice',
            instructions:
              '仔细检查画面四角、边缘与中央：画面是否完全干净，没有任何平台水印/角标LOGO、图库半透明水印（如 Getty/Shutterstock/视觉中国/摄图网）、网站域名、作者署名、大面积字幕遮挡、拼图边框或二维码？只要出现任何水印、角标或文字水印都判定为不通过。',
            maxScore: 5,
            minScore: 3.5,
            levels: [],
            options: [
              { key: '通过', description: '画面干净无任何水印、角标或二维码' },
              { key: '不通过', description: '存在水印、角标 LOGO、域名或文字遮挡' },
            ],
            passOptions: ['通过'],
            weight: 2,
            required: true,
          },
          {
            id: 'clarity',
            label: '画质构图',
            evaluator: 'jev',
            inheritEvaluator: true,
            judgeType: 'score',
            instructions: '按 1~5 分评估画面的清晰度、对焦和构图质量。',
            maxScore: 5,
            minScore: 3.2,
            levels: [
              '1分：严重模糊、马赛克或主体被裁断',
              '2分：偏糊或构图杂乱',
              '3分：清晰可用、构图正常',
              '4分：高清锐利、光影构图良好',
              '5分：电影/纪录片大片质感',
            ],
            options: [],
            passOptions: [],
            weight: 3,
            required: true,
          },
          {
            id: 'relevance',
            label: '主题贴合',
            evaluator: 'jev',
            inheritEvaluator: true,
            judgeType: 'choice',
            instructions: '画面主体是否与描述/标题中的主题高度贴合？',
            maxScore: 5,
            minScore: 3.5,
            levels: [],
            options: [
              { key: '通过', description: '画面主体与标题/描述高度贴合' },
              { key: '不通过', description: '画面与主题无关或偏离明显' },
            ],
            passOptions: ['通过'],
            weight: 2,
            required: true,
          },
          {
            id: 'style',
            label: '纪实质感',
            evaluator: 'jev',
            inheritEvaluator: true,
            judgeType: 'choice',
            instructions: '判断该素材的视觉风格类型。',
            maxScore: 5,
            minScore: 3.5,
            levels: [],
            options: [
              { key: 'documentary', description: '真实摄影或自然纪实画面，适合纪录片' },
              { key: 'commercial', description: '电商白底图、宣传海报或商业广告图' },
              { key: 'low_quality', description: '表情包、截图拼贴或廉价 AI 塑料感画面' },
            ],
            passOptions: ['documentary'],
            weight: 2,
            required: true,
          },
        ],
      },
    ],
  },
  {
    id: 'tpl-photo-score',
    name: '画面综合打分（5分制）',
    tag: 'Jev · 5分制',
    description: '综合画质清晰度、光影构图、无水印程度与专业摄影感，为素材打分',
    passThreshold: 70,
    criteria: [
      {
        id: 'c-photo-score',
        label: '画面综合打分',
        evaluator: 'jev',
        judgeType: 'score',
        instructions: '综合画质清晰度、光影构图、无水印程度与专业摄影感，为该素材打分。',
        maxScore: 5,
        minScore: 3.5,
        levels: [
          '1分：模糊、带水印或明显残缺',
          '2分：清晰度一般或构图杂乱',
          '3分：清晰干净、基本可用',
          '4分：高清锐利、光影构图优秀',
          '5分：电影级纪录片质感，强烈推荐',
        ],
        options: [],
        passOptions: [],
        weight: 1,
        required: true,
      },
    ],
  },
  {
    id: 'tpl-card-data-driven-quality',
    name: '网页/3D 卡片数据驱动质检',
    tag: '数据驱动 · 脚本 + Jev',
    description: '基于代码结构（动效、实体建模、文字密度、真实素材）、渲染帧像素与动效曲线做确定性打分，再结合 Jev 评判实体还原度、文字克制与真实素材质感',
    passThreshold: 78,
    criteria: [
      {
        id: 'g-card-code-metrics',
        label: '代码与结构数据指标',
        evaluator: 'python',
        judgeType: 'score',
        instructions: '静态分析网页卡(Motion Canvas)与 3D 卡(Three.js)源码的缓动节奏、实体部件复杂度、文字密度与真实图片/Logo素材引用',
        maxScore: 5,
        minScore: 3.5,
        levels: [],
        options: [],
        passOptions: [],
        pythonCode: CARD_CODE_METRICS_PY,
        weight: 3,
        required: true,
        children: [
          {
            id: 'c-card-motion-code',
            label: '动效节奏与缓动规范',
            evaluator: 'python',
            inheritEvaluator: true,
            judgeType: 'score',
            instructions: '检测非线性缓动函数、错峰入场编排以及稳态持续微动，避免静止死图或全员线性齐发',
            maxScore: 5,
            minScore: 3.5,
            levels: [
              '1分：无动效循环或动画编排，属于死图',
              '3分：仅有基础线性位移或同时出现，缺少错峰节奏',
              '5分：具备非线性缓动、错峰入场与持续微动',
            ],
            options: [],
            passOptions: [],
            weight: 1.5,
            required: true,
          },
          {
            id: 'c-card-craft-code',
            label: '建模部件与排版工艺',
            evaluator: 'python',
            inheritEvaluator: true,
            judgeType: 'score',
            instructions: '3D卡检查几何原语种类、精细部件组合(Group)与违规底板，拒绝简单方块+文字敷衍；2D卡检查图形元件、字号层级与结构细节',
            maxScore: 5,
            minScore: 3,
            levels: [
              '1分：单一裸方块+文字敷衍、违规大底板，或单字号无排版层级',
              '3分：基础结构达标但实体部件细节偏少',
              '5分：多部件组合清晰还原实体，或排版层级利落规范',
            ],
            options: [],
            passOptions: [],
            weight: 1.5,
            required: true,
          },
          {
            id: 'c-card-3d-spatial',
            label: '空间尺度与防越界重叠',
            evaluator: 'python',
            inheritEvaluator: true,
            judgeType: 'score',
            instructions: '3D卡按视口安全区（宽约 4.4、高约 3.3）检测几何体是否过大爆框、坐标越界及顶层重叠挤压；2D网页卡检测元素定位是否超出画布安全区',
            maxScore: 5,
            minScore: 3.5,
            levels: [
              '1分：3D模型严重过大爆框或大量重叠挤压，或2D元素大面积超出画布',
              '3分：个别模型/元素偏大或局部间距偏挤',
              '5分：尺度比例克制适中、全部落在安全画框内且间距清晰无挤压',
            ],
            options: [],
            passOptions: [],
            weight: 2,
            required: true,
          },
          {
            id: 'c-card-text-density',
            label: '文字密度与精简度',
            evaluator: 'python',
            inheritEvaluator: true,
            judgeType: 'score',
            instructions: '统计可见文本块数量、总字数、单段最长字数与冗余装饰符号，防止满屏塞满无效文字和杂乱符号',
            maxScore: 5,
            minScore: 3.5,
            levels: [
              '1分：文字严重过载（超长段落、大量无效文案或符号堆砌），画面混乱无重点',
              '3分：文案略显偏多或个别段落偏长',
              '5分：文案精炼克制（总字数与标签数处于理想区间），零冗余符号',
            ],
            options: [],
            passOptions: [],
            weight: 1.5,
            required: true,
          },
          {
            id: 'c-card-real-assets',
            label: '真实素材与图标引用',
            evaluator: 'python',
            inheritEvaluator: true,
            judgeType: 'score',
            instructions: '检测是否引入真实图片、品牌 Logo、外部/本地贴图素材（/api/media、Img、TextureLoader 等）或精细矢量路径图标，而非纯色块+文字干堆',
            maxScore: 5,
            minScore: 3,
            levels: [
              '1分：完全缺乏真实图片、Logo 或矢量图标，纯几何色块+文字堆砌',
              '3分：无外部图片/Logo，但具备一定自绘矢量路径或图标',
              '5分：恰当引用真实图片、Logo 或高清贴图素材',
            ],
            options: [],
            passOptions: [],
            weight: 1.5,
            required: false,
          },
        ],
      },
      {
        id: 'g-card-pixel-metrics',
        label: '渲染画面像素与时序指标',
        evaluator: 'python',
        judgeType: 'score',
        instructions: '对导出卡片预览图/视频抽帧执行纯数学统计：倒U型前景占比、边缘裁切率、重心平衡、细碎拥挤度、主色簇数、对比度与帧间动效曲线',
        maxScore: 5,
        minScore: 3.5,
        levels: [],
        options: [],
        passOptions: [],
        pythonCode: CARD_PIXEL_METRICS_PY,
        weight: 3.5,
        required: true,
        children: [
          {
            id: 'c-card-layout-pixel',
            label: '有效占比与防拥挤构图',
            evaluator: 'python',
            inheritEvaluator: true,
            judgeType: 'score',
            instructions: '前景非背景占比落在 28%~72% 区间、四边无明显元素裁切、重心平衡且画面无满屏细碎文字拥挤',
            maxScore: 5,
            minScore: 3.5,
            levels: [
              '1分：白屏/黑屏，或严重裁切/满屏塞满极其拥挤',
              '3分：占比偏空或偏满，存在轻微贴边或局部偏密',
              '5分：占比克制有留白、零裁切、重心平衡且疏密得当',
            ],
            options: [],
            passOptions: [],
            weight: 2,
            required: true,
          },
          {
            id: 'c-card-color-pixel',
            label: '色彩克制与对比度',
            evaluator: 'python',
            inheritEvaluator: true,
            judgeType: 'score',
            instructions: '主色簇数控制在 2~6 色以内（避免杂乱花哨），前景与背景具备清晰 WCAG 亮度对比度',
            maxScore: 5,
            minScore: 3.5,
            levels: [
              '1分：纯色失败帧，或低对比发灰完全看不清',
              '3分：色彩略杂或局部对比度不足',
              '5分：主次色克制统一、主体清晰锐利',
            ],
            options: [],
            passOptions: [],
            weight: 1.5,
            required: true,
          },
          {
            id: 'c-card-motion-pixel',
            label: '时序动效曲线',
            evaluator: 'python',
            inheritEvaluator: true,
            judgeType: 'score',
            instructions: '对视频均匀抽 5 帧计算帧差曲线：前段有明确入场变化、末段柔和收敛微动，杜绝静止死图与高频闪烁',
            maxScore: 5,
            minScore: 3,
            levels: [
              '1分：全程像素无变化（死图）',
              '2分：末段剧烈跳变闪烁未收敛',
              '5分：前段流畅入场、末段柔和微动',
            ],
            options: [],
            passOptions: [],
            weight: 1.5,
            required: false,
          },
        ],
      },
      {
        id: 'g-card-jev-visual',
        label: '视觉语义与质感对照',
        evaluator: 'jev',
        judgeType: 'score',
        instructions: '使用 Jev 概率期望打分，从人眼观感检验实体建模还原度、文字信息克制、真实素材运用与整体信息图高级感',
        maxScore: 5,
        minScore: 3.5,
        levels: [],
        options: [],
        passOptions: [],
        weight: 3.5,
        required: true,
        children: [
          {
            id: 'c-card-spatial-layout',
            label: '空间比例与防重叠挤压',
            evaluator: 'jev',
            inheritEvaluator: true,
            judgeType: 'score',
            instructions: '按卡片类型检查空间布局：3D卡重点检查模型尺寸是否克制适中（不撑爆画框、不顶边）且各物体与标签无穿模/重叠挤压；2D网页卡重点检查版面留白是否舒适、模块与文字无裁切溢出及相互遮挡',
            maxScore: 5,
            minScore: 3.5,
            levels: [
              '1分：3D模型严重过大爆框或穿模挤压成一团；或2D版面严重溢出裁切、元素/文字互相遮挡',
              '3分：整体略显偏大或局部间距过窄，略有拥挤感',
              '4分：比例合适、四周留白舒适，各模块与文字无明显重叠遮挡',
              '5分：空间比例精致克制、四周呼吸感强，所有模型/模块与标签错落有致、零挤压零遮挡',
            ],
            options: [],
            passOptions: [],
            weight: 2,
            required: true,
          },
          {
            id: 'c-card-entity-fidelity',
            label: '主体表现力（3D建模 / 2D图形）',
            evaluator: 'jev',
            inheritEvaluator: true,
            judgeType: 'score',
            instructions: '请先判断当前画面是 3D 卡片还是 2D 网页卡片并按对应标准打分：① 若为 3D 卡片：主体造型必须能一眼辨认出真实实体（清晰轮廓、关键部件与结构关系），严禁用简单方块/圆球+贴文字敷衍；② 若为 2D 网页卡片：切勿按 3D 建模标准扣分，改为评判 2D 信息图的图形化表达是否清晰生动（如图表、流程图、结构示意、视觉隐喻等），严禁纯白板大段文字或几个空框干堆',
            maxScore: 5,
            minScore: 3.5,
            levels: [
              '1分：3D卡纯用简单方块/圆球+文字硬凑看不出实体；或2D卡仅是纯文字墙/空矩形干堆，缺乏图形化视觉表达',
              '3分：3D卡有基础造型但偏简陋；或2D卡有基础排版框线但视觉示意偏平淡',
              '4分：3D卡具备清晰的实体轮廓与关键部件；或2D卡运用了清晰的图表/流程/结构图形准确传达信息',
              '5分：3D卡实体结构准确生动兼具极简美学；或2D卡图形化叙事精妙直观，一眼看懂核心关系',
            ],
            options: [],
            passOptions: [],
            weight: 1.5,
            required: true,
          },
          {
            id: 'c-card-text-restraint',
            label: '文字克制与重点突出',
            evaluator: 'jev',
            inheritEvaluator: true,
            judgeType: 'score',
            instructions: '检查画面文字是否精炼、主次分明，是否存在把整个界面挤满、堆砌大量无效/重复文案或杂乱符号导致混乱无重点的问题',
            maxScore: 5,
            minScore: 3.5,
            levels: [
              '1分：满屏堆满密集文字、无意义说明或杂乱符号，界面混乱完全没有视觉重点',
              '3分：文字略显冗长或标签偏多，信息层级不够聚焦',
              '4分：文字精简清晰，核心标题与关键数据一眼可见',
              '5分：极度克制精准，每个字都服务于核心结论，留白与重点节奏极佳',
            ],
            options: [],
            passOptions: [],
            weight: 1.5,
            required: true,
          },
          {
            id: 'c-card-asset-richness',
            label: '真实素材与视觉质感',
            evaluator: 'jev',
            inheritEvaluator: true,
            judgeType: 'score',
            instructions: '检查是否恰当运用真实品牌 Logo、配图或精致图标素材增强真实感与辨识度（而非空洞纯色块），同时整体达到现代极简信息图的高级质感',
            maxScore: 5,
            minScore: 3,
            levels: [
              '1分：毫无真实图片/Logo/图标素材，全是廉价纯色块与粗糙默认样式',
              '3分：缺少真实素材但整体配色与构图尚可，略显单调',
              '4分：结合了真实 Logo/图片或精致图标，整体协调有专业质感',
              '5分：真实素材与极简信息图风格无缝融合，达到顶级数据新闻/演示视觉水准',
            ],
            options: [],
            passOptions: [],
            weight: 1.5,
            required: false,
          },
          {
            id: 'c-card-semantic-fit',
            label: '图文语义贴合度',
            evaluator: 'jev',
            inheritEvaluator: true,
            judgeType: 'score',
            instructions: '画面结构与视觉隐喻是否准确传达卡片标题与结论，文字是否清晰无错字、无乱码、无相互遮挡重叠',
            maxScore: 5,
            minScore: 3.5,
            levels: [
              '1分：文不对题，或存在严重文字重叠/乱码',
              '3分：基本表达主题，但视觉隐喻较平淡或局部拥挤',
              '4分：准确贴合主题，信息传达清晰直观',
              '5分：视觉隐喻精准巧妙，一眼看懂核心结论且零排版瑕疵',
            ],
            options: [],
            passOptions: [],
            weight: 1.5,
            required: true,
          },
        ],
      },
    ],
  },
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

export function createDefaultQualityTemplates(): QualityJudgePresetTemplate[] {
  return JSON.parse(JSON.stringify(QUALITY_JUDGE_PRESET_TEMPLATES)) as QualityJudgePresetTemplate[]
}

/** 扁平收集模板内所有叶子评分项（优先返回 Jev 叶子项，若无则回退全部叶子项） */
function pickTemplateLeavesForJev(criteria: QualityCriterionItem[]): QualityCriterionItem[] {
  const jevLeaves: QualityCriterionItem[] = []
  const allLeaves: QualityCriterionItem[] = []
  for (const top of criteria) {
    if (Array.isArray(top.children) && top.children.length > 0) {
      for (const child of top.children) {
        allLeaves.push(child)
        if (top.evaluator === 'jev') jevLeaves.push(child)
      }
    } else {
      allLeaves.push(top)
      if (top.evaluator === 'jev') jevLeaves.push(top)
    }
  }
  return jevLeaves.length > 0 ? jevLeaves : allLeaves
}

export interface JevCompatPayload {
  mode: 'score' | 'choice' | 'multi'
  instructions: string
  threshold: number
  maxScore: number
  minScore: number
  levels: string[]
  criteria: Array<{ key: string; description: string }>
  questions: Array<{
    key: string
    label: string
    type: 'noul' | 'choice' | 'score'
    instructions: string
    threshold?: number
    minScore?: number
    weight: number
    required: boolean
    criteria?: Array<{ key: string; description: string }>
    levels?: string[]
    passValues?: string[]
  }>
}

/** 将统一判断模板转换为 Jev 判断节点可直接套用的规则结构 */
export function qualityTemplateToJevPayload(tpl: QualityJudgePresetTemplate): JevCompatPayload {
  const leaves = pickTemplateLeavesForJev(tpl.criteria)
  const threshold = Math.max(0, Math.min(1, (tpl.passThreshold ?? 70) / 100))

  if (leaves.length === 1) {
    const leaf = leaves[0]
    if (leaf.judgeType === 'choice') {
      return {
        mode: 'choice',
        instructions: leaf.instructions || leaf.label,
        threshold,
        maxScore: 5,
        minScore: 3.5,
        levels: [],
        criteria: leaf.options?.length
          ? leaf.options.map((o) => ({ key: o.key, description: o.description ?? '' }))
          : [
              { key: '通过', description: '符合要求' },
              { key: '不通过', description: '不符合要求' },
            ],
        questions: [],
      }
    }
    const maxScore = Math.max(2, leaf.maxScore || leaf.levels?.length || 5)
    return {
      mode: 'score',
      instructions: leaf.instructions || leaf.label,
      threshold,
      maxScore,
      minScore: Math.max(0, Math.min(maxScore, Number.isFinite(leaf.minScore) ? leaf.minScore : Math.round(maxScore * 0.7 * 10) / 10)),
      levels: leaf.levels?.length ? [...leaf.levels] : [],
      criteria: [],
      questions: [],
    }
  }

  return {
    mode: 'multi',
    instructions: tpl.description || '',
    threshold,
    maxScore: 5,
    minScore: 3.5,
    levels: [],
    criteria: [],
    questions: leaves.map((leaf) => {
      if (leaf.judgeType === 'choice') {
        const opts = leaf.options?.length
          ? leaf.options.map((o) => ({ key: o.key, description: o.description ?? '' }))
          : [
              { key: '通过', description: '符合要求' },
              { key: '不通过', description: '不符合要求' },
            ]
        const passValues = leaf.passOptions?.length ? [...leaf.passOptions] : [opts[0].key]
        return {
          key: leaf.id,
          label: leaf.label,
          type: 'choice' as const,
          instructions: leaf.instructions || leaf.label,
          criteria: opts,
          passValues,
          weight: leaf.weight > 0 ? leaf.weight : 1,
          required: leaf.required !== false,
        }
      }
      return {
        key: leaf.id,
        label: leaf.label,
        type: 'score' as const,
        instructions: leaf.instructions || leaf.label,
        levels: leaf.levels?.length ? [...leaf.levels] : undefined,
        minScore: Number.isFinite(leaf.minScore) ? leaf.minScore : 3.5,
        weight: leaf.weight > 0 ? leaf.weight : 1,
        required: leaf.required !== false,
      }
    }),
  }
}

/** 将旧版 Jev 模板 / Jev 规则配置转换为统一判断模板（QualityJudgePresetTemplate） */
export function jevTemplateToQualityTemplate(input: {
  id: string
  name: string
  mode: 'score' | 'choice' | 'multi' | 'noul'
  instructions?: string
  threshold?: number
  maxScore?: number
  minScore?: number
  criteria?: Array<{ key: string; description: string }>
  levels?: string[]
  questions?: Array<{
    key: string
    label: string
    type: 'noul' | 'choice' | 'score'
    instructions: string
    threshold?: number
    minScore?: number
    weight?: number
    required?: boolean
    criteria?: Array<{ key: string; description: string }>
    levels?: string[]
    passValues?: string[]
  }>
}): QualityJudgePresetTemplate {
  const passThreshold =
    typeof input.threshold === 'number' && Number.isFinite(input.threshold)
      ? Math.max(0, Math.min(100, Math.round(input.threshold * 100)))
      : 70

  if (input.mode === 'multi' && Array.isArray(input.questions) && input.questions.length > 0) {
    const children: QualityCriterionItem[] = input.questions.map((q, idx) => {
      const isScore = q.type === 'score'
      const opts =
        q.type === 'choice' && Array.isArray(q.criteria) && q.criteria.length > 0
          ? q.criteria.map((c) => ({ key: c.key, description: c.description ?? '' }))
          : [
              { key: '通过', description: '符合要求' },
              { key: '不通过', description: '不符合要求' },
            ]
      const passOpts =
        q.type === 'choice' && Array.isArray(q.passValues) && q.passValues.length > 0
          ? [...q.passValues]
          : [opts[0].key]
      const maxScore = Math.max(2, q.levels?.length || 5)
      return {
        id: q.key || `dim-${idx + 1}`,
        label: q.label || q.key || `维度 ${idx + 1}`,
        evaluator: 'jev',
        inheritEvaluator: true,
        judgeType: isScore ? 'score' : 'choice',
        instructions: q.instructions || '',
        maxScore,
        minScore: typeof q.minScore === 'number' ? q.minScore : Math.round(maxScore * 0.7 * 10) / 10,
        levels: Array.isArray(q.levels) ? [...q.levels] : [],
        options: isScore ? [] : opts,
        passOptions: isScore ? [] : passOpts,
        weight: typeof q.weight === 'number' && q.weight > 0 ? q.weight : 1,
        required: q.required !== false,
      }
    })
    return {
      id: input.id,
      name: input.name,
      tag: `Jev · ${children.length}维度`,
      description: children.map((c) => c.label).join(' / '),
      passThreshold,
      custom: true,
      criteria: [
        {
          id: `g-${input.id}`,
          label: input.name,
          evaluator: 'jev',
          judgeType: 'score',
          instructions: input.instructions || `使用 Jev 一次批量评判 ${children.length} 个维度`,
          maxScore: 5,
          minScore: 3.5,
          levels: [],
          options: [],
          passOptions: [],
          weight: 1,
          required: true,
          children,
        },
      ],
    }
  }

  if (input.mode === 'choice' || input.mode === 'noul') {
    const opts =
      input.mode === 'choice' && Array.isArray(input.criteria) && input.criteria.length >= 2
        ? input.criteria.map((c) => ({ key: c.key, description: c.description ?? '' }))
        : [
            { key: '通过', description: '符合要求' },
            { key: '不通过', description: '不符合要求' },
          ]
    return {
      id: input.id,
      name: input.name,
      tag: `Jev · ${opts.length}选项`,
      description: input.instructions || opts.map((o) => o.key).join(' / '),
      passThreshold,
      custom: true,
      criteria: [
        {
          id: `c-${input.id}`,
          label: input.name,
          evaluator: 'jev',
          judgeType: 'choice',
          instructions: input.instructions || '',
          maxScore: 5,
          minScore: 3.5,
          levels: [],
          options: opts,
          passOptions: [opts[0].key],
          weight: 1,
          required: true,
        },
      ],
    }
  }

  const maxScore = Math.max(2, input.maxScore || input.levels?.length || 5)
  return {
    id: input.id,
    name: input.name,
    tag: `Jev · ${maxScore}分制`,
    description: input.instructions || `${maxScore}分制打分`,
    passThreshold,
    custom: true,
    criteria: [
      {
        id: `c-${input.id}`,
        label: input.name,
        evaluator: 'jev',
        judgeType: 'score',
        instructions: input.instructions || '',
        maxScore,
        minScore: typeof input.minScore === 'number' ? input.minScore : Math.round(maxScore * 0.7 * 10) / 10,
        levels: Array.isArray(input.levels) ? [...input.levels] : [],
        options: [],
        passOptions: [],
        weight: 1,
        required: true,
      },
    ],
  }
}
