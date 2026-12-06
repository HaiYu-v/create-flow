<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  CheckCircle2,
  QrCode,
  RefreshCw,
  Send,
  Unlink,
} from '@lucide/vue'
import BaseNode from '@/nodes/core/BaseNode.vue'
import { useConfirmStore } from '@/stores/useConfirmStore'
import { useGraphStore } from '@/stores/useGraphStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useTaskStore } from '@/stores/useTaskStore'
import { useToastStore } from '@/stores/useToastStore'
import type { GraphNodeData } from '@/types/graph'

interface WechatAccountStatus {
  bound: boolean
  nodeId: string
  baseUrl: string
  ilinkBotId: string
  ilinkUserId: string
  tokenPreview: string
  boundAt: number
  lastFromUserId?: string
  hasContextToken: boolean
  lastMessageText?: string
  lastMessageAt?: number
}

const props = defineProps<{
  id: string
  data: GraphNodeData
  selected?: boolean
}>()

const graph = useGraphStore()
const settings = useSettingsStore()
const tasks = useTaskStore()
const confirm = useConfirmStore()
const toast = useToastStore()

const accountKey = computed(() => {
  const saved = String(props.data.widgets.accountKey ?? '').trim()
  return saved || props.id
})

const baseUrl = computed({
  get: () => String(props.data.widgets.baseUrl ?? 'https://ilinkai.weixin.qq.com'),
  set: (v: string) => graph.updateWidget(props.id, 'baseUrl', v),
})

const account = ref<WechatAccountStatus>({
  bound: false,
  nodeId: props.id,
  baseUrl: 'https://ilinkai.weixin.qq.com',
  ilinkBotId: '',
  ilinkUserId: '',
  tokenPreview: '',
  boundAt: 0,
  hasContextToken: false,
})

const loadingStatus = ref(false)
const pulling = ref(false)
const sending = ref(false)
const testText = ref('')
const autoListen = ref(false)
let listenLoopActive = false

function syncMessageToNodeOutput(text?: string) {
  const clean = (text ?? '').trim()
  if (!clean) return
  const node = graph.nodes.find((n) => n.id === props.id)
  if (node) {
    node.data.outputs = { ...(node.data.outputs ?? {}), TEXT: clean }
    node.data.previewText = clean.slice(0, 200)
  }
}

function hasDownstreamEdges(): boolean {
  return graph.edges.some((e) => e.source === props.id)
}

async function runAutoListenLoop() {
  if (listenLoopActive) return
  listenLoopActive = true
  try {
    while (autoListen.value && account.value.bound) {
      try {
        const resp = await fetch(`${settings.normalizedUrl}/api/wechat/updates`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ nodeId: accountKey.value }),
        })
        if (!autoListen.value) break
        if (resp.ok) {
          const data = (await resp.json().catch(() => ({}))) as {
            messages?: Array<{ text: string }>
            account?: WechatAccountStatus
          }
          if (data.account) account.value = data.account
          const incoming = (data.messages ?? []).map((m) => m.text).filter(Boolean)
          if (incoming.length > 0) {
            const latest = incoming[incoming.length - 1]
            syncMessageToNodeOutput(latest)
            toast.push('info', '收到微信消息', latest.slice(0, 80))
            if (hasDownstreamEdges() && tasks.status !== 'running') {
              void tasks.runFromNode(props.id)
            }
          }
        } else {
          await new Promise((r) => setTimeout(r, 2500))
        }
      } catch {
        await new Promise((r) => setTimeout(r, 2500))
      }
      await new Promise((r) => setTimeout(r, 600))
    }
  } finally {
    listenLoopActive = false
  }
}

function onToggleAutoListen(checked: boolean) {
  autoListen.value = checked
  if (checked && account.value.bound) {
    void runAutoListenLoop()
  }
}

// 扫码绑定弹窗状态
const qrModalOpen = ref(false)
const qrLoading = ref(false)
const qrCodeToken = ref('')
const qrUrl = ref('')
const qrState = ref<'wait' | 'scaned' | 'confirmed' | 'expired'>('wait')
let pollActive = false

const qrAntStatus = computed<'active' | 'expired' | 'loading' | 'scanned'>(() => {
  if (qrLoading.value) return 'loading'
  if (qrState.value === 'expired') return 'expired'
  if (qrState.value === 'scaned') return 'scanned'
  return 'active'
})

async function fetchStatus(silent = true) {
  loadingStatus.value = true
  try {
    const resp = await fetch(
      `${settings.normalizedUrl}/api/wechat/status?nodeId=${encodeURIComponent(accountKey.value)}`,
    )
    const data = (await resp.json().catch(() => ({}))) as {
      account?: WechatAccountStatus
      error?: string
    }
    if (!resp.ok) throw new Error(data.error || `读取状态失败 (${resp.status})`)
    if (data.account) account.value = data.account
  } catch (err) {
    if (!silent) {
      toast.push('error', '获取微信绑定状态失败', err instanceof Error ? err.message : String(err))
    }
  } finally {
    loadingStatus.value = false
  }
}

