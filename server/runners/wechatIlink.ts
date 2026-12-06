import { randomBytes, randomInt } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { dataLocalDir } from '../storage/db'

export const DEFAULT_WECHAT_ILINK_BASE_URL = 'https://ilinkai.weixin.qq.com'

export interface WechatIlinkAccountRecord {
  nodeId: string
  baseUrl: string
  botToken: string
  ilinkBotId: string
  ilinkUserId: string
  boundAt: number
  syncBuf?: string
  lastFromUserId?: string
  lastContextToken?: string
  lastMessageText?: string
  lastMessageAt?: number
}

export interface WechatIlinkPublicStatus {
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

function resolveStorePath(): string {
  return join(dataLocalDir(), 'CreateFlow', 'wechat_ilink.json')
}

function readAllAccounts(): Record<string, WechatIlinkAccountRecord> {
  const filePath = resolveStorePath()
  if (!existsSync(filePath)) return {}
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, WechatIlinkAccountRecord>
    }
  } catch {
    /* ignore */
  }
  return {}
}

function writeAllAccounts(map: Record<string, WechatIlinkAccountRecord>): void {
  const filePath = resolveStorePath()
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, JSON.stringify(map, null, 2), 'utf8')
}

function maskToken(token: string): string {
  const clean = token.trim()
  if (!clean) return ''
  if (clean.length <= 8) return `${clean.slice(0, 2)}••••`
  return `${clean.slice(0, 4)}••••••${clean.slice(-4)}`
}

function toPublicStatus(nodeId: string, rec?: WechatIlinkAccountRecord): WechatIlinkPublicStatus {
  if (!rec || !rec.botToken) {
    return {
      bound: false,
      nodeId,
      baseUrl: DEFAULT_WECHAT_ILINK_BASE_URL,
      ilinkBotId: '',
      ilinkUserId: '',
      tokenPreview: '',
      boundAt: 0,
      hasContextToken: false,
    }
  }
  return {
    bound: true,
    nodeId,
    baseUrl: rec.baseUrl || DEFAULT_WECHAT_ILINK_BASE_URL,
    ilinkBotId: rec.ilinkBotId || '',
    ilinkUserId: rec.ilinkUserId || '',
    tokenPreview: maskToken(rec.botToken),
    boundAt: rec.boundAt || 0,
    lastFromUserId: rec.lastFromUserId,
    hasContextToken: Boolean(rec.lastContextToken),
    lastMessageText: rec.lastMessageText,
    lastMessageAt: rec.lastMessageAt,
  }
}

function normalizeBaseUrl(raw?: string): string {
  const cleaned = (raw ?? '').trim().replace(/\/+$/, '')
  return cleaned || DEFAULT_WECHAT_ILINK_BASE_URL
}

function buildRandomWechatUin(): string {
  const n = randomInt(1, 0xffffffff)
  return Buffer.from(String(n), 'utf8').toString('base64')
}

function buildAuthedHeaders(botToken: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    AuthorizationType: 'ilink_bot_token',
    Authorization: `Bearer ${botToken}`,
    'X-WECHAT-UIN': buildRandomWechatUin(),
    'iLink-App-ClientVersion': '1',
    'User-Agent': 'CreateFlow',
  }
}

export function getWechatAccountStatus(nodeId: string): WechatIlinkPublicStatus {
  const key = nodeId.trim() || 'default'
  const all = readAllAccounts()
  return toPublicStatus(key, all[key])
}

export function unbindWechatAccount(nodeId: string): WechatIlinkPublicStatus {
  const key = nodeId.trim() || 'default'
  const all = readAllAccounts()
  if (all[key]) {
    delete all[key]
    writeAllAccounts(all)
  }
  return toPublicStatus(key)
}

