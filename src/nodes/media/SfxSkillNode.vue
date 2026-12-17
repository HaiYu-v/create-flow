<script setup lang="ts">
import { foleyPresets, presetNames, renderFoley, type Preset } from '@/utils/foleySynth'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { cleanBaseUrl } from '@/services/http'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { Music } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import { useGraphStore } from '@/stores/useGraphStore'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const settings = useSettingsStore()
const preset = ref<Preset>('bell')
const audition = ref('')
const latest = computed(() => {
  const url = String(props.data.widgets.latestAudio || '')
  return url.startsWith('/api/media/') ? cleanBaseUrl(settings.normalizedUrl) + url : url
})
const player = ref<HTMLAudioElement>()
watch(latest, () => {
  URL.revokeObjectURL(audition.value)
  audition.value = ''
})
function preview() {
  const {wav} = renderFoley({events:[{preset:preset.value}]})
  URL.revokeObjectURL(audition.value)
  audition.value = URL.createObjectURL(new Blob([wav], {type:'audio/wav'}))
  nextTick(() => player.value?.play().catch(() => {}))
}
function showLatest() {
  URL.revokeObjectURL(audition.value)
  audition.value = ''
}
onBeforeUnmount(() => URL.revokeObjectURL(audition.value))


const code = computed({
  get: () => String(props.data.widgets.code ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'code', v),
})

const defaultBgmSec = computed({
  get: () => {
    const n = Number(props.data.widgets.defaultBgmSec)
    return Number.isFinite(n) && n >= 5 ? Math.min(120, Math.round(n)) : 30
  },
  set: (v: number) => {
    const n = Number(v)
    const clamped = Number.isFinite(n) ? Math.max(5, Math.min(120, Math.round(n))) : 30
    graph.updateWidget(props.id, 'defaultBgmSec', clamped)
  },
})

const note = computed({
  get: () => String(props.data.widgets.note ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'note', v),
})
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="nodrag nopan mt-2 flex flex-col gap-2" @mousedown.stop>
        <!-- 顶部沙箱标识与默认 BGM 时长 -->
        <div class="flex items-center justify-between gap-2 rounded-lg bg-ui-950/75 px-2 py-1.5">
          <div class="flex items-center gap-1.5 text-[10px] text-fuchsia-300">
            <span class="flex items-center justify-center">
              <Music :size="11" />
            </span>
            <span>离线合成 · {{ presetNames.length }} 种拟音</span>
          </div>
          <div class="flex items-center gap-1 text-[10px] text-ui-400" title="默认 BGM 时长（上限 120 秒）">
            <span class="text-ui-500">BGM</span>
            <input
              type="number"
              min="5"
              max="120"
              step="5"
              :value="defaultBgmSec"
              class="field mono h-[20px] w-[42px] rounded px-1 text-center text-[10px] text-ui-200"
              @change="defaultBgmSec = Number(($event.target as HTMLInputElement).value)"
            />
            <span class="text-ui-500">秒</span>
          </div>
        </div>

        <!-- 手动运行与智能体调用共用同一套音效语法 -->
        <div class="flex items-center justify-between text-[11px] text-ui-300">
          <span>音效代码</span>
          <button v-if="!code" class="text-accent" @click="code = 'wind({duration: 5})\nfor (let i=0; i<3; i++) {\n  bell({start: i*1.5, pan: random(-1, 1)})\n}'">填入示例</button>
        </div>
        <a-textarea v-model:value="code" class="mono nowheel" :auto-size="{ minRows: 3, maxRows: 8 }"
          placeholder="bell({ start: 0, frequency: 534 })" @keydown.stop @wheel.stop />
        <!-- 预设试听与智能体最新生成结果 -->
        <div class="flex items-center gap-2">
          <select class="field min-w-0 flex-1" v-model="preset" title="试听音效">
            <option v-for="name in presetNames" :key="name" :value="name">{{ foleyPresets[name][0] }}</option>
          </select>
          <a-button size="small" @click="preview">试听</a-button>
        </div>
        <div v-if="audition || latest" class="flex flex-col gap-1">
          <div class="flex items-center justify-between text-[10px] text-ui-400">
            <span>{{ audition ? '预设试听' : '生成结果' }}</span>
            <button v-if="audition && latest" class="text-accent" @click="showLatest">返回生成结果</button>
          </div>
          <audio ref="player" class="h-8 w-full" controls preload="none" :src="audition || latest" @wheel.stop />
        </div>

        <!-- 风格偏好说明 -->
        <a-textarea
          v-model:value="note"
          :auto-size="{ minRows: 2, maxRows: 3 }"
          size="small"
          placeholder="音效/BGM 偏好（可选，如轻快科技感、低音量铺底…）"
          class="rounded-lg text-[10.5px]"
          @wheel.stop
        />
      </div>
    </template>
  </BaseNode>
</template>