onMounted(() => {
  if (!String(props.data.widgets.accountKey ?? '').trim()) {
    graph.updateWidget(props.id, 'accountKey', props.id)
  }
  void fetchStatus(true)
})

onBeforeUnmount(() => {
  pollActive = false
  autoListen.value = false
})

function closeQrModal() {
  pollActive = false
  qrModalOpen.value = false
}

async function openQrModal() {
  qrModalOpen.value = true
  await startQrLogin()
}

async function startQrLogin() {
  pollActive = false
  qrLoading.value = true
  qrState.value = 'wait'
  qrCodeToken.value = ''
  qrUrl.value = ''
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/wechat/qr/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseUrl: baseUrl.value.trim() || undefined }),
    })
    const data = (await resp.json().catch(() => ({}))) as {
      qrcode?: string
      qrcodeImgContent?: string
      error?: string
    }
    if (!resp.ok || !data.qrcode || !data.qrcodeImgContent) {
      throw new Error(data.error || '获取登录二维码失败')
    }
    qrCodeToken.value = data.qrcode
    qrUrl.value = data.qrcodeImgContent
    qrLoading.value = false
    pollActive = true
    void pollLoop(data.qrcode)
  } catch (err) {
    qrLoading.value = false
    toast.push('error', '获取微信二维码失败', err instanceof Error ? err.message : String(err))
  }
}

async function pollLoop(qrcode: string) {
  while (pollActive && qrModalOpen.value && qrCodeToken.value === qrcode) {
    try {
      const resp = await fetch(`${settings.normalizedUrl}/api/wechat/qr/poll`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nodeId: accountKey.value,
          qrcode,
          baseUrl: baseUrl.value.trim() || undefined,
        }),
      })
      const data = (await resp.json().catch(() => ({}))) as {
        status?: 'wait' | 'scaned' | 'confirmed' | 'expired'
        account?: WechatAccountStatus
        error?: string
      }
      if (!pollActive || !qrModalOpen.value || qrCodeToken.value !== qrcode) break
      if (!resp.ok) {
        await new Promise((r) => setTimeout(r, 2000))
        continue
      }
      const st = data.status ?? 'wait'
      qrState.value = st
      if (st === 'confirmed') {
        pollActive = false
        if (data.account) account.value = data.account
        else await fetchStatus(true)
        toast.push('success', '微信扫码绑定成功')
        qrModalOpen.value = false
        break
      }
      if (st === 'expired') {
        pollActive = false
        break
      }
    } catch {
      await new Promise((r) => setTimeout(r, 2000))
    }
    await new Promise((r) => setTimeout(r, 1200))
  }
}

async function handleUnbind() {
  const ok = await confirm.ask({
    title: '解除微信绑定？',
    message: '解绑后将清除本地保存的 Bot 凭据，需重新扫码才能收发消息。',
    confirmLabel: '解绑',
    danger: true,
  })
  if (!ok) return
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/wechat/unbind`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nodeId: accountKey.value }),
    })
    const data = (await resp.json().catch(() => ({}))) as { account?: WechatAccountStatus }
    if (data.account) account.value = data.account
    toast.push('info', '已解除微信绑定')
  } catch (err) {
    toast.push('error', '解绑失败', err instanceof Error ? err.message : String(err))
  }
}

async function handlePullUpdates() {
  if (pulling.value) return
  pulling.value = true
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/wechat/updates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nodeId: accountKey.value }),
    })
    const data = (await resp.json().catch(() => ({}))) as {
      messages?: Array<{ text: string }>
      account?: WechatAccountStatus
      error?: string
    }
    if (!resp.ok) throw new Error(data.error || '拉取失败')
    if (data.account) {
      account.value = data.account
      syncMessageToNodeOutput(data.account.lastMessageText)
    }
    const count = data.messages?.length ?? 0
    if (count > 0 && hasDownstreamEdges() && tasks.status !== 'running') {
      toast.push('info', `收到 ${count} 条新消息，已更新输出`)
    } else {
      toast.push('info', count > 0 ? `收到 ${count} 条新消息` : '暂无新消息')
    }
  } catch (err) {
    toast.push('error', '拉取消息失败', err instanceof Error ? err.message : String(err))
  } finally {
    pulling.value = false
  }
}

async function handleSendTest() {
  const text = testText.value.trim()
  if (!text || sending.value) return
  sending.value = true
  try {
    const resp = await fetch(`${settings.normalizedUrl}/api/wechat/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nodeId: accountKey.value, text }),
    })
    const data = (await resp.json().catch(() => ({}))) as { error?: string }
    if (!resp.ok) throw new Error(data.error || '发送失败')
    testText.value = ''
    toast.push('success', '已发送到微信')
  } catch (err) {
    toast.push('error', '发送失败', err instanceof Error ? err.message : String(err))
  } finally {
    sending.value = false
  }
}
</script>

