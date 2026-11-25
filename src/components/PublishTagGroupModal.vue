<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { Plus, Tags, Trash2, X } from '@lucide/vue'
import {
  createTagGroup,
  resolvePublishTags,
  splitTags,
  type PublishTagGroup,
} from '@/data/publishTags'

const props = defineProps<{
  open: boolean
  platformTitle: string
  groups: PublishTagGroup[]
  extraTags: string
}>()

const emit = defineEmits<{
  (event: 'close'): void
  (event: 'update:groups', groups: PublishTagGroup[]): void
}>()

const resolvedTags = computed(() =>
  resolvePublishTags(JSON.stringify(props.groups), props.extraTags),
)

function addGroup() {
  emit('update:groups', [
    ...props.groups,
    createTagGroup(`标签组 ${props.groups.length + 1}`),
  ])
}

function patchGroup(id: string, patch: Partial<PublishTagGroup>) {
  emit(
    'update:groups',
    props.groups.map((g) => (g.id === id ? { ...g, ...patch } : g)),
  )
}

function removeGroup(id: string) {
  emit(
    'update:groups',
    props.groups.filter((g) => g.id !== id),
  )
}

function onKeydown(event: KeyboardEvent) {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.stopImmediatePropagation()
    event.preventDefault()
    emit('close')
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[150] flex items-center justify-center bg-black/50 p-6"
      @click.self="emit('close')"
    >
      <div
        class="animate-rise flex max-h-[min(640px,calc(100vh-48px))] w-[min(560px,calc(100vw-48px))] flex-col overflow-hidden rounded-2xl border border-line-strong bg-ui-850 shadow-float"
        role="dialog"
        aria-modal="true"
        :aria-label="`${platformTitle} 标签组管理`"
      >
        <!-- Header -->
        <div class="flex shrink-0 items-center justify-between border-b border-line px-5 py-3.5">
          <div class="flex items-center gap-2">
            <Tags :size="15" class="text-accent-hi" />
            <h3 class="text-[14px] font-medium text-ui-100">
              标签组管理 · {{ platformTitle }}
            </h3>
          </div>
          <button
            type="button"
            class="grid size-7 place-items-center rounded-lg text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
            aria-label="关闭"
            @click="emit('close')"
          >
            <X :size="14" />
          </button>
        </div>

        <!-- Body -->
        <div class="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
          <!-- Final merged preview -->
          <div class="rounded-xl border border-line bg-ui-900/60 px-3 py-2.5">
            <div class="flex items-center justify-between text-[10.5px] text-ui-400">
              <span>当前生效话题（已启用标签组，自动去重）</span>
              <span class="mono text-ui-300">{{ resolvedTags.length }} 个</span>
            </div>
            <div v-if="resolvedTags.length > 0" class="mt-2 flex flex-wrap gap-1.5">
              <span
                v-for="tag in resolvedTags"
                :key="tag"
                class="rounded-md bg-accent/15 px-2 py-0.5 text-[10.5px] text-accent-hi"
              >
                {{ tag }}
              </span>
            </div>
            <div v-else class="mt-1.5 text-[10.5px] text-ui-500">
              暂无生效话题，请在下方新建并启用标签组
            </div>
          </div>

          <!-- Tag groups list -->
          <div v-if="groups.length > 0" class="space-y-2.5">
            <div
              v-for="g in groups"
              :key="g.id"
              class="rounded-xl border border-line bg-ui-900/50 p-3 space-y-2"
              :class="!g.enabled && 'opacity-65'"
            >
              <div class="flex items-center gap-2">
                <input
                  type="checkbox"
                  class="size-3.5 shrink-0 cursor-pointer accent-[var(--color-accent)]"
                  :checked="g.enabled"
                  title="启用 / 停用该标签组"
                  @change="patchGroup(g.id, { enabled: ($event.target as HTMLInputElement).checked })"
                />
                <input
                  :value="g.name"
                  class="field h-8 min-w-0 flex-1 px-2.5 text-[11.5px] font-medium"
                  placeholder="标签组名称（如：历史类 / 引流类）"
                  spellcheck="false"
                  @input="patchGroup(g.id, { name: ($event.target as HTMLInputElement).value })"
                  @blur="patchGroup(g.id, { name: g.name.trim() || '未命名标签组' })"
                />
                <span class="mono shrink-0 text-[10px] text-ui-500">
                  {{ splitTags(g.tags).length }} 个
                </span>
                <button
                  type="button"
                  class="grid size-7 shrink-0 place-items-center rounded-lg text-ui-400 transition hover:bg-danger/15 hover:text-danger"
                  title="删除标签组"
                  @click="removeGroup(g.id)"
                >
                  <Trash2 :size="12.5" />
                </button>
              </div>
              <textarea
                :value="g.tags"
                rows="2"
                class="field w-full resize-none px-2.5 py-1.5 text-[11px] leading-relaxed"
                placeholder="输入话题，空格、逗号或换行分隔（带不带 # 均可，如：#历史 #纪录片 #人物传记）"
                spellcheck="false"
                @input="patchGroup(g.id, { tags: ($event.target as HTMLTextAreaElement).value })"
              />
            </div>
          </div>

          <div
            v-else
            class="rounded-xl border border-dashed border-line px-4 py-8 text-center"
          >
            <p class="text-[11.5px] text-ui-400">当前节点还没有标签组</p>
            <p class="mt-1 text-[10.5px] text-ui-500">
              点击左下角「新建标签组」，为这个发布组件配置专属话题组合。
            </p>
          </div>
        </div>

        <!-- Footer -->
        <div class="flex shrink-0 items-center justify-between border-t border-line px-5 py-3">
          <button
            type="button"
            class="btn h-8 px-3 text-[11px]"
            @click="addGroup"
          >
            <Plus :size="12" />
            新建标签组
          </button>
          <button
            type="button"
            class="btn h-8 border-accent/50 bg-accent/20 px-4 text-[11px] text-accent-hi hover:bg-accent/30"
            @click="emit('close')"
          >
            完成
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
