// 文件路径: src/main/services/ToolService.ts
// TC fix50: 外部工具生命周期服务 (DLC管理 / ASF挂卡 - 竞速下载/进程守护/单例并发锁)
import { app, ipcMain, BrowserWindow } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { Db } from '../db'
import { DownloadService } from './DownloadService'
import { ArchiveService } from '../utils/ArchiveService'
import { titanFetch } from '../TitanNet'
import { WinNative } from '../utils/winNative'
import { Logger } from '../utils/logger'
import { SteamDetector } from './SteamDetector'

export interface ToolDef {
  id: string        // 客户端内部工具 id (ipc/路径用)
  toolDir: string   // toolsRoot 下专属父目录: 'dlcmanager' / 'tcasf'
  zipName: string   // 压缩包名: 'Titan-DlcTool.zip' / 'TC_ASF.zip'
  dirName: string   // zip 外层目录: 'Titan-DlcTool' / '' (为空表示首层直接展开)
  exeRel: string    // 可执行文件相对名: 'Titan-DlcTool.exe' / 'titan-asf.exe'
  killImage: string // taskkill 映像名
  prefKey?: string  // 显隐 config key: 'pref_tool_dlc_visible' (留空表示仅在实验功能内)
  serverKey: string // tool_download.php 的 tool 键 ('dlc' / 'asf')
  nameKey: string   // i18n key
  icon: string
}

const TOOLS: ToolDef[] = [
  {
    id: 'dlc_manager',
    toolDir: 'dlcmanager',
    zipName: 'Titan-DlcTool.zip',
    dirName: 'Titan-DlcTool',
    exeRel: 'Titan-DlcTool.exe',
    killImage: 'Titan-DlcTool.exe',
    prefKey: 'pref_tool_dlc_visible',
    serverKey: 'dlc',
    nameKey: 'settings.exp.tools.dlc',
    icon: '🧩'
  },
  {
    id: 'asf',
    toolDir: 'tcasf',
    zipName: 'TC_ASF.zip',
    dirName: 'TC_ASF',
    exeRel: 'titan-asf.exe',
    killImage: 'titan-asf.exe',
    prefKey: '',
    serverKey: 'asf',
    nameKey: 'settings.exp.tools.asf',
    icon: '⚡'
  },
  {
    id: 'titan_patcher',
    toolDir: 'TitanPatcher',
    zipName: 'TitanPatcher.zip',
    dirName: '',
    exeRel: 'TitanPatcher.exe',
    killImage: 'TitanPatcher.exe',
    prefKey: '',
    serverKey: 'patcher',
    nameKey: 'settings.exp.tools.patcher',
    icon: ''
  },
  {
    id: 'fmv_guard',
    toolDir: 'fmv_guard',
    zipName: 'TitanFMVGuard.zip',
    dirName: '',
    exeRel: 'titan_compat_helper.exe',
    killImage: 'titan_compat_helper.exe',
    prefKey: '',
    serverKey: 'fmv_guard',
    nameKey: 'settings.exp.fmvEngine',
    icon: '🎬'
  },
  {
    id: 'titan_shield',
    toolDir: 'TitanShield',
    zipName: 'TitanShield.zip',
    dirName: '',
    exeRel: 'TitanShield.exe',
    killImage: 'TitanShield.exe',
    prefKey: '',
    serverKey: 'shield',
    nameKey: 'settings.exp.tools.shield',
    icon: '🛡️'
  }
]

const RACE_WINDOW_MS = 15000
const RACE_POLL_MS = 500
const RACE_LIMIT_BYTES = 1024 * 1024

function mustGetTool(toolId: string): ToolDef {
  const def = TOOLS.find(x => x.id === toolId)
  if (!def) throw new Error('ERR_TOOL_NOT_FOUND:' + toolId)
  return def
}

export class ToolService {
  // Small actively maintained tools share one unified auto-update path (version + SHA1 + offline fallback).
  // Large tools (dlc_manager, asf) are frozen versions and intentionally skip update checks.
  private static readonly AUTO_UPDATE_SMALL_TOOLS = new Set<string>(['titan_patcher', 'titan_shield'])
  private static isBackgroundSyncing = false
  // 核心修复: 主进程单例任务锁，彻底解决弹窗反复开关触发重复下载的 BUG
  private static inFlightInstalls = new Map<string, Promise<{ success: boolean; error?: string }>>()
  private static inFlightUninstalls = new Map<string, Promise<{ success: boolean; error?: string }>>()

  private static sha1Key(toolId: string): string {
    return `pref_tool_sha1_${toolId}`
  }

  private static versionKey(toolId: string): string {
    return `pref_tool_version_${toolId}`
  }

  static resolveToolsRoot(): string {
    const base = app.isPackaged ? path.dirname(process.resourcesPath) : app.getAppPath()
    return path.join(base, 'tools')
  }

  static assertInsideToolsRoot(target: string): void {
    const root = path.resolve(this.resolveToolsRoot()).toLowerCase()
    const t = path.resolve(target).toLowerCase()
    if (t !== root && !t.startsWith(root + path.sep)) {
      throw new Error('ERR_TOOL_PATH_ESCAPE:' + target)
    }
  }

  static getToolDir(toolId: string): string {
    const def = mustGetTool(toolId)
    const dir = path.resolve(this.resolveToolsRoot(), def.toolDir)
    this.assertInsideToolsRoot(dir)
    return dir
  }

  static getExePath(toolId: string): string {
    const def = mustGetTool(toolId)
    const baseDir = this.getToolDir(toolId)

    // 1. 优先按配置的 dirName 路径探测
    if (def.dirName) {
      const p = path.resolve(baseDir, def.dirName, def.exeRel)
      if (fs.existsSync(p)) return p
    }

    // 2. 尝试根目录平铺探测
    const flatPath = path.resolve(baseDir, def.exeRel)
    if (fs.existsSync(flatPath)) return flatPath

    // 3. 动态扫描一级子目录智能自愈
    try {
      if (fs.existsSync(baseDir)) {
        for (const item of fs.readdirSync(baseDir, { withFileTypes: true })) {
          if (item.isDirectory()) {
            const candidate = path.join(baseDir, item.name, def.exeRel)
            if (fs.existsSync(candidate)) return candidate
          }
        }
      }
    } catch {}

    const sub = def.dirName ? path.join(def.dirName, def.exeRel) : def.exeRel
    const exe = path.resolve(baseDir, sub)
    this.assertInsideToolsRoot(exe)
    return exe
  }

  static probeInstalled(toolId: string): boolean {
    try {
      return fs.existsSync(this.getExePath(toolId))
    } catch {
      return false
    }
  }

