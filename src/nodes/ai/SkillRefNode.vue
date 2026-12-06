<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { BookOpen, RefreshCw } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import { useGraphStore } from '@/stores/useGraphStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import type { GraphNodeData } from '@/types/graph'

interface SkillSummary {
  id: string
  name: string
  description: string
  category: string
  fileCount: number
}

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const settings = useSettingsStore()

const loading = ref(false)
const allSkills = ref<SkillSummary[]>([])

const selectedIds = computed<string[]>({
  get: () => {
    const raw = props.data.widgets.selectedSkillIds
    if (typeof raw === 'string' && raw.trim()) {
      try {
        const parsed = JSON.parse(raw) as unknown
        if (Array.isArray(parsed)) return parsed.map(String).filter(Boolean)
      } catch {
        /* ignore */
      }
    }
    return []
  },
  set: (vals: string[]) => {
    graph.updateWidget(props.id, 'selectedSkillIds', JSON.stringify(vals))
  },
})

const selectedMetas = computed(() =>
  selectedIds.value
    .map((id) => allSkills.value.find((s) => s.id === id))
    .filter((x): x is SkillSummary => Boolean(x)),
)

async function refreshSkills() {
  loading.value = true
  try {
    const dir = String(props.data.widgets.skillsDir ?? '').trim()
    const q = dir ? `?dir=${encodeURIComponent(dir)}` : ''
    const resp = await fetch(`${settings.normalizedUrl}/api/skills${q}`)
    const data = (await resp.json().catch(() => ({}))) as { skills?: SkillSummary[] }
    if (resp.ok && Array.isArray(data.skills)) {
      allSkills.value = data.skills
    }
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  void refreshSkills()
})
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="nodrag nopan mt-2 flex flex-col gap-2" @mousedown.stop>
        <!-- 选择技能下拉 + 刷新 -->
        <div class="flex items-center gap-1">
          <a-select
            v-model:value="selectedIds"
            mode="multiple"
            size="small"
            class="min-w-0 flex-1"
            placeholder="从 SKILL 库选择技能…"
            :max-tag-count="2"
            :loading="loading"
            allow-clear
          >
            <a-select-option v-for="s in allSkills" :key="s.id" :value="s.id">
              {{ s.name }}（{{ s.category }}）
            </a-select-option>
          </a-select>

          <button
            type="button"
            class="flex size-[24px] shrink-0 items-center justify-center rounded bg-[var(--overlay-soft)] text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
            title="刷新 SKILL 库列表"
            @click.stop="refreshSkills"
          >
            <RefreshCw :size="10.5" :class="loading && 'animate-spin-slow'" />
          </button>
        </div>

        <!-- 已选技能摘要列表 -->
        <div v-if="selectedMetas.length > 0" class="space-y-1">
          <div
            v-for="sk in selectedMetas"
            :key="sk.id"
            class="rounded-md bg-ui-950/70 px-2 py-1.5"
          >
            <div class="flex items-center justify-between gap-1">
              <span class="inline-flex min-w-0 items-center gap-1 text-[10.5px] font-medium text-ui-100">
                <BookOpen :size="10" class="shrink-0 text-violet-300" />
                <span class="truncate">{{ sk.name }}</span>
              </span>
              <span class="shrink-0 rounded bg-violet-500/15 px-1 text-[8.5px] text-violet-300">
                {{ sk.fileCount }} 文件
              </span>
            </div>
            <div v-if="sk.description" class="mt-0.5 line-clamp-2 text-[9px] text-ui-400">
              {{ sk.description }}
            </div>
          </div>
        </div>
        <div v-else class="rounded-md bg-ui-950/40 px-2 py-2.5 text-center text-[9.5px] text-ui-500">
          未选择技能，选好后可将顶部「技能工具」连入智能体
        </div>
      </div>
    </template>
  </BaseNode>
</template>