export async function startWechatQrLogin(baseUrl?: string): Promise<{
  qrcode: string
  qrcodeImgContent: string
  baseUrl: string
}> {
  const base = normalizeBaseUrl(baseUrl)
  const url = `${base}/ilink/bot/get_bot_qrcode?bot_type=3`
  const resp = await fetch(url, {
    method: 'GET',
    headers: {
      'iLink-App-ClientVersion': '1',
      'User-Agent': 'CreateFlow',
    },
    signal: AbortSignal.timeout(15_000),
  })
  if (!resp.ok) {
    throw new Error(`获取微信二维码失败：HTTP ${resp.status}`)
  }
  const data = (await resp.json()) as {
    qrcode?: string
    qrcode_img_content?: string
    ret?: number
    errmsg?: string
  }
  if (!data.qrcode || !data.qrcode_img_content) {
    throw new Error(data.errmsg || '微信 iLink 未返回有效的登录二维码')
  }
  return {
    qrcode: data.qrcode,
    qrcodeImgContent: data.qrcode_img_content,
    baseUrl: base,
  }
}

export async function pollWechatQrStatus(opts: {
  nodeId: string
  qrcode: string
  baseUrl?: string
}): Promise<{
  status: 'wait' | 'scaned' | 'confirmed' | 'expired'
  account?: WechatIlinkPublicStatus
}> {
  const key = opts.nodeId.trim() || 'default'
  const base = normalizeBaseUrl(opts.baseUrl)
  const qrcode = opts.qrcode.trim()
  if (!qrcode) throw new Error('缺少二维码凭据')

  const url = `${base}/ilink/bot/get_qrcode_status?qrcode=${encodeURIComponent(qrcode)}`
  const resp = await fetch(url, {
    method: 'GET',
    headers: {
      'iLink-App-ClientVersion': '1',
      'User-Agent': 'CreateFlow',
    },
    signal: AbortSignal.timeout(40_000),
  })
  if (!resp.ok) {
    throw new Error(`查询扫码状态失败：HTTP ${resp.status}`)
  }
  const data = (await resp.json()) as {
    status?: string
    bot_token?: string
    ilink_bot_id?: string
    ilink_user_id?: string
    baseurl?: string
    base_url?: string
  }
  const rawStatus = (data.status ?? 'wait').toLowerCase()
  if (rawStatus === 'confirmed' && data.bot_token) {
    const finalBase = normalizeBaseUrl(data.baseurl || data.base_url || base)
    const all = readAllAccounts()
    const record: WechatIlinkAccountRecord = {
      nodeId: key,
      baseUrl: finalBase,
      botToken: data.bot_token,
      ilinkBotId: String(data.ilink_bot_id ?? ''),
      ilinkUserId: String(data.ilink_user_id ?? ''),
      boundAt: Date.now(),
    }
    all[key] = record
    writeAllAccounts(all)
    return {
      status: 'confirmed',
      account: toPublicStatus(key, record),
    }
  }
  if (rawStatus === 'scaned' || rawStatus === 'scanned') {
    return { status: 'scaned' }
  }
  if (rawStatus === 'expired') {
    return { status: 'expired' }
  }
  return { status: 'wait' }
}

