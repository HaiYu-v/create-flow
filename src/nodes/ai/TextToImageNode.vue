<script setup lang="ts">
import { computed } from 'vue'
import { Minus, Plus } from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import { NODE_DEFS } from '@/data/nodeDefs'
import { useGraphStore } from '@/stores/useGraphStore'
import { useModelStore } from '@/stores/useModelStore'
import { imageCapsOf } from '@/types/model'
import type { GraphNodeData, WidgetValue } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const models = useModelStore()
const def = NODE_DEFS['text-to-image']

function bind(key: string, numeric = false) {
  return computed<WidgetValue>({
    get: () => props.data.widgets[key] ?? def.widgets.find((w) => w.key === key)?.default ?? '',
    set: (value) => {
      graph.updateWidget(props.id, key, numeric ? Number(value) || 0 : value)
    },
  })
}

function bindBool(key: string) {
  return computed<boolean>({
    get: () => Boolean(props.data.widgets[key] ?? def.widgets.find((w) => w.key === key)?.default ?? false),
    set: (value) => {
      graph.updateWidget(props.id, key, Boolean(value))
    },
  })
}

const model = bind('model')
const clarity = bind('clarity')
const aspectRatio = bind('aspectRatio')
const count = bind('count', true)
const concurrency = bind('concurrency', true)
const animated = bindBool('animated')
const transparent = bindBool('transparent')

/** 只列图片模型，按服务商分组。 */
const modelGroups = computed(() =>
  models.providers
    .map((provider) => ({
      id: provider.id,
      name: provider.name,
      models: models
        .modelsFor('image')
        .filter((entry) => entry.provider.id === provider.id)
        .map((entry) => entry.model),
    }))
    .filter((group) => group.models.length > 0),
)

const selectedEntry = computed(() => models.find(String(model.value ?? '')))
const caps = computed(() => imageCapsOf(selectedEntry.value?.model))

const clarityOptions = def.widgets.find((w) => w.key === 'clarity')?.options ?? []
const ratioOptions = def.widgets.find((w) => w.key === 'aspectRatio')?.options ?? []
const refImageCount = computed(
  () => graph.edges.filter((e) => e.target === props.id && e.targetHandle === 'images').length,
)
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="mt-2 space-y-1.5">
        <div
          v-if="refImageCount > 0"
          class="mono inline-flex items-center rounded bg-[var(--overlay-soft)] px-1.5 py-0.5 text-[9px] text-ui-300"
        >
          已接入 {{ refImageCount }} 张参考图片
        </div>

        <a-select
          v-model:value="model"
          size="small"
          class="nodrag nopan w-full text-[10px]"
          title="模型"
          show-search
          option-filter-prop="label"
          @mousedown.stop
        >
          <a-select-option v-if="modelGroups.length === 0" value="" label="未配置模型">未配置模型</a-select-option>
          <a-select-opt-group v-for="group in modelGroups" :key="group.id" :label="group.name">
            <a-select-option v-for="item in group.models" :key="item.id" :value="item.id" :label="item.name || item.id">
              {{ item.name || item.id }}
            </a-select-option>
          </a-select-opt-group>
        </a-select>

        <div
          v-if="caps.clarity || caps.aspectRatio"
          class="grid gap-1.5"
          :class="caps.clarity && caps.aspectRatio ? 'grid-cols-2' : 'grid-cols-1'"
        >
          <a-select
            v-if="caps.clarity"
            v-model:value="clarity"
            size="small"
            class="nodrag nopan w-full text-[10px]"
            title="清晰度"
            @mousedown.stop
          >
            <a-select-option v-for="option in clarityOptions" :key="option" :value="option">
              清晰度 · {{ option }}
            </a-select-option>
          </a-select>
          <a-select
            v-if="caps.aspectRatio"
            v-model:value="aspectRatio"
            size="small"
            class="nodrag nopan w-full text-[10px]"
            title="比例"
            @mousedown.stop
          >
            <a-select-option v-for="option in ratioOptions" :key="option" :value="option">
              比例 · {{ option }}
            </a-select-option>
          </a-select>
        </div>

        <!-- 张数与并发配置 -->
        <div class="grid grid-cols-2 gap-2">
          <div class="flex items-center justify-between gap-1">
            <span class="text-[9.5px] text-ui-500">张数</span>
            <div class="flex items-center gap-0.5">
              <button
                class="nodrag flex size-[18px] items-center justify-center rounded border border-line bg-ui-850 text-ui-400 transition hover:text-ui-100 disabled:opacity-40"
                :disabled="Number(count) <= 1"
                @click="count = Math.max(1, Number(count) - 1)"
              >
                <Minus :size="9" />
              </button>
              <span class="mono w-4 text-center text-[10px] text-ui-200">{{ count }}</span>
              <button
                class="nodrag flex size-[18px] items-center justify-center rounded border border-line bg-ui-850 text-ui-400 transition hover:text-ui-100 disabled:opacity-40"
                :disabled="Number(count) >= 4"
                @click="count = Math.min(4, Number(count) + 1)"
              >
                <Plus :size="9" />
              </button>
            </div>
          </div>

          <div class="flex items-center justify-between gap-1" title="批量生图时的最大并发数（默认 5）">
            <span class="text-[9.5px] text-ui-500">并发</span>
            <div class="flex items-center gap-0.5">
              <button
                class="nodrag flex size-[18px] items-center justify-center rounded border border-line bg-ui-850 text-ui-400 transition hover:text-ui-100 disabled:opacity-40"
                :disabled="Number(concurrency) <= 1"
                @click="concurrency = Math.max(1, Number(concurrency) - 1)"
              >
                <Minus :size="9" />
              </button>
              <span class="mono w-5 text-center text-[10px] text-ui-200">{{ concurrency }}</span>
              <button
                class="nodrag flex size-[18px] items-center justify-center rounded border border-line bg-ui-850 text-ui-400 transition hover:text-ui-100 disabled:opacity-40"
                :disabled="Number(concurrency) >= 20"
                @click="concurrency = Math.min(20, Number(concurrency) + 1)"
              >
                <Plus :size="9" />
              </button>
            </div>
          </div>
        </div>

        <div v-if="caps.animated || caps.transparent" class="flex items-center gap-2 pt-0.5">
          <label
            v-if="caps.animated"
            class="nodrag flex cursor-pointer items-center gap-1 text-[9.5px] text-ui-300"
          >
            <input
              v-model="animated"
              type="checkbox"
              class="size-3 accent-[var(--color-accent)]"
            />
            动图
          </label>
          <label
            v-if="caps.transparent"
            class="nodrag flex cursor-pointer items-center gap-1 text-[9.5px] text-ui-300"
          >
            <input
              v-model="transparent"
              type="checkbox"
              class="size-3 accent-[var(--color-accent)]"
            />
            背景透明
          </label>
        </div>
      </div>
    </template>
  </BaseNode>
</template>
