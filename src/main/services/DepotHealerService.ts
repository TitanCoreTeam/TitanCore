import fs from 'node:fs'
import path from 'node:path'
import https from 'node:https'
import crypto from 'node:crypto'
import { app, BrowserWindow, Notification } from 'electron'
import { SteamDetector } from './SteamDetector'
import { ModeSwitchService } from './ModeSwitchService'
import { Db } from '../db'

type HealerLang = 'zh-CN' | 'zh-TW' | 'en-US'

const HEALER_NOTIFY_DICT: Record<HealerLang, { title: string; default: string; preseeded: string; shared: string }> = {
  'zh-CN': {
    title: 'TitanCore 智能自愈',
    default: '已自动排除失效加密分卷 (Depot {depotId})，请在 Steam 中直接点击继续下载！',
    preseeded: '已成功补全失效清单 (Depot {depotId})，请在 Steam 中点击继续下载！',
    shared: '检测到冲突共享包 (Depot {depotId}) 覆盖主程序，已自动屏蔽！请重启 Steam 后验证游戏文件完整性。'
  },
  'zh-TW': {
    title: 'TitanCore 智慧自癒',
    default: '已自動排除失效加密分卷 (Depot {depotId})，請在 Steam 中直接點擊繼續下載！',
    preseeded: '已成功補全失效清單 (Depot {depotId})，請在 Steam 中點擊繼續下載！',
    shared: '偵測到衝突共享包 (Depot {depotId}) 覆蓋主程式，已自動封鎖！請重啟 Steam 後驗證遊戲檔案完整性。'
  },
  'en-US': {
    title: 'TitanCore Auto-Heal',
    default: 'Excluded invalid encrypted depot (Depot {depotId}). Click Resume in Steam to continue!',
    preseeded: 'Repaired missing manifest (Depot {depotId}). Click Resume in Steam to continue!',
    shared: 'Blocked conflicting shared depot (Depot {depotId}) overwriting game files! Restart Steam and verify game file integrity.'
  }
}

interface AcfAppInfo {
  appId: number
  name: string
  installdir: string
  stateFlags: number
  installedDepots: Map<number, string>
  sharedDepots: Map<number, number>
}

export class DepotHealerService {
  private static watcher: fs.FSWatcher | null = null
  private static currentSteamPath: string | null = null
  private static currentLogPath: string | null = null
  private static lastOffset: number = 0
  private static debounceTimer: NodeJS.Timeout | null = null
  private static isReading: boolean = false
  // 30 秒内存 TTL 防重入缓存: `${appId}:${depotId}` -> timestamp
  private static healedCache = new Map<string, number>()

  /**
   * 启动日志监听器
   * @param steamPath 可选指定的 Steam 根目录
   */
  static async start(steamPath?: string): Promise<void> {
    try {
      let targetPath = steamPath
      if (!targetPath) {
        targetPath = SteamDetector.lastDetectedPath || (await SteamDetector.detect())?.path || ''
      }
      if (!targetPath || !fs.existsSync(targetPath)) {
        return
      }

      // 避免重复监听同一路径
      if (this.currentSteamPath === targetPath && this.watcher) {
        return
      }

      this.stop()
      this.currentSteamPath = targetPath
      const logFile = path.join(targetPath, 'logs', 'content_log.txt')
      this.currentLogPath = logFile

      if (!fs.existsSync(logFile)) {
        const logsDir = path.join(targetPath, 'logs')
        if (fs.existsSync(logsDir)) {
          this.watcher = fs.watch(logsDir, (eventType, filename) => {
            if (filename === 'content_log.txt' && fs.existsSync(logFile)) {
              this.start(targetPath)
            }
          })
        }
        return
      }

      // 启动自愈时，扫描并清除导致 Steam 闪退的损坏清单文件 (如包含空文件名的残缺清单)
      this.sanitizeDepotCache(targetPath)
      // 巡检已安装游戏是否存在“共享试用/冲突包反覆盖主程序”的残留冲突
      this.scanInstalledSharedConflicts(targetPath)

      // 启动时优先补漏最近末尾日志（最多回溯 16KB），随后游标定位在末尾监听新增日志
      const stat = fs.statSync(logFile)
      if (stat.size > 0) {
        const checkBytes = Math.min(stat.size, 16384)
        const checkOffset = stat.size - checkBytes
        try {
          const fd = fs.openSync(logFile, 'r')
          const buf = Buffer.alloc(checkBytes)
          fs.readSync(fd, buf, 0, checkBytes, checkOffset)
          fs.closeSync(fd)
          this.parseAndHeal(buf.toString('utf-8'))
        } catch {}
      }
      this.lastOffset = stat.size

      // Windows 内核级事件监听：平时完全休眠，0% CPU
      this.watcher = fs.watch(logFile, () => {
        this.scheduleRead()
      })

      console.log(`[DepotHealerService] 智能自愈雷达就绪，监听: ${logFile} (初始偏移: ${this.lastOffset})`)
    } catch (e: any) {
      console.warn('[DepotHealerService] 启动自愈监听异常:', e.message)
    }
  }

  /**
   * 停止监听并清理资源
   */
  static stop(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
    if (this.watcher) {
      try {
        this.watcher.close()
      } catch {}
      this.watcher = null
    }
    this.currentSteamPath = null
    this.currentLogPath = null
    this.lastOffset = 0
    this.isReading = false
  }

