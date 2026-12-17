<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Camera, Sparkles, Type, Music, Plus, Play, Pause, SkipBack, Maximize2, Minimize2, Eye, EyeOff, Lock, Unlock, Trash2, ChevronUp, ChevronDown, Upload, Volume2, VolumeX, Copy } from '@lucide/vue'
import CanvasReview from './CanvasReview.vue'
import { expandOriginalAudio } from '@/utils/huozhe/sounds'
import bank from '../../../resources/canvas-examples/huozhe/events.mp3?url'
import { huozheBoard } from '@/utils/huozhe/example'
import { titles } from '@/utils/huozhe/story'
import score from '../../../resources/canvas-examples/huozhe/score.mp3?url'
import foley from '../../../resources/canvas-examples/huozhe/foley.mp3?url'
import BaseNode from '@/nodes/core/BaseNode.vue'
import { useGraphStore } from '@/stores/useGraphStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import { uploadMediaCacheFile } from '@/services/mediaApi'
import { cleanBaseUrl } from '@/services/http'
import { loadAudioWaveform } from '@/utils/audioWaveform'
import type { GraphNodeData } from '@/types/graph'
import { active, canvasId, emptyBoard, end, kinds, lanes, newClip, newLane, place, resize, round, type Board, type Clip, type Kind, type Lane } from '@/utils/canvasTimeline'
import { drawStage } from '@/utils/canvasStage'

const props = defineProps<{id:string; data:GraphNodeData; selected?:boolean}>()
const icons = {camera:Camera, animation:Sparkles, text:Type, audio:Music}
const sizes: Record<string, [number, number]> = {'16:9':[1280,720],'9:16':[720,1280],'1:1':[960,960]}
const graph = useGraphStore()
const settings = useSettingsStore()
const toast = useToastStore()
const workspace = ref<HTMLElement>()
const canvas = ref<HTMLCanvasElement>()
const timeline = ref<HTMLElement>()
const file = ref<HTMLInputElement>()
const fullscreen = ref(false)
const board = ref<Board>(emptyBoard())
const selectedTrack = ref('')
const selectedClip = ref('')
const track = computed(()=>board.value.tracks.find(t=>t.id===selectedTrack.value))
const clip = computed(()=>track.value?.clips.find(c=>c.id===selectedClip.value))
const clock = ref(0)
const playing = ref(false)
const zoom = ref(46)
const duration = computed(()=>Math.max(0,...board.value.tracks.flatMap(t=>t.clips.map(end))))
const span = computed(()=>Math.max(16,Math.ceil(duration.value)+4))
const dimensions = computed(()=>sizes[board.value.aspect])
const scenes = computed(()=>board.value.tracks.flatMap(t=>t.clips
  .filter(c=>c.type==='故事分镜' && c.scene!==undefined)
  .map(c=>({track:t,clip:c}))).sort((a,b)=>a.clip.start-b.clip.start))
