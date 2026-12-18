<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import { NODE_DEFS } from '@/data/nodeDefs'
import { renderPromptTemplateLive } from '@/mappers/workflowMapper'
import { useGraphStore } from '@/stores/useGraphStore'
import { exposedInputKeysOfNode } from '@/utils/multiInputHelper'
import type { GraphNodeData } from '@/types/graph'

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const textareaEl = ref<HTMLTextAreaElement | null>(null)
const def = NODE_DEFS['prompt-template']

const template = computed(() =>
  String(
    props.data.widgets.template ?? def.widgets.find((w) => w.key === 'template')?.default ?? '',
  ),
)

// 实时渲染模板输出并自动缓存到节点 outputs.TEXT / previewText，上游任意变化立即同步
const renderedOutput = computed(() => {
  const selfNode = graph.nodes.find((n) => n.id === props.id)
  if (!selfNode) return template.value.trim()
  return renderPromptTemplateLive(selfNode, graph.nodes, graph.edges)
})

watch(
  renderedOutput,
  (nextText) => {
    const selfNode = graph.nodes.find((n) => n.id === props.id)
    if (!selfNode) return
    const prevOut = selfNode.data.outputs?.TEXT ?? ''
    if (prevOut === nextText && (selfNode.data.previewText ?? '') === nextText) return
    selfNode.data.outputs = {
      ...(selfNode.data.outputs ?? {}),
      TEXT: nextText,
    }
    selfNode.data.previewText = nextText
  },
  { immediate: true },
)

const upstreamNames = computed(() => {
  const names: string[] = []
  const seen = new Set<string>()
  for (const edge of graph.edges) {
    if (edge.target !== props.id) continue
    const source = graph.nodes.find((n) => n.id === edge.source)
    if (!source) continue
    for (const key of exposedInputKeysOfNode(source)) {
      if (!seen.has(key)) {
        seen.add(key)
        names.push(key)
      }
    }
  }
  return names
})

function onInput(event: Event) {
  graph.updateWidget(props.id, 'template', (event.target as HTMLTextAreaElement).value)
}

function insertVar(name: string) {
  const token = `{{${name}}}`
  const el = textareaEl.value
  const current = template.value
  if (el) {
    const start = el.selectionStart ?? current.length
    const end = el.selectionEnd ?? current.length
    const next = current.slice(0, start) + token + current.slice(end)
    graph.updateWidget(props.id, 'template', next)
    requestAnimationFrame(() => {
      el.focus()
      const pos = start + token.length
      el.setSelectionRange(pos, pos)
    })
    return
  }
  graph.updateWidget(props.id, 'template', current ? `${current}${token}` : token)
}
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="mt-1.5 flex min-h-0 flex-1 flex-col gap-1.5 overflow-hidden">
        <div v-if="upstreamNames.length > 0" class="flex shrink-0 flex-wrap items-center gap-1">
          <button
            v-for="name in upstreamNames"
            :key="name"
            class="nodrag nopan mono rounded bg-accent/15 px-1.5 py-0.5 text-[9px] text-accent-hi transition hover:bg-accent/25"
            :title="`点击插入 {{${name}}}`"
            @mousedown.stop
            @click.stop="insertVar(name)"
          >
            {{ `\{\{${name}\}\}` }}
          </button>
        </div>

        <textarea
          ref="textareaEl"
          class="nodrag nopan min-h-[42px] w-full flex-1 resize-none rounded-lg border border-line bg-ui-950/60 px-2 py-1.5 text-[11px] leading-[1.6] text-ui-200 placeholder:text-ui-600 focus:border-accent/50 focus:outline-none"
          :rows="data.height ? undefined : 3"
          spellcheck="false"
          placeholder="使用 {{节点名}} 引用上游文本…"
          :value="template"
          @mousedown.stop
          @wheel.stop
          @input="onInput"
        />
      </div>
    </template>
  </BaseNode>
</template>
