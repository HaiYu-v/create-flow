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

/**
 * 网页(Motion Canvas 2D) / 3D(Three.js) 卡片代码与动效结构检测脚本（纯 Python 标准库，零外部依赖）
 * 一次返回分组内 2 个叶子项：c-card-motion-code / c-card-craft-code
 */
export const CARD_CODE_METRICS_PY = `import json, re, sys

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
    # 兼容直接连入「卡片列表」输出的场景 JSON（提取首张有代码的卡）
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
        score = 2.0
        score += min(1.2, easing_hits * 0.45)
        score += min(1.0, stagger_hits * 0.35)
        score += 0.8 if ambient_hits >= 1 else 0.0
        score = round(min(5.0, max(1.0, score)), 2)
        reason = f"3D卡 · 缓动信号={easing_hits}, 错峰信号={stagger_hits}, 持续微动={'有' if ambient_hits else '无'}"
        return score, score >= 3.5, reason
    else:
        has_anim = bool(re.search(r"yield\\*\\s*(?:all|chain|waitFor|tween|loop)|\\.opacity\\(|\\.scale\\(|\\.position\\(", code))
        easing_hits = len(re.findall(r"easeOut\\w*|easeInOut\\w*|easeIn\\w*|spring", code))
        stagger_hits = len(re.findall(r"chain\\s*\\(|waitFor\\s*\\(|delay|stagger|all\\s*\\(", code))
        ambient_hits = len(re.findall(r"loop\\s*\\(|pulse|Pulse|waitFor\\s*\\(", code))
        if not has_anim:
            return 1.5, False, "网页卡缺少 Motion Canvas 动画编排（yield* / 缓动插值）"
        score = 2.0
        score += min(1.2, easing_hits * 0.4)
        score += min(1.2, stagger_hits * 0.25)
        score += 0.6 if ambient_hits >= 1 else 0.0
        score = round(min(5.0, max(1.0, score)), 2)
        reason = f"网页卡 · 缓动={easing_hits}, 编排/错峰={stagger_hits}, 节奏停留={'有' if ambient_hits else '无'}"
        return score, score >= 3.5, reason

def eval_craft(kind, code):
    if not code:
        return 3.5, True, "输入未含卡片源码，跳过工艺规范检测（中性放行）"
    notes = []
    if kind == "three":
        rich_geo = len(re.findall(r"ExtrudeGeometry|TorusGeometry|TubeGeometry|LatheGeometry|CylinderGeometry|roundedRect", code))
        box_cnt = len(re.findall(r"BoxGeometry", code))
        has_aniso = bool(re.search(r"anisotropy|SRGBColorSpace|CanvasTexture", code))
        # 检测违规实心大底板（忽略注释中“无底板/不铺底板”的声明）
        code_no_comment = re.sub(r"//.*", "", code)
        has_floor_var = bool(re.search(r"\\b(?:floor|ground|basePlate|baseBoard|platformMesh)\\b", code_no_comment, re.I))
        has_big_plane = bool(re.search(r"PlaneGeometry\\s*\\(\\s*(?:[6-9]|\\d{2,})", code_no_comment))
        score = 2.8
        if rich_geo >= 1:
            score += min(1.2, rich_geo * 0.45)
        elif box_cnt >= 4:
            score -= 0.6
            notes.append("偏多裸BoxGeometry堆砌")
        if has_aniso:
            score += 0.8
        else:
            notes.append("缺少高清贴图/色彩空间设置")
        if has_floor_var or has_big_plane:
            score -= 1.2
            notes.append("疑似违规铺设大底板")
        score = round(min(5.0, max(1.0, score)), 2)
        detail = f"3D工艺 · 精细几何={rich_geo}, 贴图高清={'是' if has_aniso else '否'}"
        if notes:
            detail += "（" + "；".join(notes) + "）"
        return score, score >= 3.0, detail
    else:
        fs_vals = set(re.findall(r"fontSize\\s*[=:]\\s*\\{?\\s*(\\d+)", code))
        has_grid_or_line = bool(re.search(r"lineDash|<Line\\b", code))
        has_radius = bool(re.search(r"radius\\s*[=:]", code))
        has_palette = len(set(re.findall(r"#[0-9A-Fa-f]{6}\\b", code)))
        score = 2.4
        if 2 <= len(fs_vals) <= 8:
            score += 1.1
        elif len(fs_vals) == 1:
            score -= 0.4
            notes.append("字号仅1档缺乏层级")
        if has_grid_or_line:
            score += 0.7
        if has_radius:
            score += 0.5
        if 3 <= has_palette <= 18:
            score += 0.3
        elif has_palette > 24:
            score -= 0.5
            notes.append(f"色值过多({has_palette}种)")
        score = round(min(5.0, max(1.0, score)), 2)
        detail = f"2D工艺 · 字号档位={len(fs_vals)}, 色值数={has_palette}, 辅助线/圆角={'有' if (has_grid_or_line or has_radius) else '无'}"
        if notes:
            detail += "（" + "；".join(notes) + "）"
        return score, score >= 3.0, detail

payload = json.loads(sys.stdin.read() or "{}")
items = payload.get("items", [{}])
results = []
for idx, item in enumerate(items):
    kind, code = extract_code_info(item)
    m_score, m_ok, m_reason = eval_motion(kind, code)
    c_score, c_ok, c_reason = eval_craft(kind, code)
    results.append({
        "index": idx,
        "criteria": [
            {"criterionId": "c-card-motion-code", "passed": m_ok, "score": m_score, "reason": m_reason},
            {"criterionId": "c-card-craft-code", "passed": c_ok, "score": c_score, "reason": c_reason},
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

    pad_x = max(2, int(w * 0.02))
    pad_y = max(2, int(h * 0.02))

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

    # 显著主色簇（占比 >= 1.2%）
    sig_colors = sum(1 for c in buckets.values() if c / total >= 0.012)

    # 1. 构图评分（倒U型占比 + 防裁切 + 重心平衡）
    if occ < 0.02 or std_l < 5.0:
        layout_score = 1.0
        layout_ok = False
        layout_reason = f"疑似白屏/黑屏或几乎无内容（前景占比={occ*100:.1f}%, 亮度标准差={std_l:.1f}）"
    else:
        u_occ = bell_utility(occ, 0.28, 0.72, 0.16)
        u_clip = bell_utility(edge_clip, 0.0, 0.06, 0.12)
        u_bal = bell_utility(balance_offset, 0.0, 0.16, 0.15)
        layout_score = round(1.0 + 4.0 * (0.48 * u_occ + 0.32 * u_clip + 0.20 * u_bal), 2)
        layout_ok = layout_score >= 3.5
        layout_reason = f"前景占比={occ*100:.1f}%, 边缘裁切={edge_clip*100:.1f}%, 重心偏移={balance_offset:.2f}"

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
    id: 'tpl-card-data-driven-quality',
    name: '网页/3D 卡片数据驱动质检',
    tag: '数据驱动 · 脚本 + Jev',
    description: '基于代码动效结构、渲染帧像素指标与时序变化曲线做确定性打分，再结合 Jev 期望分评判语义与信息图质感',
    passThreshold: 78,
    criteria: [
      {
        id: 'g-card-code-metrics',
        label: '代码与动效结构指标',
        evaluator: 'python',
        judgeType: 'score',
        instructions: '静态分析网页卡(Motion Canvas)与 3D 卡(Three.js)源码的缓动节奏、错峰编排与建模/排版工艺规范',
        maxScore: 5,
        minScore: 3.5,
        levels: [],
        options: [],
        passOptions: [],
        pythonCode: CARD_CODE_METRICS_PY,
        weight: 2.5,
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
            weight: 2,
            required: true,
          },
          {
            id: 'c-card-craft-code',
            label: '建模/排版工艺规范',
            evaluator: 'python',
            inheritEvaluator: true,
            judgeType: 'score',
            instructions: '3D卡检查精细几何占比、高清贴图设置与是否违规铺底板；2D卡检查字号层级、色值克制与辅助结构细节',
            maxScore: 5,
            minScore: 3,
            levels: [
              '1分：裸方块堆砌/违规大底板，或单字号无排版层级',
              '3分：基础规范达标但工艺细节偏少',
              '5分：精细几何或清晰排版层级，无违规底板',
            ],
            options: [],
            passOptions: [],
            weight: 1,
            required: false,
          },
        ],
      },
      {
        id: 'g-card-pixel-metrics',
        label: '渲染画面像素与时序指标',
        evaluator: 'python',
        judgeType: 'score',
        instructions: '对导出卡片预览图/视频抽帧执行纯数学统计：倒U型前景占比、边缘裁切率、重心平衡、主色簇数、对比度与帧间动效曲线',
        maxScore: 5,
        minScore: 3.5,
        levels: [],
        options: [],
        passOptions: [],
        pythonCode: CARD_PIXEL_METRICS_PY,
        weight: 4.5,
        required: true,
        children: [
          {
            id: 'c-card-layout-pixel',
            label: '有效占比与构图平衡',
            evaluator: 'python',
            inheritEvaluator: true,
            judgeType: 'score',
            instructions: '前景非背景占比落在 28%~72% 区间、四边无明显元素裁切、视觉重心居中平衡且非白屏/黑屏',
            maxScore: 5,
            minScore: 3.5,
            levels: [
              '1分：白屏/黑屏，或严重裁切/构图极端偏斜',
              '3分：占比偏空或偏满，存在轻微边缘贴边',
              '5分：占比克制有留白、零裁切、重心平衡',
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
        label: '视觉语义与基准对照',
        evaluator: 'jev',
        judgeType: 'score',
        instructions: '使用 Jev 概率期望打分，对照默认高质量信息图基准评判语义贴合度与视觉高级感',
        maxScore: 5,
        minScore: 3.5,
        levels: [],
        options: [],
        passOptions: [],
        weight: 3,
        required: true,
        children: [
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
          {
            id: 'c-card-aesthetic-ref',
            label: '信息图高级感（基准对照）',
            evaluator: 'jev',
            inheritEvaluator: true,
            judgeType: 'score',
            instructions: '参照现代极简等轴测/数据新闻信息图基准（如暖灰浅底 + 深墨主体 + 克制强调色），评估视觉焦点、留白呼吸感与整体质感',
            maxScore: 5,
            minScore: 3.5,
            levels: [
              '1分：廉价粗糙、颜色刺眼或元素杂乱堆砌',
              '3分：常规可用，像普通图表但缺乏设计感',
              '4分：配色协调、结构利落，具备良好专业质感',
              '5分：达到顶级咨询/数据新闻信息图水准，主次分明且极具呼吸感',
            ],
            options: [],
            passOptions: [],
            weight: 1.5,
            required: false,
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
