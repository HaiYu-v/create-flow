<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  Check,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Globe,
  LoaderCircle,
  Pencil,
  Plus,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from '@lucide/vue'
import {
  BROWSER_SPECS,
  CREATOR_SITES,
  CREATOR_SITE_MAP,
  type BrowserId,
  type SiteId,
  type SiteLoginStatus,
  type SiteSessionConfig,
} from '@/data/siteSessions'
import {
  checkSiteSessionStatus,
  deleteSiteSessionProfile,
  fetchInstalledBrowsers,
  launchSiteSessionBrowser,
  type DetectedBrowserInfo,
} from '@/services/cloudApi'
import { useConfirmStore } from '@/stores/useConfirmStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'

const settings = useSettingsStore()
const confirm = useConfirmStore()
const toast = useToastStore()

const activeBrowser = ref<BrowserId>('chrome')
const browsers = ref<DetectedBrowserInfo[]>([])
const detecting = ref(false)
const launchingId = ref<string | null>(null)
const checkingIds = ref<Record<string, boolean>>({})
const checkingAll = ref(false)

const showSitePicker = ref(false)
const expandedSites = ref<Record<string, boolean>>({})

interface SessionDraft {
  id: string | null
  browser: BrowserId
  site: SiteId
  name: string
  note: string
  /** '__isolated__' for isolated profile, or native profile directory name (e.g. 'Default', 'Profile 1') */
  profileChoice: string
}

const draft = ref<SessionDraft | null>(null)

const browserMap = computed<Record<BrowserId, DetectedBrowserInfo | undefined>>(() => ({
  chrome: browsers.value.find((b) => b.id === 'chrome'),
  edge: browsers.value.find((b) => b.id === 'edge'),
  ego: browsers.value.find((b) => b.id === 'ego'),
}))

const activeBrowserInfo = computed(() => browserMap.value[activeBrowser.value])

function countByBrowser(browser: BrowserId): number {
  return settings.siteSessions.filter((s) => s.browser === browser).length
}

const activeBrowserSessions = computed(() =>
  settings.siteSessions.filter((s) => s.browser === activeBrowser.value),
)

const addedSiteGroups = computed(() => {
  const bySite = new Map<SiteId, SiteSessionConfig[]>()
  for (const s of activeBrowserSessions.value) {
    const list = bySite.get(s.site) ?? []
    list.push(s)
    bySite.set(s.site, list)
  }
  return CREATOR_SITES.filter((spec) => bySite.has(spec.id)).map((spec) => ({
    spec,
    sessions: bySite.get(spec.id)!,
  }))
})

const addedSiteIds = computed(() => new Set(addedSiteGroups.value.map((g) => g.spec.id)))

function expandKey(browser: BrowserId, site: SiteId): string {
  return `${browser}:${site}`
}

function isExpanded(site: SiteId): boolean {
  const k = expandKey(activeBrowser.value, site)
  return expandedSites.value[k] !== false
}

function toggleSite(site: SiteId) {
  const k = expandKey(activeBrowser.value, site)
  expandedSites.value[k] = !isExpanded(site)
}

async function detectBrowsers() {
  detecting.value = true
  try {
    browsers.value = await fetchInstalledBrowsers(settings.normalizedUrl)
  } finally {
    detecting.value = false
  }
}

onMounted(() => {
  void detectBrowsers()
})

function switchBrowser(id: BrowserId) {
  activeBrowser.value = id
  showSitePicker.value = false
  if (draft.value && draft.value.browser !== id) {
    draft.value = null
  }
}

function defaultProfileChoice(browser: BrowserId): string {
  const profiles = browserMap.value[browser]?.profiles
  if (profiles && profiles.length > 0) return profiles[0].directory
  return ''
}

function startAddSite(site: SiteId) {
  showSitePicker.value = false
  const k = expandKey(activeBrowser.value, site)
  expandedSites.value[k] = true
  const existingCount = activeBrowserSessions.value.filter((s) => s.site === site).length
  draft.value = {
    id: null,
    browser: activeBrowser.value,
    site,
    name: existingCount === 0 ? '主号' : `账号 ${existingCount + 1}`,
    note: '',
    profileChoice: defaultProfileChoice(activeBrowser.value),
  }
}

