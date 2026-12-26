// 文件路径: \src\main\services\core.ts
import { ipcMain, BrowserWindow, shell, dialog, app, protocol, net, clipboard } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import crypto from 'node:crypto'
import { spawn, execFile } from 'node:child_process'
import util from 'node:util'
import { Readable } from 'stream'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { Db } from '../db'
import { SecurityService } from './SecurityService'
import { SteamDetector } from './SteamDetector'
import { EngineService, registerEngineService } from './EngineService'
import { SyncManager } from './SyncManager'
import { TitanProtocol, ProtocolConfig } from './TitanProtocol'
import { ResourceService } from './ResourceService'
import { SearchService } from './SearchService'
import { LibraryService } from './LibraryService'
import { GatewayService } from './GatewayService'
import { titanFetch } from '../TitanNet'
import { CoverPackService } from './CoverPackService'
import { DownloadService } from './DownloadService'
import { UpdaterService } from './UpdaterService'
import { HeartbeatService } from './HeartbeatService'
import { PatternSyncService } from './PatternSyncService'
import { registerGameService, GAMES_ROOT } from './GameService'
import { registerMiniGameAssetService, MINI_GAME_IDS } from './MiniGameAssetService'
import { DepotKeyService } from './DepotKeyService'
import { ModeSwitchService } from './ModeSwitchService'
import { SteamLaunchService } from './SteamLaunchService'
import { CloudSaveService, registerCloudSaveService } from './CloudSaveService'
import { ToolService, registerToolService } from './ToolService'
import { RacingDownloader } from '../utils/RacingDownloader'
import { DiagnosticExportService } from './DiagnosticExportService'
import { ShareGateService } from './ShareGateService'
import { DepotHealerService } from './DepotHealerService'
import { AchievementSyncService } from './AchievementSyncService'
import { TitanGuardService } from './TitanGuardService'
import { WinNative } from '../utils/winNative'
import { LruMap } from '../utils/LruMap'

// 进程保活：杜绝 dev 调试时因微小未捕获异步异常导致闪退
process.on('uncaughtException', (err) => {
  console.error('[FATAL] Uncaught Exception:', err)
})
process.on('unhandledRejection', (reason) => {
  console.error('[FATAL] Unhandled Rejection:', reason)
})
// ===================== 日志落盘结束 =====================

const TITAN_SALT = process.env.TITAN_SALT || ''
const DEFAULT_NODES: Record<string, string> = {
  node1: process.env.TITAN_NODE_1 || '',
  node2: process.env.TITAN_NODE_2 || '',
  node3: process.env.TITAN_NODE_3 || '',
  node4: process.env.TITAN_NODE_4 || ''
}

const formatNodeLabel = (nodeId?: string | null): string => {
  if (!nodeId || nodeId === 'auto') return '自动'
  const map: Record<string, string> = { node1: '节点1', node2: '节点2', node3: '节点3', node4: '节点4' }
  return map[nodeId] || nodeId
}

let activeNodeUrls: Record<string, string> | null = null
let currentConnectedNode: string | null = null
let mainWindowRef: BrowserWindow | null = null
let manifestSyncDelayTimer: ReturnType<typeof setTimeout> | null = null
let manifestSyncIntervalTimer: ReturnType<typeof setInterval> | null = null
let manifestSyncCleanupBound = false
let serverUrl: string = ''
let activeResetSession: { uid: number; ticket: string; expire: number } | null = null

const safeSend = (channel: string, data: any) => {
  if (mainWindowRef && !mainWindowRef.isDestroyed()) {
    mainWindowRef.webContents.send(channel, data)
  }
}

const decodeKey = (key: string) => key?.startsWith('TITAN-') ? Array.from(Buffer.from(key.slice(6).split('').reverse().join(''), 'base64').toString('binary')).map((c, i) => String.fromCharCode(c.charCodeAt(0) ^ TITAN_SALT.charCodeAt(i % TITAN_SALT.length))).join('') : ''

export const getNodeUrl = (nodeId: string) => decodeKey((activeNodeUrls?.[nodeId] || DEFAULT_NODES[nodeId]) ?? '')

export const setNodeUrls = (urls: Record<string, string>) => {
  activeNodeUrls = { ...urls }
  Db.set('titan_nodes', { selectedNode: Db.get<any>('titan_nodes')?.selectedNode || 'auto', nodes: activeNodeUrls })
}

const pushStatus = (status: any) => safeSend('auth:status', status)

async function refreshCopywriting(sUrl: string): Promise<void> {
  try {
    if (!sUrl) return
    const base = sUrl.endsWith('/') ? sUrl.slice(0, -1) : sUrl
    const verRes = await titanFetch(`${base}/titan/vote.php?action=copy_version&t=${Date.now()}`, { timeout: 5000 })
    if (!verRes.ok) return
    const verJson = await verRes.json()
    const remoteVer = verJson?.version
    if (!remoteVer || typeof remoteVer !== 'string') return
    if (Db.get<string>('copy_version') === remoteVer) return
    const pullRes = await titanFetch(`${base}/titan/vote.php?action=copy_pull&t=${Date.now()}`, { timeout: 5000 })
    if (!pullRes.ok) return
    const pullJson = await pullRes.json()
    if (pullJson?.ok && pullJson.guide && typeof pullJson.guide === 'object' && pullJson.version === remoteVer) {
      Db.set('copy_guide', pullJson.guide)
      Db.set('copy_version', remoteVer)
      console.error(`[COPY] 指南文案已热更 version=${remoteVer}`)
    }
  } catch { /* 静默兜底 */ }
}

async function doConnect(nodeId: string, timeoutMs = 8000) {
  const url = getNodeUrl(nodeId)
  if (!url) return { success: false }
  try {
    const res = await titanFetch(`${url}?t=${Date.now()}`, { timeout: timeoutMs })
    if (!res.ok) return { success: false }
    CoverPackService.syncServerTimeFromHeader(res.headers.get('date'))
    const seed = await res.json()
    if (!seed || typeof seed !== 'object') return { success: false }

    seed.nodes && setNodeUrls(seed.nodes)
    if (seed.api_base || seed.endpoints) {
      const old = Db.get<any>('app_seed_config') || {}
      const newConfig = {
        ...old,
        serverUrl: seed.api_base || old.serverUrl,
        endpoints: seed.endpoints || old.endpoints,
        shopUrl: seed.shop_url || seed.shop || old.shopUrl,
        stUrl: seed.st || old.stUrl
      }
      Db.set('app_seed_config', newConfig)
      serverUrl = newConfig.serverUrl || serverUrl
    }
    currentConnectedNode = nodeId
    EngineService.initEngineConfig().catch(() => {})
    return { success: true, seed }
  } catch (e: any) {
    console.error(`[NET] ${formatNodeLabel(nodeId)} 连接失败:`, e?.message || 'NETWORK_ERROR')
    return { success: false }
  }
}

// Happy Eyeballs: in-memory staggered ladder probing (session-only, never persists selectedNode)
export const autoConnect = async () => {
  const saved = Db.get<{ selectedNode: string; nodes?: Record<string, string> }>('titan_nodes')
  console.log(`[NET:AutoConnect] 启动自动连接, 本地保存节点策略: ${formatNodeLabel(saved?.selectedNode)}`)
  activeNodeUrls = saved?.nodes || null

  // 0. one-time legacy normalize & node-order migration
  const isMigratedV2 = Db.get<boolean>('titan_nodes_v2_migrated')
  if (!isMigratedV2) {
    if (saved && saved.selectedNode === 'node1') {
      const normalized = { selectedNode: 'auto', nodes: saved.nodes || {} }
      Db.set('titan_nodes', normalized)
      if (saved) saved.selectedNode = 'auto'
    }
    Db.set('titan_nodes_v2_migrated', true)
  }
  const isMigratedV3 = Db.get<boolean>('titan_nodes_v3_migrated')
  if (!isMigratedV3) {
    // 清除旧版缓存的 nodes 映射，确保老客户端升级后立刻按新 4 节点顺序探测
    activeNodeUrls = null
    if (saved) {
      saved.nodes = {}
      Db.set('titan_nodes', { selectedNode: saved.selectedNode || 'auto', nodes: {} })
    }
    Db.set('titan_nodes_v3_migrated', true)
  }

  // 1. explicit manual pin (any concrete node id), single-node quick probe before racing all nodes
  const manualNode = saved?.selectedNode
  if (manualNode && manualNode !== 'auto') {
    const res = await doConnect(manualNode, 3500)
    if (res.success) {
      pushStatus({ isConnected: true, selectedNode: manualNode, actualNode: manualNode, error: null, seed: res.seed })
      await autoLogin()
      return
    }
  }

  // 2. staggered ladder: node1 @0ms, node2 @350ms, node3 @700ms, node4 @1050ms
  const candidateNodes = ['node1', 'node2', 'node3', 'node4']
  const abortController = new AbortController()
  const { signal } = abortController

  const attemptConnect = async (nodeId: string): Promise<{ nodeId: string; seed: any }> => {
    const label = formatNodeLabel(nodeId)
    const url = getNodeUrl(nodeId)
    console.log(`[NET:Probe] 开始探测 ${label}`)
    if (!url) {
      console.warn(`[NET:Probe] ${label} 配置为空!`)
      throw new Error('ERR_EMPTY_URL')
    }
    const startTime = Date.now()
    try {
      const res = await titanFetch(`${url}?t=${Date.now()}`, { signal, timeout: 6000 })
      const elapsed = Date.now() - startTime
      console.log(`[NET:Probe] ${label} HTTP响应: 状态码=${res.status}, 耗时=${elapsed}ms`)
      if (!res.ok) throw new Error(`HTTP_${res.status}`)
      CoverPackService.syncServerTimeFromHeader(res.headers.get('date'))
      const seed = await res.json()
      if (!seed || typeof seed !== 'object') throw new Error('ERR_INVALID_SEED')
      console.log(`[NET:Probe] ${label} 数据校验通过`)
      return { nodeId, seed }
    } catch (err: any) {
      const elapsed = Date.now() - startTime
      console.warn(`[NET:Probe] ${label} 探测失败(耗时${elapsed}ms): ${err?.message || err}`)
      throw err
    }
  }

  const racePromise = new Promise<{ nodeId: string; seed: any }>((resolve, reject) => {
    let failedCount = 0
    const total = candidateNodes.length

    candidateNodes.forEach((nodeId, index) => {
      const delay = index * 350
      new Promise<void>(r => setTimeout(r, delay)).then(async () => {
        if (signal.aborted) return
        try {
          const result = await attemptConnect(nodeId)
          if (!signal.aborted) {
            abortController.abort()
            resolve(result)
          }
        } catch (err) {
          failedCount++
          if (failedCount >= total) {
            reject(new Error('ALL_NODES_UNREACHABLE'))
          }
        }
      })
    })
  })

  try {
    const winner = await racePromise
    currentConnectedNode = winner.nodeId

    // 仅由竞速获胜节点更新网络与种子配置，杜绝落败请求造成的并发覆盖
    const winSeed = winner.seed
    if (winSeed) {
      winSeed.nodes && setNodeUrls(winSeed.nodes)
      if (winSeed.api_base || winSeed.endpoints) {
        const old = Db.get<any>('app_seed_config') || {}
        const newConfig = {
          ...old,
          serverUrl: winSeed.api_base || old.serverUrl,
          endpoints: winSeed.endpoints || old.endpoints,
          shopUrl: winSeed.shop_url || winSeed.shop || old.shopUrl,
          stUrl: winSeed.st || old.stUrl
        }
        Db.set('app_seed_config', newConfig)
        serverUrl = newConfig.serverUrl || serverUrl
      }
    }

    // contract: selectedNode keeps the user's selection ('auto'), actualNode reports the winner
    pushStatus({
      isConnected: true,
      selectedNode: manualNode || 'auto',
      actualNode: winner.nodeId,
      error: null,
      seed: winner.seed
    })

    EngineService.initEngineConfig().catch(() => {})
    await autoLogin()
  } catch (e: any) {
    console.error('[NET] all ladder probes failed:', e.message)
    pushStatus({ isConnected: false, selectedNode: manualNode || 'auto', actualNode: null, error: 'ERR_ALL_NODES_DOWN' })
  }
}

