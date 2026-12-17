// Shared offline stereo renderer for inline previews and the agent tool.
export const foleyPresets = {
  wind: ['田野风声', 5], hoof: ['牛蹄', .72], soil: ['犁土', .85], bird: ['鸟鸣', .55],
  bell: ['牛铃', 3], bowl: ['碗筷轻响', 1.2], hinge: ['门轴', 1.9],
  door: ['关门', 1.3], knocker: ['门环', .8], step: ['脚步', .68],
  rain: ['雨声', 5], dice: ['骰子落桌', .9], coin: ['铜钱', 1.1],
  heartbeat: ['心跳', 1.1], explosion: ['炮击', 3.2], moo: ['牛鸣', 1.85],
  boil: ['沸水', 3], cloth: ['衣料摩擦', .62],
} as const
export type Preset = keyof typeof foleyPresets
export const presetNames = Object.keys(foleyPresets) as Preset[]
export type Cue = {
  preset: Preset
  time?: number
  frame?: number
  durationSec?: number
  volume?: number
  pan?: number
  frequency?: number
  decay?: number
}
export interface FoleyPlan {
  events: Cue[]
  fps?: number
  durationSec?: number
  seed?: number
  volume?: number
}

const sr=24000, tau=2*Math.PI
const {sin,cos,exp,sqrt,PI,round}=Math
const clamp=(x:number)=>Math.min(1,Math.max(0,x))
function checked(value:number,lo:number,hi:number,field:string) {
  if (!Number.isFinite(value)||value<lo||value>hi) throw Error(field+'超出范围（'+lo+'～'+hi+'）')
  return value
}

