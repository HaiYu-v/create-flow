<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import { fetchTtsVoices, type TtsVoiceInfo } from '@/services/cloudApi'
import { useGraphStore } from '@/stores/useGraphStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const settings = useSettingsStore()

const edgeVoices = ref<TtsVoiceInfo[]>([])
const RATE_OPTIONS = ['-40%', '-25%', '-10%', '+0%', '+10%', '+25%', '+50%']
const PITCH_OPTIONS = ['-20Hz', '-10Hz', '+0Hz', '+10Hz', '+20Hz']

const ttsProviderId = computed({
  get: () => String(props.data.widgets.ttsProvider ?? ''),
  set: (value: string) => {
    graph.updateWidget(props.id, 'ttsProvider', value)
    graph.updateWidget(props.id, 'voice', '')
  },
})

const voice = computed({
  get: () => String(props.data.widgets.voice ?? ''),
  set: (value: string) => graph.updateWidget(props.id, 'voice', value),
})

const rate = computed({
  get: () => String(props.data.widgets.rate ?? ''),
  set: (value: string) => graph.updateWidget(props.id, 'rate', value),
})

const pitch = computed({
  get: () => String(props.data.widgets.pitch ?? ''),
  set: (value: string) => graph.updateWidget(props.id, 'pitch', value),
})

const resolvedProvider = computed(
  () =>
    settings.ttsProviders.find((p) => p.id === ttsProviderId.value) ??
    settings.activeTts,
)

const isEdge = computed(() => resolvedProvider.value.protocol === 'edge')
const audioSrc = computed(() => props.data.outputs?.AUDIO || '')

const displayVoices = computed(() => {
  const zh = edgeVoices.value.filter((v) => v.locale.toLowerCase().startsWith('zh-'))
  const others = edgeVoices.value.filter((v) => !v.locale.toLowerCase().startsWith('zh-'))
  return { zh, others }
})

onMounted(async () => {
  if (isEdge.value) {
    edgeVoices.value = await fetchTtsVoices(settings.normalizedUrl)
  }
})
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="mt-2 space-y-1.5">
        <div>
          <div class="mb-0.5 text-[9px] text-ui-500">TTS 服务</div>
          <select
            v-model="ttsProviderId"
            class="nodrag nopan field h-[23px] w-full px-1.5 text-[10px] text-ui-200"
            @mousedown.stop
          >
            <option value="">跟随默认（{{ settings.activeTts.name }}）</option>
            <option v-for="p in settings.ttsProviders" :key="p.id" :value="p.id">
              {{ p.name }}（{{ p.protocol === 'edge' ? 'Edge' : 'API' }}）
            </option>
          </select>
        </div>

        <div>
          <div class="mb-0.5 text-[9px] text-ui-500">音色</div>
          <select
            v-if="isEdge"
            v-model="voice"
            class="nodrag nopan field h-[23px] w-full px-1.5 text-[10px] text-ui-200"
            @mousedown.stop
          >
            <option value="">跟随服务默认（{{ resolvedProvider.voice }}）</option>
            <optgroup v-if="displayVoices.zh.length > 0" label="中文音色">
              <option v-for="v in displayVoices.zh" :key="v.id" :value="v.id">
                {{ v.name }}
              </option>
            </optgroup>
            <optgroup v-if="displayVoices.others.length > 0" label="其他语言">
              <option v-for="v in displayVoices.others" :key="v.id" :value="v.id">
                {{ v.name }} · {{ v.locale }}
              </option>
            </optgroup>
          </select>
          <input
            v-else
            v-model="voice"
            class="nodrag nopan field mono h-[23px] w-full px-1.5 text-[10px] text-ui-200"
            :placeholder="`跟随服务默认（${resolvedProvider.voice}）`"
            spellcheck="false"
            @mousedown.stop
          />
        </div>

        <div v-if="isEdge" class="grid grid-cols-2 gap-1.5">
          <div>
            <div class="mb-0.5 text-[9px] text-ui-500">语速</div>
            <select
              v-model="rate"
              class="nodrag nopan field mono h-[22px] w-full px-1 text-[10px] text-ui-200"
              @mousedown.stop
            >
              <option value="">默认 ({{ resolvedProvider.rate || '+0%' }})</option>
              <option v-for="r in RATE_OPTIONS" :key="r" :value="r">{{ r }}</option>
            </select>
          </div>
          <div>
            <div class="mb-0.5 text-[9px] text-ui-500">音调</div>
            <select
              v-model="pitch"
              class="nodrag nopan field mono h-[22px] w-full px-1 text-[10px] text-ui-200"
              @mousedown.stop
            >
              <option value="">默认 ({{ resolvedProvider.pitch || '+0Hz' }})</option>
              <option v-for="p in PITCH_OPTIONS" :key="p" :value="p">{{ p }}</option>
            </select>
          </div>
        </div>

        <div
          v-if="audioSrc"
          class="rounded-lg border border-line bg-ui-950/90 px-2 py-1.5"
        >
          <audio
            :src="audioSrc"
            controls
            class="nodrag nopan h-7 w-full"
            @mousedown.stop
          />
        </div>
      </div>
    </template>
  </BaseNode>
</template>