// Actively verify current cloud node and auto-failover via 4-node ladder racing if unreachable
async function probeAndHealCloudNode(): Promise<{ ok: boolean; switched: boolean }> {
  const prevNode = currentConnectedNode
  if (prevNode) {
    const quick = await doConnect(prevNode, 3500)
    if (quick.success) {
      return { ok: true, switched: false }
    }
    // Clear stale node id before racing so autoConnect outcome is unambiguous
    currentConnectedNode = null
  }
  await autoConnect()
  if (currentConnectedNode) {
    return { ok: true, switched: !prevNode || currentConnectedNode !== prevNode }
  }
  return { ok: false, switched: false }
}

async function requestBase64<T>(endpoint: string, body: object): Promise<{ data: T | null; err?: string }> {
  if (!serverUrl) return { data: null, err: 'ERR_SERVER_REQUIRED' }
  try {
    const res = await titanFetch(`${serverUrl}${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })

    if (!res.ok) {
      if (res.status === 400) {
        try {
          const errJson = await res.json()
          if (errJson?.msg && typeof errJson.msg === 'string') {
            return { data: null, err: errJson.msg }
          }
        } catch {}
      }
      if (res.status === 401) return { data: null, err: 'ERR_INVALID_CREDENTIALS' }
      if (res.status === 409) return { data: null, err: 'ERR_IDENTITY_OCCUPIED' }
      if (res.status === 429) return { data: null, err: 'ERR_TOO_MANY_REQUESTS' }
      if (res.status >= 500) return { data: null, err: 'ERR_SERVER_MAINTENANCE' }
      return { data: null, err: `ERR_REQUEST_ERROR:${res.status}` }
    }

    const json = await res.json() as { data?: { data?: string } | string }
    const base64Payload = typeof json.data === 'object' ? json.data?.data : json.data
    if (!base64Payload || typeof base64Payload !== 'string') return { data: null, err: 'ERR_SERVER_RESPONSE_ERROR' }

    const decoded = SecurityService.decryptPayload<T>(base64Payload)
    return { data: decoded, err: decoded ? undefined : 'ERR_DECRYPT_FAIL' }
  } catch (e: any) {
    return { data: null, err: 'ERR_NETWORK_ERROR' }
  }
}

async function requestBootstrap(): Promise<any | null> {
  const token = Db.getEncrypted<any>('auth_ticket')?.token
  if (!serverUrl || !token) return null
  try {
    const res = await titanFetch(`${serverUrl}/titan/bootstrap.php?t=${Date.now()}`, {
      headers: { 'X-Titan-Token': token }
    })
    if (!res.ok) return null
    CoverPackService.syncServerTimeFromHeader(res.headers.get('date'))
    const json = await res.json() as { data?: { data?: string } | string }
    const hexPayload = typeof json.data === 'object' ? json.data?.data : json.data
    if (!hexPayload) return null
    const decrypted = SecurityService.decryptNetworkPayload<any>(hexPayload)
    return decrypted?.data ?? null
  } catch (e) {
    return null
  }
}

async function postLoginSync(userId: number, username: string): Promise<{ success: boolean; msg?: string }> {
  const p = await requestBootstrap()
  if (!p) return { success: false, msg: 'ERR_BOOTSTRAP_FAIL' }

  const up = p.user_profile
  const quota = p.quota_info
  if (up) {
    const profile = {
      id: up.id, username: up.username, email: up.email || '', avatarUrl: up.avatar || '', hbits: up.hbits || 0, groupIds: [], mainGroup: up.level_label || 'Free', vipLevel: up.level_id || 0,
      dailyQuota: { used: quota?.used || 0, limit: quota?.limit || 0, remaining: quota?.remaining || 0, extraRemaining: quota?.extra_remaining || quota?.extraRemaining || 0 },
      isVip: (up.level_id || 0) > 0, vipExpireDate: up.expire_date || ((up.level_id || 0) > 0 ? 'ACTIVE' : null), cores: (up.level_id || 0) > 1 ? 4 : 1
    }
    Db.set(`user.${up.id}.profile`, profile)
  }
  if (p.endpoints) Db.set('endpoints', p.endpoints)
  if (p.sidebar) Db.set('sidebar', p.sidebar)
  if (p.app_config) Db.set('app_settings', p.app_config)
  if (quota) Db.set('quota_info', quota)

  safeSend('auth:bootstrap', { endpoints: p.endpoints, sidebar: p.sidebar, appConfig: p.app_config, userProfile: p.user_profile, quotaInfo: quota, minigameRewards: p.minigame_rewards || null })
  safeSend('auth:login-success', { userId, username })
  return { success: true }
}

let smallToolSyncTimer: NodeJS.Timeout | null = null
function scheduleSmallToolSync() {
  if (smallToolSyncTimer) {
    clearTimeout(smallToolSyncTimer)
    smallToolSyncTimer = null
  }
  smallToolSyncTimer = setTimeout(() => {
    smallToolSyncTimer = null
    ToolService.syncInstalledSmallToolsInBackground(data => safeSend('tools:changed', data)).catch(() => {})
  }, 8000)
}

export async function syncProfile(): Promise<boolean> {
  const ticket = Db.getEncrypted<any>('auth_ticket')
  if (!ticket?.token || !ticket?.userId) return false
  const res = await postLoginSync(ticket.userId, ticket.username || '')
  return res.success
}

const issueTicket = async (data: any, identifier: string, expire: number): Promise<{ success: boolean; msg: string }> => {
  const saved = Db.setEncrypted('auth_ticket', { token: data.access_token, refresh_token: data.refresh_token, userId: data.user_id, username: data.username || identifier, expires_in: expire, session_key: data.session_key || '' })
  if (!saved) return { success: false, msg: 'ERR_TICKET_STORE_FAIL' }

  SecurityService.initializeNetworkSecurity(data.session_key || '')
  const syncRes = await postLoginSync(data.user_id, data.username || identifier)

  if (!syncRes.success) {
    Db.setEncrypted('auth_ticket', null)
    SecurityService.initializeNetworkSecurity('')
    return { success: false, msg: syncRes.msg || 'ERR_SYNC_FAIL' }
  }

  const freshTicket = Db.getEncrypted<any>('auth_ticket')
  if (freshTicket?.token && serverUrl) {
    HeartbeatService.start(freshTicket.token, serverUrl)
    CloudSaveService.reconcileTcCloudProfile().catch(() => {})
  }

  setTimeout(() => {
    safeSend('app:trigger-update-check', {})
  }, 4000)

  setTimeout(() => {
    PatternSyncService.validatePatterns().catch(() => {})
  }, 3000)
  scheduleSmallToolSync()
  return { success: true, msg: 'SUCCESS_AUTH' }
}

const CLIENT_DEVICE_ID_KEY = 'client_device_id'

function getClientDeviceMeta() {
  let deviceId = ''
  try {
    const saved = String(Db.get<string>(CLIENT_DEVICE_ID_KEY) || '').trim()
    if (/^tc_[a-f0-9]{24,48}$/.test(saved)) {
      deviceId = saved
    }
  } catch {}
  if (!deviceId) {
    deviceId = `tc_${crypto.randomBytes(16).toString('hex')}`
    try { Db.set(CLIENT_DEVICE_ID_KEY, deviceId) } catch {}
  }

  let deviceName = 'Windows PC'
  try {
    const host = os.hostname().replace(/[\x00-\x1F\x7F]/g, '').trim()
    if (host) deviceName = host.slice(0, 64)
  } catch {}

  let osInfo = 'Windows'
  try {
    const parts = (os.release() || '').split('.')
    const build = parseInt(parts[2] || '0', 10)
    if (parts[0] === '10' && parts[1] === '0') {
      osInfo = build >= 22000 ? 'Windows 11' : 'Windows 10'
    } else if (process.platform !== 'win32') {
      osInfo = process.platform
    }
  } catch {}

  let clientVersion = ''
  try {
    clientVersion = app.getVersion() || ''
  } catch {}

  return {
    device_id: deviceId,
    device_name: deviceName,
    os_info: osInfo,
    client_version: clientVersion
  }
}

function invalidateLocalSession(reason = 'ERR_SESSION_REVOKED') {
  HeartbeatService.stop()
  Db.setEncrypted('auth_ticket', null)
  Db.set('user_profile', null)
  CloudSaveService.clearSessionSyncState()
  SecurityService.initializeNetworkSecurity('')
  safeSend('auth:session-invalid', { message: reason })
}

async function handleLogin(identification: string, password: string) {
  const result = await requestBase64<any>('/titan/titan_auth.php', { action: 'login', identification, password, ...getClientDeviceMeta() })
  if (result.err) return { success: false, msg: result.err }
  const data = result.data
  return data?.access_token ? await issueTicket(data, identification, 7200) : { success: false, msg: 'ERR_INVALID_CREDENTIALS' }
}

async function solveRegPow(nonce: string, difficulty: number): Promise<string> {
  const diff = Math.min(22, Math.max(1, Math.trunc(difficulty)))
  const fullBytes = diff >> 3
  const remBits = diff & 7
  const mask = remBits ? ((0xff << (8 - remBits)) & 0xff) : 0
  const maxIter = 5_000_000
  for (let sol = 0; sol < maxIter; sol++) {
    const h = crypto.createHash('sha256').update(`${nonce}:${sol}`).digest()
    let ok = true
    for (let i = 0; i < fullBytes; i++) {
      if (h[i] !== 0) { ok = false; break }
    }
    if (ok && remBits && (h[fullBytes] & mask) !== 0) ok = false
    if (ok) return String(sol)
    if ((sol & 8191) === 8191) {
      await new Promise<void>(r => setImmediate(r))
    }
  }
  return ''
}

async function fetchAndSolveRegPow(): Promise<Record<string, any>> {
  const sUrl = serverUrl || Db.get<any>('app_seed_config')?.serverUrl || ''
  if (!sUrl) return {}
  try {
    const res = await titanFetch(`${sUrl}/titan/titan_register.php`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'challenge' }),
      signal: AbortSignal.timeout(5000)
    })
    if (!res.ok) return {}
    const json = await res.json().catch(() => null) as any
    const d = json?.data
    if (json?.code !== 200 || !d?.nonce || !d?.sig || !d?.difficulty || !d?.ts) return {}
    const solution = await solveRegPow(String(d.nonce), Number(d.difficulty))
    if (!solution) return {}
    return {
      pow_nonce: String(d.nonce),
      pow_ts: Number(d.ts),
      pow_diff: Number(d.difficulty),
      pow_sig: String(d.sig),
      pow_solution: solution
    }
  } catch {
    return {}
  }
}

async function handleRegister(username: string, email: string, password: string) {
  const powFields = await fetchAndSolveRegPow()
  const result = await requestBase64<any>('/titan/titan_register.php', { username, email, password, ...powFields, ...getClientDeviceMeta() })
  if (result.err) return { success: false, msg: result.err }
  const data = result.data
  return data?.access_token ? await issueTicket(data, username, 3600) : { success: false, msg: 'ERR_REGISTER_REJECTED' }
}

async function handleRefresh() {
  const t = Db.getEncrypted<any>('auth_ticket')
  if (!t?.refresh_token) return { success: false, msg: 'ERR_TICKET_LOST' }
  const result = await requestBase64<any>('/titan/titan_auth.php', { action: 'refresh', refresh_token: t.refresh_token, ...getClientDeviceMeta() })
  if (result.err) return { success: false, msg: result.err }
  const data = result.data
  if (!data?.access_token) return { success: false, msg: 'ERR_TICKET_EXPIRED' }

  Db.setEncrypted('auth_ticket', { ...t, token: data.access_token, refresh_token: data.refresh_token, expires_in: data.expires_in || 7200, session_key: data.session_key || t.session_key || '' })
  data.session_key && SecurityService.initializeNetworkSecurity(data.session_key)
  return { success: true, msg: 'SUCCESS_REFRESH' }
}

export async function autoLogin() {
  if (!serverUrl) {
    const seed = Db.get<any>('app_seed_config')
    if (seed?.serverUrl) serverUrl = seed.serverUrl
  }
  if (!serverUrl) return

  const ticket = Db.getEncrypted<any>('auth_ticket')
  if (!ticket?.token) {
    safeSend('auth:ready-guest', null)
    return
  }

  const res = await handleRefresh()
  if (!res.success) {
    safeSend('auth:session-invalid', { message: res.msg })
    pushStatus({ isConnected: true, selectedNode: currentConnectedNode, error: res.msg || 'ERR_SESSION_INVALID' })
    return
  }

  const syncRes = await postLoginSync(ticket.userId, ticket.username)
  if (!syncRes.success) {
    safeSend('auth:session-invalid', { message: syncRes.msg || 'ERR_SYNC_FAIL' })
    pushStatus({ isConnected: true, selectedNode: currentConnectedNode, error: syncRes.msg || 'ERR_SYNC_FAIL' })
  } else {
    const freshTicket = Db.getEncrypted<any>('auth_ticket')
    if (freshTicket?.token && serverUrl) {
      HeartbeatService.start(freshTicket.token, serverUrl)
      CloudSaveService.reconcileTcCloudProfile().catch(() => {})
    }
    setTimeout(() => {
      safeSend('app:trigger-update-check', {})
    }, 4000)
    setTimeout(() => {
      PatternSyncService.validatePatterns().catch(() => {})
    }, 3000)
    scheduleSmallToolSync()
  }
}

async function handleRedeem(card: string, contact: string): Promise<{ success: boolean; msg: string; data?: any }> {
  const ticket = Db.getEncrypted<any>('auth_ticket')
  if (!ticket?.token) return { success: false, msg: 'ERR_LOGIN_REQUIRED' }
  if (!serverUrl) return { success: false, msg: 'ERR_SERVER_REQUIRED' }

  try {
    const res = await titanFetch(`${serverUrl}/titan/nuke.php`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Titan-Token': ticket.token }, body: JSON.stringify({ card, contact }) })
    const json = await res.json() as { code?: number; msg?: string; data?: any }
    if (json.code !== 200) return { success: false, msg: json.msg || 'ERR_REDEEM_FAIL' }

    const hexPayload = json.data?.data
    if (!hexPayload || typeof hexPayload !== 'string') return { success: false, msg: 'ERR_SERVER_RESPONSE_ERROR' }

    const decrypted = SecurityService.decryptNetworkPayload<any>(hexPayload)
    if (!decrypted) return { success: false, msg: 'ERR_DECRYPT_FAIL' }

    const expireDate = decrypted.data?.expire_date || 'PERMANENT'
    await postLoginSync(ticket.userId, ticket.username)
    return { success: true, msg: 'SUCCESS_REDEEM', data: { expireDate } }
  } catch (e: any) {
    return { success: false, msg: 'ERR_NETWORK_ERROR' }
  }
}

async function forgotApi(body: object): Promise<any> {
  if (!serverUrl) return { ok: false, msg: 'ERR_OFFLINE_MODE' }
  try {
    const res = await titanFetch(`${serverUrl}/titan/reset_api.php`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Titan-Token': process.env.TITAN_ADMIN_TOKEN || '' }, body: JSON.stringify(body) })
    return await res.json()
  } catch (e) {
    return { ok: false, msg: 'ERR_NETWORK_ERROR' }
  }
}

async function fetchSecureLinkDirect(resourceId: string, sUrl: string): Promise<{ success: boolean; mirrors?: any[]; coverUrl?: string; msg?: string }> {
  const token = Db.getEncrypted<any>('auth_ticket')?.token
  if (!sUrl || !token) return { success: false, msg: 'ERR_OFFLINE_OR_UNAUTHORIZED' }

  try {
    const res = await titanFetch(`${sUrl}/titan/titan_gateway.php`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Titan-Token': token },
      body: JSON.stringify({ action: 'fetch_secure_link', resource_id: resourceId })
    })

    let json: { code?: number; msg?: string; data?: { data?: string } | string } | null = null
    try {
      json = await res.json() as any
    } catch {}

    if (res.status === 429 || json?.code === 429) return { success: false, msg: json?.msg || 'QUOTA_EXHAUSTED' }
    if (!res.ok) return { success: false, msg: json?.msg || `ERR_REQUEST:${res.status}` }


    if (!json || json.code !== 200) return { success: false, msg: json?.msg || 'errors.deployNoManifest' }

    const hexPayload = typeof json.data === 'object' ? json.data?.data : json.data
    if (!hexPayload) return { success: false, msg: 'ERR_SERVER_RESPONSE' }

    const decrypted = SecurityService.decryptNetworkPayload<any>(hexPayload)
    if (!decrypted || !decrypted.data) return { success: false, msg: 'ERR_DECRYPT_FAIL' }

    const actualData = decrypted.quota_limit !== undefined ? decrypted : (decrypted.data || decrypted)
    if (actualData.quota_limit !== undefined) {
      GatewayService.pushQuotaUpdate(actualData.quota_limit, actualData.quota_remaining, actualData.extra_remaining || 0)
    }

    const mirrors = Array.isArray(decrypted.data) 
      ? decrypted.data 
      : (decrypted.data.data || decrypted.data.mirrors || [])

    const coverUrl = (actualData as any).cover_url || ''

    return { success: true, mirrors, coverUrl }
  } catch (e: any) {
    return { success: false, msg: 'ERR_NETWORK_ERROR' }
  }
}

let isAppFirstLaunch = false

export async function launchTitanGame(appId: string, options?: { onlineFix?: boolean; realAppId?: boolean }): Promise<{ success: boolean; msg: string }> {
  const cleanAppId = String(appId).replace(/^steam_gate_/, '').trim()
  if (!/^\d+$/.test(cleanAppId)) return { success: false, msg: 'ERR_INVALID_APPID' }

  try {
    const det = await SteamDetector.detect().catch(() => null)
    const steamPath = det?.path || ''
    const mode = ModeSwitchService.getMode()

    // 纯净模式防漏守护：Steam 未运行时全自动拉起纯净注入版 Steam，已运行则直接复用避免频繁重启
    if (mode === 'pure' && !WinNative.isProcessRunning('steam.exe')) {
      const steamRes = await SteamLaunchService.launchSteam()
      if (!steamRes.success) {
        return { success: false, msg: steamRes.error || 'ERR_PURE_STEAM_LAUNCH_FAILED' }
      }
      // 等待刚拉起的 Steam 完成基础 IPC 与协议就绪
      await new Promise((r) => setTimeout(r, 1500))
    }

    // 本地守护启动联动：跟随活根读取 appid.lua 并按目录自动识别引擎挂载护航
    const guardRes = await TitanGuardService.armInjector(cleanAppId, steamPath)

    const extraArgs: string[] = []
    if (options?.onlineFix) {
      extraArgs.push('-onlinefix')
      if (options.realAppId) extraArgs.push('-realappid')
    }
    if (guardRes.engine === 'electron' && guardRes.proxyPort) {
      extraArgs.push(`--proxy-server=http://127.0.0.1:${guardRes.proxyPort}`, '--ignore-certificate-errors')
    }

    if (extraArgs.length > 0) {
      const launchUri = `steam://run/${cleanAppId}//${encodeURIComponent(extraArgs.join(' '))}/`
      const steamExe = steamPath ? path.join(steamPath, 'steam.exe') : ''
      if (steamExe && fs.existsSync(steamExe)) {
        const cleanEnv = { ...process.env, CR_STATE_DIR: ModeSwitchService.ostDir }
        const spawned = await new Promise<boolean>((resolve) => {
          let settled = false
          const done = (ok: boolean) => {
            if (settled) return
            settled = true
            resolve(ok)
          }
          try {
            const child = spawn(steamExe, ['-applaunch', cleanAppId, ...extraArgs], {
              detached: true,
              stdio: 'ignore',
              cwd: path.dirname(steamExe),
              env: cleanEnv
            })
            child.once('error', () => done(false))
            child.once('spawn', () => {
              child.unref()
              done(true)
            })
          } catch {
            done(false)
          }
        })
        if (spawned) return { success: true, msg: 'LAUNCH_OK' }
      }
      await shell.openExternal(launchUri)
      return { success: true, msg: 'LAUNCH_OK' }
    }

    await shell.openExternal(`steam://run/${cleanAppId}`)
    return { success: true, msg: 'LAUNCH_OK' }
  } catch (e: any) {
    return { success: false, msg: e?.message || 'ERR_LAUNCH_FAILED' }
  }
}