  static async status(toolId: string): Promise<{ installed: boolean; installing: boolean; uninstalling: boolean; version?: string }> {
    return {
      installed: this.probeInstalled(toolId),
      installing: this.inFlightInstalls.has(toolId),
      uninstalling: this.inFlightUninstalls.has(toolId),
      version: this.AUTO_UPDATE_SMALL_TOOLS.has(toolId) ? (Db.get<string>(this.versionKey(toolId)) || '') : ''
    }
  }

  static async fetchToolUrls(toolId: string, timeoutMs = 8000): Promise<{ urls: string[]; version?: string; sha1?: string; size?: number }> {
    const def = mustGetTool(toolId)
    const sUrl = Db.get<any>('app_seed_config')?.serverUrl || ''
    const token = Db.getEncrypted<any>('auth_ticket')?.token
    if (!sUrl || !token) throw new Error('ERR_TOOL_UNAUTHORIZED')

    try {
      const res = await titanFetch(`${sUrl}/titan/tool_download.php`, {
        method: 'POST',
        timeout: timeoutMs,
        headers: { 'Content-Type': 'application/json', 'X-Titan-Token': token },
        body: JSON.stringify({ action: 'get', tool: def.serverKey })
      })
      if (!res.ok) throw new Error(`ERR_TOOL_SERVER:${res.status}`)
      const json = await res.json() as { code?: number; msg?: string; data?: { urls?: string[]; version?: string; sha1?: string; size?: number } }
      if (json.code !== 200) throw new Error('ERR_TOOL_SERVER:' + (json.msg || 'UNKNOWN'))

      const payload = json.data
      const rawUrls: string[] = Array.isArray(payload?.urls) ? payload.urls : []

      const urls = rawUrls.filter(u => {
        if (typeof u !== 'string') return false
        const clean = u.trim().toLowerCase()
        return clean.startsWith('http') && clean.indexOf('replace_me') === -1
      })

      if (urls.length === 0) throw new Error('ERR_TOOL_SERVER:NO_VALID_URLS')
      return {
        urls,
        version: payload?.version ? String(payload.version).trim() : undefined,
        sha1: payload?.sha1,
        size: payload?.size
      }
    } catch (e: any) {
      console.error('[ToolService] fetchToolUrls 失败:', def.id, e?.message || e)
      throw e
    }
  }

  private static async raceDownload(urls: string[], raceDir: string, base: string, expectedSize?: number): Promise<{ zipPath: string; winnerGid: string }> {
    fs.mkdirSync(raceDir, { recursive: true })
    const gids: string[] = []
    const disqualified = new Set<number>()
    const toolToken = Db.getEncrypted<any>('auth_ticket')?.token || ''

    const MIN_VALID_BYTES = expectedSize ? Math.floor(expectedSize * 0.5) : 50 * 1024

    try {
      for (let i = 0; i < urls.length; i++) {
        const isFallback = urls[i].indexOf('/titan/tool_download.php') >= 0
        const headers: string[] = ['Accept-Encoding: identity']
        if (isFallback && toolToken) {
          headers.push(`X-Titan-Token: ${toolToken}`)
        }
        const gid = await DownloadService.addUri(urls[i], {
          dir: raceDir,
          title: `${base}-r${i}.zip`,
          header: headers
        })
        if (gid === '__BROWSER_FALLBACK__') throw new Error('ERR_TOOL_BROWSER_FALLBACK')
        gids.push(gid)
      }

      const start = Date.now()
      let winnerIdx = -1

      while (Date.now() - start < RACE_WINDOW_MS) {
        for (let i = 0; i < gids.length; i++) {
          if (disqualified.has(i)) continue
          const st = await DownloadService.tellStatus(gids[i])
          if (!st) continue
          const done = parseInt(st.completedLength) || 0

          if (st.status === 'error') {
            disqualified.add(i)
            continue
          }

          if (st.status === 'complete') {
            if (done < MIN_VALID_BYTES) {
              console.warn(`[ToolService] 镜像 #${i} 返回内容过小 (${done}B < ${MIN_VALID_BYTES}B)，剔除`)
              disqualified.add(i)
              await DownloadService.removeTask(gids[i]).catch(() => {})
              continue
            }
            winnerIdx = i
            break
          }

          if (done >= RACE_LIMIT_BYTES) {
            winnerIdx = i
            break
          }
        }

        if (winnerIdx >= 0) break

        const alive = gids.map((_, idx) => idx).filter(idx => !disqualified.has(idx))
        if (alive.length === 0) throw new Error('ERR_ALL_MIRRORS_DOWN')
        if (alive.length === 1 && Date.now() - start > 1500) {
          winnerIdx = alive[0]
          break
        }
        await new Promise(r => setTimeout(r, RACE_POLL_MS))
      }

      if (winnerIdx < 0) {
        let best = -1
        for (let i = 0; i < gids.length; i++) {
          if (disqualified.has(i)) continue
          const st = await DownloadService.tellStatus(gids[i])
          const done = st ? (parseInt(st.completedLength) || 0) : 0
          if (done > best) {
            best = done
            winnerIdx = i
          }
        }
        if (best <= 0) throw new Error('ERR_ALL_MIRRORS_DOWN')
      }

      for (let i = 0; i < gids.length; i++) {
        if (i !== winnerIdx) await DownloadService.removeTask(gids[i]).catch(() => {})
      }

      await DownloadService.waitForCompletion(gids[winnerIdx], 1800000)
      const finalZip = path.join(raceDir, `${base}-r${winnerIdx}.zip`)

      if (!fs.existsSync(finalZip)) throw new Error('ERR_TOOL_FILE_MISSING')
      const stat = fs.statSync(finalZip)
      if (stat.size < MIN_VALID_BYTES) {
        console.error(`[ToolService] 下载实体损坏: 仅 ${stat.size} 字节，小于期望下限 ${MIN_VALID_BYTES} 字节`)
        throw new Error('ERR_TOOL_DOWNLOAD_CORRUPT')
      }

      return { zipPath: finalZip, winnerGid: gids[winnerIdx] }
    } catch (e) {
      for (const gid of gids) await DownloadService.removeTask(gid).catch(() => {})
      throw e
    }
  }

