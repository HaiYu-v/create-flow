<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { CheckCircle2, Music2, RefreshCw, Settings2 } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import { useGraphStore } from '@/stores/useGraphStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import type { GraphNodeData } from '@/types/graph'

interface DouyinStatus {
  installed: boolean
  version: string
  loggedIn: boolean
  detail: string
}

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const settings = useSettingsStore()

const note = computed({
  get: () => String(props.data.widgets.note ?? ''),
  set: (v: string) => graph.updateWidget(props.id, 'note', v),
})

const status = ref<DouyinStatus | null>(null)
const loading = ref(false)

async function refresh() {
  loading.value = true
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/douyin/status`)
    if (resp.ok) status.value = (await resp.json()) as DouyinStatus
  } catch {
    status.value = null
  } finally {
    loading.value = false
  }
}

const badge = computed(() => {
  if (!status.value) return { text: '检测中', cls: 'bg-[var(--overlay-soft)] text-ui-400' }
  if (!status.value.installed) return { text: '未安装', cls: 'bg-amber-500/15 text-amber-300' }
  if (!status.value.loggedIn) return { text: '未登录', cls: 'bg-amber-500/15 text-amber-300' }
  return { text: '已登录', cls: 'bg-emerald-500/15 text-emerald-300' }
})

onMounted(() => void refresh())
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="nodrag nopan mt-2 flex flex-col gap-2" @mousedown.stop>
        <!-- 登录与安装状态 -->
        <div class="flex items-center justify-between gap-2 rounded-lg bg-[var(--overlay-faint)] px-2 py-1.5">
          <div class="flex items-center gap-1.5 text-[10px] text-pink-300">
            <span class="flex items-center justify-center"><Music2 :size="11" /></span>
            <span>抖音开放 CLI</span>
            <span class="rounded-full px-1.5 py-0.5 text-[9px]" :class="badge.cls">{{ badge.text }}</span>
          </div>
          <button
            type="button"
            class="flex size-5 items-center justify-center rounded text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
            title="刷新状态"
            @click.stop="refresh"
          >
            <RefreshCw :size="10" :class="loading && 'animate-spin'" />
          </button>
        </div>

        <div
          v-if="status && (!status.installed || !status.loggedIn)"
          class="flex items-start gap-1.5 rounded-lg bg-amber-500/10 px-2 py-1.5 text-[9.5px] leading-snug text-amber-300"
        >
          <span class="mt-px flex items-center justify-center"><Settings2 :size="10" /></span>
          <span>
            {{ status.installed ? '尚未登录' : '尚未安装' }}，请在「设置 → 工具 CLI」中
            {{ status.installed ? '扫码登录' : '一键安装并扫码登录' }}
          </span>
        </div>
        <div v-else-if="status?.loggedIn" class="flex items-center gap-1 text-[9.5px] text-emerald-300">
          <span class="flex items-center justify-center"><CheckCircle2 :size="10" /></span>
          <span>可查询作品列表、作品文本、收藏作品</span>
        </div>

        <!-- 补充说明 -->
        <div>
          <div class="mb-0.5 text-[9px] text-ui-500">补充说明（可选，注入到 ReAct 提示词）</div>
          <textarea
            v-model="note"
            rows="2"
            spellcheck="false"
            placeholder="例如：只查询最近的作品、优先给出文本摘要…"
            class="nodrag nopan field field-compact !h-auto min-h-[44px] w-full resize-none px-2 py-1 text-[10px] leading-[1.45]"
            @mousedown.stop
            @wheel.stop
          />
        </div>
      </div>
    </template>
  </BaseNode>
</template>