function startEditSession(session: SiteSessionConfig) {
  showSitePicker.value = false
  draft.value = {
    id: session.id,
    browser: session.browser,
    site: session.site,
    name: session.name,
    note: session.note ?? '',
    profileChoice:
      session.profileMode === 'isolated'
        ? '__isolated__'
        : session.profileDirectory || defaultProfileChoice(session.browser),
  }
}

function cancelDraft() {
  draft.value = null
}

function makeSessionId(): string {
  return `ss-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

async function saveDraft(openBrowserAfter: boolean) {
  const d = draft.value
  if (!d) return
  const name = d.name.trim()
  if (!name) {
    toast.push('error', '请输入账号名称', '例如「主号」或「历史故事号」')
    return
  }
  const isIsolated = d.profileChoice === '__isolated__'
  const existing = d.id ? settings.siteSessions.find((s) => s.id === d.id) : null
  const saved: SiteSessionConfig = {
    id: existing?.id ?? makeSessionId(),
    browser: d.browser,
    site: d.site,
    name,
    note: d.note.trim(),
    profileMode: isIsolated ? 'isolated' : 'native',
    ...(!isIsolated && d.profileChoice.trim() ? { profileDirectory: d.profileChoice.trim() } : {}),
    createdAt: existing?.createdAt ?? Date.now(),
    ...(existing?.lastLoginAt ? { lastLoginAt: existing.lastLoginAt } : {}),
    ...(existing?.loginStatus ? { loginStatus: existing.loginStatus } : {}),
    ...(existing?.loginDetail ? { loginDetail: existing.loginDetail } : {}),
    ...(existing?.lastCheckedAt ? { lastCheckedAt: existing.lastCheckedAt } : {}),
  }
  settings.saveSiteSession(saved)
  expandedSites.value[expandKey(saved.browser, saved.site)] = true
  draft.value = null
  toast.push('success', existing ? '已更新会话' : '已添加会话', `${CREATOR_SITE_MAP[saved.site].shortName} · ${saved.name}`)

  if (openBrowserAfter) {
    await launchSession(saved)
  }
}

async function launchSession(session: SiteSessionConfig, usePublishUrl = false) {
  launchingId.value = session.id
  try {
    const siteSpec = CREATOR_SITE_MAP[session.site]
    const res = await launchSiteSessionBrowser(settings.normalizedUrl, {
      browser: session.browser,
      site: session.site,
      sessionId: session.id,
      profileMode: session.profileMode === 'isolated' ? 'isolated' : 'native',
      profileDirectory: session.profileDirectory,
      url: usePublishUrl ? siteSpec.publishUrl : siteSpec.loginUrl,
    })
    settings.markSiteSessionLogin(session.id)
    toast.push(
      'success',
      `已打开 ${res.browserName}`,
      res.profileMode === 'isolated'
        ? `已在独立隔离窗口中打开「${siteSpec.shortName} · ${session.name}」，扫码后自动持久保存`
        : `已使用本机浏览器配置打开「${siteSpec.shortName} · ${session.name}」，自动同步你本机已有的登录态`,
    )
  } catch (err) {
    toast.push('error', '打开浏览器失败', err instanceof Error ? err.message : String(err))
  } finally {
    launchingId.value = null
  }
}

async function removeSession(session: SiteSessionConfig) {
  const siteSpec = CREATOR_SITE_MAP[session.site]
  const isIsolated = session.profileMode === 'isolated'
  const ok = await confirm.ask({
    title: `删除账号会话「${siteSpec.shortName} · ${session.name}」？`,
    message: isIsolated
      ? '将移除该会话记录及其本地隔离浏览器登录数据，下次需重新扫码登录。'
      : '仅移除 CreateFlow 中的会话记录，不会影响你本机浏览器原有的登录信息。',
    confirmLabel: '删除会话',
  })
  if (!ok) return
  settings.removeSiteSession(session.id)
  if (draft.value?.id === session.id) draft.value = null
  if (isIsolated) {
    void deleteSiteSessionProfile(settings.normalizedUrl, {
      browser: session.browser,
      site: session.site,
      sessionId: session.id,
    })
  }
  toast.push('info', '已删除会话', `${siteSpec.shortName} · ${session.name}`)
}

function statusMeta(status?: SiteLoginStatus): {
  label: string
  pillClass: string
  dotClass: string
} {
  if (status === 'logged_in') {
    return {
      label: '已登录',
      pillClass: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
      dotClass: 'bg-emerald-400',
    }
  }
  if (status === 'logged_out') {
    return {
      label: '未登录',
      pillClass: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
      dotClass: 'bg-amber-400',
    }
  }
  if (status === 'error') {
    return {
      label: '检测失败',
      pillClass: 'bg-danger/15 text-danger border-danger/30',
      dotClass: 'bg-danger',
    }
  }
  return {
    label: '未检测',
    pillClass: 'bg-ui-800/80 text-ui-400 border-line',
    dotClass: 'bg-ui-500',
  }
}

async function checkSession(session: SiteSessionConfig, silent = false) {
  checkingIds.value[session.id] = true
  try {
    const res = await checkSiteSessionStatus(settings.normalizedUrl, {
      browser: session.browser,
      site: session.site,
      sessionId: session.id,
      profileMode: session.profileMode === 'isolated' ? 'isolated' : 'native',
      profileDirectory: session.profileDirectory,
    })
    settings.updateSiteSessionStatus(session.id, res.status, res.detail, res.checkedAt)
    if (!silent) {
      const siteSpec = CREATOR_SITE_MAP[session.site]
      toast.push(
        res.status === 'logged_in' ? 'success' : res.status === 'logged_out' ? 'info' : 'error',
        `${siteSpec.shortName} · ${session.name}：${statusMeta(res.status).label}`,
        res.detail,
      )
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    settings.updateSiteSessionStatus(session.id, 'error', msg)
    if (!silent) toast.push('error', '检查登录状态失败', msg)
  } finally {
    delete checkingIds.value[session.id]
  }
}

async function checkAllInBrowser() {
  const list = activeBrowserSessions.value
  if (list.length === 0) return
  checkingAll.value = true
  let loggedInCount = 0
  try {
    for (const session of list) {
      await checkSession(session, true)
      const latest = settings.siteSessions.find((s) => s.id === session.id)
      if (latest?.loginStatus === 'logged_in') loggedInCount++
    }
    toast.push(
      'info',
      '批量检查完成',
      `共检查 ${list.length} 个账号，${loggedInCount} 个已登录，${list.length - loggedInCount} 个未登录或异常`,
    )
  } finally {
    checkingAll.value = false
  }
}

function profileLabel(session: SiteSessionConfig): string {
  if (session.profileMode === 'isolated') return '独立隔离'
  const profiles = browserMap.value[session.browser]?.profiles ?? []
  const match = profiles.find((p) => p.directory === session.profileDirectory)
  if (match) return `本机 · ${match.name}`
  return session.profileDirectory ? `本机 · ${session.profileDirectory}` : '本机同步'
}

function formatTime(ts?: number): string {
  if (!ts) return '未打开过'
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
</script>

<template>
  <div class="space-y-4">
    <!-- Header -->
    <div class="flex items-start justify-between gap-3">
      <div>
        <div class="flex items-center gap-1.5 text-[13px] font-medium text-ui-100">
          <Globe :size="14" class="text-accent-hi" />
          <span>网站会话</span>
        </div>
        <p class="mt-1 text-[11px] leading-relaxed text-ui-500">
          按浏览器管理各创作者平台账号：默认直接同步你本机浏览器原有登录态与配置，也可按需创建独立隔离会话，作品发布节点可直接选用。
        </p>
      </div>
      <button
        class="btn h-7 shrink-0 px-2.5 text-[10.5px]"
        :disabled="detecting"
        title="重新检测本机浏览器路径"
        @click="detectBrowsers"
      >
        <RefreshCw :size="11" :class="detecting && 'animate-spin-slow'" />
        检测浏览器
      </button>
    </div>

    <!-- Browser Tabs: 谷歌 / Edge / Ego -->
    <div class="grid grid-cols-3 gap-1.5 rounded-xl border border-line bg-ui-900/70 p-1">
      <button
        v-for="b in BROWSER_SPECS"
        :key="b.id"
        type="button"
        class="flex h-9 items-center justify-center gap-2 rounded-lg px-2.5 text-[11.5px] transition"
        :class="
          activeBrowser === b.id
            ? 'bg-ui-800 font-medium text-ui-100 shadow-sm'
            : 'text-ui-400 hover:bg-[var(--overlay-soft)] hover:text-ui-200'
        "
        @click="switchBrowser(b.id)"
      >
        <span
          class="inline-block size-2 shrink-0 rounded-full"
          :class="
            browserMap[b.id]?.installed
              ? 'bg-emerald-400'
              : 'bg-ui-600'
          "
          :title="browserMap[b.id]?.installed ? '已检测到本机安装' : '未检测到安装'"
        />
        <span>{{ b.shortName }}</span>
        <span
          v-if="countByBrowser(b.id) > 0"
          class="mono rounded bg-[var(--overlay-hover)] px-1.5 py-[1px] text-[9.5px] text-ui-300"
        >
          {{ countByBrowser(b.id) }}
        </span>
      </button>
    </div>

    <!-- Active browser executable status -->
    <div
      class="flex items-center justify-between gap-2 rounded-lg border border-line bg-ui-900/40 px-3 py-2 text-[10.5px]"
    >
      <div class="min-w-0 flex-1">
        <template v-if="activeBrowserInfo?.installed">
          <span class="text-emerald-400">已就绪</span>
          <span class="mx-1.5 text-ui-600">·</span>
          <span class="mono truncate text-ui-400" :title="activeBrowserInfo.executablePath || ''">
            {{ activeBrowserInfo.executablePath }}
          </span>
        </template>
        <template v-else>
          <span class="text-amber-400">未检测到该浏览器</span>
          <span class="ml-1.5 text-ui-500">请确认本机已安装后再点击扫码登录</span>
        </template>
      </div>
      <div class="flex shrink-0 items-center gap-1.5">
        <button
          v-if="activeBrowserSessions.length > 0"
          type="button"
          class="btn h-7 shrink-0 px-2.5 text-[10.5px]"
          :disabled="checkingAll"
          title="依次检查当前浏览器下所有账号的登录状态"
          @click="checkAllInBrowser"
        >
          <LoaderCircle v-if="checkingAll" :size="11" class="animate-spin-slow" />
          <ShieldCheck v-else :size="11" />
          检查全部
        </button>
        <button
          type="button"
          class="btn h-7 shrink-0 px-2.5 text-[10.5px]"
          @click="showSitePicker = !showSitePicker"
        >
          <Plus :size="11" />
          添加网站
        </button>
      </div>
    </div>

    <!-- Fixed site picker (小红书 / 快手 / 抖音 / B站 / 微信公众号) -->
    <div
      v-if="showSitePicker"
      class="rounded-xl border border-line-strong bg-ui-900/90 p-3 space-y-2"
    >
      <div class="flex items-center justify-between">
        <span class="text-[11px] font-medium text-ui-200">选择要添加的创作者平台</span>
        <button
          type="button"
          class="text-[10.5px] text-ui-500 hover:text-ui-200"
          @click="showSitePicker = false"
        >
          取消
        </button>
      </div>
      <div class="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <button
          v-for="site in CREATOR_SITES"
          :key="site.id"
          type="button"
          class="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-[11px] transition"
          :class="
            addedSiteIds.has(site.id)
              ? 'cursor-not-allowed border-line bg-ui-950/40 text-ui-500 opacity-60'
              : 'border-line bg-ui-850 text-ui-200 hover:border-accent/60 hover:bg-[var(--overlay-hover)]'
          "
          :disabled="addedSiteIds.has(site.id)"
          @click="startAddSite(site.id)"
        >
          <div class="flex min-w-0 items-center gap-2">
            <span
              class="inline-block size-2 shrink-0 rounded-full"
              :style="{ background: site.accent }"
            />
            <span class="truncate">{{ site.shortName }}</span>
          </div>
          <span
            v-if="addedSiteIds.has(site.id)"
            class="shrink-0 rounded bg-ui-800 px-1.5 py-[1px] text-[9px] text-ui-400"
          >
            已添加
          </span>
          <Plus v-else :size="11" class="shrink-0 text-ui-400" />
        </button>
      </div>
    </div>

    <!-- New session form when adding a site that doesn't exist in addedSiteGroups yet -->
    <div
      v-if="draft && !addedSiteIds.has(draft.site)"
      class="rounded-xl border border-accent/40 bg-ui-900/80 p-3 space-y-2.5"
    >
      <div class="flex items-center gap-2 text-[11.5px] font-medium text-ui-100">
        <span
          class="inline-block size-2 rounded-full"
          :style="{ background: CREATOR_SITE_MAP[draft.site].accent }"
        />
        <span>添加「{{ CREATOR_SITE_MAP[draft.site].name }}」账号会话</span>
      </div>
      <div class="grid grid-cols-2 gap-2">
        <div>
          <label class="mb-1 block text-[10px] text-ui-400">账号 / 会话名称</label>
          <input
            v-model="draft.name"
            class="field h-8 w-full px-2.5 text-[11px]"
            placeholder="例如：主号 / 历史号"
            @keydown.enter.prevent="saveDraft(true)"
          />
        </div>
        <div>
          <label class="mb-1 block text-[10px] text-ui-400">备注（可选）</label>
          <input
            v-model="draft.note"
            class="field h-8 w-full px-2.5 text-[11px]"
            placeholder="例如：绑定尾号 8888"
            @keydown.enter.prevent="saveDraft(true)"
          />
        </div>
      </div>
      <div>
        <label class="mb-1 block text-[10px] text-ui-400">浏览器配置（默认同步本机已有登录态）</label>
        <select v-model="draft.profileChoice" class="field h-8 w-full px-2 text-[11px]">
          <option
            v-for="p in browserMap[draft.browser]?.profiles ?? []"
            :key="p.directory"
            :value="p.directory"
          >
            本机同步：{{ p.name }} ({{ p.directory }})
          </option>
          <option v-if="!(browserMap[draft.browser]?.profiles?.length)" value="">
            本机默认配置（自动同步已有登录）
          </option>
          <option value="__isolated__">
            独立隔离配置（空白新环境，用于同浏览器多账号隔离）
          </option>
        </select>
      </div>
      <div class="flex items-center justify-end gap-2">
        <button type="button" class="btn h-7 px-2.5 text-[10.5px]" @click="cancelDraft">
          取消
        </button>
        <button type="button" class="btn h-7 px-2.5 text-[10.5px]" @click="saveDraft(false)">
          <Check :size="11" />
          仅保存
        </button>
        <button
          type="button"
          class="btn h-7 border-accent/50 bg-accent/20 px-2.5 text-[10.5px] text-accent-hi hover:bg-accent/30"
          @click="saveDraft(true)"
        >
          <QrCode :size="11" />
          保存并扫码登录
        </button>
      </div>
    </div>

    <!-- Added site groups -->
    <div v-if="addedSiteGroups.length > 0" class="space-y-2">
      <div
        v-for="group in addedSiteGroups"
        :key="group.spec.id"
        class="overflow-hidden rounded-xl border border-line bg-ui-900/50"
      >
        <!-- Site header -->
        <div
          class="flex cursor-pointer items-center justify-between gap-2 px-3 py-2.5 transition hover:bg-[var(--overlay-faint)]"
          @click="toggleSite(group.spec.id)"
        >
          <div class="flex min-w-0 items-center gap-2">
            <ChevronDown v-if="isExpanded(group.spec.id)" :size="13" class="shrink-0 text-ui-500" />
            <ChevronRight v-else :size="13" class="shrink-0 text-ui-500" />
            <span
              class="inline-block size-2 shrink-0 rounded-full"
              :style="{ background: group.spec.accent }"
            />
            <span class="truncate text-[12px] font-medium text-ui-100">
              {{ group.spec.name }}
            </span>
            <span class="rounded bg-[var(--overlay-hover)] px-1.5 py-[1px] text-[9.5px] text-ui-400">
              {{ group.sessions.length }} 个账号
            </span>
          </div>
          <button
            type="button"
            class="btn h-6 shrink-0 px-2 text-[10px]"
            @click.stop="startAddSite(group.spec.id)"
          >
            <Plus :size="10.5" />
            添加账号
          </button>
        </div>

        <!-- Sessions list under this site -->
        <div v-if="isExpanded(group.spec.id)" class="border-t border-line px-3 py-2 space-y-1.5">
          <div
            v-for="session in group.sessions"
            :key="session.id"
            class="rounded-lg border border-line bg-ui-950/60 px-2.5 py-2"
          >
            <!-- Edit mode for this session -->
            <template v-if="draft && draft.id === session.id">
              <div class="space-y-2">
                <div class="grid grid-cols-2 gap-2">
                  <input
                    v-model="draft.name"
                    class="field h-7 w-full px-2 text-[11px]"
                    placeholder="账号名称"
                    @keydown.enter.prevent="saveDraft(false)"
                  />
                  <input
                    v-model="draft.note"
                    class="field h-7 w-full px-2 text-[11px]"
                    placeholder="备注（可选）"
                    @keydown.enter.prevent="saveDraft(false)"
                  />
                </div>
                <select v-model="draft.profileChoice" class="field h-7 w-full px-2 text-[10.5px]">
                  <option
                    v-for="p in browserMap[draft.browser]?.profiles ?? []"
                    :key="p.directory"
                    :value="p.directory"
                  >
                    本机同步：{{ p.name }} ({{ p.directory }})
                  </option>
                  <option v-if="!(browserMap[draft.browser]?.profiles?.length)" value="">
                    本机默认配置（自动同步已有登录）
                  </option>
                  <option value="__isolated__">
                    独立隔离配置（空白新环境，用于同浏览器多账号隔离）
                  </option>
                </select>
                <div class="flex justify-end gap-1.5">
                  <button type="button" class="btn h-6 px-2 text-[10px]" @click="cancelDraft">
                    取消
                  </button>
                  <button
                    type="button"
                    class="btn h-6 border-accent/50 bg-accent/20 px-2 text-[10px] text-accent-hi"
                    @click="saveDraft(false)"
                  >
                    <Check :size="10" />
                    保存
                  </button>
                </div>
              </div>
            </template>

            <!-- Normal row -->
            <template v-else>
              <div class="flex items-center justify-between gap-2">
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-2">
                    <span class="truncate text-[11.5px] font-medium text-ui-100">
                      {{ session.name }}
                    </span>
                    <span
                      class="inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-[1px] text-[9.5px]"
                      :class="statusMeta(session.loginStatus).pillClass"
                      :title="session.loginDetail || '点击右侧检查登录状态'"
                    >
                      <span
                        class="inline-block size-1.5 rounded-full"
                        :class="statusMeta(session.loginStatus).dotClass"
                      />
                      <span>{{ statusMeta(session.loginStatus).label }}</span>
                    </span>
                    <span
                      class="shrink-0 rounded bg-ui-800 px-1.5 py-[1px] text-[9px] text-ui-400"
                    >
                      {{ profileLabel(session) }}
                    </span>
                    <span
                      v-if="session.note"
                      class="truncate text-[10px] text-ui-500"
                    >
                      {{ session.note }}
                    </span>
                  </div>
                  <div class="mt-0.5 truncate text-[9.5px] text-ui-500" :title="session.loginDetail || ''">
                    <span>最近打开：{{ formatTime(session.lastLoginAt) }}</span>
                    <span v-if="session.lastCheckedAt" class="ml-2">
                      · 检查于 {{ formatTime(session.lastCheckedAt) }}
                    </span>
                  </div>
                </div>

                <div class="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    class="btn h-7 px-2 text-[10px]"
                    :disabled="Boolean(checkingIds[session.id])"
                    title="检查该账号当前是否处于已登录状态"
                    @click="checkSession(session)"
                  >
                    <LoaderCircle
                      v-if="checkingIds[session.id]"
                      :size="11"
                      class="animate-spin-slow"
                    />
                    <ShieldCheck v-else :size="11" />
                    <span>检查</span>
                  </button>
                  <button
                    type="button"
                    class="btn h-7 border-accent/40 bg-accent/15 px-2 text-[10px] text-accent-hi hover:bg-accent/25"
                    :disabled="launchingId === session.id"
                    title="使用独立浏览器配置打开该平台登录页，扫码登录后自动保存会话"
                    @click="launchSession(session, false)"
                  >
                    <LoaderCircle
                      v-if="launchingId === session.id"
                      :size="11"
                      class="animate-spin-slow"
                    />
                    <QrCode v-else :size="11" />
                    <span>扫码登录</span>
                  </button>
                  <button
                    type="button"
                    class="grid size-7 place-items-center rounded-lg text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                    title="直接打开发布页"
                    @click="launchSession(session, true)"
                  >
                    <ExternalLink :size="11.5" />
                  </button>
                  <button
                    type="button"
                    class="grid size-7 place-items-center rounded-lg text-ui-400 transition hover:bg-[var(--overlay-hover)] hover:text-ui-100"
                    title="编辑账号信息"
                    @click="startEditSession(session)"
                  >
                    <Pencil :size="11.5" />
                  </button>
                  <button
                    type="button"
                    class="grid size-7 place-items-center rounded-lg text-ui-400 transition hover:bg-danger/15 hover:text-danger"
                    title="删除会话"
                    @click="removeSession(session)"
                  >
                    <Trash2 :size="11.5" />
                  </button>
                </div>
              </div>
            </template>
          </div>

          <!-- Inline form when adding another account to this existing site -->
          <div
            v-if="draft && !draft.id && draft.site === group.spec.id"
            class="rounded-lg border border-accent/40 bg-ui-950/80 p-2.5 space-y-2"
          >
            <div class="grid grid-cols-2 gap-2">
              <input
                v-model="draft.name"
                class="field h-7 w-full px-2 text-[11px]"
                placeholder="新账号名称（如：小号）"
                @keydown.enter.prevent="saveDraft(true)"
              />
              <input
                v-model="draft.note"
                class="field h-7 w-full px-2 text-[11px]"
                placeholder="备注（可选）"
                @keydown.enter.prevent="saveDraft(true)"
              />
            </div>
            <select v-model="draft.profileChoice" class="field h-7 w-full px-2 text-[10.5px]">
              <option
                v-for="p in browserMap[draft.browser]?.profiles ?? []"
                :key="p.directory"
                :value="p.directory"
              >
                本机同步：{{ p.name }} ({{ p.directory }})
              </option>
              <option v-if="!(browserMap[draft.browser]?.profiles?.length)" value="">
                本机默认配置（自动同步已有登录）
              </option>
              <option value="__isolated__">
                独立隔离配置（空白新环境，用于同浏览器多账号隔离）
              </option>
            </select>
            <div class="flex justify-end gap-1.5">
              <button type="button" class="btn h-6 px-2 text-[10px]" @click="cancelDraft">
                取消
              </button>
              <button type="button" class="btn h-6 px-2 text-[10px]" @click="saveDraft(false)">
                仅保存
              </button>
              <button
                type="button"
                class="btn h-6 border-accent/50 bg-accent/20 px-2 text-[10px] text-accent-hi"
                @click="saveDraft(true)"
              >
                <QrCode :size="10" />
                保存并扫码登录
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Empty state -->
    <div
      v-else-if="!draft"
      class="rounded-xl border border-dashed border-line px-4 py-8 text-center"
    >
      <p class="text-[11.5px] text-ui-400">
        当前浏览器下还没有添加创作者平台会话
      </p>
      <p class="mt-1 text-[10.5px] text-ui-500">
        点击上方「添加网站」选择小红书、快手、抖音、B站或微信公众号，添加账号并扫码登录。
      </p>
    </div>
  </div>
</template>
