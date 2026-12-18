import { readFileSync, writeFileSync } from 'node:fs'
import { transformSync } from 'esbuild'

const target = new URL('../timeline.json', import.meta.url)
const board = JSON.parse(readFileSync(target, 'utf8'))
const score = readFileSync(new URL('节拍.json', import.meta.url), 'utf8')
const narration = JSON.parse(score)
const code = readFileSync(new URL('水田.ts', import.meta.url), 'utf8').replace(
  "import score from './节拍.json'",
  'const score = ' + score,
)
transformSync(code, { loader: 'tsx', format: 'cjs' })
const duration = 232.5
const ids = ['alone', 'call', 'namesake', 'family', 'silence', 'graves', 'past']

function clip(id, type, text, start, duration, options = {}) {
  return {
    id: 'paddy-' + id,
    type,
    text,
    start,
    duration,
    src: '',
    volume: 100,
    action: '静止',
    color: '#fff5d9',
    x: 0,
    y: 0,
    scale: 100,
    endX: 0,
    endY: 0,
    endScale: 100,
    ...options,
  }
}

function fill(kind, name, clips) {
  let lane = board.tracks.find((track) => track.kind === kind && track.name === name)
  if (!lane) lane = board.tracks.find((track) => track.kind === kind && !track.clips.length)
  if (!lane) {
    lane = { id: 'paddy-' + kind + '-' + board.tracks.length, kind, locked: false, muted: false, clips: [] }
    board.tracks.push(lane)
  }
  if (lane.clips.some((item) => !item.id.startsWith('paddy-'))) throw Error(name + ' 轨道已有其他内容')
  lane.name = name
  lane.clips = clips
}

Object.assign(board, { title: '活着 · 余华', aspect: '16:9', fps: 30, background: '#142f37' })
// 使用一段连续的 Motion Canvas 场景，让切镜时步态和水纹延续。
fill('animation', '江南水田', [
  clip('field', 'MotionCanvas', '活着 · 从徐家旧事到暮色水田', 0, duration, {
    code,
    shotType: 'canvas',
    animated: true,
  }),
])
const caption = { y: 40, endY: 40, scale: 72, endScale: 72, action: '淡入淡出' }
fill(
  'text',
  '文字旁白',
  narration.map(({ frame, line }, i) => {
    const frames = (narration[i + 1]?.frame ?? duration * 30) - frame
    if (frames < 90 || frames > 180) throw Error('镜头时长异常 ' + line)
    return clip(ids[i] ?? String(i + 1), '文字旁白', line, frame / 30, frames / 30, caption)
  }),
)
fill('audio', '水田拟音', [
  clip('foley', '音效', '水田、宅院、战地与故乡', 0, duration, { src: '活着/全片拟音.wav' }),
])
fill('audio', '配乐', [
  clip('hero', 'BGM', 'Hero (Prod. by Primary) (Inst.)', 0, duration, { src: '活着/Hero全片.wav', volume: 82 }),
])
writeFileSync(target, JSON.stringify(board, null, 2) + '\n')
