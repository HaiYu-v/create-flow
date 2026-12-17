<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref, watch} from 'vue'
import { ChevronLeft, ChevronRight, Play, Pause, SkipBack, SkipForward, Repeat, Maximize2, Minimize2, Eye, EyeOff, Volume2, VolumeX, Headphones, Search, RotateCcw } from '@lucide/vue'
import {active, end, lanes, type Board, type Clip, type Lane} from '@/utils/canvasTimeline'
import {waveforms} from '@/utils/huozhe/sounds'
import {drawStage} from '@/utils/canvasStage'
import {PreviewMixer} from '@/utils/previewMixer'
import {loadAudioWaveform} from '@/utils/audioWaveform'

const props=defineProps<{board:Board;url:(src:string)=>string}>()
const emit=defineEmits<{reload:[];blank:[]}>()
const root=ref<HTMLElement>()
const canvas=ref<HTMLCanvasElement>()
const rail=ref<HTMLDivElement>()
const mixer=new PreviewMixer()
const clock=ref(0)
const playing=ref(false)
const loading=ref(false)
const full=ref(false)
const speed=ref(1)
const zoom=ref(45)
const loop=ref(false)
const error=ref('')
const query=ref('')
const solo=ref('')
const disabled=ref(new Set<string>())
const peaks=ref<Record<string,string>>({})
const dims=computed(()=>props.board.aspect==='9:16'?[720,1280]:props.board.aspect==='1:1'?[960,960]:[1280,720])
const shots=computed(()=>props.board.tracks.flatMap(t=>t.clips.filter(c=>c.type==='故事分镜')).sort((a,b)=>a.start-b.start))
const duration=computed(()=>Math.max(0,...props.board.tracks.flatMap(t=>t.clips.map(end))))
const shot=computed(()=>shots.value.find(s=>clock.value>=s.start&&clock.value<end(s)))
const index=computed(()=>shots.value.findIndex(s=>s.id===shot.value?.id))
const events=computed(()=>props.board.tracks.flatMap(t=>t.clips.filter(c=>c.cueFrame!==undefined).map(c=>({c,t}))).sort((a,b)=>a.c.cueFrame!-b.c.cueFrame!))
// Inspect sequence continuity and source coverage without modifying the workflow.
const warnings=computed(()=>{
  const issues:{at:number;label:string}[]=[]
  let previous=0
  for(const s of shots.value){
    if(Math.abs(s.start-previous)>1/60)issues.push({at:Math.min(s.start,previous),label:s.start>previous?'分镜空隙':'分镜重叠'})
    if(s.duration<=0||s.scene===undefined||s.scene<0||s.scene>=52)issues.push({at:s.start,label:'分镜异常'})
    if(!props.board.tracks.some(t=>t.kind==='text' && t.clips.some(c=>c.text.trim()&&c.start<=s.start+.04 && end(c)>=end(s)-.04)))issues.push({at:s.start,label:'缺少完整字幕'})
    previous=end(s)
  }
  for(const t of props.board.tracks.filter(t=>t.kind==='audio')){
    for(const c of t.clips){
      if(!c.src)issues.push({at:c.start,label:t.name+'缺少音源'})
      if(c.cueFrame!==undefined && (c.cueFrame/30<c.start||c.cueFrame/30>=end(c)))issues.push({at:c.start,label:'音效触发时间越界'})
    }
  }
  return issues.sort((a,b)=>a.at-b.at)
})
const scope=ref<'shot'|'all'>('shot')
const results=computed(()=>events.value.filter(({c,t})=>{
  const time=c.cueFrame!/30
  return (!query.value|| (t.name+c.text).includes(query.value)) &&
    (query.value||scope.value==='all'||!shot.value||time>=shot.value.start&&time<end(shot.value))
}))
const visible=(t:Lane)=>!disabled.value.has(t.id)&&(t.kind!=='audio'||!solo.value||solo.value===t.id)
const visual=computed(()=>({...props.board,tracks:props.board.tracks.filter(t=>t.kind!=='audio'&&visible(t)).map(t=>({...t,muted:false}))}))
const sounds=computed(()=>props.board.tracks.filter(t=>t.kind==='audio'&&visible(t)).flatMap(t=>t.clips))
const currentFrame=computed(()=>Math.floor(clock.value*30+.000001))
const fmt=(s:number)=>{
  const n=Math.max(0,Math.floor(s*30+.000001))
  return [Math.floor(n/1800),Math.floor(n/30)%60,n%30].map(v=>String(v).padStart(2,'0')).join(':')
}
const label=(c:Clip)=>c.text||c.type
const wave=(c:Clip)=>c.offset===undefined?peaks.value[c.id]:waveforms.get(Math.round(c.offset*24000))
const timing=(c:Clip)=>fmt(c.cueFrame===undefined?c.start:c.cueFrame/30)
const tick=computed(()=>zoom.value<10?15:zoom.value<24?5:zoom.value<60?2:1)
const trackWidth=computed(()=>Math.max(400,duration.value*zoom.value))
const px=computed(()=>trackWidth.value/Math.max(duration.value,.001))
const selected=ref<Clip>()
const audition=ref(false)
const images=new Map<string,HTMLImageElement>()
function imageFor(src:string){
  if(!images.has(src)){
    const img=new Image()
    img.onload=paint
    img.onerror=()=>{error.value='图片未加载'}
    images.set(src,img)
    img.src=props.url(src)
  }
  return images.get(src)!
}
function paint(){
  if(canvas.value)drawStage(canvas.value,active(visual.value,currentFrame.value/30),imageFor)
}
watch([currentFrame,visual],paint,{flush:'post'})
function reveal(){
  const el=rail.value
  if(!el)return
  const x=clock.value*px.value
  if(x<el.scrollLeft||x>el.scrollLeft+el.clientWidth-180)el.scrollLeft=Math.max(0,x-65)
}
let animation=0
let version=0
function stop(){
  version++
  cancelAnimationFrame(animation)
  mixer.stop()
  playing.value=false
  loading.value=false
  audition.value=false
}
function seek(t:number,follow=true){
  stop()
  selected.value=undefined
  clock.value=Math.max(0,Math.min(t,duration.value-1/30))
  if(follow)reveal()
}
async function start(event?:Clip){
  stop()
  const id=version
  const range=loop.value&&!event?shot.value:undefined
  const from=event?Math.max(0,event.start-.25):clock.value>=duration.value-1/30?range?.start??0:clock.value
  const to=event?Math.min(duration.value,end(event)+.18):range?end(range):duration.value
  selected.value=event
  audition.value=!!event
  loading.value=true
  error.value=''
  try{
    if(!await mixer.start(event?[event]:sounds.value,from,to,speed.value,props.url))return
    playing.value=true
    loading.value=false
    function update(){
      const t=mixer.now()
      if(t>=to){
        stop()
        clock.value=range?range.start:Math.max(0,to-1/30)
        if(range)void start()
        return
      }
      clock.value=t
      reveal()
      animation=requestAnimationFrame(update)
    }
    update()
  }catch(e){
    if(id!==version)return
    stop()
    error.value='音频加载失败 · '+String(e instanceof Error?e.message:e)
  }
}
function toggle(){if(playing.value||loading.value)stop();else void start()}
function jump(i:number){
  const next=shots.value[Math.min(Math.max(0,i),shots.value.length-1)]
  if(!next)return
  const resume=playing.value&&!audition.value
  seek(next.start)
  if(resume)void start()
}
function step(direction:number){seek((currentFrame.value+direction)/30)}
function refresh(){
  if(playing.value||loading.value)void start(audition.value?selected.value:undefined)
  else paint()
}
function mute(t:Lane){
  if(disabled.value.has(t.id))disabled.value.delete(t.id)
  else disabled.value.add(t.id)
  refresh()
}
function isolate(t:Lane){
  solo.value=solo.value===t.id?'':t.id
  disabled.value.delete(t.id)
  refresh()
}
function scrub(e:PointerEvent){
  if(e.button!==0)return
  const el=e.currentTarget as HTMLElement
  const bounds=el.getBoundingClientRect()
  const move=(ev:PointerEvent)=>seek(Math.round((ev.clientX-bounds.left)/bounds.width*duration.value*30)/30,false)
  move(e)
  el.setPointerCapture(e.pointerId)
  el.onpointermove=move
  el.onlostpointercapture=()=>{el.onpointermove=null;el.onlostpointercapture=null}
}
function hotkey(e:KeyboardEvent){
  if((e.target as Element).closest('input,select,textarea'))return
  if(e.code==='Space')toggle()
  else if(e.key==='ArrowLeft')step(-1)
  else if(e.key==='ArrowRight')step(1)
  else if(e.key==='Home')seek(0)
  else return
  e.preventDefault()
}
function sync(){full.value=document.fullscreenElement===root.value}
async function maximize(){
  try{
    if(full.value)await document.exitFullscreen()
    else await root.value?.requestFullscreen()
  }catch{error.value='当前窗口无法全屏'}
}
function reset(){
  stop()
  clock.value=0
  solo.value=''
  selected.value=undefined
  disabled.value=new Set(props.board.tracks.filter(t=>t.muted).map(t=>t.id))
  rail.value?.scrollTo(0,0)
  paint()
}
async function waveform(c:Clip){
  const data=await loadAudioWaveform(props.url(c.src),2400)
  if(data)peaks.value[c.id]=data.peaks.map((v,i)=>'M'+i+' '+(15-v*14)+'v'+v*28).join('')
}
watch(()=>props.board,reset,{flush:'post'})
watch(zoom,reveal,{flush:'post'})
onMounted(()=>{
  document.addEventListener('fullscreenchange',sync)
  reset()
  for(const c of sounds.value)if(c.src&&c.type==='BGM')void waveform(c)
})
onBeforeUnmount(()=>{
  stop()
  mixer.dispose()
  document.removeEventListener('fullscreenchange',sync)
})
</script>

