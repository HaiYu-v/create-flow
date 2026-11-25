<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { Check, ChevronDown } from '@lucide/vue'

export interface ComboOption {
  value: string
  label?: string
  hint?: string
}

const props = withDefaults(
  defineProps<{
    modelValue: string
    options: Array<string | ComboOption>
    placeholder?: string
    menuTitle?: string
    inputClass?: string
    minMenuWidth?: number
    filterable?: boolean
  }>(),
  {
    placeholder: '',
    menuTitle: '',
    inputClass: '',
    minMenuWidth: 168,
    filterable: true,
  },
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void
  (e: 'select', value: string): void
}>()

const rootRef = ref<HTMLElement | null>(null)
const inputRef = ref<HTMLInputElement | null>(null)
const open = ref(false)
const showAll = ref(false)
const activeIdx = ref(-1)
const menuStyle = ref<Record<string, string>>({})

const normalizedOptions = computed<ComboOption[]>(() =>
  props.options.map((opt) => (typeof opt === 'string' ? { value: opt, label: opt } : opt)),
)

const filteredOptions = computed<ComboOption[]>(() => {
  if (!props.filterable || showAll.value) return normalizedOptions.value
  const q = props.modelValue.trim().toLowerCase()
  if (!q) return normalizedOptions.value
  const matches = normalizedOptions.value.filter(
    (o) =>
      o.value.toLowerCase().includes(q) ||
      (o.label && o.label.toLowerCase().includes(q)) ||
      (o.hint && o.hint.toLowerCase().includes(q)),
  )
  return matches.length > 0 ? matches : normalizedOptions.value
})

function updatePosition() {
  const el = rootRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  const minW = Math.max(Math.round(rect.width), props.minMenuWidth)
  const spaceBelow = window.innerHeight - rect.bottom
  const placeAbove = spaceBelow < 220 && rect.top > spaceBelow

  const style: Record<string, string> = {
    minWidth: `${minW}px`,
    left: `${Math.max(8, Math.min(Math.round(rect.left), window.innerWidth - minW - 8))}px`,
  }
  if (placeAbove) {
    style.bottom = `${Math.max(8, Math.round(window.innerHeight - rect.top + 4))}px`
  } else {
    style.top = `${Math.round(rect.bottom + 4)}px`
  }
  menuStyle.value = style
}

function openMenu(all = false) {
  showAll.value = all
  updatePosition()
  open.value = true
  activeIdx.value = filteredOptions.value.findIndex(
    (o) => o.value.toLowerCase() === props.modelValue.trim().toLowerCase(),
  )
}

function closeMenu() {
  open.value = false
  showAll.value = false
  activeIdx.value = -1
}

function toggleMenu() {
  if (open.value) {
    closeMenu()
  } else {
    openMenu(true)
    inputRef.value?.focus()
  }
}

function onInput(ev: Event) {
  const val = (ev.target as HTMLInputElement).value
  emit('update:modelValue', val)
  showAll.value = false
  if (!open.value) openMenu(false)
}

function pick(val: string) {
  emit('update:modelValue', val)
  emit('select', val)
  closeMenu()
}

function onKeyDown(ev: KeyboardEvent) {
  if (ev.key === 'ArrowDown') {
    ev.preventDefault()
    if (!open.value) {
      openMenu(true)
      return
    }
    const len = filteredOptions.value.length
    if (len > 0) activeIdx.value = (activeIdx.value + 1) % len
  } else if (ev.key === 'ArrowUp') {
    ev.preventDefault()
    if (!open.value) return
    const len = filteredOptions.value.length
    if (len > 0) activeIdx.value = (activeIdx.value - 1 + len) % len
  } else if (ev.key === 'Enter' && open.value && activeIdx.value >= 0) {
    const opt = filteredOptions.value[activeIdx.value]
    if (opt) {
      ev.preventDefault()
      pick(opt.value)
    }
  } else if (ev.key === 'Escape' && open.value) {
    ev.stopPropagation()
    closeMenu()
  }
}