<template>
  <BaseNode :id="id" :data="data" :selected="selected">
    <template #widgets>
      <div class="nodrag nopan mt-2 flex flex-col gap-2" @mousedown.stop>
        <!-- 绑定状态行 -->
        <div class="flex items-center justify-between gap-2 rounded-lg bg-ui-950/75 px-2.5 py-2">
          <div class="flex min-w-0 items-center gap-1.5">
            <span
              class="size-2 shrink-0 rounded-full"
              :class="account.bound ? 'bg-emerald-400' : 'bg-ui-600'"
            />
            <span class="truncate text-[11px] font-medium text-ui-100">
              {{ account.bound ? '已绑定微信' : '未绑定微信' }}
            </span>
          </div>

          <div class="flex shrink-0 items-center gap-1">
            <a-button
              v-if="!account.bound"
              type="primary"
              size="small"
              @click="openQrModal"
            >
              <template #icon><QrCode :size="11" /></template>
              扫码绑定
            </a-button>
            <template v-else>
              <a-button size="small" @click="openQrModal">
                <template #icon><QrCode :size="11" /></template>
                换绑
              </a-button>
              <button
                type="button"
                class="flex size-6 items-center justify-center rounded-md text-ui-400 transition hover:bg-danger/15 hover:text-danger"
                title="解除绑定"
                @click="handleUnbind"
              >
                <Unlink :size="11.5" />
              </button>
            </template>
          </div>
        </div>

        <!-- 已绑定账号信息与快捷收发 -->
        <template v-if="account.bound">
          <div class="space-y-1 rounded-lg bg-ui-950/55 px-2.5 py-1.5 text-[10px] text-ui-400">
            <div v-if="account.ilinkBotId" class="flex items-center justify-between gap-2">
              <span class="shrink-0 text-ui-500">Bot ID</span>
              <span class="mono truncate text-ui-200">{{ account.ilinkBotId }}</span>
            </div>
            <div class="flex items-center justify-between gap-2">
              <span class="shrink-0 text-ui-500">凭据</span>
              <span class="mono truncate text-ui-300">{{ account.tokenPreview }}</span>
            </div>
            <div v-if="account.lastMessageText" class="truncate pt-0.5 text-ui-300" :title="account.lastMessageText">
              最近消息：{{ account.lastMessageText }}
            </div>
            <div class="flex items-center justify-between gap-2 pt-1">
              <span class="text-ui-400">自动监听并触发下游</span>
              <a-switch
                size="small"
                :checked="autoListen"
                @change="(v: boolean | string | number) => onToggleAutoListen(Boolean(v))"
              />
            </div>
          </div>

          <!-- 拉取消息 + 快捷发送 -->
          <div class="flex items-center gap-1">
            <a-input
              v-model:value="testText"
              size="small"
              placeholder="输入回复消息…"
              @press-enter="handleSendTest"
            />
            <a-button
              size="small"
              :loading="pulling"
              title="拉取最新消息"
              @click="handlePullUpdates"
            >
              <template #icon><RefreshCw :size="11" /></template>
            </a-button>
            <a-button
              type="primary"
              size="small"
              :loading="sending"
              :disabled="!testText.trim()"
              title="发送到微信"
              @click="handleSendTest"
            >
              <template #icon><Send :size="11" /></template>
            </a-button>
          </div>
        </template>
      </div>
    </template>
  </BaseNode>

  <!-- 微信 iLink 扫码绑定弹窗 -->
  <a-modal
    v-model:open="qrModalOpen"
    title="微信扫码绑定（iLink Bot）"
    :width="360"
    centered
    :footer="null"
    @cancel="closeQrModal"
  >
    <div class="flex flex-col items-center gap-3 py-3">
      <div class="rounded-2xl bg-white p-3">
        <a-qrcode
          :value="qrUrl || 'https://ilinkai.weixin.qq.com'"
          :size="200"
          :status="qrAntStatus"
          color="#111111"
          bg-color="#ffffff"
          @refresh="startQrLogin"
        />
      </div>

      <div class="flex items-center gap-1.5 text-[12px]">
        <CheckCircle2 v-if="qrState === 'scaned'" :size="14" class="text-emerald-400" />
        <span
          :class="
            qrState === 'scaned'
              ? 'text-emerald-300'
              : qrState === 'expired'
                ? 'text-danger'
                : 'text-ui-300'
          "
        >
          {{
            qrLoading
              ? '正在获取二维码…'
              : qrState === 'scaned'
                ? '已扫码，请在手机微信点击确认登录'
                : qrState === 'expired'
                  ? '二维码已过期，请点击刷新'
                  : '请打开手机微信扫一扫绑定'
          }}
        </span>
      </div>

      <a-button size="small" :loading="qrLoading" @click="startQrLogin">
        <template #icon><RefreshCw :size="11" /></template>
        刷新二维码
      </a-button>
    </div>
  </a-modal>
</template>
