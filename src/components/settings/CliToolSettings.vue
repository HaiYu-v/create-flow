<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { CheckCircle2, Download, LogOut, QrCode, RefreshCw, Terminal } from '@lucide/vue'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'

interface DouyinStatus {
  installed: boolean
  exePath: string
  version: string
  skillInstalled: boolean
  skillDir: string
  loggedIn: boolean
  openId: string
  tokenExpired: boolean
  detail: string
}

interface LoginState {
  status: 'success' | 'pending' | 'error'
  message: string
  expiresAt?: string
  retryAfterSeconds?: number
  qrDataUrl?: string
  verificationUrl?: string
}

const settings = useSettingsStore()
const toast = useToastStore()

const status = ref<DouyinStatus | null>(null)
const loading = ref(false)
const installing = ref(false)
const loggingOut = ref(false)
const login = ref<LoginState | null>(null)
const starting = ref(false)
const confirming = ref(false)

let pollTimer: ReturnType<typeof setTimeout> | null = null
let pollAbort = false

async function api<T>(path: string, method: 'GET' | 'POST' = 'POST', body?: unknown): Promise<T> {
  const resp = await fetch(`${settings.normalizedUrl}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
  })
  const data = (await resp.json().catch(() => ({}))) as T & { error?: string; message?: string }
  if (!resp.ok) throw new Error(data.error || data.message || `请求失败 (${resp.status})`)
  return data
}

async function refresh() {
  loading.value = true
  try {
    status.value = await api<DouyinStatus>('/api/douyin/status', 'GET')
  } catch (err) {
    toast.push('error', '读取抖音 CLI 状态失败', err instanceof Error ? err.message : String(err))
  } finally {
    loading.value = false
  }
}

async function install(force = false) {
  installing.value = true
  try {
    const out = await api<{ ok: boolean; message: string; status: DouyinStatus }>(
      '/api/douyin/install',
      'POST',
      { force },
    )
    status.value = out.status
    toast.push('success', force ? '已更新抖音开放 CLI' : '已安装抖音开放 CLI')
  } catch (err) {
    toast.push('error', '安装失败', err instanceof Error ? err.message : String(err))
  } finally {
    installing.value = false
  }
}

function stopPolling() {
  pollAbort = true
  if (pollTimer) {
    clearTimeout(pollTimer)
    pollTimer = null
  }
}

async function pollOnce() {
  if (pollAbort || !login.value || login.value.status !== 'pending') return
  confirming.value = true
  try {
    const next = await api<LoginState>('/api/douyin/login/complete')
    if (pollAbort) return
    if (next.status === 'success') {
      login.value = null
      toast.push('success', '抖音登录成功')
      await refresh()
      return
    }
    if (next.status === 'error') {
      login.value = { ...login.value, status: 'error', message: next.message }
      return
    }
    const wait = Math.max(1, next.retryAfterSeconds ?? 2) * 1000
    pollTimer = setTimeout(pollOnce, wait)
  } catch {
    pollTimer = setTimeout(pollOnce, 3000)
  } finally {
    confirming.value = false
  }
}

async function startLogin(force = false) {
  stopPolling()
  starting.value = true
  try {
    const out = await api<LoginState>('/api/douyin/login/begin', 'POST', { force })
    if (out.status === 'success') {
      login.value = null
      toast.push('success', '已有有效登录，无需重复扫码')
      await refresh()
      return
    }
    if (out.status === 'error') {
      toast.push('error', '发起登录失败', out.message)
      return
    }
    login.value = out
    pollAbort = false
    pollTimer = setTimeout(pollOnce, 2000)
  } catch (err) {
    toast.push('error', '发起登录失败', err instanceof Error ? err.message : String(err))
  } finally {
    starting.value = false
  }
}

async function logout() {
  loggingOut.value = true
  stopPolling()
  login.value = null
  try {
    const out = await api<{ ok: boolean; message: string; status: DouyinStatus }>('/api/douyin/logout')
    status.value = out.status
    toast.push('success', '已退出抖音登录')
  } catch (err) {
    toast.push('error', '退出失败', err instanceof Error ? err.message : String(err))
  } finally {
    loggingOut.value = false
  }
}

const expiresText = computed(() => {
  const raw = login.value?.expiresAt
  if (!raw) return ''
  const d = new Date(raw)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString()
})

onMounted(() => void refresh())
onBeforeUnmount(stopPolling)
</script>

<template>
  <div class="space-y-4">
    <!-- 头部 -->
    <div class="flex items-start justify-between gap-3">
      <div>
        <div class="flex items-center gap-1.5 text-[13px] font-medium text-ui-100">
          <span class="flex items-center justify-center text-accent-hi"><Terminal :size="14" /></span>
          <span>工具 CLI</span>
        </div>
        <p class="mt-1 text-[11px] leading-relaxed text-ui-500">
          管理本机命令行工具的安装与登录，对应的工具组件连入智能体后即可直接使用。
        </p>
      </div>
      <button class="btn h-7 shrink-0 px-2.5 text-[10.5px]" :disabled="loading" @click="refresh">
        <RefreshCw :size="11" :class="loading && 'animate-spin-slow'" />
        刷新
      </button>
    </div>

    <!-- 抖音开放 CLI -->
    <div class="space-y-3 rounded-xl bg-ui-900/70 p-3">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <span class="text-[12px] font-medium text-ui-100">抖音开放 CLI</span>
          <span
            v-if="status"
            class="rounded-full px-2 py-0.5 text-[9.5px]"
            :class="
              status.loggedIn
                ? 'bg-emerald-500/15 text-emerald-300'
                : status.installed
                  ? 'bg-amber-500/15 text-amber-300'
                  : 'bg-[var(--overlay-soft)] text-ui-400'
            "
          >
            {{ status.installed ? status.detail : '未安装' }}
          </span>
        </div>
        <div class="flex items-center gap-1.5">
          <button
            v-if="status && !status.installed"
            class="btn btn-primary h-7 px-2.5 text-[10.5px]"
            :disabled="installing"
            @click="install(false)"
          >
            <Download :size="11" :class="installing && 'animate-pulse'" />
            {{ installing ? '安装中…' : '一键安装' }}
          </button>
          <button
            v-else-if="status"
            class="btn h-7 px-2.5 text-[10.5px]"
            :disabled="installing"
            title="重新下载并更新 CLI 与 Skill"
            @click="install(true)"
          >
            <Download :size="11" :class="installing && 'animate-pulse'" />
            更新
          </button>
        </div>
      </div>

      <div v-if="status?.installed" class="grid grid-cols-[64px_minmax(0,1fr)] gap-x-2 gap-y-1 text-[10.5px]">
        <span class="text-ui-500">版本</span>
        <span class="mono text-ui-300">{{ status.version || '—' }}</span>
        <span class="text-ui-500">程序</span>
        <span class="mono truncate text-ui-300" :title="status.exePath">{{ status.exePath }}</span>
        <span class="text-ui-500">Skill</span>
        <span class="mono truncate text-ui-300" :title="status.skillDir">
          {{ status.skillInstalled ? status.skillDir : '未检测到' }}
        </span>
      </div>

      <!-- 登录区 -->
      <div v-if="status?.installed" class="space-y-2">
        <div v-if="status.loggedIn && !login" class="flex items-center justify-between gap-2">
          <span class="flex items-center gap-1.5 text-[11px] text-emerald-300">
            <span class="flex items-center justify-center"><CheckCircle2 :size="12" /></span>
            已登录抖音账号
          </span>
          <div class="flex items-center gap-1.5">
            <button class="btn h-7 px-2.5 text-[10.5px]" :disabled="starting" @click="startLogin(true)">
              <QrCode :size="11" />
              重新授权
            </button>
            <button class="btn h-7 px-2.5 text-[10.5px]" :disabled="loggingOut" @click="logout">
              <LogOut :size="11" />
              退出登录
            </button>
          </div>
        </div>

        <div v-else-if="!login" class="flex items-center justify-between gap-2">
          <span class="text-[11px] text-ui-400">用抖音「扫一扫」扫码授权后即可使用</span>
          <button class="btn btn-primary h-7 px-2.5 text-[10.5px]" :disabled="starting" @click="startLogin(false)">
            <QrCode :size="11" />
            {{ starting ? '获取二维码…' : '扫码登录' }}
          </button>
        </div>

        <!-- 二维码 -->
        <div v-if="login" class="flex flex-col items-center gap-2 rounded-lg bg-[var(--overlay-faint)] p-3">
          <template v-if="login.status === 'pending'">
            <img
              v-if="login.qrDataUrl"
              :src="login.qrDataUrl"
              alt="抖音登录二维码"
              class="size-[200px] rounded-lg bg-white p-1.5"
            />
            <a
              v-else-if="login.verificationUrl"
              :href="login.verificationUrl"
              target="_blank"
              rel="noopener noreferrer"
              class="text-[11px] text-accent-hi underline"
            >
              二维码未能展示，点此打开授权页面
            </a>
            <div class="text-center text-[11px] text-ui-300">
              请用抖音「扫一扫」扫描二维码并确认授权
              <span v-if="confirming" class="text-ui-500">（等待确认…）</span>
            </div>
            <div v-if="expiresText" class="text-[9.5px] text-ui-500">二维码有效至 {{ expiresText }}</div>
            <p class="max-w-[360px] text-center text-[9.5px] leading-relaxed text-ui-500">
              使用前请阅读
              <a
                href="https://lf3-cdn-tos.draftstatic.com/obj/ies-hotsoon-draft/microapp/86028a46-aa98-44d8-96eb-7b6add11cbe9.html"
                target="_blank"
                rel="noopener noreferrer"
                class="text-accent-hi underline"
              >
                CLI 使用说明
              </a>
              并知悉可能风险。
            </p>
          </template>
          <div v-else class="text-[11px] text-danger">{{ login.message }}</div>
          <div class="flex items-center gap-1.5">
            <button class="btn h-6 px-2 text-[10px]" :disabled="starting" @click="startLogin(true)">重新获取二维码</button>
            <button
              class="btn h-6 px-2 text-[10px]"
              @click="stopPolling(); login = null"
            >
              取消
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
