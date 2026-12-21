<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Edit3,
  Eraser,
  ExternalLink,
  Eye,
  GitBranchPlus,
  Leaf,
  Link2,
  Lock,
  Plus,
  Trash2,
  Unlock,
} from '@lucide/vue'
import MarkdownRenderer from '@/components/MarkdownRenderer.vue'
import {
  ARGUMENT_RELATION_META,
  ARGUMENT_ROLE_META,
  type ArgumentDagData,
  type ArgumentEvidence,
  type ArgumentNodeRole,
  type ArgumentRelationType,
  type AtomicArgumentNode,
} from '@/types/argumentDag'
import { genArgumentId, wouldCreateCycle } from '@/utils/argumentDag'
import { focusTextareaAtOffset, resolveDblClickOffset } from '@/utils/dblclickCaret'
import { useToastStore } from '@/stores/useToastStore'

const props = defineProps<{
  dag: ArgumentDagData
  selectedId: string | null
}>()

const emit = defineEmits<{
  (e: 'update-node', node: AtomicArgumentNode): void
  (e: 'add-child', parentId: string): void
  (e: 'delete-node', nodeId: string): void
  (e: 'add-link', payload: { source: string; target: string; relation: ArgumentRelationType; label?: string }): void
  (e: 'delete-link', linkId: string): void
  (e: 'select', nodeId: string): void
}>()

const toast = useToastStore()

const node = computed<AtomicArgumentNode | null>(() => {
  if (!props.selectedId) return null
  return props.dag.nodes.find((n) => n.id === props.selectedId) ?? null
})

const nodeMap = computed(() => new Map(props.dag.nodes.map((n) => [n.id, n])))

const incomingLinks = computed(() =>
  node.value ? props.dag.links.filter((l) => l.target === node.value!.id) : [],
)
const outgoingLinks = computed(() =>
  node.value ? props.dag.links.filter((l) => l.source === node.value!.id) : [],
)

const candidateTargets = computed(() => {
  if (!node.value) return []
  return props.dag.nodes.filter((n) => n.id !== node.value!.id)
})

const roleTabs: Array<{ value: ArgumentNodeRole; label: string; color: string }> = [
  { value: 'claim', label: '分论', color: ARGUMENT_ROLE_META.claim.color },
  { value: 'evidence', label: '事实', color: ARGUMENT_ROLE_META.evidence.color },
  { value: 'counter', label: '反驳', color: ARGUMENT_ROLE_META.counter.color },
  { value: 'conclusion', label: '结论', color: ARGUMENT_ROLE_META.conclusion.color },
]

function selectRoleTab(role: ArgumentNodeRole) {
  if (!node.value || node.value.locked) return
  patchNode({
    role,
    kind: role === 'evidence' ? 'fact' : 'argument',
  })
}

const relationOptions = Object.entries(ARGUMENT_RELATION_META).map(([value, meta]) => ({
  value: value as ArgumentRelationType,
  label: meta.label,
}))

// 新增关系连线表单状态
const showAddLink = ref(false)
const newLinkTarget = ref<string | undefined>(undefined)
const newLinkRelation = ref<ArgumentRelationType>('support')
const newLinkLabel = ref('')
// 论述 Markdown 编辑/预览切换（默认预览，双击进入编辑并定位到鼠标所在行，失焦保存）
const editingElaboration = ref(false)
const elaborationDraft = ref('')
const elaborationInputRef = ref<unknown>(null)

function startEditElaboration(ev?: MouseEvent) {
  if (!node.value || node.value.locked) return
  const raw = node.value.elaboration ?? ''
  const offset = resolveDblClickOffset(ev, raw)
  elaborationDraft.value = raw
  editingElaboration.value = true
  nextTick(() => {
    focusTextareaAtOffset(elaborationInputRef.value, offset)
  })
}