const currentScene = computed(()=>scenes.value.find(({clip:c})=>clock.value>=c.start && clock.value<end(c)))
function jumpScene(event: Event) {
  const match=scenes.value.find(({clip:c})=>c.id===(event.target as HTMLSelectElement).value)
  if(!match)return
  select(match.track,match.clip)
  seek(match.clip.start+Math.min(.6,match.clip.duration/2))
  reveal()
}
function resetBoard(sample:boolean) {
  if(duration.value && !window.confirm('替换当前时间轴上的所有轨道和片段？')) return
  seek(0)
  board.value=sample?huozheBoard():emptyBoard()
  select(board.value.tracks[0])
  timeline.value?.scrollTo(0,0)
  save()
}
const tick = computed(()=>zoom.value<30?5:zoom.value<54?2:1)
const uploading = ref(false)
const images = new Map<string,HTMLImageElement>()
const sounds = new Map<string,HTMLAudioElement>()
const examples: Record<string,string> = {'sample:huozhe/events':bank,'sample:huozhe/score':score,'sample:huozhe/foley':foley}
const locationOf = (src:string)=>examples[src] ?? (/^(https?:|data:|blob:)/i.test(src)?src:cleanBaseUrl(settings.normalizedUrl)+'/'+src.replace(/^\//,''))
const timeLabel = (s:number)=>Math.floor(s/60).toString().padStart(2,'0')+':'+(Math.floor(s*100)%6000/100).toFixed(2).padStart(5,'0')
const controls = [
  ['x','横移 %'],['y','纵移 %'],['scale','缩放 %'],
  ['endX','终点 X %'],['endY','终点 Y %'],['endScale','终点缩放 %'],
] as const
const moving = computed(()=>clip.value && (track.value?.kind==='camera'?clip.value.type==='运镜':['移动','行走'].includes(clip.value.action)))

let frame=0
function actions(row: Lane, i: number) {
  const audio = row.kind === 'audio'
  const rows = board.value.tracks
  return [
    {title:'添加片段',icon:Plus,disabled:row.locked,run:()=>addClip(row)},
    {title:audio?(row.muted?'取消静音':'静音'):(row.muted?'显示':'隐藏'),icon:audio?(row.muted?VolumeX:Volume2):(row.muted?EyeOff:Eye),disabled:false,run:()=>{row.muted=!row.muted;save()}},
    {title:row.locked?'解锁':'锁定',icon:row.locked?Lock:Unlock,disabled:false,run:()=>{row.locked=!row.locked;save()}},
    {title:'上移',icon:ChevronUp,disabled:row.locked||i===0||rows[i-1].locked,run:()=>reorder(row,-1)},
    {title:'下移',icon:ChevronDown,disabled:row.locked||i===rows.length-1||rows[i+1].locked,run:()=>reorder(row,1)},
    {title:'删除轨道',icon:Trash2,disabled:row.locked,run:()=>removeTrack(row)},
  ]
}
function changeAction() {
  const c=clip.value
  if (c && moving.value && c.x===c.endX && c.y===c.endY) c.endX=c.x+25
  save()
}
function changeType() {
  const c=clip.value
  if (!c) return
  if (c.action==='行走' && c.type!=='人物') c.action='静止'
  if (track.value?.kind==='text') {
    delete c.typography
    c.y=c.type==='字幕'?35:0
  }
  save()
}
function changeTransform(key:typeof controls[number][0],e:Event) {
  if (!clip.value) return
  const el=e.target as HTMLInputElement
  if(Number.isFinite(el.valueAsNumber)){
    const min=key.toLowerCase().includes('scale')?1:-1000
    clip.value[key]=Math.max(min,Math.min(1000,el.valueAsNumber))
    save()
  }
  el.value=String(clip.value[key])
}
function save() {
  graph.updateWidget(props.id,'timelineJson',JSON.stringify(board.value))
}
watch(()=>props.data.widgets.timelineJson, value=>{
  if (value===JSON.stringify(board.value)) return
  stop()
  try {
    const next:Board = value?JSON.parse(String(value)):emptyBoard()
    if (!Array.isArray(next.tracks)||!sizes[next.aspect]||next.tracks.some(t=>!lanes[t.kind]||!Array.isArray(t.clips))) throw Error()
    expandOriginalAudio(next)
    board.value=next
    if (!track.value) select(next.tracks[0])
    clock.value=Math.min(clock.value,duration.value)
  } catch {
    toast.push('error','无法读取 Canvas 时间轴')
  }
},{immediate:true})

function select(t?:Lane,c?:Clip) {
  selectedTrack.value=t?.id??''
  selectedClip.value=c?.id??''
}
function addTrack(kind:Kind) {
  const tracks=board.value.tracks
  const next=newLane(kind,tracks)
  const later=tracks.findIndex(t=>kinds.indexOf(t.kind)>kinds.indexOf(kind))
  tracks.splice(later<0?tracks.length:later,0,next)
  select(next)
  save()
  requestAnimationFrame(()=>timeline.value?.querySelector('[data-selected="true"]')?.scrollIntoView({block:'nearest'}))
}
function reorder(t:Lane,delta:number) {
  const tracks=board.value.tracks
  const idx=tracks.indexOf(t)
  if(t.locked||!tracks[idx+delta]||tracks[idx+delta].locked)return
  tracks.splice(idx,1)
  tracks.splice(idx+delta,0,t)
  save()
}
function removeTrack(t:Lane) {
  if(t.locked|| (t.clips.length&&!window.confirm('删除「'+t.name+'」和其中的所有片段？')))return
  board.value.tracks=board.value.tracks.filter(a=>a.id!==t.id)
  if(selectedTrack.value===t.id) select(board.value.tracks[0])
  save()
}
function addClip(t:Lane,from?:Clip) {
  if(t.locked)return
  const c=from?{...from,id:canvasId()}:newClip(t.kind,round(clock.value))
  if (!from && t.kind==='animation' && active(board.value,c.start).some(l=>l.clip.type==='背景')) {
    c.type='人物'
  }
  c.start=place(t,c,from?end(from):c.start)
  t.clips.push(c)
  select(t,c)
  seek(c.start)
  save()
  reveal()
}
function removeClip() {
  const t=track.value
  if(!t||t.locked)return
  t.clips=t.clips.filter(c=>c.id!==selectedClip.value)
  select(t)
  save()
}
function setTime(field:'start'|'duration',value:number) {
  const t=track.value,c=clip.value
  if(!t||t.locked||!c||!Number.isFinite(value))return
  if(field==='start')c.start=place(t,c,value)
  else c.duration=resize(t,c,value)
  seek(c.start)
  save()
  reveal()
}
function reveal() {
  const el=timeline.value
  if(!el)return
  const x=clock.value*zoom.value
  if(x<el.scrollLeft||x>el.scrollLeft+el.clientWidth-224)el.scrollLeft=Math.max(0,x-60)
}
function scrub(e:MouseEvent,t?:Lane) {
  const el=e.currentTarget as HTMLElement
  const x=(e.clientX-el.getBoundingClientRect().left)/el.getBoundingClientRect().width
  if(t)select(t)
  seek(round(x*span.value))
}
function drag(e:PointerEvent,t:Lane,c:Clip,trim=false) {
  select(t,c)
  seek(c.start)
  if(t.locked)return
  const el=e.currentTarget as HTMLElement
  const ratio=el.parentElement!.offsetWidth/el.parentElement!.getBoundingClientRect().width
  const initial=trim?c.duration:c.start
  el.setPointerCapture(e.pointerId)
  el.onpointermove=event=>{
    const next=initial+(event.clientX-e.clientX)*ratio/zoom.value
    if(trim)c.duration=resize(t,c,next)
    else clock.value=c.start=place(t,c,next)
  }
  el.onlostpointercapture=()=>{
    el.onpointermove=null
    el.onlostpointercapture=null
    save()
  }
}

function imageFor(src:string) {
  const url=locationOf(src)
  if(!images.has(url)){
    const image=new Image()
    images.set(url,image)
    image.onload=paint
    image.onerror=()=>toast.push('error','图片加载失败')
    image.src=url
  }
  return images.get(url)!
}
function paint() {
  if(canvas.value && !scenes.value.length)drawStage(canvas.value,active(board.value,clock.value),imageFor)
}
watch(board,paint,{deep:true,flush:'post'})
watch(clock,paint,{flush:'post'})
function stop() {
  cancelAnimationFrame(frame)
  playing.value=false
  sounds.forEach(a=>a.pause())
  sounds.clear()
}
function seek(time:number) {
  stop()
  clock.value=Math.max(0,time)
}
function play() {
  if(playing.value)return stop()
  if(!duration.value)return
  if(clock.value>=duration.value-.01)clock.value=0
  const zero=performance.now()-clock.value*1000
  playing.value=true
  function update() {
    clock.value=Math.min(duration.value,(performance.now()-zero)/1000)
    if(clock.value>=duration.value){
      stop()
      clock.value=Math.max(0,duration.value-.01)
      return
    }
    const used=new Set<string>()
    for(const {kind,clip:c} of active(board.value,clock.value)){
      if(kind!=='audio'||!c.src)continue
      used.add(c.id)
      let sound=sounds.get(c.id)
      const local=clock.value-c.start
      if(!sound){
        sound=new Audio(locationOf(c.src))
        sounds.set(c.id,sound)
        sound.currentTime=local
        sound.play().catch(error=>{
          if(error.name!=='AbortError')toast.push('error','音频播放失败')
        })
      }
      sound.volume=c.volume/100
      if(!sound.ended&&sound.readyState>=2&&Math.abs(sound.currentTime-local)>.12)sound.currentTime=local
    }
    sounds.forEach((audio,id)=>{if(!used.has(id)){audio.pause();sounds.delete(id)}})
    reveal()
    frame=requestAnimationFrame(update)
  }
  update()
}
async function upload() {
  const source=file.value?.files?.[0], t=track.value, c=clip.value
  if(!source||!t||!c||t.locked)return
  file.value!.value=''
  stop()
  uploading.value=true
  try{
    const result=await uploadMediaCacheFile(settings.normalizedUrl,source)
    if(!result.url)throw Error(result.error||'素材上传失败')
    const info=t.kind==='audio'?await loadAudioWaveform(locationOf(result.url)):null
    if(t.locked||!board.value.tracks.includes(t)||!t.clips.includes(c))return
    c.src=result.url
    c.text=source.name
    if(info)c.duration=resize(t,c,info.durationMs/1000)
    save()
  }catch(err){toast.push('error','导入失败',String(err))}
  finally{uploading.value=false}
}
function syncFull(){fullscreen.value=document.fullscreenElement===workspace.value}
async function toggleFull(){
  try {
    if(fullscreen.value)await document.exitFullscreen()
    else await workspace.value?.requestFullscreen()
  }catch{toast.push('error','当前窗口无法全屏')}
}
onMounted(()=>{
  document.addEventListener('fullscreenchange',syncFull)
  paint()
})
onBeforeUnmount(()=>{
  stop()
  images.forEach(img=>{img.onload=null;img.onerror=null})
  document.removeEventListener('fullscreenchange',syncFull)
})
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <!-- 故事案例以验片为主，保留空白工程和旧工程的多轨编辑。 -->
      <CanvasReview v-if="scenes.length" :board="board" :url="locationOf" @reload="resetBoard(true)" @blank="resetBoard(false)"/>
      <div v-else ref="workspace" class="nodrag nopan nowheel flex min-h-[650px] flex-1 flex-col gap-2 text-[11px] text-ui-300"
        :class="fullscreen && 'h-screen w-screen bg-ui-850 p-4'" @mousedown.stop @wheel.stop @keydown.stop>
        <!-- 内置示例：分镜导航使用当前时间轴，载入操作仅替换本节点。 -->
        <div class="flex shrink-0 items-center gap-2">
          <template v-if="scenes.length">
            <span class="font-medium text-ui-100">《活着》</span>
            <select class="field h-6 w-44" title="跳转到分镜" :value="currentScene?.clip.id||''" @change="jumpScene">
              <option disabled value="">选择分镜</option>
              <option v-for="entry in scenes" :key="entry.clip.id" :value="entry.clip.id">{{ entry.clip.text }}</option>
            </select>
            <span class="text-ui-400">{{ scenes.length }} 镜</span>
          </template>
          <button class="ml-auto rounded-md bg-[var(--overlay-soft)] px-2 py-1 hover:text-accent" @click="resetBoard(true)">载入《活着》</button>
          <button class="rounded-md px-2 py-1 hover:text-accent" @click="resetBoard(false)">空白工程</button>
        </div>
        <div class="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)] grid-cols-[minmax(0,1fr)_260px] gap-2">
          <div class="flex min-h-[294px] flex-col overflow-hidden rounded-lg bg-black">
            <div class="relative flex-1">
              <canvas ref="canvas" :width="dimensions[0]" :height="dimensions[1]" class="absolute inset-0 h-full w-full object-contain" />
              <div v-if="!duration" class="absolute inset-0 flex flex-col items-center justify-center gap-2 text-ui-400">
                <Sparkles :size="24" /> 在轨道上点击 ＋ 添加片段
              </div>
            </div>
            <div class="flex h-9 items-center gap-2 bg-ui-850 px-3">
              <select v-model="board.aspect" class="field h-6 w-20 shrink-0 px-1" title="画面比例" @change="save">
                <option v-for="(_,ratio) in sizes" :key="ratio">{{ ratio }}</option>
              </select>
              <button class="flex items-center justify-center" title="回到开头" @click="seek(0);reveal()"><SkipBack :size="14"/></button>
              <button class="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent text-white disabled:opacity-40"
                :title="playing?'暂停':'播放'" :disabled="!duration" @click="play">
                <component :is="playing?Pause:Play" :size="14" />
              </button>
              <span class="whitespace-nowrap font-mono tabular-nums">{{ timeLabel(clock) }} / {{ timeLabel(duration) }}</span>
              <button class="ml-auto flex items-center justify-center" title="切换全屏" @click="toggleFull">
                <component :is="fullscreen?Minimize2:Maximize2" :size="15"/>
              </button>
            </div>
          </div>
          <!-- 属性：只显示所选轨道支持的操作 -->
          <section class="flex min-h-0 flex-col gap-2 overflow-auto rounded-lg bg-[var(--overlay-faint)] p-3">
            <div class="flex items-center justify-between font-medium text-ui-100">
              {{ clip?'片段属性':'轨道属性' }}
              <span v-if="track" :class="lanes[track.kind].tone">{{ lanes[track.kind].title }}{{ track.locked?' · 已锁定':'' }}</span>
            </div>
            <template v-if="track">
              <input v-model="track.name" :disabled="track.locked" class="field w-full px-2 py-1" aria-label="轨道名称" @change="track.name=track.name.trim()||lanes[track.kind].title;save()" />
              <fieldset v-if="clip" :disabled="track.locked" class="flex min-w-0 flex-col gap-2">
                <div class="flex items-center gap-1">
                  <select v-model="clip.type" class="field h-6 flex-1" title="片段类型" @change="changeType">
                    <option v-if="clip.scene!==undefined">故事分镜</option>
                    <option v-for="type in lanes[track.kind].types" :key="type">{{ type }}</option>
                  </select>
                  <button title="复制片段" class="flex size-6 items-center justify-center" @click="addClip(track,clip)"><Copy :size="13"/></button>
                  <button title="删除片段" class="flex size-6 items-center justify-center text-rose-400" @click="removeClip"><Trash2 :size="13"/></button>
                </div>
                <div class="grid grid-cols-2 gap-2">
                  <label v-for="key in (['start','duration'] as const)" :key="key" class="grid gap-1">
                    {{ key==='start'?'开始（秒）':'时长（秒）' }}
                    <input type="number" class="field w-full px-1" :min="key==='start'?0:.1" step=".1" :value="clip[key]"
                      @change="setTime(key,($event.target as HTMLInputElement).valueAsNumber); ($event.target as HTMLInputElement).value=String(clip[key])"/>
                  </label>
                </div>
                <select v-if="clip.type==='故事分镜'" v-model.number="clip.scene" class="field" title="分镜画面"
                  @change="clip.text=String(Number(clip.scene)+1).padStart(2,'0')+' '+titles[Number(clip.scene)];save()">
                  <option v-for="(name,index) in titles" :key="index" :value="index">{{ index+1 }} {{ name }}</option>
                </select>
                <textarea v-if="track.kind==='text'" v-model="clip.text" class="field min-h-12 w-full p-1" rows="2" placeholder="输入文字" @input="save"/>
                <div v-if="track.kind==='animation'||track.kind==='text'" class="flex items-center gap-2">
                  <select v-model="clip.action" class="field h-6 flex-1" title="动作" @change="changeAction">
                    <option v-for="option in ['静止','移动','漂浮','旋转','淡入淡出',...(clip.type==='人物'?['行走']:[])]" :key="option">{{ option }}</option>
                  </select>
                  <input v-if="clip.type!=='故事分镜'" v-model="clip.color" type="color" title="颜色" class="h-6 w-9" @input="save"/>
                </div>
                <div v-if="track.kind!=='audio'" class="grid grid-cols-3 gap-1">
                  <label v-for="[key,title] in controls.slice(0,moving?6:3)" :key="key" class="grid gap-1">
                    {{ title }}
                    <input type="number" class="field w-full px-1" :value="clip[key]" @change="changeTransform(key,$event)"/>
                  </label>
                </div>
                <label v-else class="flex items-center gap-2">音量
                  <input type="range" v-model.number="clip.volume" min="0" max="100" class="min-w-0 flex-1" @input="save"/>
                  {{ clip.volume }}%
                </label>
                <div v-if="track.kind==='audio'||track.kind==='animation'" class="flex items-center gap-1">
                  <input ref="file" type="file" class="hidden" :accept="track.kind==='audio'?'audio/*':'image/*'" @change="upload"/>
                  <a-button size="small" :loading="uploading" :disabled="track.locked" @click="file?.click()">
                    <Upload :size="12"/> {{ track.kind==='audio'?'导入音频':'导入图片' }}
                  </a-button>
                  <span class="truncate" :title="clip.text">{{ clip.text }}</span>
                  <button v-if="clip.src" title="移除素材" class="flex items-center justify-center" @click="stop();clip.src='';clip.text='';save()"><Trash2 :size="12"/></button>
                </div>
              </fieldset>
              <a-button v-else size="small" :disabled="track.locked" @click="addClip(track)">添加{{ lanes[track.kind].title }}片段</a-button>
            </template>
            <div v-else class="text-ui-400">请选择或新建轨道</div>
          </section>
        </div>

        <!-- 时间轴工具栏：每次点击都创建独立轨道 -->
        <div class="flex flex-wrap items-center gap-2">
          <span class="font-medium text-ui-100">添加轨道</span>
          <button v-for="kind in kinds" :key="kind" :title="'添加'+lanes[kind].title+'轨道'"
            class="flex h-6 items-center justify-center gap-1 rounded-md bg-[var(--overlay-soft)] px-2 hover:bg-[var(--overlay-hover)]"
            :class="lanes[kind].tone" @click="addTrack(kind)">
            <component :is="icons[kind]" :size="13"/>{{ lanes[kind].title }}<Plus :size="11"/>
          </button>
          <label class="ml-auto flex items-center gap-2">缩放<input class="w-24" v-model.number="zoom" type="range" min="10" max="120"/></label>
        </div>
        <!-- 轨道区：横向滚动时保留轨道控制和时间标尺 -->
        <div ref="timeline" class="relative shrink-0 overflow-auto rounded-lg bg-[var(--overlay-faint)]" :class="fullscreen?'h-[36vh]':'h-[238px]'">
          <div :style="{width:(span*zoom+202)+'px'}" class="relative">
            <div class="sticky top-0 z-20 flex h-7 bg-ui-850">
              <span class="sticky left-0 z-10 flex w-[202px] shrink-0 items-center bg-ui-850 px-2">轨道 · {{ board.tracks.length }}</span>
              <div class="relative flex-1 cursor-crosshair overflow-hidden" @click="scrub($event)">
                <span v-for="n in Math.ceil(span/tick)" :key="n" class="absolute top-1 border-l border-line pl-1 font-mono text-ui-400" :style="{left:(n-1)*tick*zoom+'px'}">{{ (n-1)*tick }}s</span>
              </div>
            </div>
            <div v-for="(row,i) in board.tracks" :key="row.id" :class="scenes.length && !fullscreen ? 'h-8':'h-11'" class="flex items-stretch" :data-selected="row.id===track?.id">
              <div class="sticky left-0 z-10 flex w-[202px] shrink-0 cursor-pointer items-center gap-1 bg-ui-850 px-1"
                @click="select(row)">
                <component :is="icons[row.kind]" :size="14" :class="lanes[row.kind].tone"/>
                <span class="min-w-0 flex-1 truncate" :title="row.name" :class="row.id===track?.id && 'text-accent'">{{ row.name }}</span>
                <button v-for="op in actions(row,i)" :key="op.title" :title="op.title" :disabled="op.disabled"
                  class="flex size-4 items-center justify-center hover:text-accent disabled:opacity-25" @click.stop="op.run()">
                  <component :is="op.icon" :size="13"/>
                </button>
              </div>
              <div class="relative my-0.5 flex-1 cursor-crosshair rounded bg-[var(--overlay-faint)]"
                :class="[lanes[row.kind].tone,row.muted && 'opacity-40', row.id===track?.id && 'bg-[var(--overlay-soft)]']"
                @click="scrub($event,row)">
                <div v-for="item in row.clips" :key="item.id" class="absolute inset-y-0.5 flex touch-none select-none items-center overflow-hidden rounded-md border border-current px-2"
                  :class="[row.locked?'cursor-default':'cursor-grab',item.id===clip?.id?'ring-1 ring-current':'opacity-80']"
                  :style="{left:item.start*zoom+'px',width:item.duration*zoom+'px',background:'color-mix(in srgb,currentColor 19%,transparent)'}"
                  :title="item.type+' · '+item.text" @pointerdown.stop="drag($event,row,item)" @click.stop>
                  <span class="truncate">{{ item.type==='故事分镜' ? item.text : item.type+' '+item.text }}</span>
                  <span v-if="!row.locked" class="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize bg-current opacity-40" @pointerdown.stop="drag($event,row,item,true)"/>
                </div>
              </div>
            </div>
            <div class="pointer-events-none absolute inset-y-0 z-[5] w-px bg-accent" :style="{left:(202+clock*zoom)+'px'}"/>
          </div>
        </div>
      </div>
    </template>
  </BaseNode>
</template>
