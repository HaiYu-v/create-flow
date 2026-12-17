import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { z } from 'zod'
import { resolveStructuredMaterialPath, registerExistingMediaFile } from '../storage/mediaCache'
import { parseAudio, type Wave } from './audioScript'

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
  '允许数值变量、算术、for(let i=0;i<N;i++)、random(min,max)。声音函数接受对象 {start 或 frame,duration,volume:0~1,pan:-1~1}，默认 30fps。',
  '仅支持 sine、triangle、square、note、noise、sample。音调可设 frequency(Hz)，decay 为衰减时间（秒）。用 sample({duration:1},t=>sin(2*PI*440*t)*exp(-4*t)) 自定义采样。没有拟音、转场或配乐预设。',
].join('\n')

function mixWave(out:Float64Array, e:Wave, seed:number) {
  const sr=24000, first=Math.round(e.start*sr)
  const frames=Math.min(out.length/2-first,Math.round(e.duration*sr))
  if(frames<=0)throw Error('声音起点超出成品时长')
  const left=e.volume*Math.sqrt(1-e.pan),right=e.volume*Math.sqrt(1+e.pan)
  for(let i=0;i<frames;i++){
    const t=i/sr, phase=2*Math.PI*t*e.frequency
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
    const value=Math.max(-1,Math.min(1,v))*.18*(decay?Math.exp(-t/decay):1)
    const envelope=Math.min(1,i/72,(frames-i-1)/180)
    out[2*(first+i)]+=value*left*envelope
    out[2*(first+i)+1]+=value*right*envelope
  }
}

export function renderAudio(input:z.input<typeof audioSchema>) {
  const opts=audioSchema.parse(input)
  const seed=opts.seed??5193
  const waves=parseAudio(opts.code,opts.fps??30,seed)
  const duration=opts.duration??Math.min(120,Math.max(...waves.map(e=>e.start+e.duration)))
  const sr=24000, len=Math.round(duration*sr), master=opts.volume??.85
  const stereo=new Float64Array(len*2)
  waves.forEach((e,i)=>mixWave(stereo,e,seed+i))
  const wet=stereo.slice()
  for(const [delay,g] of [[.033,.089],[.069,.06],[.102,.05],[.167,.037],[.302,.022]]){
    const n=2*Math.round(delay*sr)
    for(let i=n;i<wet.length;i++)wet[i]+=g*stereo[(i-n)^1]
  }
  // Keep relative event levels and master gain. Attenuate only when necessary.
  const peak=wet.reduce((a,v)=>Math.max(a,Math.abs(v)),0)
  const level=master*Math.min(1.6,.95/Math.max(peak,.001))
  const wav=new ArrayBuffer(44+wet.length*2)
  const data=new DataView(wav)
  function tag(at:number,s:string){for(let i=0;i<s.length;i++)data.setUint8(at+i,s.charCodeAt(i))}
  tag(0,'RIFF');tag(8,'WAVEfmt ');tag(36,'data')
  for(const [i,v] of [[4,wav.byteLength-8],[16,16],[24,sr],[28,sr*4],[40,wet.length*2]])data.setUint32(i,v,true)
  for(const [i,v] of [[20,1],[22,2],[32,4],[34,16]])data.setUint16(i,v,true)
  wet.forEach((value,i)=>{
    const fade=Math.min(1,(len-1-Math.floor(i/2))/(sr*Math.min(.04,duration/5)))
    data.setInt16(44+i*2,Math.round(32767*value*level*fade),true)
  })
  return {wav,durationSec:len/sr,sampleRate:sr,channels:2,eventCount:waves.length}
}

export async function generateAudio(input:z.input<typeof audioSchema>,owner:{
  workflowName:string;componentName:string;componentId:string
}){
  const {wav,...info}=renderAudio(input)
  const name=input.filename?.trim().replace(/\.wav$/i,'')||'音效'
  const path=resolveStructuredMaterialPath({...owner,dataFlow:input.dataFlow,timestamp:input.batchTimestamp,
    filename:name+'-'+randomUUID().slice(0,8)+'.wav'})
  await writeFile(path.fullPath,new Uint8Array(wav),{flag:'wx'})
  const mediaUrl=registerExistingMediaFile({...path,model:'audio-script',prompt:name,nodeTitle:owner.componentName})
  if(!mediaUrl)throw Error('已写入 WAV 但素材登记失败：'+path.relativePath)
  return {ok:true,...path,...info,sizeBytes:wav.byteLength,mediaUrl}
}