function handleGlobalMouseDown(ev: MouseEvent) {
  if (!open.value) return
  const target = ev.target as HTMLElement | null
  if (!target) {
    closeMenu()
    return
  }
  if (rootRef.value?.contains(target) || target.closest('[data-combo-menu]')) return
  closeMenu()
}

function handleGlobalWheel(ev: WheelEvent) {
  if (!open.value) return
  const target = ev.target as HTMLElement | null
  if (target?.closest('[data-combo-menu]')) return
  closeMenu()
}

watch(open, (val) => {
  if (val) {
    window.addEventListener('mousedown', handleGlobalMouseDown, true)
    window.addEventListener('wheel', handleGlobalWheel, { capture: true, passive: true })
    window.addEventListener('resize', closeMenu)
  } else {
    window.removeEventListener('mousedown', handleGlobalMouseDown, true)
    window.removeEventListener('wheel', handleGlobalWheel, true)
    window.removeEventListener('resize', closeMenu)
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('mousedown', handleGlobalMouseDown, true)
  window.removeEventListener('wheel', handleGlobalWheel, true)
  window.removeEventListener('resize', closeMenu)
})
</script>

<template>
  <div ref="rootRef" class="relative">
    <input
      ref="inputRef"
      :value="modelValue"
      :placeholder="placeholder"
      spellcheck="false"
      class="nodrag nopan field mono h-[22px] w-full pl-1.5 pr-5 text-[10px]"
      :class="[inputClass, open ? '!border-accent/70' : '']"
      @mousedown.stop
      @focus="openMenu(false)"
      @input="onInput"
      @keydown="onKeyDown"
    />
    <button
      type="button"
      tabindex="-1"
      class="nodrag nopan absolute inset-y-0 right-0.5 my-auto grid size-[18px] place-items-center rounded text-ui-500 transition hover:bg-[var(--overlay-hover)] hover:text-ui-200"
      :class="open ? 'bg-[var(--overlay-hover)] text-accent-hi' : ''"
      @mousedown.stop.prevent
      @click.stop="toggleMenu"
    >
      <ChevronDown
        :size="10"
        class="transition-transform duration-150"
        :class="open ? 'rotate-180' : ''"
      />
    </button>

    <Teleport to="body">
      <div
        v-if="open"
        data-combo-menu
        class="fixed z-[9999] overflow-hidden rounded-xl border border-line-strong bg-ui-850/98 p-1 shadow-float backdrop-blur-md"
        :style="menuStyle"
        @mousedown.stop.prevent
        @wheel.stop
      >
        <div
          v-if="menuTitle"
          class="border-b border-line px-2 py-1 text-[9.5px] font-medium text-ui-500"
        >
          {{ menuTitle }}
        </div>
        <div class="mt-0.5 max-h-[210px] space-y-0.5 overflow-y-auto">
          <button
            v-for="(opt, idx) in filteredOptions"
            :key="opt.value"
            type="button"
            class="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[11px] transition"
            :class="[
              opt.value.toLowerCase() === modelValue.trim().toLowerCase()
                ? 'bg-accent/14 text-accent-hi'
                : idx === activeIdx
                  ? 'bg-[var(--overlay-hover)] text-ui-100'
                  : 'text-ui-200 hover:bg-[var(--overlay-hover)] hover:text-ui-100',
            ]"
            @mouseenter="activeIdx = idx"
            @click.stop="pick(opt.value)"
          >
            <span class="mono truncate font-medium">{{ opt.label || opt.value }}</span>
            <span class="flex shrink-0 items-center gap-1.5">
              <span v-if="opt.hint" class="text-[9.5px] text-ui-500">{{ opt.hint }}</span>
              <Check
                v-if="opt.value.toLowerCase() === modelValue.trim().toLowerCase()"
                :size="11"
                class="text-accent-hi"
              />
            </span>
          </button>
        </div>
      </div>
    </Teleport>
  </div>
</template>