  private static async sha1OfFile(file: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const hash = createHash('sha1')
      const s = fs.createReadStream(file)
      s.on('data', d => hash.update(d))
      s.on('end', () => resolve(hash.digest('hex')))
      s.on('error', reject)
    })
  }

  static async install(toolId: string): Promise<{ success: boolean; error?: string }> {
    const def = mustGetTool(toolId)
    if (def.id === this.FMV_TOOL_ID) {
      return await this.installOrUpdateFmv(false)
    }
    if (this.probeInstalled(def.id)) return { success: true }

    // 并发防护：若当前工具已在下载安装流程中，直接复用其 Promise，杜绝重复下载！
    const existing = this.inFlightInstalls.get(def.id)
    if (existing) {
      console.log(`[ToolService] 工具 ${def.id} 正在下载安装中，复用当前任务`)
      return await existing
    }

    const task = (async () => {
      try {
        const { urls, version, sha1, size } = await this.fetchToolUrls(def.id)
        const parentDir = this.getToolDir(def.id)
        fs.mkdirSync(parentDir, { recursive: true })
        const raceDir = path.join(parentDir, `.race-${Date.now()}`)
        let winnerGid = ''

        try {
          const raceRes = await this.raceDownload(urls, raceDir, def.id, size)
          winnerGid = raceRes.winnerGid
          const zipPath = raceRes.zipPath

          if (sha1 && String(sha1).trim()) {
            const actual = await this.sha1OfFile(zipPath)
            if (actual.toLowerCase() !== String(sha1).trim().toLowerCase()) {
              console.error(`[ToolService] SHA1 校验熔断: 期望=${sha1} 实际=${actual}`)
              throw new Error('ERR_TOOL_SHA1')
            }
          }

          // 解压前释放可能运行中的旧进程占用，防止 Windows 文件写锁导致解压失败
          await this.killProcessAsync(def.killImage)
          if (def.id === 'asf') {
            await this.killProcessAsync('ArchiSteamFarm.exe')
          }

          // 强制覆盖解压，避免已有同名文件导致冲突报错
          await ArchiveService.extract(zipPath, parentDir, { overwrite: true })
        } finally {
          if (winnerGid) {
            await DownloadService.removeTask(winnerGid).catch(() => {})
            await new Promise(r => setTimeout(r, 200))
          }
          try {
            await this.rmWithRetry(raceDir, 5)
          } catch (e) {
            console.error('[ToolService] raceDir 清理失败:', raceDir, e)
          }
        }

        if (!this.probeInstalled(def.id)) throw new Error('ERR_TOOL_EXE_MISSING')
        if (this.AUTO_UPDATE_SMALL_TOOLS.has(def.id)) {
          if (sha1 && String(sha1).trim()) {
            Db.set(this.sha1Key(def.id), String(sha1).trim().toLowerCase())
          }
          if (version && String(version).trim()) {
            Db.set(this.versionKey(def.id), String(version).trim())
          }
        }
        console.log(`[ToolService] install OK: ${def.id}`)
        return { success: true }
      } catch (e: any) {
        console.error('[ToolService] install 失败:', def.id, e?.message || e)
        return { success: false, error: e?.message || 'ERR_TOOL_INSTALL' }
      }
    })()

    this.inFlightInstalls.set(def.id, task)
    try {
      return await task
    } finally {
      this.inFlightInstalls.delete(def.id)
    }
  }

  private static async killProcessAsync(image: string): Promise<void> {
    try {
      WinNative.killProcesses([image], true)
    } catch {}
  }

  private static async isProcessRunning(image: string): Promise<boolean> {
    try {
      return WinNative.isProcessRunning(image)
    } catch {
      return false
    }
  }

  /**
   * 清理历史会话遗留的过期 .race-* 临时目录
   */
  static cleanupStaleRaceDirs(maxAgeMs = 10 * 60 * 1000): void {
    const now = Date.now()
    const scanDir = (dir: string) => {
      try {
        if (!fs.existsSync(dir)) return
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (!entry.isDirectory() || !entry.name.startsWith('.race-')) continue
          const full = path.join(dir, entry.name)
          try {
            const st = fs.statSync(full)
            if (now - st.mtimeMs >= maxAgeMs) {
              fs.rmSync(full, { recursive: true, force: true })
            }
          } catch {}
        }
      } catch {}
    }

    const root = this.resolveToolsRoot()
    scanDir(root)
    for (const def of TOOLS) {
      const toolDir = path.join(root, def.toolDir)
      scanDir(toolDir)
      scanDir(path.join(toolDir, 'downloads'))
    }
    try { scanDir(path.join(app.getPath('userData'), 'patches')) } catch {}
  }


  private static async rmWithRetry(target: string, tries = 5): Promise<void> {
    let lastErr: any = null
    for (let i = 0; i < tries; i++) {
      try {
        fs.rmSync(target, { recursive: true, force: true })
        return
      } catch (e) {
        lastErr = e
        await new Promise(r => setTimeout(r, 300 * Math.pow(2, i)))
      }
    }
    throw lastErr
  }

  private static readonly FMV_TOOL_ID = 'fmv_guard'
  private static readonly FMV_VERSION_KEY = 'pref_tool_ver_fmv_guard'
  private static readonly FMV_SHA1_KEY = 'pref_tool_sha1_fmv_guard'
  private static readonly FMV_FILE_HASHES_KEY = 'pref_tool_file_hashes_fmv_guard'
  private static readonly FMV_REQUIRED_FILES = [
    'titan_guard.dll',
    'titan_guard_x86.dll',
    'titan_compat_helper.exe',
    'titan_compat_helper32.exe',
    'payload/TitanMonoGuard.dll',
    'config/rules/unity_compat.json',
    'config/rules/electron_compat.json',
    'config/assets/1647220_media_catalog.dat'
  ]

  static getFmvBaseDir(): string {
    return this.getToolDir(this.FMV_TOOL_ID)
  }

  static probeFmvIntegrity(): { ok: boolean; missing: string[]; baseDir: string } {
    const baseDir = this.getFmvBaseDir()
    const missing: string[] = []
    for (const rel of this.FMV_REQUIRED_FILES) {
      const full = path.join(baseDir, ...rel.split('/'))
      try {
        if (!fs.existsSync(full) || fs.statSync(full).size <= 0) {
          missing.push(rel)
        }
      } catch {
        missing.push(rel)
      }
    }
    return { ok: missing.length === 0, missing, baseDir }
  }

  private static async computeFmvFileHashes(): Promise<Record<string, string>> {
    const baseDir = this.getFmvBaseDir()
    const hashes: Record<string, string> = {}
    for (const rel of this.FMV_REQUIRED_FILES) {
      const full = path.join(baseDir, ...rel.split('/'))
      hashes[rel] = (await this.sha1OfFile(full)).toLowerCase()
    }
    return hashes
  }

  private static async verifyFmvFileHashes(allowUnrecorded = false): Promise<'ok' | 'unrecorded' | 'corrupt'> {
    const saved = Db.get<Record<string, string>>(this.FMV_FILE_HASHES_KEY)
    if (!saved || typeof saved !== 'object') {
      return allowUnrecorded ? 'ok' : 'unrecorded'
    }
    const baseDir = this.getFmvBaseDir()
    for (const rel of this.FMV_REQUIRED_FILES) {
      const expected = typeof saved[rel] === 'string' ? saved[rel].trim().toLowerCase() : ''
      if (!expected) {
        return allowUnrecorded ? 'ok' : 'unrecorded'
      }
      const full = path.join(baseDir, ...rel.split('/'))
      try {
        const actual = (await this.sha1OfFile(full)).toLowerCase()
        if (actual !== expected) return 'corrupt'
      } catch {
        return 'corrupt'
      }
    }
    return 'ok'
  }

  static getFmvStatus() {
    const integrity = this.probeFmvIntegrity()
    return {
      installed: integrity.ok,
      complete: integrity.ok,
      missing: integrity.missing,
      version: Db.get<string>(this.FMV_VERSION_KEY) || '',
      sha1: Db.get<string>(this.FMV_SHA1_KEY) || '',
      installing: this.inFlightInstalls.has(this.FMV_TOOL_ID),
      baseDir: integrity.baseDir
    }
  }

  /**
   * 纯只读元数据检查（不写盘、不触发下载，仅供启动后弹窗确认使用）
   */
  static async checkFmvUpdate(): Promise<{
    checked: boolean
    installed: boolean
    complete: boolean
    missing: string[]
    hasUpdate: boolean
    localVersion: string
    remoteVersion: string
    remoteSize: number
    reason: string
    error?: string
  }> {
    const st = this.getFmvStatus()
    if (this.inFlightInstalls.has(this.FMV_TOOL_ID) || this.inFlightUninstalls.has(this.FMV_TOOL_ID)) {
      return {
        checked: false,
        installed: st.installed,
        complete: st.complete,
        missing: st.missing,
        hasUpdate: false,
        localVersion: st.version,
        remoteVersion: '',
        remoteSize: 0,
        reason: 'busy'
      }
    }
    try {
      const remote = await this.fetchToolUrls(this.FMV_TOOL_ID)
      const remoteVer = String(remote.version || '').trim()
      const remoteSha1 = String(remote.sha1 || '').trim().toLowerCase()
      const localSha1 = st.sha1.trim().toLowerCase()

      let reason = ''
      if (!st.complete || (await this.verifyFmvFileHashes(true)) !== 'ok') {
        reason = 'missing_files'
      } else if (remoteSha1 && localSha1 !== remoteSha1) {
        reason = 'sha1_mismatch'
      } else if (remoteVer && st.version !== remoteVer) {
        reason = 'version_mismatch'
      }

      return {
        checked: true,
        installed: st.installed,
        complete: st.complete,
        missing: st.missing,
        hasUpdate: reason !== '',
        localVersion: st.version,
        remoteVersion: remoteVer,
        remoteSize: remote.size || 0,
        reason
      }
    } catch (e: any) {
      return {
        checked: false,
        installed: st.installed,
        complete: st.complete,
        missing: st.missing,
        hasUpdate: false,
        localVersion: st.version,
        remoteVersion: '',
        remoteSize: 0,
        reason: 'error',
        error: e?.message || 'ERR_FMV_CHECK'
      }
    }
  }

  /**
   * 校验本地完整度与 SHA1 对齐（本地优先、无网可降级复用，缺失/损坏/新版时拉取完整包覆盖安装）
   */
  static async installOrUpdateFmv(force = false): Promise<{ success: boolean; version?: string; error?: string }> {
    const existing = this.inFlightInstalls.get(this.FMV_TOOL_ID)
    if (existing) {
      return await existing
    }

    const task = (async () => {
      try {
        let remote: { urls: string[]; version?: string; sha1?: string; size?: number } | null = null
        if (!force) {
          const cur = this.getFmvStatus()
          const localSha1 = cur.sha1.trim().toLowerCase()
          const hashState = cur.complete ? await this.verifyFmvFileHashes(false) : 'corrupt'
          const localValidForOffline = cur.complete && !!localSha1 && hashState !== 'corrupt'

          if (localValidForOffline) {
            try {
              const checkedRemote = await this.fetchToolUrls(this.FMV_TOOL_ID, 3000)
              const remoteSha1 = String(checkedRemote.sha1 || '').trim().toLowerCase()
              const remoteVer = String(checkedRemote.version || '').trim()
              const remoteAligned = (!remoteSha1 || remoteSha1 === localSha1) && (!remoteVer || cur.version === remoteVer)
              if (hashState === 'ok' && remoteAligned) {
                return { success: true, version: remoteVer || cur.version || '1.0.0' }
              }
              // 云端 SHA1/版号变更或本地尚缺逐文件哈希基准：沿用本次探测结果直接全量覆盖刷新
              remote = checkedRemote
            } catch (checkErr: any) {
              // 无网/服务器超时：只要本地文件齐备、未损坏且存在历史 SHA1 记录，走本地优先放行重开
              if (cur.complete && !!localSha1) {
                console.warn('[ToolService] FMV 开关云端核验失败，走本地完整缓存优先放行:', checkErr?.message || checkErr)
                return { success: true, version: cur.version || '1.0.0' }
              }
            }
          }
        }

        if (!remote) {
          remote = await this.fetchToolUrls(this.FMV_TOOL_ID)
        }
        const parentDir = this.getFmvBaseDir()
        fs.mkdirSync(parentDir, { recursive: true })
        const raceDir = path.join(parentDir, `.race-${Date.now()}`)
        let winnerGid = ''

        try {
          const raceRes = await this.raceDownload(remote.urls, raceDir, this.FMV_TOOL_ID, remote.size)
          winnerGid = raceRes.winnerGid
          const zipPath = raceRes.zipPath

          if (remote.sha1 && String(remote.sha1).trim()) {
            const actual = await this.sha1OfFile(zipPath)
            if (actual.toLowerCase() !== String(remote.sha1).trim().toLowerCase()) {
              console.error(`[ToolService] FMV 引擎 SHA1 校验熔断: 期望=${remote.sha1} 实际=${actual}`)
              throw new Error('ERR_TOOL_SHA1')
            }
          }

          await this.killProcessAsync('titan_compat_helper.exe')
          await this.killProcessAsync('titan_compat_helper32.exe')
          try {
            await ArchiveService.extract(zipPath, parentDir, { overwrite: true })
          } catch (extractErr: any) {
            const msg = String(extractErr?.message || extractErr || '')
            if (/ebusy|eperm|eacces|being used by another process|cannot open output file|占用|拒绝访问/i.test(msg)) {
              throw new Error('ERR_FMV_FILE_LOCKED')
            }
            throw extractErr
          }
        } finally {
          if (winnerGid) {
            await DownloadService.removeTask(winnerGid).catch(() => {})
            await new Promise(r => setTimeout(r, 200))
          }
          try {
            await this.rmWithRetry(raceDir, 5)
          } catch (e) {
            console.error('[ToolService] FMV raceDir 清理失败:', raceDir, e)
          }
        }

        const integrity = this.probeFmvIntegrity()
        if (!integrity.ok) {
          throw new Error('ERR_FMV_FILES_MISSING:' + integrity.missing.join(','))
        }

        const finalVer = remote.version || Db.get<string>(this.FMV_VERSION_KEY) || '1.0.0'
        Db.set(this.FMV_VERSION_KEY, finalVer)
        if (remote.sha1 && String(remote.sha1).trim()) {
          Db.set(this.FMV_SHA1_KEY, String(remote.sha1).trim().toLowerCase())
        }
        try {
          Db.set(this.FMV_FILE_HASHES_KEY, await this.computeFmvFileHashes())
        } catch {}
        console.log(`[ToolService] FMV 兼容引擎就绪: v${finalVer}`)
        return { success: true, version: finalVer }
      } catch (e: any) {
        console.error('[ToolService] FMV 兼容引擎安装/更新失败:', e?.message || e)
        return { success: false, error: e?.message || 'ERR_TOOL_INSTALL' }
      }
    })()

    this.inFlightInstalls.set(this.FMV_TOOL_ID, task)
    try {
      return await task
    } finally {
      this.inFlightInstalls.delete(this.FMV_TOOL_ID)
    }
  }

  static async uninstall(toolId: string): Promise<{ success: boolean; error?: string }> {
    const def = mustGetTool(toolId)

    const existing = this.inFlightUninstalls.get(def.id)
    if (existing) {
      return await existing
    }

    const task = (async () => {
      try {
        const target = this.getToolDir(def.id)
        await this.killProcessAsync(def.killImage)
        // 关键级联清理: 卸载 ASF 时同时杀死后台 ArchiSteamFarm.exe，释放文件占用锁
        if (def.id === 'asf') {
          await this.killProcessAsync('ArchiSteamFarm.exe')
        } else if (def.id === this.FMV_TOOL_ID) {
          await this.killProcessAsync('titan_compat_helper32.exe')
          Db.set(this.FMV_VERSION_KEY, '')
          Db.set(this.FMV_SHA1_KEY, '')
          Db.set(this.FMV_FILE_HASHES_KEY, null)
        } else if (this.AUTO_UPDATE_SMALL_TOOLS.has(def.id)) {
          Db.set(this.sha1Key(def.id), '')
          Db.set(this.versionKey(def.id), '')
        }
        await this.rmWithRetry(target)
        console.log(`[ToolService] uninstall OK: ${def.id}`)
        return { success: true }
      } catch (e: any) {
        console.error('[ToolService] uninstall 失败:', def.id, e?.message || e)
        return { success: false, error: e?.message || 'ERR_TOOL_UNINSTALL' }
      }
    })()

    this.inFlightUninstalls.set(def.id, task)
    try {
      return await task
    } finally {
      this.inFlightUninstalls.delete(def.id)
    }
  }

  static async launch(toolId: string, payload?: { appid?: string }): Promise<{ success: boolean; updated?: boolean; version?: string; error?: string }> {
    const def = mustGetTool(toolId)
    try {
      // Wait only if the t+8s background updater is actively extracting this exact tool right now
      const inFlight = this.inFlightInstalls.get(def.id)
      if (inFlight) {
        await inFlight.catch(() => {})
      }
      const exePath = this.getExePath(def.id)
      if (!fs.existsSync(exePath)) return { success: false, error: 'ERR_TOOL_NOT_INSTALLED' }

      const args: string[] = []
      const appid = String(payload?.appid ?? '').trim()
      if (/^\d+$/.test(appid)) {
        args.push('--appid', appid)
      }

      const child = spawn(exePath, args, { detached: true, stdio: 'ignore', cwd: path.dirname(exePath) })
      child.on('error', err => {
        console.error('[ToolService] launch 子进程异常:', def.id, err?.message || err)
      })
      child.unref()
      return { success: true }
    } catch (e: any) {
      console.error('[ToolService] launch 失败:', def.id, e?.message || e)
      return { success: false, error: e?.message || 'ERR_TOOL_LAUNCH' }
    }
  }

  /**
   * Silent serial background updater for installed/enabled small tools (scheduled at t+8s after login).
   * Never downloads uninstalled tools, never kills running tools/games, and never blocks startup or launch.
   */
  static async syncInstalledSmallToolsInBackground(
    onChanged?: (data: { toolId: string; installed: boolean }) => void
  ): Promise<void> {
    if (this.isBackgroundSyncing) return
    this.isBackgroundSyncing = true
    try {
      // 1. fmv_guard (only if enabled by user and helper is not currently running)
      if (Db.get<boolean>('pref_enable_fmv_engine')) {
        const helperRunning =
          (await this.isProcessRunning('titan_compat_helper.exe')) ||
          (await this.isProcessRunning('titan_compat_helper32.exe'))
        if (helperRunning) {
          console.log('[ToolService] 后台静默更新跳过 fmv_guard: 检测到正在运行')
        } else {
          try {
            const beforeVer = Db.get<string>(this.FMV_VERSION_KEY) || ''
            const beforeSha1 = Db.get<string>(this.FMV_SHA1_KEY) || ''
            const res = await this.installOrUpdateFmv(false)
            if (res.success) {
              const afterVer = Db.get<string>(this.FMV_VERSION_KEY) || ''
              const afterSha1 = Db.get<string>(this.FMV_SHA1_KEY) || ''
              if (afterVer !== beforeVer || afterSha1 !== beforeSha1) {
                console.log(`[ToolService] 后台静默更新完成: fmv_guard -> v${afterVer}`)
                onChanged?.({ toolId: this.FMV_TOOL_ID, installed: this.probeFmvIntegrity().ok })
              }
            }
          } catch (e: any) {
            console.warn('[ToolService] 后台静默更新 fmv_guard 异常:', e?.message || e)
          }
        }
      }

      // 2. Installed standalone small tools (serial, skip if currently running)
      for (const toolId of ['titan_patcher', 'titan_shield']) {
        if (!this.probeInstalled(toolId)) continue
        const def = mustGetTool(toolId)
        if (await this.isProcessRunning(def.killImage)) {
          console.log(`[ToolService] 后台静默更新跳过 ${toolId}: 检测到正在运行`)
          continue
        }
        try {
          const res = await this.ensureLatestTool(toolId)
          if (res.success && res.updated) {
            console.log(`[ToolService] 后台静默更新完成: ${toolId} -> v${res.version || 'latest'}`)
            onChanged?.({ toolId, installed: this.probeInstalled(toolId) })
          }
        } catch (e: any) {
          console.warn(`[ToolService] 后台静默更新 ${toolId} 异常:`, e?.message || e)
        }
      }
    } finally {
      this.isBackgroundSyncing = false
    }
  }

  /**
   * Unified auto-update check for small tools (version + SHA1 verification + offline local fallback).
   */
  static async ensureLatestTool(toolId: string): Promise<{ success: boolean; exePath?: string; updated?: boolean; version?: string; error?: string }> {
    const def = mustGetTool(toolId)
    if (def.id === this.FMV_TOOL_ID) {
      const r = await this.installOrUpdateFmv(false)
      return { success: r.success, version: r.version, error: r.error }
    }

    const exePath = this.getExePath(def.id)
    const localSha1Key = this.sha1Key(def.id)
    const localVerKey = this.versionKey(def.id)
    const installed = this.probeInstalled(def.id)

    try {
      let remoteMeta: { urls: string[]; version?: string; sha1?: string; size?: number } | null = null
      let fetchError = ''
      try {
        remoteMeta = await this.fetchToolUrls(def.id, 4000)
      } catch (err: any) {
        fetchError = err?.message || 'ERR_FETCH_META'
        console.warn(`[ToolService] 查询 ${def.id} 最新元数据失败:`, fetchError)
      }

      const recordedSha1 = (Db.get<string>(localSha1Key) || '').trim().toLowerCase()
      const recordedVer = (Db.get<string>(localVerKey) || '').trim()
      const remoteSha1 = (remoteMeta?.sha1 || '').trim().toLowerCase()
      const remoteVer = (remoteMeta?.version || '').trim()

      const sha1Changed = !!remoteSha1 && recordedSha1 !== remoteSha1
      const verChanged = !!remoteVer && recordedVer !== remoteVer
      const needInstallOrUpdate = !installed || sha1Changed || verChanged

      if (!needInstallOrUpdate) {
        return { success: true, exePath, updated: false, version: recordedVer || remoteVer || undefined }
      }

      if (!remoteMeta || remoteMeta.urls.length === 0) {
        if (installed && fs.existsSync(exePath)) {
          return { success: true, exePath, updated: false, version: recordedVer || undefined }
        }
        return { success: false, error: fetchError ? `拉取工具失败: ${fetchError}` : '未能就绪工具可执行文件' }
      }

      const existing = this.inFlightInstalls.get(def.id)
      if (existing) {
        const res = await existing
        if (res.success && fs.existsSync(exePath)) {
          return { success: true, exePath, updated: true, version: Db.get<string>(localVerKey) || remoteVer || undefined }
        }
        if (installed && fs.existsSync(exePath)) {
          return { success: true, exePath, updated: false, version: recordedVer || undefined }
        }
        return { success: false, error: res.error || 'ERR_TOOL_UPDATE' }
      }

      const task = (async () => {
        try {
          console.log(`[ToolService] ${def.id} 检测到新版本或缺失 (${recordedVer || 'none'} -> ${remoteVer || 'latest'}), 正在拉取...`)
          const parentDir = this.getToolDir(def.id)
          fs.mkdirSync(parentDir, { recursive: true })
          const raceDir = path.join(parentDir, `.race-${Date.now()}`)
          let winnerGid = ''

          try {
            const raceRes = await this.raceDownload(remoteMeta!.urls, raceDir, def.id, remoteMeta!.size)
            winnerGid = raceRes.winnerGid
            const zipPath = raceRes.zipPath

            if (remoteSha1) {
              const actual = (await this.sha1OfFile(zipPath)).toLowerCase()
              if (actual !== remoteSha1) {
                console.error(`[ToolService] ${def.id} SHA1 校验熔断: 期望=${remoteSha1} 实际=${actual}`)
                throw new Error('ERR_TOOL_SHA1')
              }
            }

            await this.killProcessAsync(def.killImage)
            await ArchiveService.extract(zipPath, parentDir, { overwrite: true })

            if (remoteSha1) Db.set(localSha1Key, remoteSha1)
            if (remoteVer) Db.set(localVerKey, remoteVer)
          } finally {
            if (winnerGid) {
              await DownloadService.removeTask(winnerGid).catch(() => {})
              await new Promise(r => setTimeout(r, 200))
            }
            try {
              await this.rmWithRetry(raceDir, 5)
            } catch {}
          }

          if (!this.probeInstalled(def.id)) throw new Error('ERR_TOOL_EXE_MISSING')
          return { success: true }
        } catch (e: any) {
          console.error(`[ToolService] ${def.id} 自动更新失败:`, e?.message || e)
          return { success: false, error: e?.message || 'ERR_TOOL_UPDATE' }
        }
      })()

      this.inFlightInstalls.set(def.id, task)
      let res: { success: boolean; error?: string }
      try {
        res = await task
      } finally {
        this.inFlightInstalls.delete(def.id)
      }

      if (res.success && fs.existsSync(exePath)) {
        return { success: true, exePath, updated: true, version: remoteVer || undefined }
      }
      if (installed && fs.existsSync(exePath)) {
        return { success: true, exePath, updated: false, version: recordedVer || undefined }
      }
      return { success: false, error: res.error || 'ERR_TOOL_UPDATE' }
    } catch (e: any) {
      if (installed && fs.existsSync(exePath)) {
        return { success: true, exePath, updated: false }
      }
      return { success: false, error: e?.message || 'ERR_ENSURE_TOOL' }
    }
  }

  /**
   * 确保 TitanPatcher 为最新版本 (复用统一小工具自动更新通道)
   */
  static async ensureLatestPatcher(): Promise<{ success: boolean; exePath?: string; error?: string }> {
    const toolId = 'titan_patcher'
    const inFlight = this.inFlightInstalls.get(toolId)
    if (inFlight) {
      await inFlight.catch(() => {})
    }
    const exePath = this.getExePath(toolId)
    if (this.probeInstalled(toolId)) {
      return { success: true, exePath }
    }
    return await this.ensureLatestTool(toolId)
  }

  /**
   * 显式打开 TitanPatcher
   */
  /**
   * 显式打开 TitanPatcher
   * 采用三大反杀软误报防卫架构:
   * 1. 安全离线任务桥 (pending_task.json): 彻底废除命令行长参数传递，避开 360 命令行敏感特征扫描;
   * 2. Windows Shell 委托脱钩: 通过 cmd.exe /c start 启动，脱离当前 Node.js 进程树，等同用户双击;
   * 3. 规范目录优先: 优先在工具本地缓存目录落地，杜绝 AppData 高危报警。
   */
  static async openPatcher(zipPath?: string, autoMode = false): Promise<{ success: boolean; error?: string }> {
    const res = await this.ensureLatestPatcher()
    if (!res.success || !res.exePath) {
      return { success: false, error: res.error || '未能准备好官方补丁助手' }
    }

    const exeDir = path.dirname(res.exePath)

    // 1. 通过【安全离线任务桥】投递任务 (如果提供了 zipPath)
    if (zipPath) {
      const taskPayload = JSON.stringify({ zipPath, autoMode })
      const targets = [
        path.join(exeDir, 'pending_task.json'),
        path.join(app.getPath('userData'), 'pending_task.json')
      ]
      for (const t of targets) {
        try {
          fs.writeFileSync(t, taskPayload, 'utf-8')
        } catch (e: any) {
          console.warn('[ToolService] 写入 pending_task.json 异常:', t, e?.message)
        }
      }
    }

    // 2. 进程树解耦启动 (优先通过 Windows Shell start 命令脱离 Node.js 父进程)
    try {
      const alreadyRunning = await this.isProcessRunning('TitanPatcher.exe')
      if (process.platform === 'win32') {
        const child = spawn('cmd.exe', ['/c', 'start', '""', res.exePath], {
          cwd: exeDir,
          detached: true,
          stdio: 'ignore'
        })
        child.unref()
      } else {
        const child = spawn(res.exePath, [], {
          cwd: exeDir,
          detached: true,
          stdio: 'ignore'
        })
        child.unref()
      }
      // 3. 【绅士让位 UX 闭环】：仅在首次拉起助手时最小化主窗并挂看门狗（若已运行则直接交由单实例唤醒，避免叠加定时器）
      if (alreadyRunning) {
        return { success: true }
      }
      try {
        const mainWin = BrowserWindow.getAllWindows().find(w => !w.isDestroyed())
        if (mainWin) {
          setTimeout(() => {
            if (!mainWin.isDestroyed()) {
              mainWin.minimize()
            }
          }, 200)

          // 启动安全看门狗：等待 TitanPatcher.exe 启动并监听其退出（最长监听 15 分钟）
          let waitedMs = 0
          let hasObservedRunning = false
          const checkTimer = setInterval(async () => {
            waitedMs += 1000
            if (waitedMs > 900000 || mainWin.isDestroyed()) {
              clearInterval(checkTimer)
              if (!mainWin.isDestroyed() && mainWin.isMinimized()) {
                mainWin.restore()
                mainWin.focus()
              }
              return
            }
            try {
              const running = await this.isProcessRunning('TitanPatcher.exe')
              if (running) {
                hasObservedRunning = true
              } else if (hasObservedRunning || waitedMs >= 8000) {
                // 仅在“确认已运行后退出”或“等待 8 秒未起（防启动失败死锁）”时弹回主窗
                clearInterval(checkTimer)
                if (!mainWin.isDestroyed()) {
                  mainWin.webContents.send('tools:changed', {
                    toolId: 'titan_patcher',
                    installed: this.probeInstalled('titan_patcher'),
                    closed: true
                  })
                  mainWin.restore()
                  mainWin.focus()
                }
              }
            } catch {
              clearInterval(checkTimer)
            }
          }, 1000)
        }
      } catch (err: any) {
        console.warn('[ToolService] 绅士让位自动调度跳过:', err?.message)
      }

      return { success: true }
    } catch (e: any) {
      return { success: false, error: e?.message }
    }
  }

  /**
   * Scan Steam libraries for `<game>/.titan_backup/<appid>/backup_manifest.json`
   * and return AppIDs that currently have a trainer installed (zero external process spawning).
   */
  static async scanInstalledTrainerAppIds(): Promise<string[]> {
    const found = new Set<string>()
    try {
      const det = await SteamDetector.detect().catch(() => null)
      const steamRoot = det?.path
      if (!steamRoot) return []

      const libs = new Set<string>([path.normalize(steamRoot)])
      const vdfPath = path.join(steamRoot, 'steamapps', 'libraryfolders.vdf')
      if (fs.existsSync(vdfPath)) {
        try {
          const vdf = fs.readFileSync(vdfPath, 'utf-8')
          const re = /"path"\s*"([^"]+)"/gi
          let m: RegExpExecArray | null
          while ((m = re.exec(vdf)) !== null) {
            const p = m[1].replace(/\\\\/g, '\\').trim()
            if (p) libs.add(path.normalize(p))
          }
        } catch {}
      }

      for (const lib of libs) {
        const commonDir = path.join(lib, 'steamapps', 'common')
        if (!fs.existsSync(commonDir)) continue
        let gameDirs: fs.Dirent[] = []
        try {
          gameDirs = fs.readdirSync(commonDir, { withFileTypes: true })
        } catch {
          continue
        }
        for (const gd of gameDirs) {
          if (!gd.isDirectory()) continue
          const backupRoot = path.join(commonDir, gd.name, '.titan_backup')
          if (!fs.existsSync(backupRoot)) continue
          let appDirs: fs.Dirent[] = []
          try {
            appDirs = fs.readdirSync(backupRoot, { withFileTypes: true })
          } catch {
            continue
          }
          for (const ad of appDirs) {
            if (!ad.isDirectory() || !/^\d+$/.test(ad.name)) continue
            const manifestPath = path.join(backupRoot, ad.name, 'backup_manifest.json')
            if (!fs.existsSync(manifestPath)) continue
            try {
              const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as { type?: string; patch_name?: string }
              const itemType = String(raw?.type || '').toLowerCase()
              const patchName = String(raw?.patch_name || '')
              if (itemType === 'trainer' || /修改器|trainer|unlocker/i.test(patchName)) {
                found.add(ad.name)
              }
            } catch {}
          }
        }
      }
    } catch (e: any) {
      console.warn('[ToolService] 扫描已安装修改器清单异常:', e?.message || e)
    }
    return Array.from(found)
  }

  /**
   * 为指定游戏下载补丁或独家修改器并拉起自动化安装
   */
  static async installPatchForApp(appId: number, kind: 'patch' | 'trainer' = 'patch'): Promise<{ success: boolean; error?: string }> {
    const isTrainer = kind === 'trainer'
    const label = isTrainer ? '修改器' : '补丁'
    const ensureRes = await this.ensureLatestPatcher()
    if (!ensureRes.success || !ensureRes.exePath) {
      return { success: false, error: ensureRes.error || '未能准备好官方补丁与修改器助手' }
    }

    const sUrl = Db.get<any>('app_seed_config')?.serverUrl || ''
    const token = Db.getEncrypted<any>('auth_ticket')?.token
    if (!sUrl || !token) {
      return { success: false, error: '请先登录 TitanCore 账号' }
    }

    // 1. 请求补丁/修改器网关
    let patchData: { appid: number; filename: string; urls: string[]; name: string } | null = null
    try {
      const res = await titanFetch(`${sUrl}/titan/patch_gateway.php`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Titan-Token': token },
        body: JSON.stringify({ action: isTrainer ? 'get_trainer' : 'get_patch', appid: appId })
      })
      const json = await res.json() as any
      if (json.code !== 200 || !json.data) {
        return { success: false, error: json.msg || `获取${label}下载地址失败` }
      }
      patchData = json.data
    } catch (e: any) {
      return { success: false, error: `请求${label}服务遇到网络错误: ` + (e?.message || e) }
    }

    if (!patchData || !Array.isArray(patchData.urls) || patchData.urls.length === 0) {
      return { success: false, error: `未找到可用的${label}下载源` }
    }

    // 2. 竞速下载包 (优先存放在工具专属 downloads 缓存区，避免落盘在极度敏感的 AppData 根下触发杀软报警)
    const toolPatcherDir = this.getToolDir('titan_patcher')
    let patchSaveDir = path.join(toolPatcherDir, 'downloads')
    try {
      fs.mkdirSync(patchSaveDir, { recursive: true })
    } catch {
      patchSaveDir = path.join(app.getPath('userData'), 'patches')
      fs.mkdirSync(patchSaveDir, { recursive: true })
    }
    const raceDir = path.join(patchSaveDir, `.race-${kind}-${appId}-${Date.now()}`)
    let targetZip = ''
    let winnerGid = ''

    try {
      const raceRes = await this.raceDownload(patchData.urls, raceDir, `${kind}-${appId}`, undefined)
      winnerGid = raceRes.winnerGid
      targetZip = path.join(patchSaveDir, patchData.filename || `${appId}-${kind}.zip`)
      if (fs.existsSync(targetZip)) {
        try { fs.unlinkSync(targetZip) } catch {}
      }
      fs.copyFileSync(raceRes.zipPath, targetZip)
    } finally {
      if (winnerGid) {
        await DownloadService.removeTask(winnerGid).catch(() => {})
        await new Promise(r => setTimeout(r, 200))
      }
      try {
        await this.rmWithRetry(raceDir, 5)
      } catch {}
    }

    if (!fs.existsSync(targetZip)) {
      Logger.error('ToolService', `${label}包下载落盘失败，目标文件不存在`, { appId, kind, targetZip })
      return { success: false, error: `${label}包下载落盘失败` }
    }

    // 3. 显式打开 TitanPatcher 执行自动化部署
    return await this.openPatcher(targetZip, true)
  }

}

