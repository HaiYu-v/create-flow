import { readFileSync, writeFileSync } from 'node:fs'
import { transformSync } from 'esbuild'

const target = new URL('../timeline.json', import.meta.url)
const board = JSON.parse(readFileSync(target, 'utf8'))
const code = readFileSync(new URL('水田.ts', import.meta.url), 'utf8')
transformSync(code, { loader: 'tsx', format: 'cjs' })
const beat = 60 / 79
const duration = 30
const narration = [
  ['alone', 0, '江南水田里，白发老人独自耕地。'],
  ['call', 6, '他只赶着一头牛，却喊了六个名字。'],
  ['namesake', 14, '他叫福贵，牛也叫福贵。'],
  ['family', 18, '他又挨个儿喊起了家里人。'],
  ['silence', 22, '没人应声，水田里只有一人一牛。'],
  ['graves', 28, '这五个亲人，都是他亲手埋的。'],
  ['past', 34, '从前，他是家有百亩良田的少爷。'],
]
const starts = narration.map(([, n]) => (n === 0 ? 0 : Math.round((0.03 + n * beat) * 30) / 30))
// 同名特写提前两帧，呼唤的镜头正好六秒。
starts[2] = starts[1] + 6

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

Object.assign(board, { title: '活着 · 江南水田', aspect: '16:9', fps: 30, background: '#142f37' })
// 使用一段连续的 Motion Canvas 场景，让切镜时步态和水纹延续。
fill('animation', '江南水田', [
  clip('field', 'MotionCanvas', '独耕、故人与徐家旧事', 0, duration, {
    code,
    shotType: 'canvas',
    animated: true,
  }),
])
const caption = { y: 40, endY: 40, scale: 72, endScale: 72, action: '淡入淡出' }
fill(
  'text',
  '文字旁白',
  narration.map(([id, , text], i) =>
    clip(id, '文字旁白', text, starts[i], (starts[i + 1] ?? duration) - starts[i], caption),
  ),
)
fill('audio', '水田拟音', [
  clip('foley', '音效', '水田、山风与宅院', 0, duration, { src: '活着/水田拟音.wav' }),
])
fill('audio', '配乐', [
  clip('hero', 'BGM', 'Hero (Prod. by Primary) (Inst.)', 0, duration, { src: '活着/Hero开篇.wav', volume: 82 }),
])
writeFileSync(target, JSON.stringify(board, null, 2) + '\n')