export async function pollWechatUpdates(
  nodeId: string,
  timeoutMs = 35_000,
): Promise<{
  messages: Array<{ fromUserId: string; text: string; contextToken: string; createTimeMs: number }>
  account: WechatIlinkPublicStatus
}> {
  const key = nodeId.trim() || 'default'
  const all = readAllAccounts()
  const rec = all[key]
  if (!rec?.botToken) throw new Error('尚未扫码绑定微信账号')

  const endpoint = `${normalizeBaseUrl(rec.baseUrl)}/ilink/bot/getupdates`
  let resp: Response
  try {
    resp = await fetch(endpoint, {
      method: 'POST',
      headers: buildAuthedHeaders(rec.botToken),
      body: JSON.stringify({
        get_updates_buf: rec.syncBuf ?? '',
        base_info: { channel_version: '1.0.0' },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (err) {
    // 长轮询超时表示本轮暂无新消息，直接返回已缓存的最新状态
    if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      return { messages: [], account: toPublicStatus(key, rec) }
    }
    throw err
  }
  if (!resp.ok) {
    throw new Error(`拉取微信消息失败：HTTP ${resp.status}`)
  }
  const data = (await resp.json()) as {
    ret?: number
    errmsg?: string
    get_updates_buf?: string
    msgs?: Array<{
      from_user_id?: string
      context_token?: string
      create_time_ms?: number
      item_list?: Array<{
        type?: number
        text_item?: { text?: string }
        url_item?: { url?: string; title?: string }
        link_item?: { url?: string; title?: string }
        ref_msg?: { title?: string; message_item?: { text_item?: { text?: string } } }
      }>
    }>
  }
  if (typeof data.get_updates_buf === 'string' && data.get_updates_buf) {
    rec.syncBuf = data.get_updates_buf
  }

  const messages: Array<{ fromUserId: string; text: string; contextToken: string; createTimeMs: number }> = []
  for (const m of data.msgs ?? []) {
    const textParts: string[] = []
    for (const it of m.item_list ?? []) {
      if (it.text_item?.text?.trim()) textParts.push(it.text_item.text.trim())
      if (it.url_item?.url?.trim()) textParts.push(it.url_item.url.trim())
      if (it.link_item?.url?.trim()) textParts.push(it.link_item.url.trim())
      if (it.ref_msg?.message_item?.text_item?.text?.trim()) {
        textParts.push(it.ref_msg.message_item.text_item.text.trim())
      }
    }
    const text = textParts.join('\n').trim()
    const fromUserId = String(m.from_user_id ?? '').trim()
    const contextToken = String(m.context_token ?? '').trim()
    if (fromUserId && contextToken) {
      rec.lastFromUserId = fromUserId
      rec.lastContextToken = contextToken
      if (text) rec.lastMessageText = text
      rec.lastMessageAt = m.create_time_ms || Date.now()
    }
    if (text || fromUserId) {
      messages.push({
        fromUserId,
        text,
        contextToken,
        createTimeMs: m.create_time_ms || Date.now(),
      })
    }
  }
  all[key] = rec
  writeAllAccounts(all)
  return { messages, account: toPublicStatus(key, rec) }
}

export async function sendWechatTextMessage(opts: {
  nodeId: string
  text: string
  toUserId?: string
  contextToken?: string
}): Promise<{ ok: true; clientId: string }> {
  const key = opts.nodeId.trim() || 'default'
  const text = opts.text.trim()
  if (!text) throw new Error('发送内容不能为空')

  const all = readAllAccounts()
  const rec = all[key]
  if (!rec?.botToken) throw new Error('尚未扫码绑定微信账号')

  const toUserId = (opts.toUserId ?? '').trim() || rec.lastFromUserId || rec.ilinkUserId
  const contextToken = (opts.contextToken ?? '').trim() || rec.lastContextToken || ''
  if (!toUserId) throw new Error('缺少目标用户 ID（请先在微信给 Bot 发一条消息并拉取会话）')
  if (!contextToken) throw new Error('缺少会话 context_token（请先在微信给 Bot 发一条消息并点击「拉取消息」）')

  const clientId = `cf-${Date.now()}-${randomBytes(4).toString('hex')}`
  const endpoint = `${normalizeBaseUrl(rec.baseUrl)}/ilink/bot/sendmessage`
  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: buildAuthedHeaders(rec.botToken),
    body: JSON.stringify({
      msg: {
        from_user_id: '',
        to_user_id: toUserId,
        client_id: clientId,
        message_type: 2,
        message_state: 2,
        context_token: contextToken,
        item_list: [{ type: 1, text_item: { text } }],
      },
      base_info: { channel_version: '1.0.0' },
    }),
    signal: AbortSignal.timeout(20_000),
  })
  if (!resp.ok) {
    throw new Error(`发送微信消息失败：HTTP ${resp.status}`)
  }
  const data = (await resp.json().catch(() => ({}))) as { ret?: number; errmsg?: string }
  if (typeof data.ret === 'number' && data.ret !== 0) {
    throw new Error(data.errmsg || `微信返回错误码 ${data.ret}`)
  }
  return { ok: true, clientId }
}
