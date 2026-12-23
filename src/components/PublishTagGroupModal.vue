<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { Plus, Tags, Trash2 } from '@lucide/vue'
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
  <!-- 发布标签组管理弹窗 -->
  <a-modal
    :open="open"
    :width="560"
    centered
    :destroy-on-close="false"
    @cancel="emit('close')"
  >
    <template #title>
      <div class="flex items-center gap-2">
        <Tags :size="15" class="text-accent-hi" />
        <span>标签组管理 · {{ platformTitle }}</span>
      </div>
    </template>

    <!-- 内容区 -->
    <div class="max-h-[min(520px,calc(100vh-180px))] space-y-3 overflow-y-auto py-1">
      <!-- 最终生效话题预览 -->
      <div class="rounded-xl border border-line bg-ui-900/60 px-3 py-2.5">
        <div class="flex items-center justify-between text-[10.5px] text-ui-400">
          <span>当前生效话题（已启用标签组，自动去重）</span>
          <span class="mono text-ui-300">{{ resolvedTags.length }} 个</span>
        </div>
        <div v-if="resolvedTags.length > 0" class="mt-2 flex flex-wrap gap-1.5">
          <a-tag
            v-for="tag in resolvedTags"
            :key="tag"
            color="processing"
            class="m-0 text-[10.5px]"
          >
            {{ tag }}
          </a-tag>
        </div>
        <div v-else class="mt-1.5 text-[10.5px] text-ui-500">
          暂无生效话题，请在下方新建并启用标签组
        </div>
      </div>

      <!-- 标签组列表 -->
      <div v-if="groups.length > 0" class="space-y-2.5">
        <div
          v-for="g in groups"
          :key="g.id"
          class="space-y-2 rounded-xl border border-line bg-ui-900/50 p-3"
          :class="!g.enabled && 'opacity-65'"
        >
          <div class="flex items-center gap-2">
            <a-checkbox
              :checked="g.enabled"
              title="启用 / 停用该标签组"
              @change="(e: any) => patchGroup(g.id, { enabled: Boolean(e.target.checked) })"
            />
            <a-input
              :value="g.name"
              size="small"
              class="min-w-0 flex-1 font-medium"
              placeholder="标签组名称（如：历史类 / 引流类）"
              :spellcheck="false"
              @update:value="(val: string) => patchGroup(g.id, { name: val })"
              @blur="patchGroup(g.id, { name: g.name.trim() || '未命名标签组' })"
            />
            <span class="mono shrink-0 text-[10px] text-ui-500">
              {{ splitTags(g.tags).length }} 个
            </span>
            <a-button
              type="text"
              danger
              size="small"
              title="删除标签组"
              class="flex items-center justify-center"
              @click="removeGroup(g.id)"
            >
              <template #icon><Trash2 :size="12.5" /></template>
            </a-button>
          </div>
          <a-textarea
            :value="g.tags"
            :rows="2"
            size="small"
            class="w-full text-[11px] leading-relaxed"
            placeholder="输入话题，空格、逗号或换行分隔（带不带 # 均可，如：#历史 #纪录片 #人物传记）"
            :spellcheck="false"
            @update:value="(val: string) => patchGroup(g.id, { tags: val })"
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

    <!-- 底部操作栏 -->
    <template #footer>
      <div class="flex items-center justify-between">
        <a-button size="small" class="inline-flex items-center gap-1" @click="addGroup">
          <template #icon><Plus :size="12" /></template>
          新建标签组
        </a-button>
        <a-button type="primary" size="small" @click="emit('close')">
          完成
        </a-button>
      </div>
    </template>
  </a-modal>
</template>
