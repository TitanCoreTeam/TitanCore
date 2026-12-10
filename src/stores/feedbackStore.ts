// 文件名: src/stores/feedbackStore.ts
import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import { useAuthStore } from './authStore'
import { t, currentLang } from '../i18n'

function resolvePriceCountry(lang: string): string {
  if (lang === 'zh-TW') return 'TW'
  if (lang === 'en-US') return 'US'
  return 'CN'
}

export interface PriceWatchItem {
  appId: string
  title: string
  cover?: string
  mode: 'discount' | 'lowest'
  createdAt: number
}

export interface PriceAlertEntry {
  id: string
  appId: string
  title: string
  priceCur: string
  priceLow?: string
  discountPct?: number
  isLowest?: boolean
  unread: boolean
  createdAt: number
}

export const useFeedbackStore = defineStore('feedback', () => {
  const authStore = useAuthStore()
  
  const logs = ref<any[]>([])
  const threads = ref<Record<number, any[]>>({})
  const hasUnread = ref(false)
  const activeRootId = ref<number | null>(null)
  const latestBroadcast = ref<{ id: number; title: string; content: string; created_at: number } | null>(null)
  const hasUnreadBroadcast = ref(false)
  const lastReadBroadcastId = ref(0)
  const priceWatchlist = ref<Record<string, PriceWatchItem>>({})
  const priceAlerts = ref<PriceAlertEntry[]>([])
  const watchLimit = ref<number>(10)
  let hasSyncedCloudWatch = false
  let cloudWatchSyncing = false
  const clearedTicketIds = new Set<number>()
  let dismissedAlertKeys: Record<string, number> = {}
  let priceWatchOwnerUid = 0

  function pruneDismissedAlertKeys() {
    const cutoff = Date.now() - 48 * 60 * 60 * 1000
    for (const [k, ts] of Object.entries(dismissedAlertKeys)) {
      if (typeof ts !== 'number' || ts <= cutoff) {
        delete dismissedAlertKeys[k]
      }
    }
  }

  function recomputeUnread() {
    hasUnread.value =
      logs.value.some((l: any) => l.has_unread) ||
      hasUnreadBroadcast.value ||
      priceAlerts.value.some((a) => a.unread)
  }
  
  let isPolling = false
  let pollTimer: ReturnType<typeof setTimeout> | null = null
  const notifiedAdminCount = new Map<number, number>()

  async function loadLocal() {
    try {
      const saved = await window.electron.invoke('sys:get-config', 'titan_feedback_history_v16_pro')
      // 修复：db.get 已自动解析为对象；防御旧版坏数据（非数组则丢弃）
      if (Array.isArray(saved)) {
        logs.value = saved
      }
      const savedBid = await window.electron.invoke('sys:get-config', 'titan_last_read_broadcast_id')
      if (typeof savedBid === 'number' && !isNaN(savedBid)) {
        lastReadBroadcastId.value = savedBid
      }
      const savedWatch = await window.electron.invoke('sys:get-config', 'titan_price_watchlist_v1')
      if (savedWatch && typeof savedWatch === 'object' && !Array.isArray(savedWatch)) {
        priceWatchlist.value = savedWatch
      }
      const savedAlerts = await window.electron.invoke('sys:get-config', 'titan_price_alerts_v1')
      if (Array.isArray(savedAlerts)) {
        priceAlerts.value = savedAlerts
      }
      const savedCleared = await window.electron.invoke('sys:get-config', 'titan_feedback_cleared_ids_v1')
      if (Array.isArray(savedCleared)) {
        clearedTicketIds.clear()
        for (const id of savedCleared) {
          const n = Number(id)
          if (n > 0) clearedTicketIds.add(n)
        }
      }
      const savedDismissed = await window.electron.invoke('sys:get-config', 'titan_price_alerts_dismissed_v1')
      if (savedDismissed && typeof savedDismissed === 'object' && !Array.isArray(savedDismissed)) {
        dismissedAlertKeys = { ...savedDismissed }
        pruneDismissedAlertKeys()
      }
      const savedOwner = await window.electron.invoke('sys:get-config', 'titan_price_watch_owner_uid_v1')
      if (typeof savedOwner === 'number' && !isNaN(savedOwner) && savedOwner > 0) {
        priceWatchOwnerUid = savedOwner
      }
      recomputeUnread()
    } catch (e) {
      console.warn('[FeedbackStore] 历史记录读取失败:', e)
    }
  }

  async function saveLocal() {
    await window.electron.invoke('sys:set-config', 'titan_feedback_history_v16_pro', JSON.parse(JSON.stringify(logs.value)))
  }

  async function saveClearedTicketIds() {
    const arr = Array.from(clearedTicketIds).slice(-500)
    await window.electron.invoke('sys:set-config', 'titan_feedback_cleared_ids_v1', arr)
  }

  async function savePriceState() {
    pruneDismissedAlertKeys()
    await window.electron.invoke('sys:set-config', 'titan_price_watchlist_v1', JSON.parse(JSON.stringify(priceWatchlist.value)))
    await window.electron.invoke('sys:set-config', 'titan_price_alerts_v1', JSON.parse(JSON.stringify(priceAlerts.value)))
    await window.electron.invoke('sys:set-config', 'titan_price_alerts_dismissed_v1', { ...dismissedAlertKeys })
    await window.electron.invoke('sys:set-config', 'titan_price_watch_owner_uid_v1', priceWatchOwnerUid)
  }

  function getPriceWatch(appId: string): PriceWatchItem | null {
    return appId ? (priceWatchlist.value[appId] || null) : null
  }

  async function setPriceWatch(
    item: { appId: string; title: string; cover?: string },
    mode: 'discount' | 'lowest' | null
  ): Promise<{ success: boolean; code?: string; limit?: number; isVip?: boolean }> {
    if (!item.appId) return { success: false, code: 'INVALID_PARAMS' }
    if (!authStore.isLoggedIn) return { success: false, code: 'UNAUTHORIZED' }

    try {
      const payload = mode === null
        ? { action: 'remove', app_id: item.appId }
        : {
            action: 'set',
            app_id: item.appId,
            title: item.title || `App ${item.appId}`,
            cover: item.cover || '',
            mode
          }
      const res = await window.electron.sys.proxyPost('/titan/price_watch.php', payload)
      if (!res?.success) {
        return {
          success: false,
          code: res?.code || 'SYNC_FAILED',
          limit: typeof res?.limit === 'number' ? res.limit : undefined,
          isVip: !!res?.is_vip
        }
      }

      if (typeof res.limit === 'number' && res.limit > 0) {
        watchLimit.value = res.limit
      }

      if (mode === null) {
        const next = { ...priceWatchlist.value }
        delete next[item.appId]
        priceWatchlist.value = next
      } else {
        for (const k of Object.keys(dismissedAlertKeys)) {
          if (k.startsWith(`${item.appId}:`)) {
            delete dismissedAlertKeys[k]
          }
        }
        priceWatchlist.value = {
          ...priceWatchlist.value,
          [item.appId]: {
            appId: item.appId,
            title: item.title || `App ${item.appId}`,
            cover: item.cover || '',
            mode,
            createdAt: priceWatchlist.value[item.appId]?.createdAt || Date.now()
          }
        }
      }
      const uid = Number(authStore.user?.id || 0)
      if (uid > 0) priceWatchOwnerUid = uid
      await savePriceState()
      return {
        success: true,
        limit: watchLimit.value,
        isVip: !!res?.is_vip
      }
    } catch {
      return { success: false, code: 'SYNC_FAILED' }
    }
  }

  async function syncPriceWatchFromCloud(force = false) {
    if (!authStore.isConnected || !authStore.isLoggedIn) return
    if (cloudWatchSyncing || (!force && hasSyncedCloudWatch)) return
    cloudWatchSyncing = true

    try {
      const country = resolvePriceCountry(currentLang.value)
      let res = await window.electron.sys.proxyPost('/titan/price_watch.php', {
        action: 'list',
        country
      })

      if (!res?.success) return
      hasSyncedCloudWatch = true
      if (typeof res.limit === 'number' && res.limit > 0) {
        watchLimit.value = res.limit
      }

      // One-time migration for pre-existing local watchlist only if owned by same user (prevents cross-account leak)
      const currentUid = Number(authStore.user?.id || 0)
      const localItems = Object.values(priceWatchlist.value)
      const canImportLegacy = !priceWatchOwnerUid || (currentUid > 0 && priceWatchOwnerUid === currentUid)
      if (canImportLegacy && Array.isArray(res.items) && res.items.length === 0 && localItems.length > 0) {
        const impRes = await window.electron.sys.proxyPost('/titan/price_watch.php', {
          action: 'import',
          items: localItems.map((it) => ({
            app_id: it.appId,
            title: it.title,
            cover: it.cover || '',
            mode: it.mode,
            created_at: it.createdAt
          }))
        })
        if (impRes?.success) {
          const refreshed = await window.electron.sys.proxyPost('/titan/price_watch.php', {
            action: 'list',
            country
          })
          if (refreshed?.success) res = refreshed
        }
      }

      const items = Array.isArray(res.items) ? res.items : []
      const nextMap: Record<string, PriceWatchItem> = {}
      for (const it of items) {
        const aid = String(it.app_id || '').trim()
        if (!aid) continue
        const rawCreated = Number(it.created_at || 0)
        const createdMs = rawCreated > 0 ? (rawCreated > 20000000000 ? rawCreated : rawCreated * 1000) : Date.now()
        nextMap[aid] = {
          appId: aid,
          title: String(it.title || `App ${aid}`),
          cover: String(it.cover || ''),
          mode: it.mode === 'lowest' ? 'lowest' : 'discount',
          createdAt: createdMs
        }
      }

      if (currentUid > 0) priceWatchOwnerUid = currentUid
      priceWatchlist.value = nextMap
      await savePriceState()

      for (const it of items) {
        const aid = String(it.app_id || '').trim()
        const priceCur = typeof it.price_cur === 'string' ? it.price_cur.trim() : ''
        if (!aid || !priceCur || priceCur === 'FREE') continue
        const discMatch = priceCur.match(/-(\d+)%/)
        const discountPct = typeof it.discount_pct === 'number'
          ? it.discount_pct
          : (discMatch ? Number(discMatch[1]) : 0)
        await evaluatePriceAlert({
          appId: aid,
          title: String(it.title || `App ${aid}`),
          priceCur,
          priceLow: typeof it.price_low === 'string' ? it.price_low : '',
          discountPct,
          isLowest: !!it.is_lowest
        })
      }
    } catch {
      // Network fluctuations silently wait for next launch/sign-in
    } finally {
      cloudWatchSyncing = false
    }
  }

  async function evaluatePriceAlert(params: {
    appId: string
    title?: string
    priceCur: string
    priceLow?: string
    discountPct: number
    isLowest: boolean
  }) {
    const watchItem = getPriceWatch(params.appId)
    if (!watchItem || !params.priceCur || params.priceCur === 'FREE') return
    const matched = watchItem.mode === 'lowest'
      ? (params.isLowest && params.discountPct > 0)
      : (params.discountPct > 0 || params.isLowest)
    if (!matched) return

    const dedupKey = `${params.appId}:${params.priceCur}:${params.isLowest ? 'L' : 'D'}`
    const dayAgo = Date.now() - 24 * 60 * 60 * 1000
    if (dismissedAlertKeys[dedupKey] && dismissedAlertKeys[dedupKey] > dayAgo) return
    if (priceAlerts.value.some(a => a.id === dedupKey && a.createdAt > dayAgo)) return

    const entry: PriceAlertEntry = {
      id: dedupKey,
      appId: params.appId,
      title: params.title || watchItem.title,
      priceCur: params.priceCur,
      priceLow: params.priceLow,
      discountPct: params.discountPct,
      isLowest: params.isLowest,
      unread: true,
      createdAt: Date.now()
    }
    priceAlerts.value = [entry, ...priceAlerts.value.filter(a => a.appId !== params.appId)].slice(0, 200)
    recomputeUnread()
    await savePriceState()
  }

  async function markPriceAlertsRead() {
    let changed = false
    priceAlerts.value = priceAlerts.value.map(a => {
      if (a.unread) { changed = true; return { ...a, unread: false } }
      return a
    })
    recomputeUnread()
    if (changed) await savePriceState()
  }

  async function dismissPriceAlert(id: string) {
    dismissedAlertKeys[id] = Date.now()
    priceAlerts.value = priceAlerts.value.filter(a => a.id !== id)
    recomputeUnread()
    await savePriceState()
  }

  async function clearPriceAlerts() {
    const now = Date.now()
    for (const a of priceAlerts.value) {
      dismissedAlertKeys[a.id] = now
    }
    priceAlerts.value = []
    recomputeUnread()
    await savePriceState()
  }

  function markRead() {
    hasUnread.value = false
  }

  async function markBroadcastRead() {
    if (latestBroadcast.value && latestBroadcast.value.id > lastReadBroadcastId.value) {
      lastReadBroadcastId.value = latestBroadcast.value.id
      await window.electron.invoke('sys:set-config', 'titan_last_read_broadcast_id', lastReadBroadcastId.value)
    }
    hasUnreadBroadcast.value = false
    recomputeUnread()
  }

  function setActiveRoot(rootId: number | null) {
    activeRootId.value = rootId
  }

  async function markTicketRead(rootId: number) {
    const log = logs.value.find(l => l.id === rootId)
    if (log) {
      log.has_unread = false
      if (typeof log.admin_msg_count === 'number') {
        log.known_admin_count = log.admin_msg_count
      }
      recomputeUnread()
      await saveLocal()
    }
  }

  async function clearAll() {
    for (const l of logs.value) {
      const n = Number(l?.id)
      if (n > 0) clearedTicketIds.add(n)
    }
    const now = Date.now()
    for (const a of priceAlerts.value) {
      dismissedAlertKeys[a.id] = now
    }
    logs.value = []
    threads.value = {}
    priceAlerts.value = []
    recomputeUnread()
    await saveClearedTicketIds()
    await saveLocal()
    await savePriceState()
  }

  async function submitRoot(payload: any) {
    const res = await window.electron.sys.proxyPost('/titan/feedback_submit.php', payload)
    if (res?.code === 429) throw new Error(res.msg || t('feedback.errorRateLimit'))
    if (res?.code === 200 || res?.status === 200 || res?.success) {
      const newId = Number(res?.data?.id || res?.id || res?.data)
      if (!newId || isNaN(newId)) throw new Error(t('feedback.errorInvalidId'))
      
      logs.value.unshift({
        ...payload,
        id: newId,
        created_at: Date.now(),
        last_msg_at: Date.now(),
        last_sender: 'user',
        status: 0,
        awaiting_reply: true,
        known_admin_count: 0,
        admin_msg_count: 0,
        has_unread: false
      })
      await saveLocal()
      return newId
    }
    throw new Error(res?.msg || t('feedback.errorServer'))
  }

  async function submitAppend(rootId: number, payload: any) {
    const res = await window.electron.sys.proxyPost('/titan/feedback_submit.php', payload)
    if (res?.code === 429) throw new Error(res.msg || t('feedback.errorRateLimit'))
    if (res?.code === 200 || res?.status === 200 || res?.success) {
      const log = logs.value.find(l => l.id === rootId)
      if (log) {
        log.awaiting_reply = true
        log.last_sender = 'user'
        log.last_msg_at = Date.now()
        log.status = 0
        await saveLocal()
      }
      await fetchThread(rootId)
      return true
    }
    throw new Error(res?.msg || t('feedback.errorAppend'))
  }

  async function fetchThread(rootId: number) {
    if (!rootId) return []
    try {
      const res = await window.electron.sys.proxyPost('/titan/feedback_thread.php', { parent_id: rootId })
      const rawList = Array.isArray(res?.data) ? res.data : []
      
      const subList = rawList.filter((m: any) => Number(m.id) !== rootId).map((m: any) => ({
         id: Number(m.id),
         content: String(m.content || ''),
         created_at: typeof m.created_at === 'number' ? (m.created_at > 1e10 ? m.created_at : m.created_at * 1000) : Date.parse(m.created_at) || Date.now(),
         sender_type: (m.sender_type === 'admin' || m.sender_type === 'hajimi') ? 'admin' : 'user'
      })).sort((a: any, b: any) => a.created_at - b.created_at)

      threads.value[rootId] = subList

      const log = logs.value.find(l => l.id === rootId)
      if (log) {
        const adminMsgs = subList.filter((m: any) => m.sender_type === 'admin')
        const knownCount = log.known_admin_count || 0
        
        const rootNode = rawList.find((m: any) => Number(m.id) === rootId)
        let rootReplyFired = false
        if (rootNode && rootNode.reply_content && rootNode.reply_content !== log.reply) {
           log.reply = rootNode.reply_content
           rootReplyFired = true
        }

        if (adminMsgs.length > knownCount || rootReplyFired) {
           log.admin_msg_count = adminMsgs.length
           log.known_admin_count = adminMsgs.length
           log.awaiting_reply = false
           log.has_unread = activeRootId.value !== rootId
           if (log.has_unread) {
             hasUnread.value = true
             window.dispatchEvent(new CustomEvent('feedback:new-reply', { detail: rootId }))
           }
           await saveLocal()
        }
      }
      return subList
    } catch (e) {
      return []
    }
  }

  async function syncFromServer() {
    if (!authStore.isConnected) return
    try {
      const res = await window.electron.sys.proxyPost('/titan/feedback_sync.php', {})
      if (res?.code !== 200 || !Array.isArray(res.data)) return

      const prevMap = new Map<number, any>(logs.value.map((l: any) => [Number(l.id), l]))
      const nextLogs: any[] = []
      const newReplyIds: number[] = []
      let shouldRefreshActive = false

      for (const s of res.data) {
        const id = Number(s.id)
        if (clearedTicketIds.has(id)) continue
        const prev = prevMap.get(id)
        const adminCount = Number(s.admin_msg_count || 0)
        const isViewing = activeRootId.value === id

        if (prev) {
          const knownCount = Math.max(Number(prev.known_admin_count || 0), prev.reply ? 1 : 0)
          const hasNewAdmin = adminCount > knownCount || (!!s.reply && s.reply !== prev.reply)
          const prevChildCount = Number(prev.total_child_count || 0)
          const nextChildCount = Number(s.total_child_count || 0)

          if (isViewing && (hasNewAdmin || nextChildCount !== prevChildCount)) {
            shouldRefreshActive = true
          }

          let itemUnread = !!prev.has_unread
          if (hasNewAdmin && !isViewing) {
            itemUnread = true
            const lastNotified = notifiedAdminCount.get(id) ?? knownCount
            if (adminCount > lastNotified || (!!s.reply && s.reply !== prev.reply)) {
              notifiedAdminCount.set(id, adminCount)
              newReplyIds.push(id)
            }
          } else if (isViewing) {
            itemUnread = false
          }

          nextLogs.push({
            ...prev,
            ...s,
            known_admin_count: isViewing ? adminCount : knownCount,
            admin_msg_count: adminCount,
            awaiting_reply: s.last_sender === 'user' && Number(s.status) === 0,
            has_unread: itemUnread
          })
        } else {
          // 跨设备或重装后从服务端恢复工单，不误报历史消息为未读
          notifiedAdminCount.set(id, adminCount)
          nextLogs.push({
            ...s,
            known_admin_count: adminCount,
            admin_msg_count: adminCount,
            awaiting_reply: s.last_sender === 'user' && Number(s.status) === 0,
            has_unread: false
          })
        }
      }

      if (res?.broadcast && res.broadcast.id) {
        latestBroadcast.value = res.broadcast
        hasUnreadBroadcast.value = Number(res.broadcast.id) > lastReadBroadcastId.value
      } else {
        latestBroadcast.value = null
        hasUnreadBroadcast.value = false
      }

      logs.value = nextLogs
      recomputeUnread()
      await saveLocal()

      for (const rid of newReplyIds) {
        window.dispatchEvent(new CustomEvent('feedback:new-reply', { detail: rid }))
      }
      if (shouldRefreshActive && activeRootId.value) {
        await fetchThread(activeRootId.value)
      }
    } catch (e) {
      // 网络波动静默跳过，等待下次轮询
    }
  }

  watch(() => [authStore.isConnected, authStore.isLoggedIn, authStore.user?.id] as const, ([connected, loggedIn, rawUid]) => {
    const uid = Number(rawUid || 0)
    if (!loggedIn) {
      hasSyncedCloudWatch = false
      priceWatchlist.value = {}
      priceAlerts.value = []
      watchLimit.value = 10
      recomputeUnread()
    } else if (uid > 0 && priceWatchOwnerUid > 0 && uid !== priceWatchOwnerUid) {
      hasSyncedCloudWatch = false
      priceWatchlist.value = {}
      priceAlerts.value = []
      watchLimit.value = 10
      recomputeUnread()
      if (connected) syncPriceWatchFromCloud(true)
    } else if (connected && loggedIn) {
      syncPriceWatchFromCloud()
    }
    if (connected && isPolling) {
      syncFromServer()
    }
  })

  watch(currentLang, () => {
    if (authStore.isConnected && authStore.isLoggedIn) {
      syncPriceWatchFromCloud(true)
    }
  })

  function startPolling() {
    if (authStore.isConnected && authStore.isLoggedIn && !hasSyncedCloudWatch) {
      syncPriceWatchFromCloud()
    }
    if (isPolling) return
    isPolling = true

    const tick = async () => {
      if (!isPolling) return
      if (authStore.isConnected) {
        await syncFromServer()
      }
      const hasAwaiting = logs.value.some((l: any) => l.awaiting_reply)
      pollTimer = setTimeout(tick, hasAwaiting ? 20000 : 60000)
    }

    pollTimer = setTimeout(tick, 2000)
  }

  function stopPolling() {
    isPolling = false
    if (pollTimer) {
      clearTimeout(pollTimer)
      pollTimer = null
    }
  }

  return {
    logs, threads, hasUnread, activeRootId, latestBroadcast, hasUnreadBroadcast,
    priceWatchlist, priceAlerts, watchLimit,
    loadLocal, saveLocal, clearAll, submitRoot, submitAppend, fetchThread, syncFromServer, startPolling, stopPolling,
    markRead, markBroadcastRead, markPriceAlertsRead, dismissPriceAlert, clearPriceAlerts, getPriceWatch, setPriceWatch, evaluatePriceAlert,
    syncPriceWatchFromCloud, setActiveRoot, markTicketRead
  }
})