<template>
  <!-- 验片模式：所有试听、显隐和独听只影响本次预览 -->
  <div ref="root" tabindex="0" class="nodrag nopan nowheel flex min-h-[680px] flex-1 flex-col gap-2 text-[11px] text-ui-300 outline-none"
    :class="full&&'h-screen w-screen bg-ui-850 p-4'" @mousedown.stop="root?.focus({preventScroll:true})" @wheel.stop @keydown.stop="hotkey">
    <div class="flex shrink-0 flex-wrap items-center gap-2">
      <strong class="text-sm text-ui-100">《活着》</strong>
      <select class="field h-7 w-44" title="跳转到分镜" :value="index" @change="jump(Number(($event.target as HTMLSelectElement).value))">
        <option v-for="(s,i) in shots" :key="s.id" :value="i">{{ label(s) }}</option>
      </select>
      <span class="text-ui-400">{{ shots.length }} 镜 · {{ events.length }} 个音效 · 30 fps</span>
      <button v-if="warnings.length" class="text-amber-400" :title="warnings[0].label" @click="seek(warnings[0].at)">{{warnings.length}} 处待检查 · {{warnings[0].label}}</button>
      <span v-else class="text-emerald-400">时间轴连续</span>
      <button class="ml-auto flex items-center gap-1 hover:text-accent" @click="reset"><RotateCcw :size="13"/>重置预览</button>
      <button class="rounded-md bg-[var(--overlay-soft)] px-2 py-1 hover:text-accent" @click="stop();emit('reload')">重载案例</button>
      <button class="hover:text-accent" @click="stop();emit('blank')">空白工程</button>
    </div>
    <div class="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_232px] grid-rows-[minmax(0,1fr)] gap-2">
      <!-- 画面与逐帧检查 -->
      <div class="flex min-h-0 flex-col overflow-hidden rounded-lg bg-black">
        <div class="relative flex-1">
          <canvas ref="canvas" :width="dims[0]" :height="dims[1]" class="absolute inset-0 size-full cursor-pointer object-contain" @click="toggle"/>
          <div v-if="loading||error||audition" class="absolute left-2 top-2 rounded bg-black/75 px-2 py-1 text-white">
            {{ error || (loading?'加载音频…':'独听 · '+selected?.text) }}
          </div>
        </div>
        <input class="h-1.5 w-full cursor-pointer" type="range" title="全片进度" min="0" :max="Math.round(duration*30)-1" :value="currentFrame" @input="seek(+($event.target as HTMLInputElement).value/30)"/>
        <div class="flex min-h-10 flex-wrap items-center justify-center gap-1 bg-ui-850 px-2 [&_button]:flex [&_button]:size-6 [&_button]:items-center [&_button]:justify-center [&_button:hover]:text-accent">
          <button title="上一镜" @click="jump(index-1)"><SkipBack :size="14"/></button>
          <button title="上一帧 ←" @click="step(-1)"><ChevronLeft :size="16"/></button>
          <button class="rounded-full bg-accent text-white" title="播放或暂停 · 空格" @click="toggle"><component :is="playing||loading?Pause:Play" :size="14"/></button>
          <button title="下一帧 →" @click="step(1)"><ChevronRight :size="16"/></button>
          <button title="下一镜" @click="jump(index+1)"><SkipForward :size="14"/></button>
          <span class="whitespace-nowrap font-mono" title="分:秒:帧">{{ fmt(clock) }} / {{ fmt(duration) }}</span>
          <select v-model.number="speed" class="field ml-auto h-6 w-20" title="播放速度" @change="refresh">
            <option v-for="n in [.25,.5,1,1.5,2]" :key="n" :value="n">{{n}}×</option>
          </select>
          <button title="循环当前镜头" :class="loop&&'text-accent'" @click="loop=!loop;refresh()"><Repeat :size="15"/></button>
          <button title="全屏" @click="maximize"><component :is="full?Minimize2:Maximize2" :size="15"/></button>
        </div>
      </div>
      <!-- 声音事件索引：时间码定位，可独听尾音 -->
      <aside class="flex min-h-0 flex-col gap-2 overflow-hidden rounded-lg bg-[var(--overlay-faint)] p-2">
        <div class="flex items-center gap-2">
          <strong class="mr-auto text-ui-100">声音事件</strong>
          <button :class="scope==='shot'&&!query&&'text-accent'" @click="scope='shot';query=''">本镜</button>
          <button :class="(scope==='all'||query)&&'text-accent'" @click="scope='all'">全片</button>
        </div>
        <label class="flex items-center gap-1 rounded-md bg-[var(--overlay-soft)] px-2">
          <Search :size="13"/><input v-model.trim="query" class="h-7 min-w-0 flex-1 bg-transparent outline-none" placeholder="搜索牛铃、落印、脚步…" type="search"/>
        </label>
        <div :key="scope==='shot' && !query ? index : -1" class="min-h-0 flex-1 overflow-auto">
          <div v-if="!results.length" class="py-6 text-center text-ui-400">没有匹配的声音事件</div>
          <div v-for="{c,t} in results" :key="c.id" class="flex items-center gap-1 rounded hover:bg-[var(--overlay-soft)]"
            :class="selected?.id===c.id||clock>=c.start&&clock<end(c)&&visible(t)?'text-emerald-400':'text-ui-300'">
            <button class="flex h-7 min-w-0 flex-1 items-center gap-2 px-1" :title="t.name+' · '+c.text+' · 第 '+c.cueFrame+' 帧'" @click="seek(c.cueFrame!/30);selected=c">
              <span class="font-mono text-ui-400">{{ fmt(c.cueFrame!/30) }}</span><span class="truncate">{{ c.text }}</span>
            </button>
            <button class="flex size-6 items-center justify-center hover:text-accent" title="单独试听" @click="start(c)"><Headphones :size="13"/></button>
          </div>
        </div>
        <div class="text-ui-400">{{ results.length }} 个事件 · 时间码为分 / 秒 / 帧</div>
      </aside>
    </div>
    <!-- 全轨时间轴：音效横条为实际采样长度，竖线为动作触发帧 -->
    <div class="flex items-center gap-3">
      <strong>时间轴</strong><span>{{board.tracks.length}} 轨</span>
      <span v-if="solo" class="text-emerald-400">独听 · {{board.tracks.find(t=>t.id===solo)?.name}}</span>
      <label class="ml-auto flex items-center gap-2">缩放<input v-model.number="zoom" type="range" min="3" max="160" class="w-28"/></label>
    </div>
    <div ref="rail" class="relative shrink-0 overflow-auto rounded-lg bg-[var(--overlay-faint)]" :class="full?'max-h-[39vh]':'max-h-[235px]'">
      <div class="relative" :style="{width:trackWidth+150+'px'}">
        <div class="sticky top-0 z-20 flex h-6 bg-ui-850">
          <span class="sticky left-0 z-10 w-[150px] shrink-0 bg-ui-850 px-2 font-mono text-accent">{{currentFrame}} F</span>
          <div class="relative flex-1 cursor-crosshair touch-none overflow-hidden" @pointerdown="scrub">
            <span v-for="n in Math.ceil(duration/tick)" :key="n" class="absolute border-l border-line pl-1 font-mono text-ui-400" :style="{left:(n-1)*tick*px+'px'}">{{(n-1)*tick}}s</span>
          </div>
        </div>
        <div v-for="t in board.tracks" :key="t.id" v-memo="[t,px,visible(t),solo,peaks[t.clips[0]?.id]]" class="flex h-8" :class="lanes[t.kind].tone">
          <div class="sticky left-0 z-10 flex w-[150px] shrink-0 items-center gap-1 bg-ui-850 px-2">
            <span class="min-w-0 flex-1 truncate" :title="t.name">{{t.name}}</span>
            <button v-if="t.kind==='audio'" class="flex size-5 items-center justify-center rounded" :class="solo===t.id?'bg-emerald-500/30':'text-ui-400'" title="独听本轨" @click="isolate(t)"><Headphones :size="13"/></button>
            <button class="flex size-5 items-center justify-center" :title="t.kind==='audio'?'静音或恢复':'显示或隐藏'" @click="mute(t)">
              <component :is="t.kind==='audio'?(visible(t)?Volume2:VolumeX):(visible(t)?Eye:EyeOff)" :size="14"/>
            </button>
          </div>
          <div class="relative my-0.5 flex-1 cursor-crosshair touch-none overflow-hidden bg-[var(--overlay-faint)]" :class="!visible(t)&&'opacity-30'" @pointerdown="scrub">
            <div v-for="c in t.clips" :key="c.id" class="absolute inset-y-0 overflow-hidden"
              :class="c.cueFrame===undefined ? 'rounded-sm border-l border-current' : ''"
              :style="{left:c.start*px+'px',width:Math.max(1,c.duration*px-1)+'px',background:c.cueFrame===undefined?'color-mix(in srgb,currentColor 16%,transparent)':'transparent'}"
              :title="timing(c)+' · '+label(c)">
              <svg v-if="wave(c)" class="absolute inset-0 size-full opacity-70" :viewBox="c.offset===undefined?'0 0 2400 30':'0 0 64 30'" preserveAspectRatio="none"><path :d="wave(c)" stroke="currentColor"/></svg>
              <i v-if="c.cueFrame!==undefined" class="absolute top-0 h-1.5 w-px bg-current" :style="{left:(c.cueFrame/30-c.start)*px+'px'}"/>
              <span v-if="c.cueFrame===undefined && c.duration*px>38" class="relative block truncate px-1 leading-7">{{label(c)}}</span>
            </div>
          </div>
        </div>
        <div class="pointer-events-none absolute inset-y-0 z-[5] w-px bg-accent" :style="{left:150+clock*px+'px'}"/>
      </div>
    </div>
  </div>
</template>