export function renderFoley(plan:FoleyPlan, mix?: (out:Float64Array)=>void) {
  const fps=checked(plan.fps??30,1,120,'帧率')
  const master=checked(plan.volume??.85,0,1,'总音量')
  if ((!plan.events.length&&!mix)||plan.events.length>512) throw Error('需要 1～512 个声音事件')
  let work=0
  const cues=plan.events.map((e,i)=>{
    if (!Object.hasOwn(foleyPresets,e.preset)) throw Error('不支持的音效：'+e.preset)
    if (e.frame!=null && (e.time!=null || !Number.isInteger(e.frame))) throw Error('帧号必须为整数，且不能与 time 同时指定')
    const at=checked(e.frame!=null?e.frame/fps:e.time??0,0,120,'事件起点')
    const d=checked(e.durationSec??foleyPresets[e.preset][1],.05,120,'事件时长')
    const pan=checked(e.pan??0,-1,1,'声像')
    const vol=checked(e.volume??1,0,1,'事件音量')
    work+=d
    if (work>480) throw Error('事件累计时长超过 480 秒，请分批生成')
    return {preset:e.preset,at,d,pan,vol,index:i}
  })
  const duration=checked(plan.durationSec??Math.min(120,Math.max(...cues.map(e=>e.at+e.d))),.05,120,'成品时长')
  const len=round(duration*sr)
  const stereo=new Float64Array(len*2)
  let seed=(plan.seed??5193)>>>0
  let balance=0,gain=1,begin=0,limit=len
  function rand(a:number,b:number){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0
    return a+(b-a)*(seed+.5)/4294967296
  }
  // Second-order Butterworth prototype, band-pass transformation and bilinear map.
  function noise(d:number,low:number,high:number){
    const a=Math.tan(PI*low/sr),b=Math.tan(PI*high/sr)
    const u=(b-a)/Math.sqrt(2), v=sqrt((Math.hypot(4*a*b,2*u*u)+4*a*b)/2)
    const z=new Float64Array(round(sr*d))
    for(let i=0;i<z.length;i+=2){
      const r=sqrt(-2*Math.log(rand(0,1))),p=rand(0,tau)
      z[i]=r*cos(p)
      if(i+1<z.length)z[i+1]=r*sin(p)
    }
    for(const s of [1,-1]){
      const x=(-u+s*u*u/v)/2,y=(u-s*v)/2
      const D=(1-x)**2+y*y, c1=2*(1-x*x-y*y)/D,c2=((1+x)**2+y*y)/D
      let x1=0,x2=0,y1=0,y2=0
      for(let i=0;i<z.length;i++){
        const sample=z[i]
        z[i]=sample-x2+c1*y1-c2*y2
        y2=y1;y1=z[i];x2=x1;x1=sample
      }
    }
    const rms=sqrt(z.reduce((sum,x)=>sum+x*x,0)/z.length)
    return z.map(x=>x/rms)
  }
  function put(at:number,d:number,g:number,p:number,fn:(t:number,i:number)=>number){
    const start=round(at*sr), pan=Math.max(-1,Math.min(1,p+balance))
    const left=g*gain*sqrt(1-pan),right=g*gain*sqrt(1+pan)
    for(let i=0;i<round(d*sr)&&start+i<len;i++){
      if(start+i<begin || start+i>=limit)continue
      const x=fn(i/sr,i)*Math.min(1,(limit-start-i)/48),k=(start+i)*2
      stereo[k]+=x*left;stereo[k+1]+=x*right
    }
  }
  function air(at:number,d:number,lo:number,hi:number,g:number,pan=0,attack=.06,release=.16){
    const n=noise(d,lo,hi)
    put(at,d,g,pan,(t,i)=>n[i]*clamp(t/attack)*clamp((d-t)/release))
  }
  function wind(at:number,d:number){
    for(const p of [-.7,.7]){
      const a=noise(d,75,336),b=noise(d,510,1288),c=noise(d,2700,6960)
      put(at,d,.016,p,(t,i)=>(a[i]+.33*b[i]+.12*c[i])*clamp(t/1.1)*clamp((d-t)/1.32)*(.68+.27*sin(2.1*t+p)+.14*cos(3.61*t)))
    }
  }
  function impact(at:number,f:number,g:number,p=0,d=.09){
    const a=noise(d*7,90,850),b=noise(d*7,235,4800)
    put(at,d*7,g,p,(t,i)=>clamp(t/.001)*((sin(tau*f*t+2.8*(1-exp(-68*t)))+.42*sin(tau*f*2.28*t)+.26*a[i])*exp(-t/d)+.75*b[i]*exp(-t/(d*.19))))
  }
  function ring(at:number,f:number,g:number,d:number,p:number,metal=false){
    const ratios=metal?[1,1.31,2.74,3.4,4.54]:[1,1.47,2.37,3.75,4.77,6.16]
    ratios.forEach((r,j)=>{
      const phase=rand(0,2)
      put(at,d*6,g/(1+j*.48),p,t=>sin(tau*f*r*t+phase)*exp(-t*(1+j*.47)/d)*clamp(t/.002))
    })
    impact(at,f*.61,g*.5,p,.021)
  }
  function hoof(at:number,v:number,p:number){
    impact(at,rand(78,116),v,p,.055)
    impact(at+.057,rand(145,192),v*.39,p,.042)
    const a=noise(.31,312,1208),b=noise(.31,1760,5200)
    put(at-.029,.31,v,p,(t,i)=>(.16*a[i]+.12*b[i])*sin(PI*t/.31)**2*(1+.57*sin(184*t)))
    for(let i=0;i<6;i++)impact(at+rand(.04,.18),rand(420,1060),v*rand(.04,.125),p,.009)
  }

  for (const {preset,at,d,pan,vol,index} of cues) {
    begin=round(at*sr)
    limit=Math.min(len,round((at+d)*sr))
    if (begin>=len) throw Error('第 '+(index+1)+' 个声音超出成品时长')
    gain=vol
    balance=pan
    switch(preset){
      case 'wind':wind(at,d);break
      case 'hoof':hoof(at,.071,0);break
      case 'soil':air(at,Math.min(d,.55),150,1690,.017,0,.088,.22);break
      case 'bird':{
        const t=rand(.096,.29),f=rand(1670,2440)
        let phase=0
        put(at,t,.021,0,x=>sin(phase+=tau*f*(1+.195*sin(13*x)-x)/sr)*sin(PI*x/t)**2)
        break
      }
      case 'bell':{
        const f=plan.events[index].frequency??534
        const decay=Math.min(1,plan.events[index].decay||.44)
        ring(at,f,.086,decay,0)
        ring(at+.094,f*704/534,.042,decay*.23/.44,.08,true)
        break
      }
      case 'bowl':ring(at,rand(1360,1570),.046,.136,0,true);impact(at+.02,268,.037,0,.055);break
      case 'hinge':air(at,Math.min(d,1.62),87,458,.025);break
      case 'door':impact(at,79,.154,0,.14);break
      case 'knocker':impact(at,189,.067);break
      case 'step':impact(at,104,.07,0,.064);air(at+.012,.19,290,3300,.014,0,.02,.16);break
      case 'dice':
        for(let j=0;j<4;j++) impact(at+[0,.19,.32,.41][j],rand(530,775),.1/(1+j*.56),0,.032)
        break
      case 'coin':ring(at,rand(1560,2210),.047,.12,0,true);break
      case 'heartbeat':impact(at,58,.14,0,.094);impact(at+.21,61,.084,0,.065);break
      case 'explosion':{
        const low=noise(2.6,38,130),mid=noise(2.6,102,720),high=noise(2.6,930,4500)
        put(at,2.6,.104,0,(x,i)=>(low[i]*exp(-x/.47)+.62*mid[i]*exp(-x/.27)+.44*high[i]*exp(-x/.067))*clamp(x/.004))
        impact(at,56,.141,0,.145)
        break
      }
      case 'moo':{
        let phase=0
        put(at,1.51,.038,0,x=>{
          phase+=tau*(110+24*sin(3*x)-12*x+2*sin(14*x))/sr
          let y=0
          for(let k=1;k<=8;k++)y+=sin(k*phase)/(1+Math.abs(k-3))
          return y*sin(PI*x/1.51)**1.45
        })
        break
      }
      case 'rain':
      case 'boil':{
        const rain=preset==='rain'
        for(const side of [-.62,.62])air(at,d,rain?1320:252,rain?8400:1262,.01,side,Math.min(.3,d/5),Math.min(.48,d/4))
        for(let j=0;j<d*(rain?32:19);j++){
          const f=rain?rand(700,2570):rand(183,745)
          put(at+rand(0,d),.11,rand(.011,.04),rand(-.68,.68),x=>sin(tau*f*x*(1+6*x))*exp(-x/(rain?.009:.023))*clamp(x/.002))
        }
        break
      }
      case 'cloth':
        for(let j=0;j<4;j++)air(at+j*.061,rand(.11,.34),430,4300,.012)
        break
    }
  }
  mix?.(stereo)
  const wet=stereo.slice()
  for(const [delay,g] of [[.033,.089],[.069,.06],[.102,.05],[.167,.037],[.302,.022]]){
    const n=2*round(delay*sr)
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
    const fade=clamp((len-1-Math.floor(i/2))/(sr*Math.min(.04,duration/5)))
    data.setInt16(44+i*2,round(32767*value*level*fade),true)
  })
  return {wav,durationSec:len/sr,sampleRate:sr,channels:2,eventCount:cues.length}
}
