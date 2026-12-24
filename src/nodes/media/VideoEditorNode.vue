<script setup lang="ts">
import { collectCachedOutputs } from '@/mappers/stepBuilder'
import { computed, ref } from 'vue'
import { Film, Scissors, Upload } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import VideoEditorModal from '@/components/VideoEditorModal.vue'
import { useGraphStore } from '@/stores/useGraphStore'
import { useToastStore } from '@/stores/useToastStore'
import type { GraphNodeData } from '@/types/graph'
import {
  parseEditorProject,
  projectDuration,
  type TimelineClip,
  type VideoEditorProject,
} from '@/types/videoEditor'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const toast = useToastStore()

const editorOpen = ref(false)

const project = computed<VideoEditorProject>(() => parseEditorProject(props.data.widgets.project))
const totalDur = computed(() => projectDuration(project.value))
const videoSrc = computed(() => props.data.outputs?.VIDEO || '')

const upstreamNodes = computed(() => {
  const edges = graph.edges.filter((e) => e.target === props.id)
  return edges
    .map((e) => ({
      edge: e,
      node: graph.nodes.find((n) => n.id === e.source) ?? null,
    }))
    .filter((entry): entry is { edge: typeof entry.edge; node: NonNullable<typeof entry.node> } =>
      Boolean(entry.node),
    )
})

function saveProject(next: VideoEditorProject) {
  graph.updateWidget(props.id, 'project', JSON.stringify(next))
}

function findSubtitle(attrs?: Record<string, string>): string {
  if (!attrs) return ''
  const entries = Object.entries(attrs).filter(([, v]) => Boolean(v?.trim()))
  const exact = entries.find(([k]) => k.trim() === '字幕' || k.toLowerCase().trim() === 'subtitle')
  if (exact) return exact[1].trim()
  const sub = entries.find(([k]) => /字幕|subtitle/i.test(k))
  if (sub) return sub[1].trim()
  const alt = entries.find(([k]) => /旁白|台词|配音|口播|解说|narration|voiceover|caption|tts/i.test(k))
  return alt ? alt[1].trim() : ''
}

function probeBrowserAudioDuration(src: string): Promise<number | null> {
  return new Promise((resolve) => {
    const audio = new Audio()
    const timer = setTimeout(() => resolve(null), 3500)
    audio.onloadedmetadata = () => {
      clearTimeout(timer)
      const d = audio.duration
      resolve(Number.isFinite(d) && d > 0.1 ? d : null)
    }
    audio.onerror = () => {
      clearTimeout(timer)
      resolve(null)
    }
    audio.src = src
  })
}