function commitElaboration() {
  if (!editingElaboration.value) return
  const current = node.value
  editingElaboration.value = false
  if (current && !current.locked && elaborationDraft.value !== current.elaboration) {
    patchNode({ elaboration: elaborationDraft.value })
  }
}

// 数据验实项编辑态（默认预览，双击进入编辑，失焦保存）
const editingEvidenceId = ref<string | null>(null)
const evidenceDraft = ref('')
const evidenceInputRef = ref<unknown>(null)

function startEditEvidence(ev: ArgumentEvidence, mouseEv?: MouseEvent) {
  if (!node.value || node.value.locked) return
  const raw = ev.content ?? ''
  const offset = resolveDblClickOffset(mouseEv, raw)
  evidenceDraft.value = raw
  editingEvidenceId.value = ev.id
  nextTick(() => {
    const target = Array.isArray(evidenceInputRef.value)
      ? evidenceInputRef.value[0]
      : evidenceInputRef.value
    focusTextareaAtOffset(target, offset)
  })
}

function commitEvidence(ev: ArgumentEvidence) {
  if (editingEvidenceId.value !== ev.id) return
  editingEvidenceId.value = null
  if (!node.value || node.value.locked) return
  if (evidenceDraft.value !== ev.content) {
    updateEvidence(ev.id, { content: evidenceDraft.value })
  }
}

watch(
  () => props.selectedId,
  () => {
    showAddLink.value = false
    newLinkTarget.value = undefined
    newLinkLabel.value = ''
    editingElaboration.value = false
    editingEvidenceId.value = null
  },
)

const isFactNode = computed(() => node.value?.kind === 'fact')

function patchNode(patch: Partial<AtomicArgumentNode>) {
  if (!node.value) return
  emit('update-node', { ...node.value, ...patch })
}

function clearNodeContent() {
  if (!node.value || node.value.locked) return
  patchNode({
    elaboration: '',
    evidences: [],
    narrativeRole: '',
    transitionHint: '',
  })
  editingElaboration.value = false
  toast.push('info', '已清空节点内容', '节点名已保留')
}