  /**
   * 200ms 防抖调度，等待 Steam 写入完成
   */
  private static scheduleRead(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null
      this.readIncrementalLog().catch(() => {})
    }, 200)
  }

  /**
   * 增量读取新增日志字节，严格控制内存
   */
  private static async readIncrementalLog(): Promise<void> {
    if (this.isReading || !this.currentLogPath || !fs.existsSync(this.currentLogPath)) {
      return
    }
    this.isReading = true
    try {
      const stat = fs.statSync(this.currentLogPath)
      const newSize = stat.size

      // 日志被 Steam 轮转/清空，重置游标
      if (newSize < this.lastOffset) {
        this.lastOffset = 0
      }
      if (newSize === this.lastOffset) {
        return
      }

      // 仅读取新增字节，若新增量异常巨大（> 256KB），只截取尾部 64KB，彻底防爆内存
      const diff = newSize - this.lastOffset
      const readLen = diff > 256 * 1024 ? 64 * 1024 : diff
      const readStart = newSize - readLen

      const buf = Buffer.allocUnsafe(readLen)
      const fd = fs.openSync(this.currentLogPath, 'r')
      try {
        fs.readSync(fd, buf, 0, readLen, readStart)
      } finally {
        fs.closeSync(fd)
      }
      this.lastOffset = newSize

      const text = buf.toString('utf-8')
      this.parseAndHeal(text)
    } catch (e: any) {
      console.warn('[DepotHealerService] 读取增量日志失败:', e.message)
    } finally {
      this.isReading = false
    }
  }

  /**
   * 精准指纹匹配与自愈分发
   */
  private static parseAndHeal(logText: string): void {
    // 1. 指纹一：缺少解密密钥 (Missing decryption key)
    // 匹配: AppID 588650 update canceled : Failed to initialize depot 1046441, manifest ... (Missing decryption key)
    const regexMissingKey = /AppID\s+(\d+)\s+update canceled\s*:\s*Failed to initialize depot\s+(\d+)[^(\n]*\((?:Missing decryption key|未找到解密密钥)\)/gi
    let match: RegExpExecArray | null

    while ((match = regexMissingKey.exec(logText)) !== null) {
      const appId = parseInt(match[1], 10)
      const depotId = parseInt(match[2], 10)
      if (appId > 0 && depotId > 0) {
        this.healDepot(appId, depotId, 'missing_key')
      }
    }

    // 2. 指纹二：解密失败/无效内容配置 (Manifest still encrypted / Invalid content configuration)
    // 匹配: AppID 227300 update canceled : Manifest 1536500_3488965392130597377 is still encrypted (Invalid content configuration)
    const regexInvalidConfig = /AppID\s+(\d+)\s+update canceled\s*:\s*Manifest\s+(\d+)_(\d+)\s+(?:is still encrypted|仍处于加密状态)\s*\((?:Invalid content configuration|无效的内容配置)\)/gi
    while ((match = regexInvalidConfig.exec(logText)) !== null) {
      const appId = parseInt(match[1], 10)
      const depotId = parseInt(match[2], 10)
      const gid = match[3]
      if (appId > 0 && depotId > 0) {
        this.healDepot(appId, depotId, 'invalid_encryption')
        this.cleanBadManifest(depotId, gid)
      }
    }

    // 3. 指纹三：清单请求被 CDN 拒绝 401 Unauthorized (授权码失效/过期)
    // 匹配主流全量 URL (含携带 auth 参数的情况): /depot/1209460/manifest/5584347432936369964/... - manifest request received 401 (Unauthorized)
    const regex401 = /\/depot\/(\d+)\/manifest\/(\d+)[^\s]*\s*-\s*manifest request received 401\s*\(Unauthorized\)/gi
    while ((match = regex401.exec(logText)) !== null) {
      const depotId = parseInt(match[1], 10)
      const gid = match[2]
      if (depotId > 0 && gid) {
        this.heal401Depot(depotId, gid).catch(() => {})
      }
    }

    // Transient HTTP 401 responses on individual CDN nodes are retried automatically by Steam;
    // never blindly convert them into permanent ignore_depot() rules (which breaks main/workshop depots).

    // 4. 指纹四：无法获取内容密钥/分卷仍处于加密状态 (Failed to get content key for depot / Depot is encrypted)
    // 匹配: AppID 1888160 update canceled : Failed to get content key for depot 1888162 (Depot is encrypted)
    const regexEncryptedDepot = /AppID\s+(\d+)\s+update canceled\s*:\s*(?:Failed to get content key for depot|获取\s*depot.*?内容密钥失败)\s+(\d+)[^(\n]*\((?:Depot is encrypted|Depot\s*(?:仍处于|处于)加密状态)\)/gi
    while ((match = regexEncryptedDepot.exec(logText)) !== null) {
      const appId = parseInt(match[1], 10)
      const depotId = parseInt(match[2], 10)
      if (appId > 0 && depotId > 0) {
        this.healDepot(appId, depotId, 'missing_key')
      }
    }

    // 5. 指纹五：共享包冲突反覆盖（如 Demo 共享包覆盖正式版主程序 EXE）
    // 匹配: Dependency added: parent 2590230, child 2273420, depot 2590231
    const regexSharedDep = /Dependency added:\s*parent\s+(\d+),\s*child\s+(\d+),\s*depot\s+(\d+)/gi
    while ((match = regexSharedDep.exec(logText)) !== null) {
      const parentAppId = parseInt(match[1], 10)
      const childAppId = parseInt(match[2], 10)
      const sharedDepotId = parseInt(match[3], 10)
      if (parentAppId > 0 && childAppId > 0 && sharedDepotId > 0) {
        this.tryHealSharedDepot(childAppId, parentAppId, sharedDepotId)
      }
    }

    // 共享父 App 在完成提交后，两份清单与 ACF 状态已完整落盘，再补检一次防止早期清单尚未就绪漏抓
    const regexSharedCommit = /AppID\s+(\d+)\s+(?:starting commit|finished update)\b/gi
    let triggeredCommitScan = false
    while ((match = regexSharedCommit.exec(logText)) !== null) {
      const appId = parseInt(match[1], 10)
      if (appId > 0 && appId !== 228980 && this.currentSteamPath && !triggeredCommitScan) {
        const info = this.readAcfAppInfo(this.currentSteamPath, appId)
        if (info && (info.stateFlags & 0x40) !== 0) {
          triggeredCommitScan = true
          this.scanInstalledSharedConflicts(this.currentSteamPath)
        }
      }
    }
  }

  /**
   * 校验 Steam 清单二进制内存中是否存在空文件名等导致底层断言崩溃 (!m_strName.IsEmpty()) 的损坏结构
   */
  static isCorruptManifestData(data: Buffer): boolean {
    try {
      if (data.length < 16) return true
      if (data.readUInt32LE(0) !== 0x71f617d0) return true
      const plen = data.readUInt32LE(4)
      if (plen <= 0 || 8 + plen > data.length) return true
      const payload = data.subarray(8, 8 + plen)

      let idx = 0
      while (idx < payload.length) {
        const tag = payload[idx++]
        const wire = tag & 7
        if (wire !== 2) break

        let length = 0, shift = 0
        while (idx < payload.length) {
          const b = payload[idx++]
          length |= (b & 0x7f) << shift
          if (!(b & 0x80)) break
          shift += 7
        }
        if (idx + length > payload.length) return true
        const mBytes = payload.subarray(idx, idx + length)
        idx += length

        let mIdx = 0
        let hasValidName = false
        while (mIdx < mBytes.length) {
          const mTag = mBytes[mIdx++]
          const mWire = mTag & 7
          const mField = mTag >> 3
          if (mWire === 0) {
            while (mIdx < mBytes.length && (mBytes[mIdx++] & 0x80)) {}
          } else if (mWire === 2) {
            let flen = 0, fshift = 0
            while (mIdx < mBytes.length) {
              const b = mBytes[mIdx++]
              flen |= (b & 0x7f) << fshift
              if (!(b & 0x80)) break
              fshift += 7
            }
            if (mIdx + flen > mBytes.length) return true
            if (mField === 1 && flen > 0) {
              hasValidName = true
            }
            mIdx += flen
          } else if (mWire === 5) {
            mIdx += 4
          } else if (mWire === 1) {
            mIdx += 8
          } else {
            break
          }
        }
        // 如果任一文件映射条目的文件名为空，Steam 在解析时会触发 (!m_strName.IsEmpty()) 必崩
        if (!hasValidName) return true
      }
      return false
    } catch {
      return true
    }
  }

  /**
   * 校验 Steam 清单文件是否损坏
   */
  static isCorruptManifest(filePath: string): boolean {
    try {
      if (!fs.existsSync(filePath)) return false
      const data = fs.readFileSync(filePath)
      return this.isCorruptManifestData(data)
    } catch {
      return true
    }
  }

  /**
   * 扫描并清除 depotcache 中的损坏清单 (如包含空文件名导致 Steam 闪退的清单)
   */
  static sanitizeDepotCache(steamPath?: string): number {
    const targetPath = steamPath || this.currentSteamPath
    if (!targetPath) return 0
    const depotCacheDir = path.join(targetPath, 'depotcache')
    if (!fs.existsSync(depotCacheDir)) return 0

    let cleaned = 0
    try {
      const files = fs.readdirSync(depotCacheDir)
      for (const file of files) {
        if (!file.endsWith('.manifest')) continue
        const fullPath = path.join(depotCacheDir, file)
        if (this.isCorruptManifest(fullPath)) {
          try {
            fs.unlinkSync(fullPath)
            cleaned++
            console.warn(`[DepotHealerService] 已自动清理导致 Steam 崩溃的损坏清单: ${file}`)
          } catch {}
        }
      }
    } catch (e: any) {
      console.warn('[DepotHealerService] 扫描 depotcache 异常:', e?.message)
    }
    return cleaned
  }

  /**
   * 清理本地残留的无效或无法解密的加密清单缓存
   */
  private static cleanBadManifest(depotId: number, gid?: string): void {
    if (!this.currentSteamPath) return
    const depotCacheDir = path.join(this.currentSteamPath, 'depotcache')
    if (!fs.existsSync(depotCacheDir)) return
    try {
      if (gid) {
        const file = path.join(depotCacheDir, `${depotId}_${gid}.manifest`)
        if (fs.existsSync(file)) {
          fs.unlinkSync(file)
          console.log(`[DepotHealerService] 已清理损坏/无法解密的清单缓存: ${file}`)
        }
      } else {
        const files = fs.readdirSync(depotCacheDir)
        for (const file of files) {
          if (file.startsWith(`${depotId}_`) && file.endsWith('.manifest')) {
            try { fs.unlinkSync(path.join(depotCacheDir, file)) } catch {}
          }
        }
      }
    } catch (e: any) {
      console.warn('[DepotHealerService] 清理损坏清单异常:', e?.message)
    }
  }

  /**
   * 根据 depotId 逆向推断所属的游戏 AppID
   */
  private static findAppIdForDepot(depotId: number): number | null {
    const steamPath = this.currentSteamPath || ''
    let activeLuaDir = ''
    try {
      activeLuaDir = ModeSwitchService.getActiveLuaDir(steamPath)
    } catch {}

    const dirsToCheck = [activeLuaDir, steamPath ? path.join(steamPath, 'config', 'lua') : ''].filter(d => d && fs.existsSync(d))
    for (const dir of dirsToCheck) {
      try {
        const files = fs.readdirSync(dir)
        for (const file of files) {
          if (!file.endsWith('.lua')) continue
          const fullPath = path.join(dir, file)
          const content = fs.readFileSync(fullPath, 'utf-8')
          const reg = new RegExp(`(?:addappid|setManifestid|addtoken)\\s*\\(\\s*${depotId}\\b`, 'i')
          if (reg.test(content)) {
            const base = path.basename(file, '.lua')
            const id = parseInt(base, 10)
            if (!isNaN(id) && id > 0) return id
          }
        }
      } catch {}
    }
    return null
  }

  /**
   * 尝试从自建/公共清单归档库直接拉取完整已解密清单并预填至 depotcache
   */
  private static async tryFetchAndPreseedManifest(depotId: number, gid: string): Promise<boolean> {
    if (!this.currentSteamPath) return false
    const depotCacheDir = path.join(this.currentSteamPath, 'depotcache')
    if (!fs.existsSync(depotCacheDir)) {
      try { fs.mkdirSync(depotCacheDir, { recursive: true }) } catch {}
    }
    const targetFile = path.join(depotCacheDir, `${depotId}_${gid}.manifest`)
    if (fs.existsSync(targetFile)) return true

    const url = `https://manifest.luastools.xyz/m/${depotId}/${gid}`
    try {
      const buf = await new Promise<Buffer>((resolve, reject) => {
        const req = https.get(url, { timeout: 8000 }, (res) => {
          if (res.statusCode !== 200) {
            return reject(new Error(`HTTP ${res.statusCode}`))
          }
          const chunks: Buffer[] = []
          res.on('data', c => chunks.push(c))
          res.on('end', () => resolve(Buffer.concat(chunks)))
        })
        req.on('error', reject)
        req.on('timeout', () => { req.destroy(); reject(new Error('TIMEOUT')) })
      })

      // 验证 Steam 清单二进制文件头魔数及完整性 (严格排除空文件名等损坏清单)
      if (buf.length >= 16 && !this.isCorruptManifestData(buf)) {
        fs.writeFileSync(targetFile, buf)
        console.log(`[DepotHealerService] 401 自愈成功：已从归档库拉取并预填充本地清单 -> ${targetFile}`)
        return true
      }
    } catch (e: any) {
      console.warn(`[DepotHealerService] 拉取清单 ${depotId}_${gid} 失败:`, e?.message)
    }
    return false
  }

  /**
   * 处理 401 鉴权失效清单：仅尝试从归档库预灌本地缓存，绝不因单次 CDN 401 拉黑主分卷/工坊分卷
   */
  private static async heal401Depot(depotId: number, gid: string): Promise<void> {
    const appId = this.findAppIdForDepot(depotId) || 0
    // Workshop mod updates use depot/<appId>/manifest/... and commonly hit transient 401 before succeeding on another CDN node.
    if (appId > 0 && depotId === appId) {
      return
    }

    const cacheKey = `401:${depotId}:${gid}`
    const now = Date.now()
    const lastHealed = this.healedCache.get(cacheKey) || 0
    if (now - lastHealed < 30_000) {
      return
    }
    this.healedCache.set(cacheKey, now)

    console.log(`[DepotHealerService] 检测到 Depot ${depotId} 清单 ${gid} 触发 401 Unauthorized，尝试归档预灌...`)

    // 优先：尝试从 manifest 备份归档库拉取完整已解密 manifest 预灌入 depotcache
    const preseeded = await this.tryFetchAndPreseedManifest(depotId, gid)
    if (preseeded) {
      this.notifyUser(appId, depotId, 'manifest_preseeded')
      return
    }

    // Never fall back to ignore_depot() on transient 401: Steam retries alternate CDN nodes automatically,
    // and explicit unfixable errors are handled by missing_key / invalid_encryption with primary-depot guards.
    console.log(`[DepotHealerService] 归档库暂无 Depot ${depotId}_${gid}，交由 Steam 自动切换 CDN 重试（不拉黑）`)
  }

  /**
   * 定位指定 AppID 的有效 .lua 配置文件路径（优先当前激活根）
   */
  private static resolveLuaFile(appId: number): string | null {
    const steamPath = this.currentSteamPath || ''
    let activeLuaDir = ''
    try {
      activeLuaDir = ModeSwitchService.getActiveLuaDir(steamPath)
    } catch {}

    const candidateFiles: string[] = []
    if (activeLuaDir) {
      candidateFiles.push(path.join(activeLuaDir, `${appId}.lua`))
    }
    if (steamPath) {
      const classicFile = path.join(steamPath, 'config', 'lua', `${appId}.lua`)
      if (!candidateFiles.includes(classicFile)) {
        candidateFiles.push(classicFile)
      }
    }
    return candidateFiles.find(f => fs.existsSync(f)) || null
  }

  /**
   * 解析 Steam appmanifest_<appId>.acf 关键信息（只读轻量解析）
   */
  private static readAcfAppInfo(steamPath: string, appId: number): AcfAppInfo | null {
    const acfPath = path.join(steamPath, 'steamapps', `appmanifest_${appId}.acf`)
    if (!fs.existsSync(acfPath)) return null
    try {
      const raw = fs.readFileSync(acfPath, 'utf-8')
      const name = raw.match(/"name"\s+"([^"]*)"/i)?.[1] || ''
      const installdir = raw.match(/"installdir"\s+"([^"]*)"/i)?.[1] || ''
      const stateFlags = parseInt(raw.match(/"StateFlags"\s+"(\d+)"/i)?.[1] || '0', 10) || 0
      const installedDepots = new Map<number, string>()
      const sharedDepots = new Map<number, number>()

      const lines = raw.split(/\r?\n/)
      let section = ''
      let depth = 0
      let currentDepotId = 0
      for (const line of lines) {
        const trimmed = line.trim()
        if (trimmed === '{') {
          depth++
          continue
        }
        if (trimmed === '}') {
          if (depth === 2) {
            section = ''
          } else if (depth === 3) {
            currentDepotId = 0
          }
          depth = Math.max(0, depth - 1)
          continue
        }
        if (depth === 1 && /^"InstalledDepots"$/i.test(trimmed)) {
          section = 'InstalledDepots'
          continue
        }
        if (depth === 1 && /^"SharedDepots"$/i.test(trimmed)) {
          section = 'SharedDepots'
          continue
        }
        if (section === 'InstalledDepots') {
          if (depth === 2) {
            const dm = trimmed.match(/^"(\d+)"$/)
            if (dm) currentDepotId = parseInt(dm[1], 10)
          } else if (depth === 3 && currentDepotId > 0) {
            const mm = trimmed.match(/^"manifest"\s+"(\d+)"$/i)
            if (mm) installedDepots.set(currentDepotId, mm[1])
          }
        } else if (section === 'SharedDepots' && depth === 2) {
          const sm = trimmed.match(/^"(\d+)"\s+"(\d+)"$/)
          if (sm) sharedDepots.set(parseInt(sm[1], 10), parseInt(sm[2], 10))
        }
      }
      return { appId, name, installdir, stateFlags, installedDepots, sharedDepots }
    } catch {
      return null
    }
  }

  /**
   * 从 .lua 中提取所有未注释的 addappid(id, ..., "64hex") 解密密钥
   */
  private static extractLuaDepotKeys(luaContent: string): Map<number, string> {
    const keys = new Map<number, string>()
    for (const line of luaContent.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (trimmed.startsWith('--')) continue
      const m = trimmed.match(/^addappid\s*\(\s*(\d+)\s*,\s*\d+\s*,\s*"([0-9a-fA-F]{64})"\s*\)/i)
      if (m) {
        keys.set(parseInt(m[1], 10), m[2].toLowerCase())
      }
    }
    return keys
  }

  /**
   * 查找 depotcache 中指定 depotId 对应的本地 .manifest 文件
   */
  private static findDepotManifestFile(steamPath: string, depotId: number, preferredGid?: string): string | null {
    const cacheDir = path.join(steamPath, 'depotcache')
    if (!fs.existsSync(cacheDir)) return null
    if (preferredGid) {
      const exact = path.join(cacheDir, `${depotId}_${preferredGid}.manifest`)
      if (fs.existsSync(exact)) return exact
    }
    try {
      let latestFile: string | null = null
      let latestMtime = -1
      for (const file of fs.readdirSync(cacheDir)) {
        if (!file.startsWith(`${depotId}_`) || !file.endsWith('.manifest')) continue
        const full = path.join(cacheDir, file)
        const mtime = fs.statSync(full).mtimeMs
        if (mtime > latestMtime) {
          latestMtime = mtime
          latestFile = full
        }
      }
      return latestFile
    } catch {
      return null
    }
  }

  private static readProtobufVarint(buf: Buffer, offset: number): [number, number] {
    let value = 0
    let shift = 0
    let pos = offset
    while (pos < buf.length) {
      const b = buf[pos++]
      value += (b & 0x7f) * Math.pow(2, shift)
      if ((b & 0x80) === 0) return [value, pos]
      shift += 7
      if (shift > 49) break
    }
    return [value, pos]
  }

  private static decryptManifestName(rawName: Buffer, keyHex: string): string {
    const rawStr = rawName.toString('utf-8')
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(rawStr) || rawStr.length % 4 !== 0) {
      return rawStr
    }
    try {
      const cipherBuf = Buffer.from(rawStr, 'base64')
      if (cipherBuf.length < 32 || cipherBuf.length % 16 !== 0) return rawStr
      const key = Buffer.from(keyHex, 'hex')
      const ecb = crypto.createDecipheriv('aes-256-ecb', key, null)
      ecb.setAutoPadding(false)
      const iv = Buffer.concat([ecb.update(cipherBuf.subarray(0, 16)), ecb.final()])
      if (iv.length !== 16) return rawStr
      const cbc = crypto.createDecipheriv('aes-256-cbc', key, iv)
      const decrypted = Buffer.concat([cbc.update(cipherBuf.subarray(16)), cbc.final()])
      return decrypted.toString('utf-8').replace(/\0+$/, '')
    } catch {
      return rawStr
    }
  }

  /**
   * 提取 .manifest 中所有 .exe 文件的相对路径与 SHA-1 哈希，用于零误伤冲突比对
   */
  private static extractManifestExeHashes(manifestPath: string, keyHex: string): Map<string, string> {
    const exeMap = new Map<string, string>()
    try {
      const data = fs.readFileSync(manifestPath)
      if (data.length < 16 || data.readUInt32LE(0) !== 0x71f617d0) return exeMap
      const plen = data.readUInt32LE(4)
      if (plen <= 0 || 8 + plen > data.length) return exeMap
      const payload = data.subarray(8, 8 + plen)

      let pos = 0
      while (pos < payload.length) {
        const [tag, p1] = this.readProtobufVarint(payload, pos)
        pos = p1
        const field = tag >>> 3
        const wire = tag & 7
        if (wire === 2) {
          const [len, p2] = this.readProtobufVarint(payload, pos)
          pos = p2
          if (pos + len > payload.length) break
          const entry = payload.subarray(pos, pos + len)
          pos += len
          if (field !== 1) continue

          let ePos = 0
          let rawName: Buffer | null = null
          let flags = 0
          let shaHex = ''
          while (ePos < entry.length) {
            const [eTag, ep1] = this.readProtobufVarint(entry, ePos)
            ePos = ep1
            const eField = eTag >>> 3
            const eWire = eTag & 7
            if (eWire === 0) {
              const [val, ep2] = this.readProtobufVarint(entry, ePos)
              ePos = ep2
              if (eField === 3) flags = val
            } else if (eWire === 2) {
              const [eLen, ep2] = this.readProtobufVarint(entry, ePos)
              ePos = ep2
              if (ePos + eLen > entry.length) break
              const eVal = entry.subarray(ePos, ePos + eLen)
              ePos += eLen
              if (eField === 1) rawName = eVal
              else if (eField === 5) shaHex = eVal.toString('hex')
            } else if (eWire === 5) {
              ePos += 4
            } else if (eWire === 1) {
              ePos += 8
            } else {
              break
            }
          }
          if (!rawName || (flags & 64) !== 0 || !shaHex) continue
          const fileName = this.decryptManifestName(rawName, keyHex).replace(/\//g, '\\').toLowerCase()
          if (fileName.endsWith('.exe')) {
            exeMap.set(fileName, shaHex)
          }
        } else if (wire === 0) {
          const [, p2] = this.readProtobufVarint(payload, pos)
          pos = p2
        } else if (wire === 5) {
          pos += 4
        } else if (wire === 1) {
          pos += 8
        } else {
          break
        }
      }
    } catch {}
    return exeMap
  }

  /**
   * 基于硬证据检测共享包是否会反覆盖主游戏（绝对豁免 228980 公共运行库）
   */
  private static isHostileSharedDepot(
    steamPath: string,
    childAppId: number,
    parentAppId: number,
    sharedDepotId: number,
    luaContent: string
  ): boolean {
    if (parentAppId === 228980) return false

    const childInfo = this.readAcfAppInfo(steamPath, childAppId)
    const parentInfo = this.readAcfAppInfo(steamPath, parentAppId)
    const keyMap = this.extractLuaDepotKeys(luaContent)

    // 硬证据 A：比对主游戏包与共享包的 .manifest，存在同名但 SHA-1 不同的 .exe 主程序
    const sharedKey = keyMap.get(sharedDepotId)
    const sharedManifest = this.findDepotManifestFile(
      steamPath,
      sharedDepotId,
      parentInfo?.installedDepots.get(sharedDepotId)
    )
    if (sharedKey && sharedManifest) {
      const sharedExes = this.extractManifestExeHashes(sharedManifest, sharedKey)
      if (sharedExes.size > 0) {
        const candidateMainDepots = new Set<number>()
        if (childInfo) {
          for (const d of childInfo.installedDepots.keys()) {
            if (d !== sharedDepotId) candidateMainDepots.add(d)
          }
        }
        for (const d of keyMap.keys()) {
          if (d !== childAppId && d !== sharedDepotId) candidateMainDepots.add(d)
        }
        for (const mainDepotId of candidateMainDepots) {
          const mainKey = keyMap.get(mainDepotId)
          const mainManifest = this.findDepotManifestFile(
            steamPath,
            mainDepotId,
            childInfo?.installedDepots.get(mainDepotId)
          )
          if (!mainKey || !mainManifest) continue
          const mainExes = this.extractManifestExeHashes(mainManifest, mainKey)
          for (const [exePath, sharedSha] of sharedExes) {
            const mainSha = mainExes.get(exePath)
            if (mainSha && mainSha !== sharedSha) {
              return true
            }
          }
        }
      }
    }

    // 硬证据 B：Shared Only 父应用名称明确为 Demo/试玩，且安装到与主游戏同一目录
    if (
      childInfo &&
      parentInfo &&
      childInfo.installdir &&
      parentInfo.installdir.toLowerCase() === childInfo.installdir.toLowerCase() &&
      (parentInfo.stateFlags & 0x40) !== 0 &&
      /(?:\b(?:demo|trial|prologue|playtest)\b|试玩|試玩|体验版|體驗版)/i.test(parentInfo.name)
    ) {
      return true
    }

    return false
  }

  /**
   * 扫描已安装游戏中的冲突共享包（兜底捕获重启 TC 前已发生的覆盖）
   */
  private static scanInstalledSharedConflicts(steamPath: string): void {
    const appsDir = path.join(steamPath, 'steamapps')
    if (!fs.existsSync(appsDir)) return
    try {
      for (const file of fs.readdirSync(appsDir)) {
        const m = file.match(/^appmanifest_(\d+)\.acf$/i)
        if (!m) continue
        const childAppId = parseInt(m[1], 10)
        if (!childAppId) continue
        const info = this.readAcfAppInfo(steamPath, childAppId)
        if (!info || info.sharedDepots.size === 0) continue
        for (const [sharedDepotId, parentAppId] of info.sharedDepots) {
          this.tryHealSharedDepot(childAppId, parentAppId, sharedDepotId)
        }
      }
    } catch (e: any) {
      console.warn('[DepotHealerService] 扫描共享包冲突异常:', e?.message)
    }
  }

  /**
   * 针对冲突共享包执行零误伤自愈：注释跨应用密钥 + 追加 ignore_depot + 清理冲突 ACF 关联
   */
  private static tryHealSharedDepot(childAppId: number, parentAppId: number, sharedDepotId: number): void {
    if (childAppId <= 0 || parentAppId <= 0 || sharedDepotId <= 0 || parentAppId === 228980) return
    const steamPath = this.currentSteamPath || ''
    if (!steamPath) return

    const cacheKey = `shared:${childAppId}:${sharedDepotId}`
    const now = Date.now()
    if (now - (this.healedCache.get(cacheKey) || 0) < 30_000) return

    const targetFile = this.resolveLuaFile(childAppId)
    if (!targetFile) return

    try {
      let content = fs.readFileSync(targetFile, 'utf-8')
      const ignorePattern = new RegExp(`(?:ignore_?depot|block_?depot)\\s*\\(\\s*${sharedDepotId}\\s*\\)`, 'i')
      if (ignorePattern.test(content)) return

      if (!this.isHostileSharedDepot(steamPath, childAppId, parentAppId, sharedDepotId, content)) {
        return
      }

      this.healedCache.set(cacheKey, now)

      let changed = false
      const keyAppIdRegex = new RegExp(`^(\\s*addappid\\s*\\(\\s*${sharedDepotId}\\b[^\\r\\n]*)`, 'gm')
      if (keyAppIdRegex.test(content)) {
        content = content.replace(keyAppIdRegex, '-- [TitanCore 智能自愈：屏蔽冲突共享包] $1')
        changed = true
      }

      const manifestRegex = new RegExp(`^(\\s*setManifestid\\s*\\(\\s*${sharedDepotId}\\b[^\\r\\n]*)`, 'gm')
      if (manifestRegex.test(content)) {
        content = content.replace(manifestRegex, '-- $1')
        changed = true
      }

      content += `\n-- [TitanCore 智能自愈] 自动屏蔽覆盖主程序的冲突共享包 (来源 App ${parentAppId})\nignore_depot(${sharedDepotId})\n`
      changed = true

      if (changed) {
        fs.writeFileSync(targetFile, content, 'utf-8')
        this.cleanupSharedAcfConflict(steamPath, childAppId, parentAppId, sharedDepotId)
        console.log(`[DepotHealerService] 已屏蔽冲突共享包 Depot ${sharedDepotId} (来源 App ${parentAppId}) -> ${targetFile}`)
        this.notifyUser(childAppId, sharedDepotId, 'shared_overwrite')
      }
    } catch (e: any) {
      console.error(`[DepotHealerService] 自愈冲突共享包失败: ${targetFile}`, e)
    }
  }

  /**
   * 清理本地 appmanifest 中的冲突共享依赖及 SharedOnly 试玩清单残片
   */
  private static cleanupSharedAcfConflict(
    steamPath: string,
    childAppId: number,
    parentAppId: number,
    sharedDepotId: number
  ): void {
    const childInfo = this.readAcfAppInfo(steamPath, childAppId)
    const parentInfo = this.readAcfAppInfo(steamPath, parentAppId)

    try {
      const childAcf = path.join(steamPath, 'steamapps', `appmanifest_${childAppId}.acf`)
      if (fs.existsSync(childAcf)) {
        let raw = fs.readFileSync(childAcf, 'utf-8')
        const entryRe = new RegExp(`^[ \\t]*"${sharedDepotId}"[ \\t]+"${parentAppId}"\\r?\\n?`, 'gm')
        if (entryRe.test(raw)) {
          raw = raw.replace(entryRe, '')
          raw = raw.replace(/\t"SharedDepots"\r?\n\t\{\r?\n\t\}\r?\n?/g, '')
          fs.writeFileSync(childAcf, raw, 'utf-8')
        }
      }
    } catch {}

    try {
      if (
        childInfo &&
        parentInfo &&
        (parentInfo.stateFlags & 0x40) !== 0 &&
        childInfo.installdir &&
        parentInfo.installdir.toLowerCase() === childInfo.installdir.toLowerCase()
      ) {
        const parentAcf = path.join(steamPath, 'steamapps', `appmanifest_${parentAppId}.acf`)
        if (fs.existsSync(parentAcf)) {
          fs.unlinkSync(parentAcf)
        }
      }
    } catch {}
  }

  /**
   * Hard guard: never strip decryption keys or append ignore_depot() for base AppID / Workshop depot
   * or any non-DLC primary depot currently listed in appmanifest_<appId>.acf InstalledDepots.
   */
  private static isProtectedPrimaryDepot(appId: number, depotId: number): boolean {
    if (depotId <= 0 || appId <= 0) return true
    if (depotId === appId) return true
    const steamPath = this.currentSteamPath || ''
    if (!steamPath) return false

    const libs = new Set<string>([path.normalize(steamPath)])
    try {
      const vdfPath = path.join(steamPath, 'steamapps', 'libraryfolders.vdf')
      if (fs.existsSync(vdfPath)) {
        const vdf = fs.readFileSync(vdfPath, 'utf-8')
        const re = /"path"\s*"([^"]+)"/gi
        let m: RegExpExecArray | null
        while ((m = re.exec(vdf)) !== null) {
          const p = m[1].replace(/\\\\/g, '\\').trim()
          if (p) libs.add(path.normalize(p))
        }
      }
    } catch {}

    for (const lib of libs) {
      const acfPath = path.join(lib, 'steamapps', `appmanifest_${appId}.acf`)
      if (!fs.existsSync(acfPath)) continue
      try {
        const raw = fs.readFileSync(acfPath, 'utf-8')
        const startIdx = raw.indexOf('"InstalledDepots"')
        if (startIdx < 0) continue
        const openBrace = raw.indexOf('{', startIdx)
        if (openBrace < 0) continue

        // Walk InstalledDepots braces to isolate each direct child depot block
        let depth = 0
        let endIdx = raw.length
        for (let i = openBrace; i < raw.length; i++) {
          if (raw[i] === '{') depth++
          else if (raw[i] === '}') {
            depth--
            if (depth === 0) {
              endIdx = i
              break
            }
          }
        }
        const section = raw.slice(openBrace + 1, endIdx)
        const depotKeyRe = new RegExp(`"${depotId}"\\s*\\{([^}]*)\\}`, 'i')
        const dm = depotKeyRe.exec(section)
        if (dm) {
          const block = dm[1] || ''
          // Only DLC depots carry "dlcappid"; a depot without it is a primary base-game depot
          if (!/"dlcappid"\s*"\d+"/i.test(block)) {
            return true
          }
        }
      } catch {}
    }
    return false
  }

  /**
   * 执行单个死包的自动排除与通知
   */
  private static healDepot(appId: number, depotId: number, reason: string = 'missing_key'): void {
    if (this.isProtectedPrimaryDepot(appId, depotId)) {
      console.warn(`[DepotHealerService] 保护拦截：拒绝拉黑主游戏/工坊分卷 AppID=${appId} Depot=${depotId} (reason=${reason})`)
      return
    }

    const cacheKey = `${appId}:${depotId}`
    const now = Date.now()
    const lastHealed = this.healedCache.get(cacheKey) || 0
    if (now - lastHealed < 30_000) {
      return // 30 秒防重入
    }
    this.healedCache.set(cacheKey, now)

    const targetFile = this.resolveLuaFile(appId)
    if (!targetFile) {
      console.warn(`[DepotHealerService] 未找到 AppID ${appId} 对应的 .lua 配置文件`)
      return
    }

    try {
      let content = fs.readFileSync(targetFile, 'utf-8')
      const pattern = new RegExp(`(?:ignore_?depot|block_?depot)\\s*\\(\\s*${depotId}\\s*\\)`, 'i')
      const hasIgnore = pattern.test(content)

      // 核心加固：若该分卷曾带有解密密钥 (addappid(id, x, "key"))，将其降级为纯 DLC 声明 (addappid(id))
      // 既保留 DLC 许可证防止 Steam 触发 "Incomplete user license data"，又清除失效密钥避免解密报错
      const keyAppIdRegex = new RegExp(`^\\s*addappid\\s*\\(\\s*${depotId}\\s*,[^\\r\\n]*\\)`, 'gm')
      let changed = false
      if (keyAppIdRegex.test(content)) {
        content = content.replace(keyAppIdRegex, `addappid(${depotId}) -- [TitanCore 智能自愈：转纯DLC占位]`)
        changed = true
      }

      // 注释掉该分卷可能绑定的加密清单 ID
      const manifestRegex = new RegExp(`^(\\s*setManifestid\\s*\\(\\s*${depotId}\\b[^\\r\\n]*)`, 'gm')
      if (manifestRegex.test(content)) {
        content = content.replace(manifestRegex, '-- $1')
        changed = true
      }

      if (!hasIgnore) {
        const reasonText = reason === 'invalid_encryption' ? '无效解密死包/未发售分卷' : (reason === '401_fallback_ignore' ? '清单401鉴权失效分卷' : '无密钥死包')
        content += `\n-- [TitanCore 智能自愈] 自动排除${reasonText}\nignore_depot(${depotId})\n`
        changed = true
      }

      if (changed) {
        fs.writeFileSync(targetFile, content, 'utf-8')
        console.log(`[DepotHealerService] 成功为游戏 ${appId} 治愈失效分卷 Depot ${depotId} -> ${targetFile}`)
        this.notifyUser(appId, depotId, reason)
      }
    } catch (e: any) {
      console.error(`[DepotHealerService] 写入自愈配置失败: ${targetFile}`, e)
    }
  }

  /**
   * 推送前端 Toast 与 Windows 桌面系统通知
   */
  private static notifyUser(appId: number, depotId: number, reason: string = 'missing_key'): void {
    // 1. 广播通知给所有 TitanCore 窗口
    BrowserWindow.getAllWindows().forEach(win => {
      if (!win.isDestroyed()) {
        try {
          win.webContents.send('titan:depot-healed', { appId, depotId, reason })
        } catch {}
      }
    })

    // 2. Windows 桌面系统级弹窗（即使 TC 最小化到托盘也能看得到，跟随 app_lang 语言设置）
    try {
      if (Notification.isSupported()) {
        const lang = this.resolveNotifyLang()
        const dict = HEALER_NOTIFY_DICT[lang]
        const template = reason === 'manifest_preseeded'
          ? dict.preseeded
          : reason === 'shared_overwrite'
            ? dict.shared
            : dict.default
        const bodyText = template.replace(/\{depotId\}/g, String(depotId))

        new Notification({
          title: dict.title,
          body: bodyText,
          silent: false
        }).show()
      }
    } catch {}
  }

  private static resolveNotifyLang(): HealerLang {
    try {
      const saved = String(Db.get('app_lang') || '').trim()
      if (saved === 'zh-CN' || saved === 'zh-TW' || saved === 'en-US') return saved
    } catch {}
    try {
      const sys = app.getLocale().toLowerCase()
      if (sys.includes('tw') || sys.includes('hk') || sys.includes('hant')) return 'zh-TW'
      if (sys.startsWith('en')) return 'en-US'
    } catch {}
    return 'zh-CN'
  }
}