export function registerToolService(onChanged?: (data: { toolId: string; installed: boolean }) => void) {
  ipcMain.removeHandler('tools:status')
  ipcMain.handle('tools:status', async (_e, toolId: string) => {
    try {
      return await ToolService.status(toolId)
    } catch (e: any) {
      return { installed: false, error: e?.message || 'ERR_TOOL_STATUS' }
    }
  })

  ipcMain.removeHandler('tools:install')
  ipcMain.handle('tools:install', async (_e, toolId: string) => {
    try {
      const res = await ToolService.install(toolId)
      onChanged?.({ toolId, installed: res.success && ToolService.probeInstalled(toolId) })
      return res
    } catch (e: any) {
      return { success: false, error: e?.message || 'ERR_TOOL_INSTALL' }
    }
  })

  ipcMain.removeHandler('tools:uninstall')
  ipcMain.handle('tools:uninstall', async (_e, toolId: string) => {
    try {
      const res = await ToolService.uninstall(toolId)
      onChanged?.({ toolId, installed: res.success ? false : ToolService.probeInstalled(toolId) })
      return res
    } catch (e: any) {
      return { success: false, error: e?.message || 'ERR_TOOL_UNINSTALL' }
    }
  })

  ipcMain.removeHandler('titan:open-patcher')
  ipcMain.handle('titan:open-patcher', async () => {
    try {
      return await ToolService.openPatcher()
    } catch (e: any) {
      return { success: false, error: e?.message || '打开补丁助手失败' }
    }
  })

  ipcMain.removeHandler('titan:install-patch')
  ipcMain.handle('titan:install-patch', async (_e, payload: { appid: number; kind?: 'patch' | 'trainer' }) => {
    try {
      const aid = Number(payload?.appid)
      if (!aid) return { success: false, error: '无效的游戏 AppID' }
      const kind = payload?.kind === 'trainer' ? 'trainer' : 'patch'
      return await ToolService.installPatchForApp(aid, kind)
    } catch (e: any) {
      Logger.error('ToolService', '部署补丁/修改器异常:', { appid: payload?.appid, kind: payload?.kind, error: e?.message || e })
      return { success: false, error: e?.message || '部署失败' }
    }
  })
  ipcMain.removeHandler('tools:launch')
  ipcMain.handle('tools:launch', async (_e, toolId: string, payload?: { appid?: string }) => {
    try {
      return await ToolService.launch(toolId, payload)
    } catch (e: any) {
      return { success: false, error: e?.message || 'ERR_TOOL_LAUNCH' }
    }
  })

  ipcMain.removeHandler('tools:installed-trainers')
  ipcMain.handle('tools:installed-trainers', async () => {
    return await ToolService.scanInstalledTrainerAppIds()
  })

  ipcMain.removeHandler('tools:fmv-status')
  ipcMain.handle('tools:fmv-status', async () => {
    try {
      return ToolService.getFmvStatus()
    } catch (e: any) {
      return { installed: false, complete: false, missing: [], version: '', sha1: '', installing: false, baseDir: '', error: e?.message }
    }
  })

  ipcMain.removeHandler('tools:fmv-check-update')
  ipcMain.handle('tools:fmv-check-update', async () => {
    return await ToolService.checkFmvUpdate()
  })

  ipcMain.removeHandler('tools:fmv-install')
  ipcMain.handle('tools:fmv-install', async (_e, force = false) => {
    try {
      const res = await ToolService.installOrUpdateFmv(!!force)
      onChanged?.({ toolId: 'fmv_guard', installed: res.success && ToolService.probeFmvIntegrity().ok })
      return res
    } catch (e: any) {
      return { success: false, error: e?.message || 'ERR_TOOL_INSTALL' }
    }
  })
}
