import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { renderAudio } from './generateAudio'

test('按帧与按秒定位一致，固定种子可以复现', () => {
  const byFrame = renderAudio({code:'noise({frame:12})',fps:30})
  const byTime = renderAudio({code:'noise({start:.4})'})
  assert.deepEqual(byFrame.wav,byTime.wav)
  assert(!new Int16Array(byFrame.wav,44,9600*2).some(Boolean))
})

test('音效代码可以组合基础波形与自定义采样', () => {
  const { wav, eventCount } = renderAudio({duration:5,code:`
    sine({frequency:220,duration:5})
    triangle({start:.3})
    const beat:number = .6
    for(let i=0;i<5;i++) square({start:i*beat,pan:random(-1,1)})
    sample({start:3,duration:1},t=>Math.sin(440*2*PI*t)*exp(-4*t))
  `})
  assert.equal(eventCount,8)
  assert.equal(wav.byteLength,44+5*24000*4)
  assert(new Int16Array(wav,44).some(Boolean))
})

test('拒绝越界、非音频指令和超量循环', () => {
  for (const code of ['while(true){}','process.exit()','import fs from "node:fs"',
    'for(let i=0;i<513;i++) noise({})','noise({start:0,frame:1})',
    'sample({duration:1},t=>1/0)','noise({start:120})','noise({duration:999})']) {
    assert.throws(()=>renderAudio({code}))
  }
})

test('音效工具不接受内置拟音、转场或背景音乐', () => {
  for (const name of ['bell','wind','hoof','whoosh','bgm']) {
    assert.throws(()=>renderAudio({code:name+'({})'}), /不支持/)
  }
})
