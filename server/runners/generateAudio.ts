import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { z } from 'zod'
import { renderFoley, foleyPresets, presetNames } from '../../src/utils/foleySynth'
import { resolveStructuredMaterialPath, registerExistingMediaFile } from '../storage/mediaCache'
import { BGM_STYLES, SFX_PRESETS, renderBgmWavBuffer, renderSfxWavBuffer } from './audioSynthRunner'
import { parseAudio, type Extra } from './audioScript'

export const audioSchema=z.object({
  code:z.string().trim().min(1).max(16000).describe('音效脚本，时间单位为秒'),
  filename:z.string().trim().max(96).optional(),
  duration:z.number().min(.05).max(120).optional().describe('输出总秒数，省略时按声音结尾计算'),
  fps:z.number().min(1).max(120).optional(),
  seed:z.number().int().min(0).max(4294967295).optional(),
  volume:z.number().min(0).max(1).optional(),
  toolName:z.string().optional(),
  dataFlow:z.string().optional(),
  batchTimestamp:z.string().optional(),
}).strict()
export const audioHelp=[
  '用受限 TypeScript 音效脚本离线生成立体声 WAV，自动保存并返回 mediaUrl。只需 code，最多 120 秒、512 个声音。',
  '示例 wind({duration:5}); for(let i=0;i<3;i++) bell({start:i*1.5,frequency:534,pan:random(-1,1)});',
  '允许数值变量、算术、for(let i=0;i<N;i++)、random(min,max)。声音函数接受对象 {start 或 frame,duration,volume:0~1,pan:-1~1}，默认 30fps。',
  presetNames.map(k=>k+'('+foleyPresets[k][0]+')').join('、'),
  '合成 sine/triangle/square/note/noise，音调和 bell 可设 frequency(Hz)、decay(秒)。自定义 sample({duration:1},t=>sin(2*PI*440*t)*exp(-4*t))。',
  '转场 '+SFX_PRESETS.join('/')+'，最长4秒。配乐 bgm({style:"lofi",duration:15,bpm:90})，5~120 秒，风格 '+BGM_STYLES.join('/')+'。',
].join('\n')

function mixExtra(out:Float64Array, e:Extra, seed:number) {
  const sr=24000, first=Math.round(e.start*sr)
  const frames=Math.min(out.length/2-first,Math.round(e.duration*sr))
  if(frames<=0)throw Error('声音起点超出成品时长')
  const left=e.volume*Math.sqrt(1-e.pan),right=e.volume*Math.sqrt(1+e.pan)
  const data=e.kind==='bgm'
    ? renderBgmWavBuffer({style:e.style,bpm:e.bpm,durationSec:e.duration,fadeInSec:e.fadeInSec,fadeOutSec:e.fadeOutSec}).wav
    : SFX_PRESETS.some(k=>k===e.kind)?renderSfxWavBuffer({preset:e.kind,durationSec:e.duration}).wav:null
  for(let i=0;i<frames;i++){
    const t=i/sr, phase=2*Math.PI*t*e.frequency
    let l:number,r:number
    if(data){
      const pos=44+4*Math.min(Math.floor(t*44100),(data.length-44)/4-1)
      l=data.readInt16LE(pos)/32768
      r=data.readInt16LE(pos+2)/32768
    }else{
      let v=Math.sin(phase)
      if(e.sample)v=e.sample(t)
      if(e.kind==='square')v=Math.sign(v)
      if(e.kind==='triangle')v=Math.asin(v)*2/Math.PI
      if(e.kind==='noise'){
        seed=(Math.imul(seed,1664525)+1013904223)>>>0
        v=seed/2147483648-1
      }
      if(!Number.isFinite(v))throw Error('自定义采样返回非有限数值')
      const decay=e.decay||(e.kind==='note' ? .32 : 0)
      l=r=Math.max(-1,Math.min(1,v))*.18*(decay?Math.exp(-t/decay):1)
    }
    const envelope=Math.min(1,i/72,(frames-i-1)/180)
    out[2*(first+i)]+=l*left*envelope
    out[2*(first+i)+1]+=r*right*envelope
  }
}

export function renderAudio(input:z.input<typeof audioSchema>,defaultBgmSec=30) {
  const opts=audioSchema.parse(input)
  const seed=opts.seed??5193
  const {events,extras}=parseAudio(opts.code,opts.fps??30,seed,defaultBgmSec)
  const durationSec=opts.duration??Math.min(120,Math.max(
    ...events.map(e=>e.time!+e.durationSec!),...extras.map(e=>e.start+e.duration)))
  const result=renderFoley({events,durationSec,volume:opts.volume,seed},extras.length?out=>{
    extras.forEach((e,i)=>mixExtra(out,e,seed+i))
  }:undefined)
  return {...result,eventCount:events.length+extras.length}
}

export async function generateAudio(input:z.input<typeof audioSchema>,owner:{
  workflowName:string;componentName:string;componentId:string;defaultBgmSec:number
}){
  const {wav,...info}=renderAudio(input,owner.defaultBgmSec)
  const name=input.filename?.trim().replace(/\.wav$/i,'')||'音效'
  const path=resolveStructuredMaterialPath({...owner,dataFlow:input.dataFlow,timestamp:input.batchTimestamp,
    filename:name+'-'+randomUUID().slice(0,8)+'.wav'})
  await writeFile(path.fullPath,new Uint8Array(wav),{flag:'wx'})
  const mediaUrl=registerExistingMediaFile({...path,model:'audio-script',prompt:name,nodeTitle:owner.componentName})
  if(!mediaUrl)throw Error('已写入 WAV 但素材登记失败：'+path.relativePath)
  return {ok:true,...path,...info,sizeBytes:wav.byteLength,mediaUrl}
}
