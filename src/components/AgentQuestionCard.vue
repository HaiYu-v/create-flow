<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { Check, CheckCircle2, HelpCircle, Send, Sparkles } from '@lucide/vue'

export interface AgentQuestionOption {
  label: string
  description?: string
  recommended?: boolean
}

export interface AgentQuestionItem {
  id: string
  question: string
  multiSelect?: boolean
  allowCustom?: boolean
  options: AgentQuestionOption[]
}

export interface AgentQuestionCardData {
  title?: string
  questions: AgentQuestionItem[]
  /** 提交后记录的已选摘要（持久化在消息上，防止重复提交） */
  answeredSummary?: string
}

const props = defineProps<{
  card: AgentQuestionCardData
  disabled?: boolean
}>()

const emit = defineEmits<{
  submit: [payload: { text: string; summary: string }]
}>()

const selections = reactive<Record<string, string[]>>({})
const customInputs = reactive<Record<string, string>>({})
const customExpanded = reactive<Record<string, boolean>>({})
const submittedLocal = ref(false)

const isAnswered = computed(() => Boolean(props.card.answeredSummary) || submittedLocal.value)

/** 单题单选模式：点击选项即可直接一步发送 */
const isOneClickMode = computed(
  () =>
    props.card.questions.length === 1 &&
    !props.card.questions[0].multiSelect &&
    !customExpanded[props.card.questions[0].id],
)

function getSelected(qId: string): string[] {
  return selections[qId] ?? []
}

function isOptionSelected(qId: string, label: string): boolean {
  return getSelected(qId).includes(label)
}

function onOptionClick(q: AgentQuestionItem, opt: AgentQuestionOption) {
  if (isAnswered.value || props.disabled) return
  if (isOneClickMode.value) {
    selections[q.id] = [opt.label]
    submitAnswers()
    return
  }
  const cur = [...getSelected(q.id)]
  if (q.multiSelect) {
    const idx = cur.indexOf(opt.label)
    if (idx >= 0) cur.splice(idx, 1)
    else cur.push(opt.label)
    selections[q.id] = cur
  } else {
    selections[q.id] = [opt.label]
  }
}

const canSubmit = computed(() => {
  if (isAnswered.value || props.disabled) return false
  return props.card.questions.some((q) => {
    const picked = getSelected(q.id).length > 0
    const custom = (customInputs[q.id] ?? '').trim().length > 0
    return picked || custom
  })
})

function submitAnswers() {
  if (!canSubmit.value) return
  const lines: string[] = []
  const summaryParts: string[] = []

  for (const q of props.card.questions) {
    const picked = getSelected(q.id)
    const custom = (customInputs[q.id] ?? '').trim()
    const combined = [...picked, ...(custom ? [custom] : [])]
    if (combined.length === 0) continue
    const answerText = combined.join('、')
    if (props.card.questions.length === 1) {
      lines.push(answerText)
      summaryParts.push(answerText)
    } else {
      lines.push(`- ${q.question}：${answerText}`)
      summaryParts.push(`${q.question} → ${answerText}`)
    }
  }

  const text = lines.join('\n').trim()
  if (!text) return
  submittedLocal.value = true
  emit('submit', { text, summary: summaryParts.join('；') })
}
</script>

<template>
  <!-- 智能体交互式选项提问卡片 -->
  <div class="nodrag nopan mt-2 rounded-xl bg-ui-900/90 p-3 text-[11.5px]" @mousedown.stop>
    <!-- 已回答折叠态 -->
    <div v-if="isAnswered" class="flex items-center gap-2 text-[11px] text-ui-400">
      <span class="flex size-4 shrink-0 items-center justify-center text-emerald-400">
        <CheckCircle2 :size="13" />
      </span>
      <span class="truncate">已选择：{{ card.answeredSummary || '已提交' }}</span>
    </div>

    <!-- 待选择交互态 -->
    <div v-else class="space-y-3">
      <div v-if="card.title" class="flex items-center gap-1.5 text-[11.5px] font-medium text-ui-100">
        <span class="flex size-4 shrink-0 items-center justify-center text-accent-hi">
          <HelpCircle :size="12.5" />
        </span>
        <span>{{ card.title }}</span>
      </div>

      <div v-for="(q, qi) in card.questions" :key="q.id" class="space-y-1.5">
        <div class="flex items-center justify-between gap-2">
          <div class="font-medium text-ui-200">
            <span v-if="card.questions.length > 1" class="mr-1 text-ui-500">{{ qi + 1 }}.</span>
            {{ q.question }}
          </div>
          <span
            v-if="q.multiSelect"
            class="shrink-0 rounded-full bg-[var(--overlay-soft)] px-1.5 py-0.5 text-[9.5px] text-ui-400"
          >
            可多选
          </span>
        </div>

        <!-- 选项列表 -->
        <div class="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          <button
            v-for="opt in q.options"
            :key="opt.label"
            type="button"
            class="group flex items-start gap-2 rounded-lg px-2.5 py-2 text-left transition"
            :class="
              isOptionSelected(q.id, opt.label)
                ? 'bg-accent/20 text-ui-100'
                : 'bg-ui-950/75 text-ui-200 hover:bg-[var(--overlay-hover)]'
            "
            :disabled="disabled"
            @click="onOptionClick(q, opt)"
          >
            <span
              class="mt-0.5 flex size-3.5 shrink-0 items-center justify-center rounded text-[9px] transition"
              :class="
                isOptionSelected(q.id, opt.label)
                  ? 'bg-accent text-white'
                  : 'bg-[var(--overlay-soft)] text-transparent group-hover:bg-[var(--overlay-hover)]'
              "
            >
              <Check :size="10" />
            </span>

            <span class="min-w-0 flex-1">
              <span class="flex items-center gap-1.5 font-medium leading-snug">
                <span class="truncate">{{ opt.label }}</span>
                <span
                  v-if="opt.recommended"
                  class="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-accent/20 px-1.5 py-0.5 text-[9px] text-accent-hi"
                >
                  <Sparkles :size="8.5" />
                  推荐
                </span>
              </span>
              <span
                v-if="opt.description"
                class="mt-0.5 block text-[10.5px] leading-snug text-ui-400"
              >
                {{ opt.description }}
              </span>
            </span>
          </button>
        </div>

        <!-- 自定义输入补充 -->
        <div v-if="q.allowCustom !== false" class="pt-0.5">
          <div v-if="customExpanded[q.id]" class="flex items-center gap-1.5">
            <input
              v-model="customInputs[q.id]"
              type="text"
              class="field h-7 min-w-0 flex-1 rounded-lg px-2.5 text-[11px]"
              placeholder="输入你的自定义想法或补充要求…"
              :disabled="disabled"
              @keydown.enter.prevent="submitAnswers"
            />
          </div>
          <button
            v-else
            type="button"
            class="text-[10.5px] text-ui-500 transition hover:text-ui-200"
            @click="customExpanded[q.id] = true"
          >
            + 其他 / 自定义输入
          </button>
        </div>
      </div>

      <!-- 多题、多选或展开自定义输入时显示提交按钮 -->
      <div v-if="!isOneClickMode" class="flex justify-end pt-1">
        <a-button
          type="primary"
          size="small"
          :disabled="!canSubmit"
          @click="submitAnswers"
        >
          <template #icon><Send :size="11" /></template>
          提交选择
        </a-button>
      </div>
    </div>
  </div>
</template>