export function initCore(mainWindow: BrowserWindow, isFirstLaunch = false) {
  isAppFirstLaunch = isFirstLaunch
  mainWindowRef = mainWindow
  serverUrl = Db.get<any>('app_seed_config')?.serverUrl || ''

  DownloadService.registerIpcHandlers()
  DownloadService.startDaemon().catch(() => {})

  HeartbeatService.onTokenRefresh = async () => {
    const res = await handleRefresh()
    return res.success ? (Db.getEncrypted<any>('auth_ticket')?.token || null) : null
  }
  HeartbeatService.onSessionRevoked = () => {
    invalidateLocalSession('ERR_SESSION_REVOKED')
  }
  UpdaterService.registerIpcHandlers()

  setTimeout(() => {
    refreshCopywriting(serverUrl).catch(() => {}); RacingDownloader.cleanupStaleTempDirs(); ToolService.cleanupStaleRaceDirs()
  }, 4000)

  setTimeout(() => {
    DepotKeyService.syncIfNeeded().catch(() => {})
  }, 120_000)
  
  CoverPackService.init()
  try { (protocol as any).unhandle('titan-img') } catch {}
  protocol.handle('titan-img', async (request) => {
    try {
      const url = new URL(request.url)

      if (url.hostname === 'minigame') {
        const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '')
        const m = rel.match(/^games\/([a-zA-Z0-9_-]+)\/(.+)$/)
        if (!m) return new Response('Forbidden', { status: 403 })
        const gameId = m[1]
        if (!MINI_GAME_IDS.includes(gameId as any)) return new Response('Forbidden', { status: 403 })
        const relPath = m[2]
        if (relPath.split('/').some((seg: string) => seg === '..')) return new Response('Forbidden', { status: 403 })
        const baseDir = path.join(GAMES_ROOT, gameId)
        const filePath = path.normalize(path.join(baseDir, relPath))
        const baseLower = (baseDir + path.sep).toLowerCase()
        if (!filePath.toLowerCase().startsWith(baseLower)) return new Response('Forbidden', { status: 403 })
        if (!fs.existsSync(filePath)) return new Response('Not Found', { status: 404 })

        const stat = fs.statSync(filePath)
        const size = stat.size
        const mimeMap: Record<string, string> = {
          '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
          '.svg': 'image/svg+xml', '.webp': 'image/webp', '.json': 'application/json',
          '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav',
          '.mp4': 'video/mp4', '.webm': 'video/webm'
        }
        const mime = mimeMap[path.extname(filePath).toLowerCase()] || 'application/octet-stream'
        const rangeHeader = request.headers.get('range')
        if (rangeHeader) {
          const rm = rangeHeader.match(/bytes=(\d+)-(\d*)/)
          const start = rm ? parseInt(rm[1], 10) : 0
          const end = rm && rm[2] ? Math.min(parseInt(rm[2], 10), size - 1) : size - 1
          if (Number.isNaN(start) || start >= size || start > end) {
            return new Response(null, {
              status: 416,
              headers: { 'Content-Range': `bytes */${size}`, 'Accept-Ranges': 'bytes' }
            })
          }
          const chunk = fs.createReadStream(filePath, { start, end })
          return new Response(Readable.toWeb(chunk) as unknown as ReadableStream, {
            status: 206,
            headers: {
              'Content-Range': `bytes ${start}-${end}/${size}`,
              'Accept-Ranges': 'bytes',
              'Content-Length': String(end - start + 1),
              'Content-Type': mime
            }
          })
        }
        return new Response(Readable.toWeb(fs.createReadStream(filePath)) as unknown as ReadableStream, {
          status: 200,
          headers: { 'Accept-Ranges': 'bytes', 'Content-Length': String(size), 'Content-Type': mime }
        })
      }

      const id = decodeURIComponent(url.pathname.replace(/^\//, ''))
      if (!/^[a-zA-Z0-9_-]+$/.test(id)) return new Response('Forbidden', { status: 403 })

      if (url.hostname === 'cover') {
        const fallbackSrc = url.searchParams.get('src') || undefined
        let coverPath = CoverPackService.resolveLocalCover(id, fallbackSrc)
        if (!coverPath) {
          const ok = await CoverPackService.fetchAndCacheCover(id, fallbackSrc)
          if (ok) {
            coverPath = CoverPackService.resolveLocalCover(id, fallbackSrc)
          }
        }
        if (coverPath) return net.fetch(pathToFileURL(coverPath).href)
        return new Response('Not Found', { status: 404 })
      }

      if (url.hostname === 'steam') {
        const normalizedId = id.replace(/^steam_gate_/, '')
        if (!/^\d+$/.test(normalizedId)) return new Response('Forbidden', { status: 403 })
        const detectRes = await SteamDetector.detect()
        if (!detectRes?.path) return new Response('Not Found', { status: 404 })

        const isHeader = url.searchParams.get('header') === '1'
        if (isHeader) {
          const headerPath = CoverPackService.resolveSteamHeader(normalizedId, detectRes.path)
          if (headerPath) return net.fetch(pathToFileURL(headerPath).href)
        } else {
          const coverPath = CoverPackService.resolveSteamCover(normalizedId, detectRes.path)
          if (coverPath) return net.fetch(pathToFileURL(coverPath).href)
        }
        return new Response('Not Found', { status: 404 })
      }

      return new Response(null, { status: 400 })
    } catch (e) {
      return new Response('Server Error', { status: 500 })
    }
  })

  ipcMain.removeHandler('sys:check-local-cover')
  ipcMain.handle('sys:check-local-cover', async (_e, id: string) => {
    if (!id) return false
    return CoverPackService.hasLocalCover(id)
  })

  ipcMain.removeHandler('sys:client-ready')
  ipcMain.handle('sys:client-ready', async () => {
    console.log('[LifeCycle] 收到前端就绪信号 (sys:client-ready), 准备触发 ui-ready 并启动后台连接')
    // 渲染进程 Vue 树与 BootSplash 遮罩已彻底渲染完毕，安全通知主窗口
    mainWindowRef?.emit('titan:ui-ready')

    const firstLaunch = isAppFirstLaunch
    // 一次性消费首发标记，保证全量同步仅执行一次，后续启动与重连纯走增量
    isAppFirstLaunch = false
    Db.markFirstLaunchComplete()

    // data track: fire-and-forget - network handshake + warm-up preload in background
    autoConnect().then(() => {
      const sUrl = Db.get<any>('app_seed_config')?.serverUrl || serverUrl
      if (sUrl) {
        
        SyncManager.startSync({ force: firstLaunch }).catch(() => {})
      }
    }).catch((err: any) => {
      console.error('[NET] autoConnect error:', err)
    })

    SteamDetector.detect().then((det) => {
      if (det?.path) DepotHealerService.start(det.path).catch(() => {})
    }).catch(() => {})

    // return the REAL first-launch flag in 0ms (flag passed from main.ts via initCore)
    return { isFirstLaunch: firstLaunch }
  })

  // 安全拦截：禁止通过通用配置接口读取或篡改核心凭证与网络底层配置
  const SENSITIVE_CONFIG_KEYS = new Set(['auth_ticket', 'app_seed_config', 'titan_nodes'])

  ipcMain.removeHandler('sys:get-config')
  ipcMain.handle('sys:get-config', async (_e, key: string) => {
    if (SENSITIVE_CONFIG_KEYS.has(key)) return null
    return Db.get(key)
  })

  ipcMain.removeHandler('sys:set-config')
  ipcMain.handle('sys:set-config', async (_e, key: string, value: any) => {
    if (SENSITIVE_CONFIG_KEYS.has(key)) return { success: false, error: 'ERR_ACCESS_DENIED' }
    return Db.set(key, value)
  })

  ipcMain.removeHandler('sys:sync-start')
  ipcMain.handle('sys:sync-start', async (_e, options) => {
    try {
      SyncManager.startSync(options).catch(() => {})
      return { success: true }
    } catch (e: any) {
      return { success: false, error: e.message }
    }
  })

  registerEngineService()

  ipcMain.removeHandler('steam:detect')
  ipcMain.handle('steam:detect', async () => await SteamDetector.detect())

  ipcMain.removeHandler('steam:select-folder')
  ipcMain.handle('steam:select-folder', async () => {
    if (!mainWindowRef) return { canceled: true }
    const res = await dialog.showOpenDialog(mainWindowRef, { title: '请指派 Steam 核心环境 (必须包含 steam.exe)', properties: ['openDirectory'] })
    if (res.canceled || res.filePaths.length === 0) return { canceled: true }

    const dir = res.filePaths[0]
    const isValid = await SteamDetector.validatePath(dir)
    if (!isValid) return { success: false, msg: 'ERR_STEAM_VALIDATE_FAIL' }

    SteamDetector.setManualPath(dir)
    return { success: true, path: dir, source: 'manual' }
  })

  ipcMain.removeHandler('auth:connect')
  ipcMain.handle('auth:connect', async (_e, id: string, emergencyKey?: string) => {
    if (id === 'auto') {
      // route AUTO to the ladder, never to doConnect('auto') which has no url and would
      // instantly fail with ERR_NODE_FAIL:auto
      Db.set('titan_nodes', { selectedNode: 'auto', nodes: activeNodeUrls || {} })
      await autoConnect()
      return { success: true }
    }

    // [容灾] 手动应急节点：TITAN-key 解码成功后覆写当前选中节点槽位并持久化（UI 布局不变）
    if (emergencyKey && typeof emergencyKey === 'string') {
      const trimmedKey = emergencyKey.trim()
      if (!trimmedKey.startsWith('TITAN-') || !decodeKey(trimmedKey)) {
        return { success: false, error: 'ERR_INVALID_NODE_KEY' }
      }
      activeNodeUrls = { ...(activeNodeUrls || {}), [id]: trimmedKey }
      Db.set('titan_nodes', { selectedNode: id, nodes: activeNodeUrls })
    }

    // explicit concrete node (node1 / node2 / node3)
    currentConnectedNode !== id && (currentConnectedNode = null)
    const res = await doConnect(id)
    if (res.success) {
      Db.set('titan_nodes', { selectedNode: id, nodes: activeNodeUrls || {} })
      // batch61: 成功种子的自宣节点表刚覆写了内存表——应急 key 必须重放覆写，否则重启即失效
      if (emergencyKey && typeof emergencyKey === 'string') {
        activeNodeUrls = { ...(activeNodeUrls || {}), [id]: emergencyKey.trim() }
        Db.set('titan_nodes', { selectedNode: id, nodes: activeNodeUrls })
      }
      serverUrl = Db.get<any>('app_seed_config')?.serverUrl || serverUrl
      await autoLogin()
    }
    pushStatus({ isConnected: res.success, selectedNode: id, actualNode: res.success ? id : null, error: res.success ? null : `ERR_NODE_FAIL:${id}`, seed: res.seed })
    return res
  })

  ipcMain.removeHandler('auth:disconnect')
  ipcMain.handle('auth:disconnect', async () => {
    currentConnectedNode = null
    pushStatus({ isConnected: false, selectedNode: null, error: null })
    return { success: true }
  })

  ipcMain.removeHandler('auth:register')
  ipcMain.handle('auth:register', async (_e, u: string, m: string, p: string) => await handleRegister(u, m, p))

  ipcMain.removeHandler('auth:login')
  ipcMain.handle('auth:login', async (_e, i: string, p: string) => await handleLogin(i, p))

  ipcMain.removeHandler('auth:logout')
  ipcMain.handle('auth:logout', async () => {
    const sUrl = Db.get<any>('app_seed_config')?.serverUrl || serverUrl
    const token = Db.getEncrypted<any>('auth_ticket')?.token || ''
    if (sUrl && token) {
      try {
        await titanFetch(`${sUrl}/titan/device_sessions.php`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Titan-Token': token },
          body: JSON.stringify({ action: 'logout_current' }),
          signal: AbortSignal.timeout(2500)
        })
      } catch {}
    }
    HeartbeatService.stop()
    Db.setEncrypted('auth_ticket', null)
    Db.set('user_profile', null)
    CloudSaveService.clearSessionSyncState()
    SecurityService.initializeNetworkSecurity('')
    safeSend('auth:logout-success', { mode: 'hard' })
    return { success: true }
  })

  const callDeviceSessionsApi = async (payload: Record<string, any>) => {
    const sUrl = Db.get<any>('app_seed_config')?.serverUrl || serverUrl
    const token = Db.getEncrypted<any>('auth_ticket')?.token || ''
    if (!sUrl || !token) return { success: false, code: 'UNAUTHORIZED', msg: 'ERR_LOGIN_REQUIRED' }
    try {
      const res = await titanFetch(`${sUrl}/titan/device_sessions.php`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Titan-Token': token },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(8000)
      })
      const json = await res.json().catch(() => null) as any
      if (res.status === 401 || json?.code === 401) {
        invalidateLocalSession('ERR_SESSION_REVOKED')
        return { success: false, code: 'UNAUTHORIZED', msg: 'ERR_SESSION_REVOKED' }
      }
      if (!res.ok || !json || json.code !== 200) {
        return { success: false, msg: json?.msg || `HTTP_${res.status}` }
      }
      return { success: true, ...(json.data || {}) }
    } catch {
      return { success: false, msg: 'ERR_NETWORK_ERROR' }
    }
  }

  ipcMain.removeHandler('auth:list-devices')
  ipcMain.handle('auth:list-devices', async () => {
    const res = await callDeviceSessionsApi({ action: 'list', ...getClientDeviceMeta() })
    if (!res.success) return res
    return {
      success: true,
      maxDevices: Number(res.max_devices || 5),
      devices: Array.isArray(res.devices) ? res.devices : []
    }
  })

  ipcMain.removeHandler('auth:kick-devices')
  ipcMain.handle('auth:kick-devices', async (_e, deviceIds: number[]) => {
    const cleanIds = Array.isArray(deviceIds)
      ? Array.from(new Set(deviceIds.map((v) => Math.trunc(Number(v))).filter((v) => v > 0))).slice(0, 20)
      : []
    if (cleanIds.length === 0) return { success: true, kicked: 0 }
    return await callDeviceSessionsApi({ action: 'kick', device_ids: cleanIds })
  })

  ipcMain.removeHandler('auth:kick-other-devices')
  ipcMain.handle('auth:kick-other-devices', async () => {
    return await callDeviceSessionsApi({ action: 'kick_others' })
  })

  ipcMain.removeHandler('auth:refresh')
  ipcMain.handle('auth:refresh', async () => await handleRefresh())

  ipcMain.removeHandler('auth:redeem')
  ipcMain.handle('auth:redeem', async (_e, card: string, contact: string) => await handleRedeem(card, contact))

  ipcMain.removeHandler('auth:forgot-search')
  ipcMain.handle('auth:forgot-search', async (_e, u: string, m: string) => {
    activeResetSession = null
    const res = await forgotApi({ act: 'search', kw: u, email: m })

    if (res?.ok && res?.id) {
      if (res.reset_ticket) {
        activeResetSession = {
          uid: res.id,
          ticket: res.reset_ticket,
          expire: Date.now() + 300000
        }
      }
      return { ok: true, id: res.id, username: res.username }
    }
    return { ok: false, msg: res?.err || 'ERR_ACCOUNT_NOT_FOUND' }
  })

  ipcMain.removeHandler('auth:forgot-reset')
  ipcMain.handle('auth:forgot-reset', async (_e, uid: number, pass: string, email: string) => {
    const ticket = (activeResetSession && activeResetSession.uid === uid && Date.now() < activeResetSession.expire)
      ? activeResetSession.ticket
      : ''

    const res = await forgotApi({ act: 'reset', uid, pass, email, reset_ticket: ticket })
    if (res?.ok) {
      activeResetSession = null
    }
    return res
  })

  // Local registry reads use native Unicode WinNative.regReadString to avoid GBK mojibake

  const extractExeFromCommand = (cmd: string): string => {
    const trimmed = cmd.trim()
    if (!trimmed) return ''
    if (trimmed.startsWith('"')) {
      const end = trimmed.indexOf('"', 1)
      return end > 1 ? trimmed.slice(1, end).trim() : ''
    }
    const exeMatch = trimmed.match(/^(.+?\.exe)(?:\s|$)/i)
    return exeMatch ? exeMatch[1].trim() : trimmed.split(/\s+/)[0]
  }

  const isCommandRegistryHealthy = (subKey: string): boolean => {
    // Only bypass health check when the native bridge itself failed to load
    if (!WinNative.getNativeModule()) return true
    try {
      // Read via native Unicode Win32 API to avoid GBK/CP936 mojibake on Chinese user/install paths
      const defaultCmd = (WinNative.regReadString('HKCR', subKey, '') || '').trim()
      if (!defaultCmd) {
        const delegateExecute = (WinNative.regReadString('HKCR', subKey, 'DelegateExecute') || '').trim()
        return delegateExecute.length > 0
      }
      const expanded = defaultCmd.replace(/%([^%]+)%/g, (_m, name) => process.env[name] || `%${name}%`)
      const exePath = extractExeFromCommand(expanded)
      if (!exePath || !/^[a-zA-Z]:\\/.test(exePath)) return true
      return fs.existsSync(exePath)
    } catch {
      return true
    }
  }

  const isWinProtocolHandlerHealthy = (scheme: string): boolean => {
    if (process.platform !== 'win32') return true
    if (!WinNative.getNativeModule()) return true
    try {
      const progId = (WinNative.regReadString(
        'HKCU',
        `Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\${scheme}\\UserChoice`,
        'ProgId'
      ) || '').trim()
      if (progId) {
        return isCommandRegistryHealthy(`${progId}\\shell\\open\\command`)
      }
    } catch {
      return true
    }
    return isCommandRegistryHealthy(`${scheme}\\shell\\open\\command`)
  }

  const tryLaunchInstalledBrowser = async (url: string): Promise<boolean> => {
    if (process.platform !== 'win32') return false
    const candidates = [
      path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft\\Edge\\Application\\msedge.exe'),
      path.join(process.env['ProgramFiles'] || 'C:\\Program Files', 'Microsoft\\Edge\\Application\\msedge.exe'),
      path.join(process.env['ProgramFiles'] || 'C:\\Program Files', 'Google\\Chrome\\Application\\chrome.exe'),
      path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Google\\Chrome\\Application\\chrome.exe'),
      path.join(process.env['LOCALAPPDATA'] || '', 'Google\\Chrome\\Application\\chrome.exe'),
      path.join(process.env['ProgramFiles'] || 'C:\\Program Files', 'Mozilla Firefox\\firefox.exe'),
      path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Mozilla Firefox\\firefox.exe'),
      path.join(process.env['ProgramFiles'] || 'C:\\Program Files', 'BraveSoftware\\Brave-Browser\\Application\\brave.exe')
    ].filter(p => p && fs.existsSync(p))

    for (const exe of candidates) {
      const ok = await new Promise<boolean>((resolve) => {
        let settled = false
        const finish = (v: boolean) => { if (!settled) { settled = true; resolve(v) } }
        try {
          const child = spawn(exe, [url], { detached: true, stdio: 'ignore' })
          child.once('error', () => finish(false))
          child.once('spawn', () => { child.unref(); finish(true) })
        } catch {
          finish(false)
        }
      })
      if (ok) return true
    }
    return false
  }

  ipcMain.removeHandler('sys:open-external')
  ipcMain.handle('sys:open-external', async (_e, url: string) => {
    let parsed: URL | null = null
    try {
      if (typeof url === 'string' && !/[\r\n]/.test(url)) {
        const candidate = new URL(url)
        if (candidate.protocol === 'http:' || candidate.protocol === 'https:') {
          parsed = candidate
        }
      }
    } catch { }
    if (!parsed) {
      return { success: false, msg: 'ERR_INVALID_URL' }
    }
    const safeUrl = parsed.toString()
    const scheme = parsed.protocol === 'https:' ? 'https' : 'http'
    const handlerHealthy = isWinProtocolHandlerHealthy(scheme)
    if (handlerHealthy) {
      try {
        await shell.openExternal(safeUrl)
        return { success: true }
      } catch (err: any) {
        console.warn('[sys:open-external] shell.openExternal failed:', err?.message || err)
      }
    } else {
      console.warn(`[sys:open-external] broken ${scheme} protocol association detected, skipping ShellExecute`)
    }

    // Fallback directly to an installed browser exe to avoid Windows "找不到应用程序" dialog
    const browserLaunched = await tryLaunchInstalledBrowser(safeUrl)
    if (browserLaunched) {
      return { success: true, fallback: 'browser' }
    }

    try { clipboard.writeText(safeUrl) } catch { }
    return { success: false, msg: 'ERR_OPEN_EXTERNAL_FAILED' }
  })

  ipcMain.removeHandler('sys:get-discovery-list')
  ipcMain.handle('sys:get-discovery-list', async (_e, tabId: string) => ResourceService.getDiscoveryList(tabId))

  ipcMain.removeHandler('sys:get-collection-children')
  ipcMain.handle('sys:get-collection-children', async (_e, collectionId: string) => ResourceService.getCollectionChildren(collectionId))

  ipcMain.removeHandler('sys:global-search')
  ipcMain.handle('sys:global-search', async (_e, keyword: string) => {
    const res = await SearchService.globalSearch(keyword)
    if (res.quota) safeSend('auth:update-quota', res.quota)
    return res
  })

  ipcMain.removeHandler('sys:toggle-library')
  ipcMain.handle('sys:toggle-library', async (_e, resourceId: string, extraData?: any) => {
    const res = LibraryService.toggleLibrary(resourceId, extraData)
    if (res.success) {
      safeSend('titan:library-updated', { action: res.status, resourceId })
    }
    return res
  })

  ipcMain.removeHandler('sys:sharegate')
  ipcMain.handle('sys:sharegate', async (_e, payload) => {
    return ShareGateService.handleIpc(payload)
  })

  ipcMain.removeHandler('sys:batch-deploy-meta')
  ipcMain.handle('sys:batch-deploy-meta', async (_e, appIds: string[]) => {
    const sUrl = Db.get<any>('app_seed_config')?.serverUrl || serverUrl
    const token = Db.getEncrypted<any>('auth_ticket')?.token
    if (!sUrl || !token) return { success: false, msg: 'ERR_OFFLINE_OR_UNAUTHORIZED' }

    try {
      const res = await titanFetch(`${sUrl}/titan/titan_gateway.php`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Titan-Token': token },
        body: JSON.stringify({ action: 'batch_deploy_meta', app_ids: appIds })
      })

      const json = await res.json().catch(() => null) as { code?: number; msg?: string; data?: any } | null

      if (!res.ok) return { success: false, msg: json?.msg || `ERR_REQUEST:${res.status}` }

      if (!json) return { success: false, msg: 'ERR_SERVER_RESPONSE' }

      if (json.code !== 200) return { success: false, msg: json.msg || 'ERR_GATEWAY_REJECTED' }

      const hexPayload = typeof json.data === 'object' ? json.data?.data : json.data
      if (!hexPayload) return { success: false, msg: 'ERR_SERVER_RESPONSE' }

      const decrypted = SecurityService.decryptNetworkPayload<any>(hexPayload)
      if (!decrypted) return { success: false, msg: 'ERR_DECRYPT_FAIL' }

      return { success: true, data: decrypted?.data?.results || [] }
    } catch (e: any) {
      return { success: false, msg: 'ERR_NETWORK_ERROR' }
    }
  })

  ipcMain.removeHandler('sys:vote-game')
  ipcMain.handle('sys:vote-game', async (_e, { appId, type }: { appId: string; type: 'up' | 'down' }) => {
    const sUrl = Db.get<any>('app_seed_config')?.serverUrl || serverUrl
    if (!sUrl || !appId) return { success: false, msg: 'ERR_PARAM' }

    try {
      const res = await titanFetch(`${sUrl}/titan/vote.php`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ app_id: appId, type })
      })
      if (!res.ok) return { success: false, msg: `HTTP_${res.status}` }
      const data = await res.json()
      return { success: true, data }
    } catch (e: any) {
      return { success: false, msg: e.message }
    }
  })

  ipcMain.removeHandler('sys:get-votes')
  ipcMain.handle('sys:get-votes', async (_e, appId: string) => {
    const sUrl = Db.get<any>('app_seed_config')?.serverUrl || serverUrl
    if (!sUrl || !appId) return { success: false, votes: { up: 0, down: 0 } }

    try {
      const res = await titanFetch(`${sUrl}/titan/vote.php?app_id=${encodeURIComponent(appId)}&t=${Date.now()}`)
      if (!res.ok) return { success: false, votes: { up: 0, down: 0 } }
      const data = await res.json()
      return { success: true, votes: data?.votes || { up: 0, down: 0 } }
    } catch (e) {
      return { success: false, votes: { up: 0, down: 0 } }
    }
  })

  const tcdbMetaCache = new LruMap<string, Record<string, any> | null>(1000, 15 * 60 * 1000)
  ipcMain.removeHandler('sys:get-tcdb-meta')
  ipcMain.handle('sys:get-tcdb-meta', async (_e, appId: string, country?: string) => {
    const cleanId = String(appId || '').replace(/^(?:steam_gate_|titan_protocol_)/, '').trim()
    if (!/^\d+$/.test(cleanId)) return { success: false, meta: null }
    const rawCc = String(country || 'CN').trim().toUpperCase()
    const cc = ['CN', 'TW', 'US', 'HK', 'JP', 'GB', 'EU'].includes(rawCc) ? rawCc : 'CN'
    const cacheKey = `${cleanId}:${cc}`
    const cached = tcdbMetaCache.get(cacheKey)
    if (cached !== undefined) {
      return { success: true, meta: cached }
    }

    const sUrl = Db.get<any>('app_seed_config')?.serverUrl || serverUrl
    const token = Db.getEncrypted<any>('auth_ticket')?.token || ''
    if (!sUrl || !token) return { success: false, meta: null }

    try {
      const res = await titanFetch(`${sUrl}/titan/titan_gateway.php`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Titan-Token': token },
        body: JSON.stringify({ action: 'tcdb_meta', app_id: cleanId, country: cc })
      })
      if (!res.ok) return { success: false, meta: null }
      const json = await res.json()
      const hexPayload = typeof json.data === 'object' ? json.data?.data : json.data
      let decrypted = SecurityService.decryptNetworkPayload<any>(hexPayload)
      if (typeof decrypted === 'string') {
        try { decrypted = JSON.parse(decrypted) } catch {}
      }
      const meta = decrypted?.meta || decrypted?.data?.meta || null
      tcdbMetaCache.set(cacheKey, meta)
      return { success: true, meta }
    } catch {
      return { success: false, meta: null }
    }
  })

  ipcMain.removeHandler('titan:deploy-game')
  ipcMain.handle('titan:deploy-game', async (_e, appId: string) => {
    const detectRes = await SteamDetector.detect()
    if (!detectRes?.path) return { success: false, msg: 'ERR_DEPLOY_NO_STEAM' }

    const sUrl = Db.get<any>('app_seed_config')?.serverUrl || serverUrl

    let realSteamAppId = appId
    let requestResourceId = appId.startsWith('steam_gate_') ? appId : `steam_gate_${appId}`

    const localResRow = Db.query<any>('SELECT id, meta_json FROM titan_resources WHERE id = ?', [appId])[0]

    if (localResRow) {
      requestResourceId = localResRow.id
      try {
        const meta = JSON.parse(localResRow.meta_json || '{}')
        realSteamAppId = (meta.target_id || meta.steam_appid || appId).toString()
      } catch (e) {
      }
    } else {
      realSteamAppId = appId.replace(/^steam_gate_/, '')
    }

    const secureLinkRes = await fetchSecureLinkDirect(requestResourceId, sUrl)
    if (!secureLinkRes?.success || !secureLinkRes.mirrors || secureLinkRes.mirrors.length === 0) {
      return { success: false, msg: secureLinkRes?.msg || 'ERR_DEPLOY_NO_MANIFEST' }
    }

    const engine = 'ost' as const
    let engineConfig = Db.get<any>(`engine_config_${engine}`)
    if (!engineConfig) {
      await EngineService.initEngineConfig().catch(() => {})
      engineConfig = Db.get<any>(`engine_config_${engine}`)
      if (!engineConfig) return { success: false, msg: 'ERR_DEPLOY_NO_ENGINE' }
    }

    // 引擎版号校验：复用 EngineService 现有检测能力，版号未对齐后端最新则视为校验失败，强制走全量重新拉取
    let effectiveFastMode = (engineConfig.version || 0) > 0
    let effectiveToolUrl = engineConfig.tool_url
    let effectiveToolMirrors = engineConfig.mirrors || []
    let effectiveToolSha256 = engineConfig.tool_sha256 || ''
    let effectiveTargetDlls = engineConfig.target_dlls || []
    let effectiveRuntimeDll = engineConfig.runtime_dll || ''
    let expectedEngineVersion = engineConfig.version || 0

    try {
      const updateCheck = await EngineService.silentCheckUpdate(engine)
      if (((engineConfig.version || 0) === 0 || updateCheck.hasUpdate) && updateCheck.remoteConfig) {
        console.log(`[titan:deploy-game] 引擎版号未对齐后端最新 (本地: v${engineConfig.version || 0}, 最新: v${updateCheck.version})，触发全量重新拉取工具包`)
        effectiveFastMode = false
        expectedEngineVersion = updateCheck.version || expectedEngineVersion
        if (updateCheck.remoteConfig.tool_url) effectiveToolUrl = updateCheck.remoteConfig.tool_url
        if (updateCheck.remoteConfig.mirrors?.length) effectiveToolMirrors = updateCheck.remoteConfig.mirrors
        if (updateCheck.remoteConfig.tool_sha256) effectiveToolSha256 = updateCheck.remoteConfig.tool_sha256
        if (updateCheck.remoteConfig.target_dlls?.length) effectiveTargetDlls = updateCheck.remoteConfig.target_dlls
        if (updateCheck.remoteConfig.runtime_dll) effectiveRuntimeDll = updateCheck.remoteConfig.runtime_dll
      }
    } catch (e: any) {
      console.warn('[titan:deploy-game] 引擎版本静默校验跳过 (网络离线或异常):', e.message)
    }

    const protocolConfig: ProtocolConfig = {
      app_id: realSteamAppId,
      tool_url: effectiveToolUrl,
      tool_mirrors: effectiveToolMirrors,
      tool_sha256: effectiveToolSha256 || undefined,
      manifest_url: secureLinkRes.mirrors[0]?.url || secureLinkRes.mirrors[0],
      manifest_mirrors: secureLinkRes.mirrors.map((m: any) => m.url || m).filter(Boolean),
      target_dlls: effectiveTargetDlls,
      runtime_dll: effectiveRuntimeDll || undefined,
      fast_mode: effectiveFastMode,
      expected_engine_version: expectedEngineVersion
    }
    const deployResult = await TitanProtocol.deploy(detectRes.path, protocolConfig, engine)
    if (deployResult.success) {
      if (!effectiveFastMode) {
        EngineService.clearUpdateCheckCache()
      }
      const liveAutoUpdate = TitanProtocol.inspectLuaAutoUpdate(detectRes.path, realSteamAppId)
      LibraryService.toggleAutoUpdate(`steam_gate_${realSteamAppId}`, liveAutoUpdate)
      AchievementSyncService.ensureSchemaForApp(realSteamAppId).catch(() => {})
    }

    return deployResult
  })

  ipcMain.removeHandler('titan:uninstall-game')
  ipcMain.handle('titan:uninstall-game', async (_e, steamPath: string, appId: string, _engine?: string) => await TitanProtocol.uninstall(steamPath, appId, undefined, 'ost'))

  ipcMain.removeHandler('titan:force-restore')
  ipcMain.handle('titan:force-restore', async (_e, steamPath: string) => await TitanProtocol.forceRestore(steamPath))

  ipcMain.removeHandler('sys:fetch-secure-link')
  ipcMain.handle('sys:fetch-secure-link', async (_e, resourceId: string) => {
    const sUrl = Db.get<any>('app_seed_config')?.serverUrl || serverUrl
    return await fetchSecureLinkDirect(resourceId, sUrl)
  })

  ipcMain.removeHandler('sys:push-cloud-library')
  ipcMain.handle('sys:push-cloud-library', async (_e, resourceIds: string[]) => {
    return LibraryService.pushCloudLibrary(resourceIds)
  })

  ipcMain.removeHandler('sys:pull-cloud-library')
  ipcMain.handle('sys:pull-cloud-library', async (_e) => {
    return LibraryService.pullCloudLibrary()
  })

  ipcMain.removeHandler('sys:get-user-library')
  ipcMain.handle('sys:get-user-library', async () => {
    const steamPath = SteamDetector.lastDetectedPath || (await SteamDetector.detect())?.path || ''
    return LibraryService.getLibrary(steamPath)
  })

  ipcMain.removeHandler('sys:remove-user-library')
  ipcMain.handle('sys:remove-user-library', async (_e, resourceId: string) => {
    const res = LibraryService.removeGame(resourceId)
    if (res) {
      safeSend('titan:library-updated', { action: 'removed', resourceId })
    }
    return res
  })

  ipcMain.removeHandler('sys:open-local-folder')
  ipcMain.handle('sys:open-local-folder', async (_e, folderPath: string) => {
    if (!folderPath || typeof folderPath !== 'string') {
      return { success: false, error: 'INVALID_PATH' }
    }
    try {
      const resolved = path.resolve(folderPath)
      if (!fs.existsSync(resolved)) {
        fs.mkdirSync(resolved, { recursive: true })
      }
      const stat = fs.statSync(resolved)
      if (!stat.isDirectory()) {
        return { success: false, error: 'ERR_NOT_A_DIRECTORY' }
      }
      const err = await shell.openPath(resolved)
      if (err) return { success: false, error: err }
      return { success: true }
    } catch (err: any) {
      return { success: false, error: err.message }
    }
  })

  // 纯净原生极速拉起：0毫秒IO、零误报、交由 Steam 原生调度决策
  ipcMain.removeHandler('titan:launch-game')
  ipcMain.handle('titan:launch-game', async (_e, appId: string, options?: { onlineFix?: boolean; realAppId?: boolean }) => {
    return await launchTitanGame(appId, options)
  })

  // ===================== 扩展诊断：修复建议死区 =====================
  ipcMain.removeHandler('titan:run-diagnostics')
  ipcMain.handle('titan:run-diagnostics', async () => {
    const detectRes = await SteamDetector.detect()
    const steamPath = detectRes?.path
    if (!steamPath) return { success: false, msg: 'ERR_STEAM_MISSING', data: [] }

    const engine = 'ost' as const
    const cloudProbe = await probeAndHealCloudNode().catch(() => ({ ok: false, switched: false }))
    await EngineService.probeManifestNodes().catch(() => {})
    const probeResult = EngineService.getManifestProbeResult()
    const results = await TitanProtocol.runDiagnostics(steamPath, engine, probeResult)

    const filtered = results

    const cloudNodeItem = {
      name: 'DIAG_CLOUD_NODE',
      ok: cloudProbe.ok,
      message: cloudProbe.ok
        ? (cloudProbe.switched ? 'DIAG_CLOUD_SWITCHED' : 'DIAG_CLOUD_OK')
        : 'DIAG_CLOUD_FAIL'
    }
    const manifestIdx = filtered.findIndex(r => r.name === 'DIAG_MANIFEST_URL')
    if (manifestIdx >= 0) filtered.splice(manifestIdx, 0, cloudNodeItem)
    else {
      const advIdx = filtered.findIndex(r => r.name === 'DIAG_ADVICE')
      if (advIdx >= 0) filtered.splice(advIdx, 0, cloudNodeItem)
      else filtered.push(cloudNodeItem)
    }

    const tomlItem = PatternSyncService.diagnoseAlignment(steamPath)
    const gameCfgIndex = filtered.findIndex(r => r.name === 'DIAG_GAME_CFG')
    if (gameCfgIndex >= 0) filtered.splice(gameCfgIndex + 1, 0, tomlItem)
    else filtered.push(tomlItem)

    const hasAutoFixable = filtered.some(r => !r.ok && r.name === 'DIAG_TOML_ALIGN')
    const hasOtherFail = filtered.some(r => !r.ok && !r.warning && r.name !== 'DIAG_ADVICE' && r.name !== 'DIAG_TOML_ALIGN')
    const adviceIndex = filtered.findIndex(r => r.name === 'DIAG_ADVICE')

    if (adviceIndex >= 0) {
      if (hasAutoFixable) {
        filtered[adviceIndex].message = 'DIAG_ADVICE_TOML'
      } else if (hasOtherFail) {
        filtered[adviceIndex].message = 'DIAG_ADVICE_DEPLOY'
      } else {
        filtered[adviceIndex].ok = true
        filtered[adviceIndex].message = 'DIAG_ADVICE_ALL_OK'
      }
    } else if (!tomlItem.ok) {
      // 修复建议死区：当其它项全部正常唯独 TOML 对齐异常时，补回修复建议项
      filtered.push({
        name: 'DIAG_ADVICE',
        ok: false,
        message: 'DIAG_ADVICE_TOML'
      })
    }

    return { success: true, data: filtered }
  })

  // ===================== 一键导出全量诊断日志 =====================
  ipcMain.removeHandler('titan:export-diagnostics')
  ipcMain.handle('titan:export-diagnostics', async () => {
    return await DiagnosticExportService.export()
  })

  ipcMain.removeHandler('sys:push-telemetry')
  ipcMain.handle('sys:push-telemetry', async (_e, events: any[]) => {
    const ticket = Db.getEncrypted<any>('auth_ticket')?.token
    if (!ticket || !serverUrl) return { code: 401 }
    try {
      const res = await titanFetch(`${serverUrl}/titan/heartbeat.php`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Titan-Token': ticket },
        body: JSON.stringify({ action: 'telemetry_batch', telemetry_events: events }),
        timeout: 10000
      })
      return await res.json()
    } catch (e: any) {
      return { code: 500, msg: e.message }
    }
  })

  ipcMain.removeHandler('sys:batch-telemetry')
  ipcMain.handle('sys:batch-telemetry', async (_e, events: any[]) => {
    const ticket = Db.getEncrypted<any>('auth_ticket')?.token
    const targetUrl = Db.get<any>('app_seed_config')?.serverUrl || serverUrl
    if (!targetUrl) return { code: 400, msg: 'Server URL Missing' }
    try {
      const res = await titanFetch(`${targetUrl}/titan/telemetry.php`, {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json', 
          'X-Titan-Token': ticket || '' 
        },
        body: JSON.stringify({ telemetry_events: events }),
        timeout: 10000
      })
      return await res.json()
    } catch (e: any) {
      return { code: 500, msg: e.message }
    }
  })

  ipcMain.removeHandler('sys:repair-environment')
  ipcMain.handle('sys:repair-environment', async () => {
    try {
      return await ModeSwitchService.repairEnvironment()
    } catch (e: any) {
      console.error('[core] sys:repair-environment 异常:', e)
      return { success: false, error: e?.message || 'REPAIR_EXCEPTION' }
    }
  })

  ipcMain.removeHandler('sys:get-sync-state')
  ipcMain.handle('sys:get-sync-state', async () => SyncManager.getState())

  ipcMain.removeHandler('sys:validate-patterns')
  ipcMain.handle('sys:validate-patterns', async () => {
    return await PatternSyncService.validatePatterns().catch((e: any) => ({ pulled: 0, missing: [], error: e?.message || 'UNKNOWN' }))
  })

  ipcMain.removeHandler('sys:get-device-info')
  ipcMain.handle('sys:get-device-info', async () => {
    try {
      return await HeartbeatService.getHardwareSpecs()
    } catch (e) {
      return { cpu: 'Unknown', cpuCores: 0, gpu: 'Unknown', ram: 'Unknown', osVersion: 'Unknown' }
    }
  })

  ipcMain.removeHandler('sys:get-hardware')
  ipcMain.handle('sys:get-hardware', async () => {
    try {
      return await HeartbeatService.getHardwareSpecs()
    } catch (e) {
      return { cpu: 'Unknown', cpuCores: 0, gpu: 'Unknown', ram: 'Unknown', osVersion: 'Unknown' }
    }
  })

  ipcMain.removeHandler('sys:import-lua-folder')
  ipcMain.handle('sys:import-lua-folder', async () => {
    if (!mainWindowRef) return { success: false, msg: 'ERR_WINDOW_MISSING' }

    const { filePaths } = await dialog.showOpenDialog(mainWindowRef, {
      title: '选择包含 AppID.lua 清单的文件夹',
      properties: ['openDirectory']
    })
    if (filePaths.length === 0) return { success: false, msg: 'CANCELLED' }

    const dir = filePaths[0]
    let files: string[] = []
    try {
      files = fs.readdirSync(dir).filter(f => f.endsWith('.lua'))
    } catch (e) {
      return { success: false, msg: 'ERR_READ_DIR' }
    }

    const appIds = files
      .map(f => f.replace(/\.lua$/, ''))
      .filter(id => /^\d+$/.test(id))

    if (appIds.length === 0) {
      return { success: false, msg: 'ERR_NO_VALID_LUA' }
    }

    const existingLib = LibraryService.getLibrary()
    const existingIds = new Set(existingLib.map((i: any) => i.resource_id))
    const toImport = appIds.filter(id => !existingIds.has(`steam_gate_${id}`))
    const skipped = appIds.length - toImport.length

    if (toImport.length === 0) {
      return { success: true, imported: 0, skipped, failed: 0 }
    }

    const sUrl = Db.get<any>('app_seed_config')?.serverUrl || serverUrl
    const token = Db.getEncrypted<any>('auth_ticket')?.token
    const metaMap: Record<string, { title?: string; cover?: string }> = {}

    if (sUrl && token) {
      const BATCH_SIZE = 50
      for (let i = 0; i < toImport.length; i += BATCH_SIZE) {
        const batch = toImport.slice(i, i + BATCH_SIZE)
        try {
          const res = await titanFetch(`${sUrl}/titan/titan_gateway.php`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Titan-Token': token },
            body: JSON.stringify({ action: 'batch_deploy_meta', app_ids: batch })
          })
          if (res.ok) {
            const json = await res.json() as { code?: number; data?: { data?: string } | string }
            if (json.code !== 200) continue
            const hexPayload = typeof json.data === 'object' ? json.data?.data : json.data
            if (hexPayload) {
              const decrypted = SecurityService.decryptNetworkPayload<any>(hexPayload)
              const results = decrypted?.data?.results || []
              for (const item of results) {
                if (item.app_id && item.success !== false) {
                  metaMap[item.app_id] = {
                    title: item.title || `AppID: ${item.app_id}`,
                    cover: item.cover || ''
                  }
                }
              }
            }
          }
        } catch (e) {
        }
      }
    }

    const detectRes = await SteamDetector.detect()
    const targetLuaDir = detectRes?.path ? ModeSwitchService.getActiveLuaDir(detectRes.path) : null
    if (targetLuaDir && !fs.existsSync(targetLuaDir)) {
      try { fs.mkdirSync(targetLuaDir, { recursive: true }) } catch {}
    }

    const importedIds: string[] = []
    let failed = 0
    for (const appId of toImport) {
      if (targetLuaDir) {
        const srcLuaPath = path.join(dir, `${appId}.lua`)
        if (fs.existsSync(srcLuaPath)) {
          try {
            let luaContent = fs.readFileSync(srcLuaPath, 'utf-8')
            luaContent = DepotKeyService.patchLuaContent(appId, luaContent)
            fs.writeFileSync(path.join(targetLuaDir, `${appId}.lua`), luaContent, 'utf-8')
          } catch (e: any) {
            console.warn(`[sys:import-lua-folder] 复制/注入 lua 失败: ${appId}`, e.message)
          }
        }
      }
      const meta = metaMap[appId] || { title: `AppID: ${appId}`, cover: '' }
      const res = LibraryService.toggleLibrary(`steam_gate_${appId}`, {
        title: meta.title,
        type: 'titan_protocol',
        cover: meta.cover
      })
      if (res.success) {
        importedIds.push(`steam_gate_${appId}`)
      } else {
        failed++
      }
    }

    if (importedIds.length > 0) {
      LibraryService.pushCloudLibrary(importedIds).catch(() => {})
      safeSend('titan:library-updated', { action: 'added', resourceIds: importedIds })
    }

    return { success: true, imported: importedIds.length, skipped, failed }
  })

  ipcMain.removeHandler('sys:toggle-auto-update')
  ipcMain.handle('sys:toggle-auto-update', async (_e, resourceId: string, autoUpdate: boolean) => {
    const uid = Db.getEncrypted<any>('auth_ticket')?.userId
    if (!uid) return { success: false, msg: 'ERR_LOGIN_REQUIRED' }

    const detectRes = await SteamDetector.detect()
    if (!detectRes?.path) return { success: false, msg: 'ERR_DEPLOY_NO_STEAM' }

    const engine = 'ost' as const
    const appId = resourceId.replace(/^steam_gate_/, '')
    if (!/^\d+$/.test(appId)) return { success: false, msg: 'ERR_INVALID_APPID' }

    const luaOk = TitanProtocol.toggleLuaAutoUpdate(detectRes.path, appId, autoUpdate, engine)
    if (!luaOk) return { success: false, msg: 'library.batch.toggleUpdateFailed' }

    const dbRes = LibraryService.toggleAutoUpdate(resourceId, autoUpdate)
    if (!dbRes.success) return dbRes

    return { success: true }
  })

  if (manifestSyncDelayTimer) {
    clearTimeout(manifestSyncDelayTimer)
    manifestSyncDelayTimer = null
  }
  if (manifestSyncIntervalTimer) {
    clearInterval(manifestSyncIntervalTimer)
    manifestSyncIntervalTimer = null
  }

  manifestSyncDelayTimer = setTimeout(() => {
    manifestSyncDelayTimer = null
    SteamDetector.detect().then(d => {
      if (d.path) LibraryService.syncManifestCache(d.path).catch(() => {})
    })
  }, 300_000)

  manifestSyncIntervalTimer = setInterval(() => {
    SteamDetector.detect().then(d => {
      if (d.path) LibraryService.syncManifestCache(d.path).catch(() => {})
    })
  }, 3_600_000)

  if (!manifestSyncCleanupBound) {
    manifestSyncCleanupBound = true
    app.once('before-quit', () => {
      if (manifestSyncDelayTimer) { clearTimeout(manifestSyncDelayTimer); manifestSyncDelayTimer = null }
      if (manifestSyncIntervalTimer) { clearInterval(manifestSyncIntervalTimer); manifestSyncIntervalTimer = null }
    })
  }

  // 业务模块自治 IPC 挂载
  registerCloudSaveService()
  registerToolService(data => safeSend('tools:changed', data))

  CloudSaveService.ensureCrEnvAtStartup().catch((err: any) => {
    console.error('[core] 启动云存档环境自检失败:', err?.message || err)
  })

  registerGameService()
  registerMiniGameAssetService()
}