function resolveEvidenceUrl(ev: ArgumentEvidence): string {
  const u = (ev.url ?? '').trim()
  if (u) return /^https?:\/\//i.test(u) ? u : `https://${u}`
  const s = (ev.source ?? '').trim()
  if (/^https?:\/\//i.test(s)) return s
  return ''
}

function addEvidence(status: 'verified' | 'pending' = 'verified') {
  if (!node.value || node.value.locked) return
  const next: ArgumentEvidence = {
    id: genArgumentId('ev'),
    content: '',
    source: '',
    url: '',
    status,
  }
  patchNode({ evidences: [...node.value.evidences, next] })
  // 新增条目后直接进入编辑态，方便输入
  startEditEvidence(next)
}

function updateEvidence(evId: string, patch: Partial<ArgumentEvidence>) {
  if (!node.value || node.value.locked) return
  patchNode({
    evidences: node.value.evidences.map((e) => (e.id === evId ? { ...e, ...patch } : e)),
  })
}

function removeEvidence(evId: string) {
  if (!node.value || node.value.locked) return
  patchNode({
    evidences: node.value.evidences.filter((e) => e.id !== evId),
  })
}

function submitAddLink() {
  if (!node.value || !newLinkTarget.value) return
  if (wouldCreateCycle(props.dag.links, node.value.id, newLinkTarget.value)) {
    toast.push('warning', '无法添加连线', '该连线会形成闭环，请保持无环图结构')
    return
  }
  const exists = props.dag.links.some(
    (l) =>
      l.source === node.value!.id &&
      l.target === newLinkTarget.value &&
      l.relation === newLinkRelation.value,
  )
  if (exists) {
    toast.push('info', '已存在相同的关系连线')
    return
  }
  emit('add-link', {
    source: node.value.id,
    target: newLinkTarget.value,
    relation: newLinkRelation.value,
    ...(newLinkLabel.value.trim() ? { label: newLinkLabel.value.trim() } : {}),
  })
  showAddLink.value = false
  newLinkTarget.value = undefined
  newLinkLabel.value = ''
}
</script>

<template>
  <div
    class="flex h-full min-h-[240px] flex-col overflow-hidden rounded-lg bg-ui-950/70"
    @mousedown.stop
    @wheel.stop
  >
    <!-- 未选中状态 -->
    <div
      v-if="!node"
      class="flex flex-1 flex-col items-center justify-center gap-1.5 px-4 text-center text-[11px] text-ui-500"
    >
      <div>点击左侧 DAG 节点查看原子论点</div>
      <div class="text-[10px] text-ui-600">包含核心主张、阐述、数据支撑与语义连线</div>
    </div>

    <!-- 已选中：原子节点详情与编辑 -->
    <template v-else>
      <!-- 顶部操作栏：左上角节点类型 Tab，右侧操作按钮 -->
      <div class="flex shrink-0 items-center justify-between gap-1.5 bg-ui-900/60 px-2.5 py-1.5">
        <div class="flex min-w-0 items-center gap-0.5 rounded-md bg-ui-950/65 p-0.5">
          <button
            v-for="tab in roleTabs"
            :key="tab.value"
            type="button"
            class="flex shrink-0 items-center justify-center gap-1 rounded px-1.5 py-0.5 text-[10px] transition disabled:cursor-not-allowed disabled:opacity-50"
            :class="
              node.role === tab.value
                ? 'bg-[var(--overlay-hover)] font-medium text-ui-100 shadow-sm'
                : 'text-ui-400 hover:bg-[var(--overlay-soft)] hover:text-ui-200'
            "
            :title="ARGUMENT_ROLE_META[tab.value].label"
            :disabled="node.locked"
            @click.stop="selectRoleTab(tab.value)"
          >
            <span
              class="inline-block size-1.5 shrink-0 rounded-full"
              :style="{ backgroundColor: tab.color }"
            />
            <span>{{ tab.label }}</span>
          </button>
        </div>

        <div class="flex shrink-0 items-center gap-0.5">
          <a-tooltip :title="node.isLeaf ? '已设为叶点，不能再细分' : '添加子节点'">
            <a-button
              type="text"
              size="small"
              class="flex items-center justify-center gap-0.5 text-[10.5px]"
              :disabled="node.isLeaf"
              @click.stop="emit('add-child', node.id)"
            >
              <GitBranchPlus :size="12" />
              <span>子节点</span>
            </a-button>
          </a-tooltip>

          <a-tooltip :title="node.isLeaf ? '取消叶点（允许继续细分）' : '设为叶点（不能再往下细分）'">
            <a-button
              type="text"
              size="small"
              class="flex items-center justify-center"
              :class="node.isLeaf ? 'text-emerald-400' : 'text-ui-400'"
              :disabled="node.locked"
              @click.stop="patchNode({ isLeaf: !node.isLeaf })"
            >
              <Leaf :size="12" />
            </a-button>
          </a-tooltip>

          <a-tooltip :title="node.locked ? '解锁节点' : '锁定节点（锁定后不能再修改）'">
            <a-button
              type="text"
              size="small"
              class="flex items-center justify-center"
              :class="node.locked ? 'text-warn' : 'text-ui-400'"
              @click.stop="patchNode({ locked: !node.locked })"
            >
              <Lock v-if="node.locked" :size="12" />
              <Unlock v-else :size="12" />
            </a-button>
          </a-tooltip>

          <a-tooltip title="清空节点内容（保留节点名）">
            <a-button
              type="text"
              size="small"
              class="flex items-center justify-center text-ui-400 hover:text-warn"
              :disabled="node.locked"
              @click.stop="clearNodeContent"
            >
              <Eraser :size="12" />
            </a-button>
          </a-tooltip>

          <a-tooltip title="删除节点">
            <a-button
              type="text"
              danger
              size="small"
              class="flex items-center justify-center"
              :disabled="node.locked"
              @click.stop="emit('delete-node', node.id)"
            >
              <Trash2 :size="12" />
            </a-button>
          </a-tooltip>
        </div>
      </div>

      <!-- 主体滚动内容区 -->
      <div class="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-2.5">
        <!-- 节点名 -->
        <div class="flex flex-col gap-1">
          <span class="text-[10px] font-medium text-ui-400">节点名</span>
          <a-input
            :value="node.title"
            size="small"
            :disabled="node.locked"
            placeholder="请输入节点名称"
            @update:value="(v: string) => patchNode({ title: v })"
          />
        </div>

        <!-- 节点内容（Markdown 渲染，双击进入编辑并定位行，失焦保存） -->
        <div class="flex flex-col gap-1">
          <div class="flex items-center justify-between gap-1">
            <span class="text-[10px] font-medium text-ui-400">节点内容</span>
            <button
              v-if="!node.locked"
              type="button"
              class="inline-flex items-center justify-center gap-0.5 rounded bg-[var(--overlay-soft)] px-1.5 py-0.5 text-[9.5px] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
              @mousedown.prevent
              @click.stop="editingElaboration ? commitElaboration() : startEditElaboration()"
            >
              <Eye v-if="editingElaboration" :size="10" />
              <Edit3 v-else :size="10" />
              <span>{{ editingElaboration ? '预览' : '编辑' }}</span>
            </button>
          </div>

          <a-textarea
            v-if="editingElaboration && !node.locked"
            ref="elaborationInputRef"
            v-model:value="elaborationDraft"
            :auto-size="{ minRows: 4, maxRows: 10 }"
            size="small"
            class="font-mono text-[11px]"
            placeholder="支持 Markdown 格式，失焦自动保存…"
            @blur="commitElaboration"
          />
          <div
            v-else
            class="min-h-[64px] select-text rounded-md bg-ui-900/55 px-2.5 py-2 text-[11px] leading-relaxed text-ui-200 transition"
            :class="!node.locked ? 'cursor-text hover:bg-ui-900/75' : ''"
            :title="!node.locked ? '双击编辑' : undefined"
            @dblclick.stop="startEditElaboration"
          >
            <MarkdownRenderer v-if="node.elaboration.trim()" :source="node.elaboration" />
            <span v-else class="text-[10.5px] text-ui-500">
              {{ node.locked ? '暂无内容' : '双击编辑节点内容（支持 Markdown）' }}
            </span>
          </div>
        </div>

        <!-- 数据验实（仅「事实」节点需要） -->
        <div v-if="isFactNode" class="flex flex-col gap-1.5">
          <div class="flex items-center justify-between gap-1">
            <span class="text-[10px] font-medium text-ui-400">
              数据验实 ({{ node.evidences.length }})
            </span>
            <div class="flex items-center gap-1">
              <button
                type="button"
                class="inline-flex items-center justify-center gap-0.5 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-400 transition hover:bg-emerald-500/25 disabled:opacity-40"
                :disabled="node.locked"
                @click.stop="addEvidence('verified')"
              >
                <Plus :size="10" />
                <span>已验实</span>
              </button>
              <button
                type="button"
                class="inline-flex items-center justify-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-400 transition hover:bg-amber-500/25 disabled:opacity-40"
                :disabled="node.locked"
                @click.stop="addEvidence('pending')"
              >
                <Clock :size="10" />
                <span>待补充</span>
              </button>
            </div>
          </div>

          <div
            v-if="node.evidences.length === 0"
            class="rounded-md bg-ui-900/50 px-2.5 py-2 text-[10.5px] text-ui-500"
          >
            暂无数据验实记录，可添加一句话验实方法与数据来源
          </div>

          <div v-else class="flex flex-col gap-1.5">
            <div
              v-for="ev in node.evidences"
              :key="ev.id"
              class="flex flex-col gap-1 rounded-md bg-ui-900/65 p-2"
            >
              <div class="flex items-center justify-between gap-1">
                <div class="flex min-w-0 items-center gap-1.5">
                  <button
                    type="button"
                    class="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[9.5px] transition"
                    :class="
                      ev.status === 'pending'
                        ? 'bg-amber-500/20 text-amber-400'
                        : 'bg-emerald-500/20 text-emerald-400'
                    "
                    :disabled="node.locked"
                    @click.stop="
                      updateEvidence(ev.id, {
                        status: ev.status === 'pending' ? 'verified' : 'pending',
                      })
                    "
                  >
                    <Clock v-if="ev.status === 'pending'" :size="10" />
                    <CheckCircle2 v-else :size="10" />
                    <span>{{ ev.status === 'pending' ? '待补充' : '已验实' }}</span>
                  </button>

                  <a
                    v-if="resolveEvidenceUrl(ev)"
                    :href="resolveEvidenceUrl(ev)"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="inline-flex min-w-0 items-center gap-0.5 truncate rounded bg-accent/15 px-1.5 py-0.5 text-[9.5px] text-accent-hi transition hover:bg-accent/30"
                    :title="`跳转来源：${resolveEvidenceUrl(ev)}`"
                    @click.stop
                  >
                    <span class="truncate">{{ ev.source || '查看来源' }}</span>
                    <ExternalLink :size="9.5" class="shrink-0" />
                  </a>
                  <span
                    v-else-if="ev.source"
                    class="inline-flex min-w-0 items-center truncate rounded bg-[var(--overlay-soft)] px-1.5 py-0.5 text-[9.5px] text-ui-300"
                    :title="ev.source"
                  >
                    {{ ev.source }}
                  </span>
                </div>

                <button
                  type="button"
                  class="flex size-5 shrink-0 items-center justify-center rounded text-ui-500 transition hover:bg-danger/15 hover:text-danger disabled:opacity-35"
                  :disabled="node.locked"
                  @click.stop="removeEvidence(ev.id)"
                >
                  <Trash2 :size="11" />
                </button>
              </div>

              <a-textarea
                v-if="editingEvidenceId === ev.id && !node.locked"
                ref="evidenceInputRef"
                v-model:value="evidenceDraft"
                :auto-size="{ minRows: 1, maxRows: 4 }"
                size="small"
                :placeholder="ev.status === 'pending' ? '一句话描述待如何验实这个数据…' : '一句话描述这个数据怎么验实…'"
                @blur="commitEvidence(ev)"
              />
              <div
                v-else
                class="min-h-[24px] select-text whitespace-pre-wrap break-words rounded px-1.5 py-1 text-[10.5px] leading-relaxed text-ui-200 transition"
                :class="!node.locked ? 'cursor-text hover:bg-[var(--overlay-soft)]' : ''"
                :title="!node.locked ? '双击编辑' : undefined"
                @dblclick.stop="startEditEvidence(ev, $event)"
              >
                <span v-if="ev.content.trim()">{{ ev.content }}</span>
                <span v-else class="text-ui-500">
                  {{ node.locked ? '暂无验实描述' : '双击填写一句话验实描述' }}
                </span>
              </div>
            </div>
          </div>
        </div>

        <!-- 关系连线（跨分支与父子） -->
        <div class="flex flex-col gap-1.5">
          <div class="flex items-center justify-between gap-1">
            <span class="text-[10px] font-medium text-ui-400">
              关系连线 ({{ incomingLinks.length + outgoingLinks.length }})
            </span>
            <button
              type="button"
              class="inline-flex items-center justify-center gap-0.5 rounded bg-[var(--overlay-soft)] px-1.5 py-0.5 text-[10px] text-ui-300 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100 disabled:opacity-40"
              :disabled="candidateTargets.length === 0"
              @click.stop="showAddLink = !showAddLink"
            >
              <Link2 :size="10" />
              <span>新增连线</span>
            </button>
          </div>

          <!-- 新增连线表单 -->
          <div v-if="showAddLink" class="flex flex-col gap-1.5 rounded-md bg-ui-900/80 p-2">
            <div class="flex items-center gap-1.5">
              <a-select
                v-model:value="newLinkRelation"
                size="small"
                class="w-[92px] shrink-0"
                :options="relationOptions"
              />
              <a-select
                v-model:value="newLinkTarget"
                size="small"
                class="min-w-0 flex-1"
                placeholder="选择目标论点"
                show-search
                :filter-option="
                  (input: string, opt: any) =>
                    String(opt?.label ?? '').toLowerCase().includes(input.toLowerCase())
                "
                :options="candidateTargets.map((n) => ({ value: n.id, label: n.title }))"
              />
            </div>
            <div class="flex items-center gap-1.5">
              <a-input
                v-model:value="newLinkLabel"
                size="small"
                placeholder="可选：自定义连线语义说明"
                @press-enter="submitAddLink"
              />
              <a-button size="small" type="primary" :disabled="!newLinkTarget" @click="submitAddLink">
                确定
              </a-button>
            </div>
          </div>

          <!-- 入边与出边列表 -->
          <div
            v-if="incomingLinks.length > 0 || outgoingLinks.length > 0"
            class="flex flex-col gap-1"
          >
            <div
              v-for="l in outgoingLinks"
              :key="l.id"
              class="flex items-center gap-1.5 rounded-md bg-ui-900/55 px-2 py-1 text-[10.5px]"
            >
              <span
                class="shrink-0 rounded px-1 py-0.2 text-[9.5px]"
                :style="{
                  color: ARGUMENT_RELATION_META[l.relation]?.color,
                  backgroundColor: 'rgba(255,255,255,0.05)',
                }"
              >
                {{ l.label || ARGUMENT_RELATION_META[l.relation]?.label }}
              </span>
              <ArrowRight :size="10" class="shrink-0 text-ui-500" />
              <button
                type="button"
                class="min-w-0 flex-1 line-clamp-2 break-words text-left leading-snug text-ui-200 transition hover:text-accent-hi"
                :title="nodeMap.get(l.target)?.title ?? l.target"
                @click.stop="emit('select', l.target)"
              >
                {{ nodeMap.get(l.target)?.title ?? l.target }}
              </button>
              <button
                type="button"
                class="flex size-4 shrink-0 items-center justify-center rounded text-ui-500 hover:text-danger"
                @click.stop="emit('delete-link', l.id)"
              >
                <Trash2 :size="10" />
              </button>
            </div>

            <div
              v-for="l in incomingLinks"
              :key="l.id"
              class="flex items-center gap-1.5 rounded-md bg-ui-900/40 px-2 py-1 text-[10.5px]"
            >
              <button
                type="button"
                class="min-w-0 flex-1 line-clamp-2 break-words text-left leading-snug text-ui-300 transition hover:text-accent-hi"
                :title="nodeMap.get(l.source)?.title ?? l.source"
                @click.stop="emit('select', l.source)"
              >
                {{ nodeMap.get(l.source)?.title ?? l.source }}
              </button>
              <ArrowRight :size="10" class="shrink-0 text-ui-500" />
              <span
                class="shrink-0 rounded px-1 py-0.2 text-[9.5px]"
                :style="{
                  color: ARGUMENT_RELATION_META[l.relation]?.color,
                  backgroundColor: 'rgba(255,255,255,0.05)',
                }"
              >
                {{ l.label || ARGUMENT_RELATION_META[l.relation]?.label }}
              </span>
              <button
                type="button"
                class="flex size-4 shrink-0 items-center justify-center rounded text-ui-500 hover:text-danger"
                @click.stop="emit('delete-link', l.id)"
              >
                <Trash2 :size="10" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>