async function importFromUpstream() {
  if (upstreamNodes.value.length === 0) {
    toast.push('info', '未连接上游节点', '可将「分镜」「生图」「生成语音」或「预览」连到本节点')
    return
  }

  const nextClips: TimelineClip[] = []
  let visualCursor = 0
  let audioCursor = 0
  let importedCount = 0

  for (const { edge, node } of upstreamNodes.value) {
    const outputs = collectCachedOutputs(node)
    // 1. Storyboard node: import every shot's image, audio & subtitle onto aligned tracks
    if (node.data.kind === 'storyboard') {
      const rawItems = String(outputs.ITEMS_JSON ?? '[]')
      try {
        const rows = JSON.parse(rawItems) as Array<{
          id?: string
          name?: string
          image?: string
          audio?: string
          attrs?: Record<string, string>
        }>
        if (Array.isArray(rows)) {
          for (let i = 0; i < rows.length; i += 1) {
            const row = rows[i]
            if (!row?.image?.trim()) continue
            let dur = 3.2
            if (row.audio?.trim()) {
              const probed = await probeBrowserAudioDuration(row.audio.trim())
              if (probed) dur = Number((probed + 0.15).toFixed(2))
            }
            const start = Number(visualCursor.toFixed(2))
            nextClips.push({
              id: `sb-img-${row.id || i}-${Date.now().toString(36)}`,
              kind: 'image',
              track: 0,
              name: row.name || `分镜 ${i + 1}`,
              src: row.image.trim(),
              start,
              duration: dur,
              trimStart: 0,
              opacity: 1,
              motion: 'auto-alternate',
            })
            if (row.audio?.trim()) {
              nextClips.push({
                id: `sb-aud-${row.id || i}-${Date.now().toString(36)}`,
                kind: 'audio',
                track: 0,
                name: `${row.name || `分镜 ${i + 1}`} 语音`,
                src: row.audio.trim(),
                start,
                duration: dur,
                trimStart: 0,
                volume: 1,
              })
            }
            const sub = findSubtitle(row.attrs)
            if (sub) {
              nextClips.push({
                id: `sb-txt-${row.id || i}-${Date.now().toString(36)}`,
                kind: 'text',
                track: 0,
                name: `字幕 ${i + 1}`,
                src: '',
                start,
                duration: dur,
                trimStart: 0,
                text: sub,
                fontSize: Math.max(28, Math.round(Math.min(project.value.width, project.value.height) * 0.05)),
                color: '#ffffff',
                opacity: 1,
              })
            }
            visualCursor += dur
            audioCursor = Math.max(audioCursor, visualCursor)
            importedCount += 1
          }
          continue
        }
      } catch {
        /* fall through */
      }
    }

    // 2. Audio input port or text-to-audio node
    const aud = outputs.AUDIO
    if (edge.targetHandle === 'audio' || (aud && node.data.kind === 'text-to-audio')) {
      if (aud) {
        const dur = Number(((await probeBrowserAudioDuration(aud)) ?? 4).toFixed(2))
        nextClips.push({
          id: `up-aud-${node.id}-${Date.now().toString(36)}`,
          kind: 'audio',
          track: 0,
          name: node.data.title || '音频',
          src: aud,
          start: Number(audioCursor.toFixed(2)),
          duration: dur,
          trimStart: 0,
          volume: 1,
        })
        audioCursor += dur
        importedCount += 1
      }
      continue
    }

    // 3. Video or Image output
    const vid = outputs.VIDEO
    const img = outputs.IMAGE
    if (vid) {
      nextClips.push({
        id: `up-vid-${node.id}-${Date.now().toString(36)}`,
        kind: 'video',
        track: 0,
        name: node.data.title || '视频',
        src: vid,
        start: Number(visualCursor.toFixed(2)),
        duration: 5,
        trimStart: 0,
        opacity: 1,
        volume: 1,
      })
      visualCursor += 5
      importedCount += 1
    } else if (img) {
      nextClips.push({
        id: `up-img-${node.id}-${Date.now().toString(36)}`,
        kind: 'image',
        track: 0,
        name: node.data.title || '图片',
        src: img,
        start: Number(visualCursor.toFixed(2)),
        duration: 3.5,
        trimStart: 0,
        opacity: 1,
        motion: 'auto-alternate',
      })
      visualCursor += 3.5
      importedCount += 1
    }
  }

  if (nextClips.length === 0) {
    toast.push('warning', '上游暂无可导入素材', '请先运行上游节点生成分镜/图片/语音后再导入')
    return
  }

  saveProject({
    ...project.value,
    clips: nextClips,
  })
  toast.push('success', `已导入 ${importedCount} 组上游素材到时间轴`)
}

function onExported(payload: { url: string; durationSec: number; clipCount: number }) {
  const target = graph.nodes.find((n) => n.id === props.id)
  if (target) {
    target.data.outputs = { ...(target.data.outputs ?? {}), VIDEO: payload.url }
    target.data.state = 'done'
    target.data.progress = 100
    graph.propagateStaticFrom([props.id], { triggerAsync: true })
    graph.touch()
  }
}
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="mt-2 space-y-2">
        <!-- 视频预览或工程摘要 -->
        <div
          v-if="videoSrc"
          class="overflow-hidden rounded-lg border border-line bg-black"
        >
          <video
            :src="videoSrc"
            controls
            class="nodrag nopan block max-h-[180px] w-full object-contain"
            @mousedown.stop
          />
        </div>

        <div
          v-else
          class="flex items-center justify-between rounded-lg border border-line bg-ui-950/80 px-2.5 py-2 text-[10px]"
        >
          <div class="flex items-center gap-2 text-ui-300">
            <Film :size="13" class="text-accent-hi" />
            <span>{{ project.width }}×{{ project.height }} · {{ project.fps }}fps</span>
          </div>
          <span class="mono text-ui-400">
            {{ project.clips.length }} 片段 · {{ totalDur.toFixed(1) }}s
          </span>
        </div>

        <div class="flex items-center gap-1.5">
          <button
            class="nodrag nopan btn btn-primary h-7 flex-1 justify-center text-[10.5px]"
            @mousedown.stop
            @click.stop="editorOpen = true"
          >
            <Scissors :size="11" />
            <span>打开专业剪辑器</span>
          </button>

          <button
            v-if="upstreamNodes.length > 0"
            class="nodrag nopan btn h-7 shrink-0 px-2 text-[10.5px]"
            title="从上游分镜/媒体节点一键导入到时间轴"
            @mousedown.stop
            @click.stop="importFromUpstream"
          >
            <Upload :size="11" />
          </button>
        </div>
      </div>

      <VideoEditorModal
        :open="editorOpen"
        :node-title="data.title || '视频剪辑'"
        :project="project"
        :has-upstream="upstreamNodes.length > 0"
        @close="editorOpen = false"
        @update:project="saveProject"
        @import-upstream="importFromUpstream"
        @exported="onExported"
      />
    </template>
  </BaseNode>
</template>
