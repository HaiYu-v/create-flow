import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const file = name => new URL(name, import.meta.url)
const read = name => readFileSync(file(name), 'utf8')
const target = '../../timeline.json'
const board = JSON.parse(read(target))
const shots = ['开篇耕田', '一人一牛同名']
const beat = 60 / 79
const duration = Math.round(beat * 6 * 30) / 30
const total = duration * shots.length

function clip(id, type, text, start, duration) {
  return {id, type, text, start, duration, src: '', color: '#aa6444', action: '静止',
    volume: 100, x: 0, y: 0, endX: 0, endY: 0, scale: 100, endScale: 100}
}

const art = ['笔触.ts', '江南.ts', '人和牛.ts', '镜头.ts'].map(read).join('\n')
const animation = shots.map((name, index) => ({
  ...clip('field-' + index, 'MotionCanvas', name, index * duration, duration),
  shotType: 'canvas', animated: true,
  code: 'const shot = ' + index + ', beat = ' + beat + ', lengthSec = ' + duration + '\n' + art,
}))
function audio(id, name, type) {
  return {...clip(id, type, name, 0, total), src: fileURLToPath(file(name + '.wav'))}
}
const lane = kind => board.tracks.find(track => track.kind === kind)
const sound = lane('audio')
Object.assign(board, {title: '活着 · 水田', background: '#f6c88d', fps: 30})
Object.assign(lane('animation'), {name: '活着', clips: animation})
Object.assign(sound, {name: '配乐', clips: [audio('hero', 'Hero前奏', 'BGM')]})
const effects = board.tracks.find(track => track.id === 'sound-field')
  ?? {id: 'sound-field', kind: 'audio', locked: false, muted: false}
if (!board.tracks.includes(effects)) board.tracks.push(effects)
Object.assign(effects, {name: '田野拟音', clips: [audio('river', '田野拟音', '音效')]})
writeFileSync(file(target), JSON.stringify(board, null, 2) + '\n')
console.log(duration, total)
