import { defineStore } from 'pinia'
import { ref, nextTick } from 'vue'
import { useTelemetryStore } from './telemetryStore'

export type SearchErrorType = 'NONE' | 'KEYWORD_INVALID' | 'RESOURCE_NOT_FOUND' | 'UPSTREAM_NO_STOCK' | 'NETWORK_ERROR' | 'QUOTA_EXHAUSTED'

export const useSearchStore = defineStore('search', () => {
  const telemetryStore = useTelemetryStore()

  const isSearching = ref(false)
  const isWarping = ref(false)
  const hasSearched = ref(false)
  const searchResults = ref<any[]>([])
  const currentError = ref<SearchErrorType>('NONE')
  const radarRules = ref<{ red: string[]; online: string[]; yellow: string[]; trainer: string[] }>({ red: [], online: [], yellow: [], trainer: [] })
  const lastKeyword = ref('')
  const autoOpenItem = ref<any>(null)

  const cachedLinks = ref<{
    protocol: Record<string, { data: any[]; expires: number }>
    direct: Record<string, { data: any[]; expires: number }>
  }>({ protocol: {}, direct: {} })

  let isRadarInitializing = false
  let radarListenerBound = false
  const hasCloudRadar = ref(false)

  const applyRadarRules = (raw: any) => {
    let rules = raw
    if (typeof rules === 'string') {
      try { rules = JSON.parse(rules) } catch {}
    }
    if (rules && typeof rules === 'object') {
      const redArr = Array.isArray(rules.red) ? rules.red.map((x: any) => String(x).trim()).filter(Boolean) : []
      const onlineArr = Array.isArray(rules.online) ? rules.online.map((x: any) => String(x).trim()).filter(Boolean) : []
      const yellowArr = Array.isArray(rules.yellow) ? rules.yellow.map((x: any) => String(x).trim()).filter(Boolean) : []
      const trainerArr = Array.isArray(rules.trainer) ? rules.trainer.map((x: any) => String(x).trim()).filter(Boolean) : []
      radarRules.value = { red: redArr, online: onlineArr, yellow: yellowArr, trainer: trainerArr }
      if (redArr.length > 0 || onlineArr.length > 0 || yellowArr.length > 0 || trainerArr.length > 0) {
        hasCloudRadar.value = true
      }
    }
  }

  const bindRadarUpdateListener = () => {
    if (radarListenerBound || !window.electron?.on) return
    radarListenerBound = true
    window.electron.on('radar:rules-updated', (payload: any) => {
      applyRadarRules(payload)
    })
  }

  const initRadar = async () => {
    bindRadarUpdateListener()
    if (isRadarInitializing) return
    isRadarInitializing = true
    try {
      const rules = await window.electron.invoke('sys:get-config', 'radar_denuvo_rules')
      applyRadarRules(rules)
    } catch (e) {
      console.error('[SearchStore] 无法加载雷达规则:', e)
    } finally {
      isRadarInitializing = false
    }
  }

  const clearErrorState = () => {
    currentError.value = 'NONE'
  }

  const clearSearch = () => {
    hasSearched.value = false
    isWarping.value = false
    searchResults.value = []
    clearErrorState()
    lastKeyword.value = ''
    autoOpenItem.value = null
    cachedLinks.value = { protocol: {}, direct: {} }
  }

  const setCachedLinks = (id: string, type: string, links: any[]) => {
    const isProtocol = type === 'titan_protocol'
    const category = isProtocol ? 'protocol' : 'direct'
    const ttlMinutes = isProtocol ? 5 : ['tool', 'patch'].includes(type) ? 15 : 10

    cachedLinks.value[category][id] = {
      data: links,
      expires: Date.now() + ttlMinutes * 60 * 1000
    }
  }

  const getCachedLinks = (id: string, type: string): any[] | null => {
    const category = type === 'titan_protocol' ? 'protocol' : 'direct'
    const cache = cachedLinks.value[category][id]
    if (!cache) return null

    if (Date.now() < cache.expires) {
      return cache.data
    }
    delete cachedLinks.value[category][id]
    return null
  }

  // 统一解析 AppID 辅助函数
  const extractAppId = (item: any): string => {
    if (item.app_id) return String(item.app_id)
    if (item.target_id && /^\d+$/.test(String(item.target_id).trim())) return String(item.target_id).trim()
    if (item.meta?.target_id) return String(item.meta.target_id)
    if (item.meta_json) {
      try {
        const parsed = typeof item.meta_json === 'string' ? JSON.parse(item.meta_json) : item.meta_json
        if (parsed.target_id) return String(parsed.target_id)
      } catch {}
    }
    if (typeof item.id === 'string' && item.id.startsWith('steam_gate_')) {
      return item.id.replace('steam_gate_', '')
    }
    return ''
  }

  let activeSearchSeq = 0

  const doSearch = async (keyword: string) => {
    const kw = keyword.trim()
    if (!kw) return

    const seq = ++activeSearchSeq
    isWarping.value = true
    isSearching.value = true
    hasSearched.value = true
    searchResults.value = []
    clearErrorState()
    lastKeyword.value = kw
    autoOpenItem.value = null

    await nextTick()
    if (seq !== activeSearchSeq) return

    try {
      const result = await window.electron.invoke('sys:global-search', kw)
      if (seq !== activeSearchSeq) return

      if (result?.success && Array.isArray(result.data) && result.data.length > 0) {
        telemetryStore.trackSearch(kw, result.data.length)

        searchResults.value = result.data.map((item: any) => ({
          ...item,
          app_id: extractAppId(item),
          meta: item.meta || item.meta_json || {}
        }))

        if (result.data.length === 1 || (/^\d+$/.test(kw) && extractAppId(searchResults.value[0]) === kw)) {
          autoOpenItem.value = searchResults.value[0]
        }
      } else {
        currentError.value = result?.error || 'RESOURCE_NOT_FOUND'
      }
    } catch (e) {
      if (seq !== activeSearchSeq) return
      console.error('[SearchStore] 搜索异常:', e)
      currentError.value = 'NETWORK_ERROR'
    } finally {
      if (seq === activeSearchSeq) {
        isSearching.value = false
        setTimeout(() => {
          if (seq === activeSearchSeq) {
            isWarping.value = false
          }
        }, 300)
      }
    }
  }

  const checkRadarStatus = (appIdOrId: string | number): 'red' | 'online' | 'yellow' | 'safe' => {
    if (!appIdOrId) return 'safe'
    bindRadarUpdateListener()
    const rawClean = String(appIdOrId).replace(/^(steam_gate_|titan_protocol_|game_|patch_)/, '').trim()
    const m = rawClean.match(/(\d{3,10})/)
    const cleanId = m ? m[1] : rawClean

    if (!hasCloudRadar.value) {
      initRadar().catch(() => {})
    }

    const redList = radarRules.value.red.map(String)
    const onlineList = radarRules.value.online.map(String)
    const yellowList = radarRules.value.yellow.map(String)
    const fallbackYellow = ['33230', '801800', '3483510', '1912410', '1774580', '4570720', '953580', '2161700', '2842040', '1971870', '287700', '2751000', '271590', '3240220', '4356430', '4855450']

    if (redList.includes(cleanId)) return 'red'
    if (onlineList.includes(cleanId)) return 'online'
    if (yellowList.includes(cleanId)) return 'yellow'
    if (!hasCloudRadar.value && fallbackYellow.includes(cleanId)) return 'yellow'
    return 'safe'
  }

  // Independent check so exclusive trainers can coexist with red/online/yellow radar flags.
  const hasTrainer = (appIdOrId: string | number): boolean => {
    if (!appIdOrId) return false
    bindRadarUpdateListener()
    const rawClean = String(appIdOrId).replace(/^(steam_gate_|titan_protocol_|game_|patch_|trainer_)/, '').trim()
    const m = rawClean.match(/(\d{3,10})/)
    const cleanId = m ? m[1] : rawClean

    if (!hasCloudRadar.value) {
      initRadar().catch(() => {})
    }

    return radarRules.value.trainer.includes(cleanId)
  }

  return {
    isSearching,
    isWarping,
    hasSearched,
    searchResults,
    currentError,
    lastKeyword,
    autoOpenItem,
    cachedLinks,
    doSearch,
    initRadar,
    checkRadarStatus,
    hasTrainer,
    clearSearch,
    clearErrorState,
    setCachedLinks,
    getCachedLinks
  }
})