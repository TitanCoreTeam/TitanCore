// 文件路径: src/services/CloudSaveService.ts
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import crypto from 'node:crypto'
import os from 'node:os'
import { execSync, execFile } from 'node:child_process'
import { app, dialog, BrowserWindow, ipcMain, shell } from 'electron'
import axios from 'axios'
import { SteamDetector } from './SteamDetector'
import { ModeSwitchService } from './ModeSwitchService'
import { CoverPackService } from './CoverPackService'
import { Db } from '../db'
import { titanFetch } from '../TitanNet'
import { ArchiveService } from '../utils/ArchiveService'
import { Logger } from '../utils/logger'
import { WinNative } from '../utils/winNative'

const CHUNK_SIZE = 10 * 1024 * 1024 // 10MB

function getServerUrl(): string {
  return Db.get<any>('app_seed_config')?.serverUrl || ''
}

function getAuthToken(): string | null {
  return Db.getEncrypted<any>('auth_ticket')?.token || null
}

export interface SteamAccountDetail {
  steamId64: string      // 17-18位 SteamID64，供 OST Lua 账号闸精准匹配
  accountId: string      // 32位 AccountID，展示与本地重定向路径定位
  personaName: string    // 玩家个人昵称（优先展示）
  accountName: string    // 登录用户名（次级展示）
  mostRecent: boolean    // 是否当前活跃/最近登录
  timestamp: number      // 活跃时间戳
}

export type DeleteSaveScope = 'cloud' | 'local' | 'both'
export type SaveSourceId =
  | 'cr'
  | 'gse'
  | 'goldberg'
  | 'rune'
  | 'codex'
  | 'codex_appdata'
  | 'onlinefix'
  | 'empress'
  | 'empress_public'
  | 'sse'
  | 'tenoke'
  | 'flt'

interface PatchSourceSpec {
  id: Exclude<SaveSourceId, 'cr'>
  label: string
  baseDir: string
  nestedAccountDir?: boolean
}

const VALID_SAVE_SOURCES = new Set<SaveSourceId>([
  'cr',
  'gse',
  'goldberg',
  'rune',
  'codex',
  'codex_appdata',
  'onlinefix',
  'empress',
  'empress_public',
  'sse',
  'tenoke',
  'flt'
])

const TC_ENVELOPE_META_NAME = '.tc_save_meta.json'
const STEAMID64_BASE = 76561197960265728n
const CR_META_EXACT_NAMES = new Set([
  'cn.dat',
  'meta.json',
  TC_ENVELOPE_META_NAME,
  'file_tokens.dat',
  'root_tokens.dat',
  'root_token.dat'
])

const PATCH_META_EXACT_NAMES = new Set([
  'playtime.txt',
  'achievements.ini',
  'achievements.json',
  'leaderboards.ini',
  'stats.ini',
  'steam_appid.txt',
  'dlc.txt',
  'account_name.txt',
  'language.txt',
  'listen_port.txt',
  'user_steam_id.txt',
  'disable_overlay.txt',
  'configs.app.ini',
  'configs.user.ini',
  'configs.main.ini',
  'configs.overlay.ini',
  'coldclientloader.ini',
  'meta.json',
  TC_ENVELOPE_META_NAME
])

const PATCH_IGNORED_DIR_NAMES = new Set([
  'steam_settings',
  'stats',
  'inventory'
])

const FALLBACK_PATCH_STEAM_ID = '999999'

export class CloudSaveService {

  // ================= 通用重试与账号/路径兜底解析 =================
  private static async withRetry<T>(fn: () => T | Promise<T>, attempts = 3, delayMs = 120): Promise<T> {
    let lastErr: any
    for (let i = 0; i < attempts; i++) {
      try {
        return await fn()
      } catch (e) {
        lastErr = e
        if (i < attempts - 1) {
          await new Promise(r => setTimeout(r, delayMs))
        }
      }
    }
    throw lastErr
  }

  private static withRetrySync<T>(fn: () => T, attempts = 3): T {
    let lastErr: any
    for (let i = 0; i < attempts; i++) {
      try {
        return fn()
      } catch (e) {
        lastErr = e
      }
    }
    throw lastErr
  }

  // 统一归一化为 CR 与 Steam userdata 通用的 32 位 AccountID（兼容误传 17-18 位 SteamID64）
  private static normalizeAccountId(rawId: unknown): string | null {
    const str = String(rawId ?? '').trim()
    if (!/^\d+$/.test(str)) return null
    try {
      if (str.length >= 17) {
        const low = (BigInt(str) & 0xFFFFFFFFn).toString()
        return low !== '0' ? low : null
      }
      return str !== '0' ? str : null
    } catch {
      return null
    }
  }

  private static toSteamId64(accountId: string): string | null {
    const str = String(accountId ?? '').trim()
    if (!/^\d+$/.test(str) || str === '0') return null
    try {
      if (str.length >= 17) return str
      return (STEAMID64_BASE + BigInt(str)).toString()
    } catch {
      return null
    }
  }

  // 查找兼容：同时匹配 32 位 AccountID 与对应 64 位 SteamID 目录（防用户手工建错目录层）
  private static getAccountFolderAliases(accountId: string): string[] {
    const out: string[] = []
    const push = (v: string | null) => {
      if (v && /^\d+$/.test(v) && !out.includes(v)) out.push(v)
    }
    const raw = String(accountId ?? '').trim()
    const norm = this.normalizeAccountId(raw)
    push(norm)
    push(raw)
    if (norm) push(this.toSteamId64(norm))
    return out
  }

  private static isValidSteamRoot(dir: string | null | undefined): dir is string {
    if (!dir) return false
    try {
      return fs.existsSync(path.join(dir, 'steam.exe'))
    } catch {
      return false
    }
  }

  private static async resolveSteamPath(): Promise<string | null> {
    for (let i = 0; i < 2; i++) {
      try {
        const det = await SteamDetector.detect()
        if (det?.path && this.isValidSteamRoot(det.path)) return det.path
      } catch {}
      if (i === 0) await new Promise(r => setTimeout(r, 150))
    }

    // 兜底读取 Windows Steam 注册表路径
    try {
      const regSteamPath = WinNative.regReadString('HKCU', 'Software\\Valve\\Steam', 'SteamPath')
      if (regSteamPath) {
        const norm = path.win32.normalize(regSteamPath.trim().replace(/^"|"$/g, ''))
        if (this.isValidSteamRoot(norm)) return norm
      }
      const regSteamExe = WinNative.regReadString('HKCU', 'Software\\Valve\\Steam', 'SteamExe')
      if (regSteamExe) {
        const dir = path.win32.dirname(path.win32.normalize(regSteamExe.trim().replace(/^"|"$/g, '')))
        if (this.isValidSteamRoot(dir)) return dir
      }
      const regCmd = WinNative.regReadString('HKCR', 'steam\\shell\\open\\command', '')
      if (regCmd) {
        const m = regCmd.match(/"([a-zA-Z]:\\[^"]+\.exe)"/i) || regCmd.match(/([a-zA-Z]:\\[^\r\n]+?\.exe)/i)
        if (m) {
          const dir = path.win32.dirname(m[1])
          if (this.isValidSteamRoot(dir)) return dir
        }
      }
    } catch {}

    return null
  }

  private static normalizeRootPath(raw: string): string {
    const cleaned = raw.trim().replace(/^"|"$/g, '')
    if (!cleaned) return ''
    const norm = path.win32.normalize(cleaned)
    return norm.length > 3 ? norm.replace(/[\\/]+$/, '') : norm
  }

  // 收集有效 CR 存储根目录（优先 TC ostDir，兼容已设置的 CR_STATE_DIR，开发模式下额外兼容正式版 D:\TitanCore\ost，仅无数据时兜底 Steam 根）
  private static getCrRootCandidates(steamPath?: string | null): string[] {
    const rawList: Array<string | null | undefined> = [
      ModeSwitchService.ostDir,
      process.env.CR_STATE_DIR,
      WinNative.regReadString('HKCU', 'Environment', 'CR_STATE_DIR'),
      !app.isPackaged ? 'D:\\TitanCore\\ost' : null
    ]
    const seen = new Set<string>()
    const result: string[] = []
    for (const raw of rawList) {
      if (!raw || !raw.trim()) continue
      const norm = this.normalizeRootPath(raw)
      if (!norm) continue
      const key = norm.toLowerCase()
      if (!seen.has(key)) {
        seen.add(key)
        result.push(norm)
      }
    }
    if (steamPath && result.every(r => !fs.existsSync(path.join(r, 'cloud_redirect', 'storage')))) {
      const normSteam = this.normalizeRootPath(steamPath)
      if (normSteam && !seen.has(normSteam.toLowerCase())) {
        result.push(normSteam)
      }
    }
    return result
  }

  // ================= 路径统一入口 =================
  private static getSaveRoot(steamPath: string | null | undefined, accountId: string, appId: string): string {
    const accStr = String(accountId ?? '').trim()
    const appStr = String(appId ?? '').trim()
    if (!/^\d+$/.test(accStr) || !/^\d+$/.test(appStr)) {
      throw new Error(`ERR_INVALID_ACCOUNT_OR_APP_ID: invalid accountId (${accountId}) or appId (${appId})`)
    }
    const crRoot = this.getCrRoot(steamPath)
    if (!crRoot) throw new Error('ERR_STEAM_PATH')
    return path.join(crRoot, 'cloud_redirect', 'storage', accStr, appStr)
  }

  // 在所有候选 CR 根目录与账号别名中定位真实存档目录
  private static resolveExistingSaveDir(steamPath: string | null | undefined, accountId: string, appId: string): string | null {
    const appStr = String(appId ?? '').trim()
    if (!/^\d+$/.test(appStr)) return null
    const aliases = this.getAccountFolderAliases(accountId)
    if (aliases.length === 0) return null

    let firstExistingDir: string | null = null
    for (const root of this.getCrRootCandidates(steamPath)) {
      for (const acc of aliases) {
        const candidate = path.join(root, 'cloud_redirect', 'storage', acc, appStr)
        if (!fs.existsSync(candidate)) continue
        if (!firstExistingDir) firstExistingDir = candidate
        if (this.checkHasActualSave(candidate)) return candidate
      }
    }
    return firstExistingDir
  }

  // TC-P13: CR 存储主根解析 -- env(CR_STATE_DIR) → 注册表 CR_STATE_DIR/OstDir → ostDir → Steam 根
  private static getCrRoot(steamPath?: string | null): string {
    const envDir = process.env.CR_STATE_DIR ? this.normalizeRootPath(process.env.CR_STATE_DIR) : ''
    if (envDir) return envDir

    const regCrRaw = WinNative.regReadString('HKCU', 'Environment', 'CR_STATE_DIR')
    const regCrDir = regCrRaw ? this.normalizeRootPath(regCrRaw) : ''
    if (regCrDir) {
      process.env.CR_STATE_DIR = regCrDir
      return regCrDir
    }

    const regOstRaw = WinNative.regReadString('HKCU', 'Software\\TitanCore', 'OstDir')
    const regOstDir = regOstRaw ? this.normalizeRootPath(regOstRaw) : ''
    if (regOstDir) return regOstDir

    if (fs.existsSync(ModeSwitchService.ostDir)) return this.normalizeRootPath(ModeSwitchService.ostDir)
    return steamPath ? this.normalizeRootPath(steamPath) : ''
  }

  // TC-P13: 目录文件计数(迁移校验用)
  private static countFiles(dir: string): number {
    if (!fs.existsSync(dir)) return 0
    let n = 0
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      if (item.isDirectory()) n += this.countFiles(path.join(dir, item.name))
      else n++
    }
    return n
  }

  // 严密校验：验证源端所有文件是否已 100% 完好无损镜像拷贝至目标端（防合并场景下误报）
  private static verifySourceCopied(srcDir: string, dstDir: string): boolean {
    if (!fs.existsSync(srcDir)) return true
    for (const item of fs.readdirSync(srcDir, { withFileTypes: true })) {
      const srcSub = path.join(srcDir, item.name)
      const dstSub = path.join(dstDir, item.name)
      if (item.isDirectory()) {
        if (!fs.existsSync(dstSub)) return false
        if (!this.verifySourceCopied(srcSub, dstSub)) return false
      } else {
        if (!fs.existsSync(dstSub)) return false
        try {
          if (fs.statSync(srcSub).size !== fs.statSync(dstSub).size) return false
        } catch {
          return false
        }
      }
    }
    return true
  }

  // TC-P13: 广播环境变量变更(Explorer 新启动进程免重启生效; 主通路是 TC 自己注入 process.env)
  private static broadcastEnvChange(): void {
    try { WinNative.broadcastSettingChange() } catch { }
  }

  // TC-P13: 写用户级 CR_STATE_DIR(注册表, 写一次永久生效) + 注入本进程 + 广播
  static writeCrStateDirEnv(value: string): boolean {
    process.env.CR_STATE_DIR = value
    try {
      const ok = WinNative.regWriteString('HKCU', 'Environment', 'CR_STATE_DIR', value)
      if (!ok) {
        console.error('[CloudSaveService] 用户级环境变量 CR_STATE_DIR 写入注册表失败，已保留当前进程内存值')
        return false
      }

      // 额外对齐登记 TitanCore 软件注册表（0 风险：InstallPath 与 Path 永久保持安装根目录，同时记录 OstDir 供 C++ 探针秒级识别）
      try {
        const tcRoot = path.dirname(value)
        WinNative.regWriteString('HKCU', 'Software\\TitanCore', 'InstallPath', tcRoot)
        WinNative.regWriteString('HKCU', 'Software\\TitanCore', 'Path', tcRoot)
        WinNative.regWriteString('HKCU', 'Software\\TitanCore', 'OstDir', value)
      } catch {}

      this.broadcastEnvChange()
      console.info('[CloudSaveService] 用户级环境变量 CR_STATE_DIR 及 TitanCore 注册表项写入成功:', value)
      return true
    } catch (e: any) {
      console.error('[CloudSaveService] 用户级环境变量 CR_STATE_DIR 写入注册表失败，已保留当前进程内存值:', e?.message)
      return false
    }
  }

  // TC-P13: 启动静默自检(无弹窗) -- 已存在且值不符→重写; 不存在且无旧数据→写入; 有旧数据→兜底内存并自动安全平滑迁移
  static async ensureCrEnvAtStartup(): Promise<void> {
    try {
      // 开发模式 (!app.isPackaged) 保护：若本机已安装正式版 D:\TitanCore\ost，直接复用正式目录，严禁用源码目录覆写注册表或生成空目录导致扫不到本地存档
      if (!app.isPackaged) {
        const appRootLower = app.getAppPath().toLowerCase()
        const regCr = WinNative.regReadString('HKCU', 'Environment', 'CR_STATE_DIR') || ''
        const installedOst = 'D:\\TitanCore\\ost'
        const devTarget =
          regCr && !regCr.toLowerCase().startsWith(appRootLower) && fs.existsSync(regCr)
            ? regCr
            : fs.existsSync(installedOst)
            ? installedOst
            : ModeSwitchService.ostDir
        process.env.CR_STATE_DIR = devTarget
        return
      }

      const want = ModeSwitchService.ostDir
      const cur = process.env.CR_STATE_DIR
      const det = await SteamDetector.detect()
      const legacyDir = det.path ? fs.existsSync(path.join(det.path, 'cloud_redirect')) : false
      const legacyLog = det.path ? fs.existsSync(path.join(det.path, 'cloud_redirect.log')) : false
      const legacy = legacyDir || legacyLog

      // 无论环境变量是否已设置，只要检测到 Steam 根残留存量云存档/日志，且 Steam 未运行，立即自动静默安全迁移！
      if (legacy && !this.isSteamRunning()) {
        console.info('[CloudSaveService] 启动自检检测到 Steam 根残留存量旧版云存档，执行自动静默安全迁移...')
        const migRes = await this.migrateCrStorage()
        if (migRes.success) {
          console.info('[CloudSaveService] 启动自动静默迁移存量云存档成功')
        } else {
          console.warn('[CloudSaveService] 启动自动迁移存量云存档未完成:', migRes.error)
        }
      }

      if (cur === want) return
      if (cur && cur !== want) {
        const ok = this.writeCrStateDirEnv(want)
        if (!ok) console.warn('[CloudSaveService] 环境变量 CR_STATE_DIR 修正更新失败')
        return
      }
      if (!cur && !legacy) {
        const ok = this.writeCrStateDirEnv(want)
        if (!ok) console.warn('[CloudSaveService] 环境变量 CR_STATE_DIR 初始化写入失败')
        return
      }
      if (!cur && legacy) {
        // 装过旧版的机器：Steam 根有旧数据且尚未设置 env
        // 1. 本进程先强制兜底设置内存值，确保当前运行及子进程不丢变量
        process.env.CR_STATE_DIR = want
        console.warn('[CloudSaveService] 检测到 Steam 根目录下存在存量旧版云存档，已先注入当前进程内存变量兜底')
        // 2. 如果 Steam 当前未运行，则尝试自动安全平滑迁移
        if (!this.isSteamRunning()) {
          console.info('[CloudSaveService] Steam 未运行，开始对旧存量存档执行启动自动平滑迁移...')
          const migRes = await this.migrateCrStorage()
          if (migRes.success) {
            console.info('[CloudSaveService] 存量旧版云存档自动平滑迁移成功，环境变量已落位')
          } else {
            console.warn('[CloudSaveService] 自动迁移未完成，保留旧数据等待用户在系统自检中手动迁移:', migRes.error)
          }
        }
      }
    } catch (e: any) {
      console.warn('[CloudSaveService] 启动 env 自检异常:', e?.message)
    }
  }

  // TC-P13: 存量存档一次性迁移(系统自检手动触发): 关 Steam -> 整目录及日志拷贝校验 -> 成功才写 env; 删净原文件
  static async migrateCrStorage(): Promise<{ success: boolean; error?: string }> {
    try {
      const det = await SteamDetector.detect()
      const steamPath = det.path
      if (!steamPath) return { success: false, error: 'STEAM_NOT_FOUND' }
      const src = path.join(steamPath, 'cloud_redirect')
      const srcLog = path.join(steamPath, 'cloud_redirect.log')
      if (!fs.existsSync(src) && !fs.existsSync(srcLog)) return { success: false, error: 'NO_LEGACY_DATA' }
      await ModeSwitchService.ensureSteamDead()
      const ostDir = ModeSwitchService.ostDir
      fs.mkdirSync(ostDir, { recursive: true })

      if (fs.existsSync(src)) {
        const dst = path.join(ostDir, 'cloud_redirect')
        fs.cpSync(src, dst, { recursive: true })
        if (!this.verifySourceCopied(src, dst)) return { success: false, error: 'VERIFY_FAIL' }
        fs.rmSync(src, { recursive: true, force: true })
      }

      if (fs.existsSync(srcLog)) {
        const dstLog = path.join(ostDir, 'cloud_redirect.log')
        fs.copyFileSync(srcLog, dstLog)
        try { fs.unlinkSync(srcLog) } catch {}
      }

      if (!this.writeCrStateDirEnv(ostDir)) return { success: false, error: 'ENV_WRITE_FAIL' }
      return { success: true }
    } catch (e: any) {
      return { success: false, error: e?.message || 'UNKNOWN' }
    }
  }

  // Steam 原生本地缓存文件路径
  private static getNativeRemoteCacheVdfPath(steamPath: string, accountId: string, appId: string): string {
    return path.join(steamPath, 'userdata', accountId, appId, 'remotecache.vdf')
  }

  // 检查 Steam 客户端是否处于运行中（原生 Win32 快照探测，无子进程创建）
  private static isSteamRunning(): boolean {
    try {
      if (process.platform === 'win32') {
        return WinNative.isProcessRunning('steam.exe')
      } else {
        const output = execSync('pgrep -x steam || true', { encoding: 'utf-8' })
        return output.trim().length > 0
      }
    } catch {
      return false
    }
  }

  // 获取当前活跃窗口（防失焦导致对话框报错）
  private static getActiveWindow(): BrowserWindow | null {
    return BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0] || null
  }

  // 递归检查目标目录下是否存在至少 1 个非元数据的实质存档文件（含短暂锁重试）
  private static hasActualSaveFileRecursive(dirPath: string): boolean {
    const entries = this.withRetrySync(() => fs.readdirSync(dirPath, { withFileTypes: true }))
    for (const entry of entries) {
      const nameLower = entry.name.toLowerCase()
      if (entry.isDirectory()) {
        if (this.hasActualSaveFileRecursive(path.join(dirPath, entry.name))) return true
      } else if (entry.isFile()) {
        if (nameLower.endsWith('.cloudredirect') || CR_META_EXACT_NAMES.has(nameLower)) continue
        return true
      }
    }
    return false
  }

  private static isTcGeneratedMeta(metaPath: string): boolean {
    if (!metaPath || !fs.existsSync(metaPath)) return false
    try {
      const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf-8'))
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false
      return (
        typeof parsed.app_id === 'string' &&
        typeof parsed.packaged_at === 'string' &&
        (typeof parsed.source_path === 'string' || typeof parsed.steam_id === 'string')
      )
    } catch {
      return false
    }
  }

  private static readExtractArchiveMeta(outerDir: string, contentDir: string): Record<string, any> {
    const envelopeCandidates = [
      path.join(outerDir, TC_ENVELOPE_META_NAME),
      path.join(contentDir, TC_ENVELOPE_META_NAME)
    ]
    for (const candidate of envelopeCandidates) {
      if (!fs.existsSync(candidate)) continue
      try {
        const parsed = JSON.parse(fs.readFileSync(candidate, 'utf-8'))
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed
        }
      } catch {}
    }

    const legacyCandidates = [
      path.join(outerDir, 'meta.json'),
      path.join(contentDir, 'meta.json')
    ]
    for (const candidate of legacyCandidates) {
      if (!this.isTcGeneratedMeta(candidate)) continue
      try {
        const parsed = JSON.parse(fs.readFileSync(candidate, 'utf-8'))
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed
        }
      } catch {}
    }
    return {}
  }

  // 跨自用账号还原（U1 -> U2）时，仅将路径中精确匹配源账号 ID 的目录段重映射为目标账号 ID
  private static remapExtractedAccountSegments(
    extractRoot: string,
    sourceAccountId: string,
    targetAccountId: string
  ): void {
    const src3 = this.normalizeAccountId(sourceAccountId)
    const dst3 = this.normalizeAccountId(targetAccountId)
    if (!src3 || !dst3 || src3 === dst3 || !fs.existsSync(extractRoot)) return

    const src64 = this.toSteamId64(src3)
    const dst64 = this.toSteamId64(dst3)

    const remapSegment = (seg: string): string => {
      if (seg === src3) return dst3
      if (src64 && dst64 && seg === src64) return dst64
      return seg
    }

    const remapRelPath = (relPath: string): string => {
      if (!relPath) return relPath
      const sep = relPath.includes('\\') && !relPath.includes('/') ? '\\' : '/'
      return relPath
        .split(/[\\/]/)
        .map(remapSegment)
        .join(sep)
    }

    // 1. 递归自底向上重命名匹配的账号目录段
    const renameDirsBottomUp = (dir: string): void => {
      const entries = fs.readdirSync(dir, { withFileTypes: true })
      for (const entry of entries) {
        if (!entry.isDirectory()) continue
        const childPath = path.join(dir, entry.name)
        renameDirsBottomUp(childPath)
        const nextName = remapSegment(entry.name)
        if (nextName === entry.name) continue
        const targetPath = path.join(dir, nextName)
        if (!fs.existsSync(targetPath)) {
          fs.renameSync(childPath, targetPath)
        } else {
          fs.cpSync(childPath, targetPath, { recursive: true, force: true })
          fs.rmSync(childPath, { recursive: true, force: true })
        }
      }
    }
    try {
      renameDirsBottomUp(extractRoot)
    } catch (e) {
      console.warn('[CloudSaveService] 跨账号目录段重映射失败:', e)
    }

    // 2. 同步修正 CR 根目录清单与状态索引里的相对路径键名
    try {
      const rootEntries = fs.readdirSync(extractRoot, { withFileTypes: true })
      for (const entry of rootEntries) {
        if (!entry.isFile()) continue
        const lower = entry.name.toLowerCase()
        const fullPath = path.join(extractRoot, entry.name)

        if (/^manifest(?:\.\d+)?\.cloudredirect$/i.test(lower)) {
          try {
            const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf-8'))
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              const remapped: Record<string, any> = {}
              for (const [k, v] of Object.entries(parsed)) {
                remapped[remapRelPath(k)] = v
              }
              fs.writeFileSync(fullPath, JSON.stringify(remapped), 'utf-8')
            }
          } catch {}
        } else if (lower === 'state.cloudredirect') {
          try {
            const state = JSON.parse(fs.readFileSync(fullPath, 'utf-8'))
            if (state && state.files && typeof state.files === 'object' && !Array.isArray(state.files)) {
              const remappedFiles: Record<string, any> = {}
              for (const [k, v] of Object.entries(state.files)) {
                remappedFiles[remapRelPath(k)] = v
              }
              state.files = remappedFiles
              fs.writeFileSync(fullPath, JSON.stringify(state, null, 2), 'utf-8')
            }
          } catch {}
        } else if (lower === 'file_tokens.cloudredirect') {
          try {
            const raw = fs.readFileSync(fullPath, 'utf-8')
            const lines = raw.split(/\r?\n/).map(line => {
              if (!line.trim()) return line
              const tabIdx = line.indexOf('\t')
              if (tabIdx <= 0) return remapRelPath(line)
              return remapRelPath(line.slice(0, tabIdx)) + line.slice(tabIdx)
            })
            fs.writeFileSync(fullPath, lines.join('\n'), 'utf-8')
          } catch {}
        }
      }
    } catch (e) {
      console.warn('[CloudSaveService] 跨账号元数据重映射失败:', e)
    }
  }

  // ================= 补丁/模拟器存档源注册与识别 =================
  private static getPatchSourceSpecs(): PatchSourceSpec[] {
    if (process.platform !== 'win32') return []
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
    const publicDocs = path.join(process.env.PUBLIC || 'C:\\Users\\Public', 'Documents')
    return [
      { id: 'gse', label: 'GSE', baseDir: path.join(appData, 'GSE Saves') },
      { id: 'goldberg', label: 'Goldberg', baseDir: path.join(appData, 'Goldberg SteamEmu Saves') },
      { id: 'rune', label: 'RUNE', baseDir: path.join(publicDocs, 'Steam', 'RUNE') },
      { id: 'codex', label: 'CODEX', baseDir: path.join(publicDocs, 'Steam', 'CODEX') },
      { id: 'codex_appdata', label: 'CODEX', baseDir: path.join(appData, 'Steam', 'CODEX') },
      { id: 'onlinefix', label: 'OnlineFix', baseDir: path.join(publicDocs, 'OnlineFix') },
      { id: 'empress', label: 'EMPRESS', baseDir: path.join(appData, 'EMPRESS') },
      { id: 'empress_public', label: 'EMPRESS', baseDir: path.join(publicDocs, 'EMPRESS') },
      { id: 'sse', label: 'SSE', baseDir: path.join(appData, 'SmartSteamEmu') },
      { id: 'tenoke', label: 'TENOKE', baseDir: path.join(publicDocs, 'Steam', 'TENOKE') },
      { id: 'flt', label: 'FLT', baseDir: path.join(appData, 'FLT'), nestedAccountDir: true }
    ]
  }

  private static parseSaveSource(raw: unknown): SaveSourceId {
    const val = String(raw ?? '').trim().toLowerCase() as SaveSourceId
    return VALID_SAVE_SOURCES.has(val) ? val : 'cr'
  }

  private static inspectPatchSaveDir(dirPath: string): { hasSave: boolean; latestMtimeMs: number } {
    if (!dirPath || !fs.existsSync(dirPath)) return { hasSave: false, latestMtimeMs: 0 }
    let hasSave = false
    let latestMtimeMs = 0

    const walk = (curDir: string, depth: number): void => {
      const entries = this.withRetrySync(() => fs.readdirSync(curDir, { withFileTypes: true }))
      for (const entry of entries) {
        const nameLower = entry.name.toLowerCase()
        const fullPath = path.join(curDir, entry.name)
        if (entry.isDirectory()) {
          if (depth === 0 && PATCH_IGNORED_DIR_NAMES.has(nameLower)) continue
          walk(fullPath, depth + 1)
        } else if (entry.isFile()) {
          if (nameLower.endsWith('.cloudredirect') || PATCH_META_EXACT_NAMES.has(nameLower)) continue
          try {
            const st = fs.statSync(fullPath)
            if (st.size <= 0) continue
            hasSave = true
            if (st.mtimeMs > latestMtimeMs) latestMtimeMs = st.mtimeMs
          } catch {}
        }
      }
    }

    try {
      walk(dirPath, 0)
    } catch {
      return { hasSave: false, latestMtimeMs: 0 }
    }
    return { hasSave, latestMtimeMs }
  }

  private static getCrSaveLatestMtimeMs(dirPath: string): number {
    if (!dirPath || !fs.existsSync(dirPath)) return 0
    let latestMtimeMs = 0

    const walk = (curDir: string): void => {
      const entries = this.withRetrySync(() => fs.readdirSync(curDir, { withFileTypes: true }))
      for (const entry of entries) {
        const nameLower = entry.name.toLowerCase()
        const fullPath = path.join(curDir, entry.name)
        if (entry.isDirectory()) {
          walk(fullPath)
        } else if (entry.isFile()) {
          if (nameLower.endsWith('.cloudredirect') || CR_META_EXACT_NAMES.has(nameLower)) continue
          try {
            const st = fs.statSync(fullPath)
            if (st.mtimeMs > latestMtimeMs) latestMtimeMs = st.mtimeMs
          } catch {}
        }
      }
    }

    try {
      walk(dirPath)
    } catch {
      return 0
    }
    return latestMtimeMs
  }

  private static resolvePatchRestoreDir(
    source: Exclude<SaveSourceId, 'cr'>,
    appId: string,
    sourceSubpath?: string
  ): string {
    const appStr = String(appId ?? '').trim()
    if (!/^\d+$/.test(appStr)) {
      throw new Error(`ERR_INVALID_ACCOUNT_OR_APP_ID: invalid appId (${appId})`)
    }
    const spec = this.getPatchSourceSpecs().find(s => s.id === source)
    if (!spec) {
      throw new Error(`ERR_INVALID_SAVE_SOURCE: ${source}`)
    }
    if (spec.nestedAccountDir) {
      let sub = typeof sourceSubpath === 'string' && /^\d+$/.test(sourceSubpath.trim())
        ? sourceSubpath.trim()
        : ''
      if (!sub && fs.existsSync(spec.baseDir)) {
        try {
          const accDir = fs.readdirSync(spec.baseDir, { withFileTypes: true })
            .find(e => e.isDirectory() && /^\d+$/.test(e.name))
          if (accDir) sub = accDir.name
        } catch {}
      }
      if (!sub) sub = '76561197960285355'
      return path.join(spec.baseDir, sub, appStr)
    }
    return path.join(spec.baseDir, appStr)
  }

  private static resolveLocalSaveTarget(
    steamPath: string | null | undefined,
    accountId: string,
    appId: string,
    preferredSource?: SaveSourceId
  ): { saveDir: string; saveSource: SaveSourceId; saveSourceLabel: string; sourceSubpath?: string } | null {
    const appStr = String(appId ?? '').trim()
    if (!/^\d+$/.test(appStr)) return null

    const candidates: Array<{
      saveDir: string
      saveSource: SaveSourceId
      saveSourceLabel: string
      sourceSubpath?: string
      latestMtimeMs: number
    }> = []

    const normAcc = this.normalizeAccountId(accountId) || ''
    if (normAcc) {
      const crDir = this.resolveExistingSaveDir(steamPath, normAcc, appStr)
      if (crDir && this.checkHasActualSave(crDir)) {
        candidates.push({
          saveDir: crDir,
          saveSource: 'cr',
          saveSourceLabel: 'CR',
          latestMtimeMs: this.getCrSaveLatestMtimeMs(crDir)
        })
      }
    }

    for (const spec of this.getPatchSourceSpecs()) {
      if (!fs.existsSync(spec.baseDir)) continue
      if (spec.nestedAccountDir) {
        try {
          const accEntries = fs.readdirSync(spec.baseDir, { withFileTypes: true })
          for (const accEntry of accEntries) {
            if (!accEntry.isDirectory() || !/^\d+$/.test(accEntry.name)) continue
            const candidate = path.join(spec.baseDir, accEntry.name, appStr)
            if (!fs.existsSync(candidate)) continue
            const info = this.inspectPatchSaveDir(candidate)
            if (info.hasSave) {
              candidates.push({
                saveDir: candidate,
                saveSource: spec.id,
                saveSourceLabel: spec.label,
                sourceSubpath: accEntry.name,
                latestMtimeMs: info.latestMtimeMs
              })
            }
          }
        } catch {}
      } else {
        const candidate = path.join(spec.baseDir, appStr)
        if (!fs.existsSync(candidate)) continue
        const info = this.inspectPatchSaveDir(candidate)
        if (info.hasSave) {
          candidates.push({
            saveDir: candidate,
            saveSource: spec.id,
            saveSourceLabel: spec.label,
            latestMtimeMs: info.latestMtimeMs
          })
        }
      }
    }

    if (candidates.length === 0) return null

    if (preferredSource) {
      const exact = candidates
        .filter(c => c.saveSource === preferredSource)
        .sort((a, b) => b.latestMtimeMs - a.latestMtimeMs)[0]
      if (exact) {
        return {
          saveDir: exact.saveDir,
          saveSource: exact.saveSource,
          saveSourceLabel: exact.saveSourceLabel,
          sourceSubpath: exact.sourceSubpath
        }
      }
    }

    candidates.sort((a, b) => {
      if (b.latestMtimeMs !== a.latestMtimeMs) return b.latestMtimeMs - a.latestMtimeMs
      if (a.saveSource === 'cr' && b.saveSource !== 'cr') return -1
      if (b.saveSource === 'cr' && a.saveSource !== 'cr') return 1
      return 0
    })

    const best = candidates[0]
    return {
      saveDir: best.saveDir,
      saveSource: best.saveSource,
      saveSourceLabel: best.saveSourceLabel,
      sourceSubpath: best.sourceSubpath
    }
  }

  private static findGameNameInDb(appId: string): string | null {
    const resourceId = `steam_gate_${appId}`
    const queries: Array<{ sql: string; params: string[] }> = [
      { sql: 'SELECT title FROM user_library WHERE resource_id = ? LIMIT 1', params: [resourceId] },
      { sql: 'SELECT title FROM titan_resources_v2 WHERE id = ? LIMIT 1', params: [resourceId] },
      { sql: 'SELECT title FROM titan_resources WHERE id = ? LIMIT 1', params: [resourceId] }
    ]
    for (const q of queries) {
      try {
        const rows = Db.query<{ title?: string }>(q.sql, q.params)
        const title = rows?.[0]?.title?.trim()
        if (title) return title
      } catch {}
    }
    return null
  }

  // 检查目标目录下是否存在实质存档文件（排除纯元数据文件及空壳目录干扰）
  private static checkHasActualSave(savePath: string): boolean {
    if (!savePath || !fs.existsSync(savePath)) return false
    try {
      return this.hasActualSaveFileRecursive(savePath)
    } catch {
      return false
    }
  }

  // 清洗 session 锁并确保 CN >= 1，彻底消灭 Steam 首次启动的黄字告警弹窗
  private static sanitizeSessionAndEnsureCn(dirPath: string): void {
    let currentCn = 1

    // 1. 处理 state.cloudredirect 中的 session 锁与 cn
    const stateFile = path.join(dirPath, 'state.cloudredirect')
    if (fs.existsSync(stateFile)) {
      try {
        const content = fs.readFileSync(stateFile, 'utf-8')
        const state = JSON.parse(content)
        if (state.session) {
          delete state.session
        }
        const parsedCn = parseInt(state.cn, 10)
        if (isNaN(parsedCn) || parsedCn <= 0) {
          state.cn = 1
        }
        currentCn = state.cn
        fs.writeFileSync(stateFile, JSON.stringify(state, null, 2), 'utf-8')
      } catch (e) {
        console.warn('[CloudSaveService] 处理 state.cloudredirect 失败:', e)
      }
    }

    // 2. 精准操作规范主文件 cn.cloudredirect
    const cnFile = path.join(dirPath, 'cn.cloudredirect')
    try {
      let cnVal = currentCn
      if (fs.existsSync(cnFile)) {
        const val = parseInt(fs.readFileSync(cnFile, 'utf-8').trim(), 10)
        if (!isNaN(val) && val > 0) cnVal = val
      }
      if (cnVal <= 0) cnVal = 1
      fs.writeFileSync(cnFile, String(cnVal), 'utf-8')
    } catch (e) {
      console.warn('[CloudSaveService] 处理 cn.cloudredirect 失败:', e)
    }

    // 顺手清理历史废弃 cn.dat（若存在）
    const legacyCnFile = path.join(dirPath, 'cn.dat')
    if (fs.existsSync(legacyCnFile)) {
      try { fs.unlinkSync(legacyCnFile) } catch {}
    }

    // 3. 移除未决操作日志，避免残留上一台设备的会话冲突
    const pendingFile = path.join(dirPath, 'pending_ops.cloudredirect')
    if (fs.existsSync(pendingFile)) {
      try {
        fs.unlinkSync(pendingFile)
      } catch {}
    }
  }

  // 花括号深度安全的 loginusers.vdf 块解析（免疫昵称含 { } 或子对象嵌套）
  private static extractVdfUserBlocks(content: string): Array<{ steamId64: string; blockContent: string }> {
    const blocks: Array<{ steamId64: string; blockContent: string }> = []
    const keyRegex = /"(\d{17,18})"\s*\{/g
    let m: RegExpExecArray | null
    while ((m = keyRegex.exec(content)) !== null) {
      const steamId64 = m[1]
      const openIdx = m.index + m[0].length - 1
      let depth = 1
      let inQuote = false
      let i = openIdx + 1
      while (i < content.length && depth > 0) {
        const ch = content[i]
        if (ch === '\\' && inQuote) {
          i += 2
          continue
        }
        if (ch === '"') {
          inQuote = !inQuote
        } else if (!inQuote) {
          if (ch === '{') depth++
          else if (ch === '}') depth--
        }
        i++
      }
      if (depth === 0) {
        blocks.push({ steamId64, blockContent: content.slice(openIdx + 1, i - 1) })
        keyRegex.lastIndex = i
      }
    }
    return blocks
  }

  // ================= 账号全量结构化解析（SteamID64 + 昵称 + 活跃标记） =================
  public static getDetailedSteamAccounts(steamPath: string, includeUnremembered = false): SteamAccountDetail[] {
    const loginUsersPath = path.join(steamPath, 'config', 'loginusers.vdf')
    if (fs.existsSync(loginUsersPath)) {
      try {
        const content = this.withRetrySync(() => {
          const text = fs.readFileSync(loginUsersPath, 'utf-8')
          if (!text.trim()) throw new Error('EMPTY_LOGINUSERS_VDF')
          return text
        }, 3)
        const users: SteamAccountDetail[] = []

        for (const { steamId64, blockContent } of this.extractVdfUserBlocks(content)) {
          const personaName = this.readVdfStringValue(blockContent, 'PersonaName')
          const accountName = this.readVdfStringValue(blockContent, 'AccountName')

          const recentVal = this.readVdfStringValue(blockContent, 'MostRecent')
          const autoLoginVal = this.readVdfStringValue(blockContent, 'AutoLogin')
          const mostRecent = recentVal === '1' || autoLoginVal === '1'

          const rememberVal = this.readVdfStringValue(blockContent, 'RememberPassword')
          const isRemembered = rememberVal ? rememberVal === '1' : true
          if (!includeUnremembered && !isRemembered && !mostRecent) continue

          const tsVal = this.readVdfStringValue(blockContent, 'Timestamp')
          const timestamp = tsVal ? parseInt(tsVal, 10) || 0 : 0

          const accountId = this.normalizeAccountId(steamId64)
          if (accountId) {
            users.push({
              steamId64,
              accountId,
              personaName: personaName || accountName || `User_${accountId}`,
              accountName,
              mostRecent,
              timestamp
            })
          }
        }

        users.sort((a, b) => {
          if (a.mostRecent && !b.mostRecent) return -1
          if (!a.mostRecent && b.mostRecent) return 1
          return b.timestamp - a.timestamp
        })

        if (users.length > 0) return users
      } catch (e) {
        console.warn('[CloudSaveService] 解析 loginusers.vdf 异常，尝试兜底目录解析:', e)
      }
    }

    // 兜底：当 loginusers.vdf 缺失、被清空或解析为空时，扫描 userdata/<accountId> 补全账号
    const fallbackUsers: SteamAccountDetail[] = []
    const userdataDir = path.join(steamPath, 'userdata')
    if (fs.existsSync(userdataDir)) {
      try {
        for (const entry of this.withRetrySync(() => fs.readdirSync(userdataDir, { withFileTypes: true }))) {
          if (!entry.isDirectory()) continue
          const accountId = this.normalizeAccountId(entry.name)
          const steamId64 = accountId ? this.toSteamId64(accountId) : null
          if (accountId && steamId64) {
            fallbackUsers.push({
              steamId64,
              accountId,
              personaName: `User_${accountId}`,
              accountName: '',
              mostRecent: false,
              timestamp: 0
            })
          }
        }
      } catch {}
    }
    return fallbackUsers
  }

  // ================= 解析 Steam 原生切换列表（兼容原 scanAccounts 接口） =================
  private static getSteamLoginUsers(steamPath: string): string[] {
    return this.getDetailedSteamAccounts(steamPath).map(u => u.accountId)
  }

  // ================= TOML 功能开关层：读写 opensteamtool.toml =================
  public static getTomlCloudEnabled(steamPath: string): boolean {
    const tomlPath = ModeSwitchService.getActiveTomlPath(steamPath)
    if (!fs.existsSync(tomlPath)) return true
    try {
      const content = fs.readFileSync(tomlPath, 'utf-8')
      if (!ModeSwitchService.isTomlContentHealthy(content)) return true
      const cloudSection = content.match(/\[cloud\][^\[]*/i)
      if (!cloudSection) return true
      const enabledMatch = cloudSection[0].match(/enabled\s*=\s*(true|false)/i)
      return enabledMatch ? enabledMatch[1].toLowerCase() === 'true' : true
    } catch {
      return true
    }
  }

  public static setTomlCloudEnabled(steamPath: string, enabled: boolean): boolean {
    const tomlPath = ModeSwitchService.getActiveTomlPath(steamPath)
    return ModeSwitchService.setTomlKey(tomlPath, 'cloud', 'enabled', enabled ? 'true' : 'false')
  }

  // ================= Lua 账号闸门层：读写与清理 titan_account_gate.lua =================
  public static getActiveAccountGate(steamPath: string): { enabled: boolean; ids: string[] } {
    const luaPath = path.join(ModeSwitchService.getActiveLuaDir(steamPath), 'titan_account_gate.lua')
    if (!fs.existsSync(luaPath)) return { enabled: false, ids: [] }

    try {
      const content = fs.readFileSync(luaPath, 'utf-8')
      if (/^\s*--\s*Gate Disabled\b/im.test(content)) {
        return { enabled: false, ids: [] }
      }
      const ids: string[] = []
      const idRegex = /"(\d{17,18})"/g
      let m: RegExpExecArray | null
      while ((m = idRegex.exec(content)) !== null) {
        ids.push(m[1])
      }
      if (ids.length === 0) {
        return { enabled: false, ids: [] }
      }
      return { enabled: true, ids }
    } catch {
      return { enabled: false, ids: [] }
    }
  }

  // =========================================================================
// 【改造意图】：修复 Windows NTFS 写入锁，增加 EPERM 降级容灾与去代理化纯数组过滤
// 解决 renameSync 被 LuaFileWatcher 占用导致的 EPERM 异常，确保落盘 100% 成功
// =========================================================================

public static setAccountGate(steamPath: string, enabled: boolean, ids: string[]): boolean {
  const luaDir = ModeSwitchService.getActiveLuaDir(steamPath)
  const luaPath = path.join(luaDir, 'titan_account_gate.lua')

  try {
    if (!enabled) {
      if (fs.existsSync(luaPath)) {
        try {
          fs.unlinkSync(luaPath)
        } catch (unlinkErr) {
          // 若被系统锁占用无法删除，写入空注释清空规则，触发 OST 热卸载
          fs.writeFileSync(luaPath, '-- Gate Disabled\n', 'utf-8')
        }
      }
      return true
    }

    if (!fs.existsSync(luaDir)) {
      fs.mkdirSync(luaDir, { recursive: true })
    }

    // 严密清洗与去重：转换为纯字符串，排除空白与非法位长
    const rawList = Array.isArray(ids) ? ids : []
    const validIds = Array.from(
      new Set(
        rawList
          .map(id => String(id || '').trim())
          .filter(id => /^\d{17,18}$/.test(id))
      )
    )

    const idLines = validIds.map(id => `        "${id}"`).join(',\n')
    const luaContent = [
      '-- TitanCore Account Gate Matrix',
      'setaccountgate({',
      '    mode = "whitelist",',
      '    ids = {',
      idLines,
      '    }',
      '})',
      ''
    ].join('\n')

    // Windows 安全原子写：带时间戳的临时文件
    const tmpPath = path.join(luaDir, `titan_account_gate.lua.${Date.now()}.tmp`)
    fs.writeFileSync(tmpPath, luaContent, 'utf-8')

    try {
      if (fs.existsSync(luaPath)) {
        fs.unlinkSync(luaPath)
      }
      fs.renameSync(tmpPath, luaPath)
    } catch (renameErr) {
      // 降级策略：若 rename 被锁拦截，执行直接流覆写，并清除临时文件
      fs.writeFileSync(luaPath, luaContent, 'utf-8')
      if (fs.existsSync(tmpPath)) {
        try { fs.unlinkSync(tmpPath) } catch {}
      }
    }

    return true
  } catch (e) {
    console.error('[CloudSaveService] 写入 titan_account_gate.lua 失败:', e)
    return false
  }
}

  private static readVdfStringValue(content: string, key: string): string {
    const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const regex = new RegExp(`"${escapedKey}"\\s+"((?:[^"\\\\]|\\\\.)*)"`, 'i')
    const m = content.match(regex)
    if (!m) return ''
    return m[1].replace(/\\(["\\])/g, '$1').trim()
  }

  private static getLocalConfigPersonaName(steamPath: string, accountId: string): string {
    const localCfgPath = path.join(steamPath, 'userdata', accountId, 'config', 'localconfig.vdf')
    if (!fs.existsSync(localCfgPath)) return ''
    try {
      const content = fs.readFileSync(localCfgPath, 'utf-8')
      return this.readVdfStringValue(content, 'PersonaName')
    } catch {
      return ''
    }
  }

  // ================= 本地链：账号扫描（优先本机 Steam 账号，零本地账号时才用云端兜底） =================
  static async scanAccountsDetailed(): Promise<{ accounts: string[]; accountNames: Record<string, string>; prefetchedCloudData?: any }> {
    const steamPath = await this.resolveSteamPath()
    const foundAccounts = new Set<string>()
    const accountNames: Record<string, string> = {}
    let prefetchedCloudData: any = undefined
    const addAccount = (raw: unknown) => {
      const norm = this.normalizeAccountId(raw)
      if (norm) foundAccounts.add(norm)
    }

    // 1. 优先保留当前/最近登录账号排在首位，并记录已解析的账号昵称（loginusers 缺失时内部已兜底 userdata）
    if (steamPath) {
      try {
        const loginUsers = await this.withRetry(() => this.getDetailedSteamAccounts(steamPath, true))
        for (const u of loginUsers) {
          addAccount(u.accountId)
          const hasRealPersona = Boolean(u.personaName && u.personaName !== `User_${u.accountId}`)
          const displayName = (hasRealPersona ? u.personaName : u.accountName).trim()
          if (displayName && !accountNames[u.accountId]) {
            accountNames[u.accountId] = displayName
          }
        }
      } catch {}
    }

    // 2. 不再因 loginUsers > 0 而短路：全量补扫所有候选 CR 存储根，确保手动恢复的任意账号目录必被发现
    for (const crRoot of this.getCrRootCandidates(steamPath)) {
      const storageDir = path.join(crRoot, 'cloud_redirect', 'storage')
      if (!fs.existsSync(storageDir)) continue
      try {
        const entries = await this.withRetry(() => fs.readdirSync(storageDir, { withFileTypes: true }))
        for (const e of entries) {
          if (!e.isDirectory()) continue
          const normAcc = this.normalizeAccountId(e.name)
          if (!normAcc) continue
          const accPath = path.join(storageDir, e.name)
          // 仅纳入确实包含至少一个有效游戏存档目录的账号，避免空目录形成幽灵项
          try {
            const appEntries = this.withRetrySync(() => fs.readdirSync(accPath, { withFileTypes: true }))
            const hasAnyAppSave = appEntries.some(
              appEntry => appEntry.isDirectory() && /^\d+$/.test(appEntry.name) && this.checkHasActualSave(path.join(accPath, appEntry.name))
            )
            if (hasAnyAppSave) addAccount(normAcc)
          } catch {}
        }
      } catch {}
    }

    // 3. 终极兜底：仅当本机彻底扫描不到任何 Steam 账号时，才借用云端记录的 steam_id 供跨机占位展示（并透传给前端复用，避免重复请求）
    if (foundAccounts.size === 0) {
      try {
        const cloudData = await this.listCloudSaves()
        prefetchedCloudData = cloudData
        if (cloudData?.data?.apps && Array.isArray(cloudData.data.apps)) {
          for (const item of cloudData.data.apps) {
            if (String(item.steam_id ?? '').trim() === FALLBACK_PATCH_STEAM_ID) continue
            addAccount(item.steam_id)
          }
        }
      } catch {}
    }

    // 4. 为不在 loginusers.vdf 中的历史/本地账号补查 Steam userdata/<id>/config/localconfig.vdf 昵称
    const accounts = Array.from(foundAccounts)
    if (steamPath) {
      for (const accId of accounts) {
        if (!accountNames[accId]) {
          const localName = this.getLocalConfigPersonaName(steamPath, accId)
          if (localName) accountNames[accId] = localName
        }
      }
    }

    return prefetchedCloudData !== undefined
      ? { accounts, accountNames, prefetchedCloudData }
      : { accounts, accountNames }
  }

  static async scanAccounts(): Promise<string[]> {
    const { accounts } = await this.scanAccountsDetailed()
    return accounts
  }

  // ================= 本地链：存档扫描（TC ost 目录直扫 + 单次遍历 + 库路径缓存） =================
  static async scanSaves(accountId: string): Promise<{ items: any[] }> {
    const aliases = this.getAccountFolderAliases(accountId)
    const steamPath = await this.resolveSteamPath()
    const crRoots = this.getCrRootCandidates(steamPath)

    interface FoundSaveEntry {
      accFolder: string
      savePath: string
      crRoot: string
      saveSource: SaveSourceId
      saveSourceLabel: string
      sourceSubpath?: string
      latestMtimeMs: number
    }

    const foundApps = new Map<string, FoundSaveEntry>()

    // 1. 扫描 CR 重定向托管目录
    if (aliases.length > 0 && crRoots.length > 0) {
      for (const crRoot of crRoots) {
        for (const accFolder of aliases) {
          const accountDir = path.join(crRoot, 'cloud_redirect', 'storage', accFolder)
          if (!fs.existsSync(accountDir)) continue
          try {
            const entries = await this.withRetry(() => fs.readdirSync(accountDir, { withFileTypes: true }))
            for (const entry of entries) {
              if (entry.isDirectory() && /^\d+$/.test(entry.name) && !foundApps.has(entry.name)) {
                const savePath = path.join(accountDir, entry.name)
                if (this.checkHasActualSave(savePath)) {
                  foundApps.set(entry.name, {
                    accFolder,
                    savePath,
                    crRoot,
                    saveSource: 'cr',
                    saveSourceLabel: 'CR',
                    latestMtimeMs: this.getCrSaveLatestMtimeMs(savePath)
                  })
                }
              }
            }
          } catch {}
        }
      }
    }

    // 2. 扫描常见补丁/模拟器存档目录（过滤空壳目录与纯元数据）
    const registerPatchCandidate = (
      appId: string,
      savePath: string,
      spec: PatchSourceSpec,
      sourceSubpath?: string
    ) => {
      const info = this.inspectPatchSaveDir(savePath)
      if (!info.hasSave) return
      const existing = foundApps.get(appId)
      if (!existing || info.latestMtimeMs > existing.latestMtimeMs) {
        foundApps.set(appId, {
          accFolder: '',
          savePath,
          crRoot: '',
          saveSource: spec.id,
          saveSourceLabel: spec.label,
          sourceSubpath,
          latestMtimeMs: info.latestMtimeMs
        })
      }
    }

    for (const spec of this.getPatchSourceSpecs()) {
      if (!fs.existsSync(spec.baseDir)) continue
      try {
        const entries = await this.withRetry(() => fs.readdirSync(spec.baseDir, { withFileTypes: true }))
        if (spec.nestedAccountDir) {
          for (const accEntry of entries) {
            if (!accEntry.isDirectory() || !/^\d+$/.test(accEntry.name)) continue
            const accDir = path.join(spec.baseDir, accEntry.name)
            try {
              const appEntries = await this.withRetry(() => fs.readdirSync(accDir, { withFileTypes: true }))
              for (const appEntry of appEntries) {
                if (!appEntry.isDirectory() || !/^\d+$/.test(appEntry.name)) continue
                registerPatchCandidate(appEntry.name, path.join(accDir, appEntry.name), spec, accEntry.name)
              }
            } catch {}
          }
        } else {
          for (const entry of entries) {
            if (!entry.isDirectory() || !/^\d+$/.test(entry.name)) continue
            registerPatchCandidate(entry.name, path.join(spec.baseDir, entry.name), spec)
          }
        }
      } catch {}
    }

    const logStatusCache = new Map<string, Map<string, { state: 'ok' | 'error'; timeText: string; detail: string; errorCode?: 'rate_limit' | 'auth' | 'timeout' | 'interrupted' | 'generic' }>>()
    const libraryPaths = steamPath ? this.getSteamLibraryPaths(steamPath) : []
    const items: any[] = []
    for (const appId of Array.from(foundApps.keys()).sort()) {
      const info = foundApps.get(appId)!
      const gameName =
        (libraryPaths.length > 0 ? this.findGameNameInLibraries(libraryPaths, appId) : null) ||
        this.findGameNameInDb(appId)
      const headerImage = `titan-img://steam/steam_gate_${appId}?header=1`

      if (info.saveSource === 'cr') {
        let logMap = logStatusCache.get(info.crRoot)
        if (!logMap) {
          logMap = this.parseRecentCrLogStatus(info.crRoot)
          logStatusCache.set(info.crRoot, logMap)
        }
        const syncStatus = this.inspectAppCrSyncStatus(info.savePath, info.accFolder, appId, logMap)
        items.push({
          appId,
          gameName: gameName || `AppID: ${appId}`,
          headerImage,
          hasLocal: true,
          hasCloud: false,
          cloudDate: '',
          saveSource: 'cr',
          saveSourceLabel: 'CR',
          ...syncStatus
        })
      } else {
        items.push({
          appId,
          gameName: gameName || `AppID: ${appId}`,
          headerImage,
          hasLocal: true,
          hasCloud: false,
          cloudDate: '',
          saveSource: info.saveSource,
          saveSourceLabel: info.saveSourceLabel,
          sourceSubpath: info.sourceSubpath
        })
      }
    }

    return { items }
  }

  private static formatShortSyncTime(ms: number): string {
    if (!Number.isFinite(ms) || ms <= 0) return ''
    const d = new Date(ms)
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
  }

  private static formatIsoDatePrefix(ms: number): string {
    if (!Number.isFinite(ms) || ms <= 0) return ''
    const d = new Date(ms)
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  }

  private static addOneDayYmd(ymd: string): string {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd
    const [y, m, d] = ymd.split('-').map(Number)
    const dt = new Date(y, m - 1, d + 1)
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`
  }

  private static parseRecentCrLogStatus(crRoot: string): Map<string, { state: 'ok' | 'error'; timeText: string; detail: string; errorCode?: 'rate_limit' | 'auth' | 'timeout' | 'interrupted' | 'generic' }> {
    const map = new Map<string, { state: 'ok' | 'error'; timeText: string; detail: string; errorCode?: 'rate_limit' | 'auth' | 'timeout' | 'interrupted' | 'generic' }>()
    const logPath = path.join(crRoot, 'cloud_redirect.log')
    if (!fs.existsSync(logPath)) return map

    let text = ''
    let currentYmd = ''
    try {
      const stat = fs.statSync(logPath)
      currentYmd = this.formatIsoDatePrefix(stat.mtimeMs)
      const maxRead = 65536
      const readLen = Math.min(stat.size, maxRead)
      if (readLen <= 0) return map
      const offset = stat.size - readLen
      const fd = fs.openSync(logPath, 'r')
      try {
        const buf = Buffer.allocUnsafe(readLen)
        fs.readSync(fd, buf, 0, readLen, offset)
        text = buf.toString('utf8')
        if (offset > 0) {
          const nl = text.indexOf('\n')
          if (nl >= 0) text = text.slice(nl + 1)
        }
      } finally {
        fs.closeSync(fd)
      }
    } catch {
      return map
    }

    let prevHour: number | null = null
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim()
      if (!line) continue

      const hdr = line.match(/CloudRedirect loaded at (\d{4}-\d{2}-\d{2})\s+(\d{2}):\d{2}:\d{2}/)
      if (hdr) {
        currentYmd = hdr[1]
        prevHour = parseInt(hdr[2], 10)
        continue
      }

      if (
        line.includes('lookup failed for') ||
        line.includes('KV injector not ready') ||
        line.includes('falling back to local-only') ||
        line.includes('to avoid false cloud error')
      ) {
        continue
      }

      let curHour: number | null = null
      let hhmm = ''
      const tsMatch = line.match(/^\[(\d{2}):(\d{2}):\d{2}\]/)
      if (tsMatch) {
        curHour = parseInt(tsMatch[1], 10)
        hhmm = `${tsMatch[1]}:${tsMatch[2]}`
        if (prevHour !== null && prevHour >= 18 && curHour < 6 && currentYmd) {
          currentYmd = this.addOneDayYmd(currentYmd)
        }
        prevHour = curHour
      }
      const mmdd = currentYmd ? currentYmd.slice(5) : ''
      const timeText = hhmm ? (mmdd ? `${mmdd} ${hhmm}` : hhmm) : ''

      let acctId = ''
      let appId = ''
      const pathMatch = line.match(/(?:^|[\s'\/])(\d{5,12})\/(\d{2,10})\//)
      if (pathMatch) {
        acctId = pathMatch[1]
        appId = pathMatch[2]
      } else {
        const appMatch = line.match(/\bapp[= ](\d{2,10})\b/i)
        if (!appMatch) continue
        appId = appMatch[1]
        const acctMatch = line.match(/\b(?:acct|account)[= ](\d{5,12})\b/i)
        if (acctMatch) acctId = acctMatch[1]
      }

      const mapKey = acctId ? `${acctId}:${appId}` : appId

      if (
        /PublishCloudState app \d+:\s*published/i.test(line) ||
        /CompleteBatch\(pub\):\s*publish\b.*\bsucceeded/i.test(line) ||
        /CommitFileUpload.*succeeded=1/i.test(line)
      ) {
        map.set(mapKey, { state: 'ok', timeText, detail: '' })
        continue
      }

      if (
        /\b(?:HTTP|status)\s*(429|5\d{2}|401|403|404)\b/i.test(line) ||
        /CompleteBatch\(pub\):\s*publish\b.*\b(?:failed|skipped)/i.test(line) ||
        /all publish attempts exhausted/i.test(line) ||
        /\b(?:BG upload|Upload)\s+FAILED\b/i.test(line) ||
        /UploadBatch:\s*failed/i.test(line) ||
        /CompleteBatch\b.*\bFAILED\b/i.test(line) ||
        /PublishCloudState.*failed|CommitFileUpload.*succeeded=0|PromoteStagedBatch.*failed|rate[\s_-]*limit|timed?\s*out|interrupted/i.test(line)
      ) {
        let errorCode: 'rate_limit' | 'auth' | 'timeout' | 'interrupted' | 'generic' = 'generic'
        let detail = '网盘同步遇到异常，将在下次启动/退出游戏时自动重试'
        if (/\b(?:HTTP|status)?\s*(?:429|503)\b|rate[\s_-]*limit/i.test(line)) {
          errorCode = 'rate_limit'
          detail = '网盘触发限流 (429/503)，将在下次启动/退出游戏时自动重试'
        } else if (/\b(?:HTTP|status)?\s*(?:401|403)\b/i.test(line)) {
          errorCode = 'auth'
          detail = '网盘鉴权失效 (401/403)，请重新授权或检查密码'
        } else if (/timed?\s*out/i.test(line)) {
          errorCode = 'timeout'
          detail = '网络请求超时，将在下次启动/退出游戏时自动重试'
        } else if (/interrupted/i.test(line)) {
          errorCode = 'interrupted'
          detail = '上次上传被中断，将在下次启动/退出游戏时自动续传'
        }
        map.set(mapKey, { state: 'error', timeText, detail, errorCode })
      }
    }
    return map
  }

  private static inspectAppCrSyncStatus(
    saveDir: string,
    accFolder: string,
    appId: string,
    logMap: Map<string, { state: 'ok' | 'error'; timeText: string; detail: string; errorCode?: 'rate_limit' | 'auth' | 'timeout' | 'interrupted' | 'generic' }>
  ): {
    crSyncState: 'synced' | 'error' | 'pending'
    crSyncTime: string
    crSyncVersion: number
    crSyncError: string
    crSyncErrorCode?: 'rate_limit' | 'auth' | 'timeout' | 'interrupted' | 'generic'
  } {
    let crSyncVersion = 0
    try {
      const cnPath = path.join(saveDir, 'cn.cloudredirect')
      if (fs.existsSync(cnPath)) {
        const v = parseInt(fs.readFileSync(cnPath, 'utf8').trim(), 10)
        if (Number.isFinite(v) && v > 0) crSyncVersion = v
      }
    } catch {}

    let latestTsSec = 0
    const manifestPath = path.join(saveDir, 'manifest.cloudredirect')
    try {
      if (fs.existsSync(manifestPath)) {
        const obj = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
        if (obj && typeof obj === 'object') {
          for (const entry of Object.values<any>(obj)) {
            const ts = Number(entry?.ts || 0)
            if (Number.isFinite(ts) && ts > latestTsSec) latestTsSec = ts
          }
        }
      }
    } catch {}

    let crSyncTime = latestTsSec > 0 ? this.formatShortSyncTime(latestTsSec * 1000) : ''
    if (!crSyncTime) {
      for (const rel of ['manifest.cloudredirect', 'cn.cloudredirect']) {
        try {
          const p = path.join(saveDir, rel)
          if (fs.existsSync(p)) {
            crSyncTime = this.formatShortSyncTime(fs.statSync(p).mtimeMs)
            if (crSyncTime) break
          }
        } catch {}
      }
    }

    let hasPendingUpload = false
    let pendingTime = ''
    try {
      const pendingPath = path.join(saveDir, 'pending_ops.cloudredirect')
      if (fs.existsSync(pendingPath)) {
        const pj = JSON.parse(fs.readFileSync(pendingPath, 'utf8'))
        const ops = Array.isArray(pj?.pending_remote_operations) ? pj.pending_remote_operations : []
        for (const op of ops) {
          const code = Number(op?.operation || 0)
          if (code === 2 || code === 3) {
            hasPendingUpload = true
            const t = Number(op?.time_last_updated || 0)
            if (t > 0) pendingTime = this.formatShortSyncTime(t * 1000)
          }
        }
      }
    } catch {}

    const logEntry = logMap.get(`${accFolder}:${appId}`) || logMap.get(appId)
    if (hasPendingUpload) {
      return {
        crSyncState: 'error',
        crSyncTime: logEntry?.timeText || pendingTime || crSyncTime,
        crSyncVersion,
        crSyncError: logEntry?.state === 'error' ? logEntry.detail : '上次退出游戏时存档上传未完成，将在下次启动/退出游戏自动续传',
        crSyncErrorCode: logEntry?.state === 'error' ? (logEntry.errorCode || 'interrupted') : 'interrupted'
      }
    }
    if (logEntry?.state === 'error') {
      return {
        crSyncState: 'error',
        crSyncTime: logEntry.timeText || crSyncTime,
        crSyncVersion,
        crSyncError: logEntry.detail,
        crSyncErrorCode: logEntry.errorCode || 'generic'
      }
    }
    if (crSyncVersion > 0 || crSyncTime) {
      return {
        crSyncState: 'synced',
        crSyncTime: crSyncTime || logEntry?.timeText || '',
        crSyncVersion,
        crSyncError: ''
      }
    }
    return {
      crSyncState: 'pending',
      crSyncTime: '',
      crSyncVersion: 0,
      crSyncError: ''
    }
  }

  private static getSteamLibraryPaths(steamPath: string): string[] {
    const libs = [steamPath]
    const seen = new Set([steamPath.toLowerCase()])
    const vdfPath = path.join(steamPath, 'steamapps', 'libraryfolders.vdf')
    if (fs.existsSync(vdfPath)) {
      try {
        const content = fs.readFileSync(vdfPath, 'utf-8')
        for (const m of content.matchAll(/"path"\s+"([^"]+)"/g)) {
          const libPath = path.win32.normalize(m[1].replace(/\\\\/g, '\\'))
          if (libPath && !seen.has(libPath.toLowerCase())) {
            seen.add(libPath.toLowerCase())
            libs.push(libPath)
          }
        }
      } catch {}
    }
    return libs
  }

  private static findGameNameInLibraries(libraryPaths: string[], appId: string): string | null {
    for (const libPath of libraryPaths) {
      const acfPath = path.join(libPath, 'steamapps', `appmanifest_${appId}.acf`)
      if (fs.existsSync(acfPath)) {
        const name = this.readNameFromAcf(acfPath)
        if (name) return name
      }
    }
    return null
  }

  private static parseAcfGameName(steamPath: string, appId: string): string | null {
    return this.findGameNameInLibraries(this.getSteamLibraryPaths(steamPath), appId)
  }

  private static readNameFromAcf(acfPath: string): string | null {
    try {
      const content = fs.readFileSync(acfPath, 'utf-8')
      const lines = content.split(/\r?\n/)
      for (const line of lines) {
        const m = line.match(/^\s*"name"\s+"([^"]+)"/)
        if (m) return m[1]
      }
      return null
    } catch {
      return null
    }
  }

  // ================= 统一业务错误码归一化（防原始 Axios/Node/7Z 英文穿出到界面） =================
  private static formatCloudError(e: any, fallback: string): string {
    const serverMsg = e?.response?.data?.msg
    if (typeof serverMsg === 'string' && serverMsg.trim()) {
      return serverMsg.trim()
    }
    const raw = String(e?.message || '').trim()
    if (!raw) return fallback

    const unzipMatch = raw.match(/7Z_EXTRACT_FAILED_CODE_(\d+)/i)
    if (unzipMatch) return `ERR_UNZIP_FAIL:${unzipMatch[1]}`

    const compressMatch = raw.match(/7Z_COMPRESS_FAILED_CODE_(\d+)/i)
    if (compressMatch) return `ERR_PACK_FAIL:${compressMatch[1]}`

    if (/^ARCHIVE_NOT_FOUND/i.test(raw)) return 'ERR_INVALID_ARCHIVE'
    if (/^SRC_DIR_NOT_FOUND/i.test(raw)) return 'ERR_NO_LOCAL_SAVES'
    if (/^ERR_INVALID_ACCOUNT_OR_APP_ID/i.test(raw)) return 'ERR_INVALID_ACCOUNT_OR_APP_ID'

    if (/^(ERR_|SUCCESS_|TOOLS_|DEPLOY_|ABORTED|BUSY|NETWORK_ERROR|UNKNOWN)/.test(raw)) {
      return raw
    }

    const status = e?.response?.status
    if (status === 401) return 'ERR_SESSION_EXPIRED'
    if (status === 403) return 'ERR_ACCESS_DENIED'
    if (status === 429) return 'ERR_TOO_MANY_REQUESTS'
    if (typeof status === 'number' && status >= 500) return 'ERR_SERVER_BUSY'

    if (e?.code === 'ECONNABORTED' || e?.code === 'ETIMEDOUT' || /timeout/i.test(raw)) {
      return 'ERR_NETWORK_TIMEOUT'
    }
    if (/ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|socket hang up|Network Error/i.test(raw)) {
      return 'ERR_NETWORK_ERROR'
    }
    return fallback
  }

  // ================= 本地链：打包（使用工作目录解耦） =================
  private static async packSaveDir(
    accountId: string,
    appId: string,
    preferredSource?: SaveSourceId
  ): Promise<{ zipPath: string; saveSource: SaveSourceId; resolvedAccountId: string }> {
    const appStr = String(appId ?? '').trim()
    if (!/^\d+$/.test(appStr)) {
      throw new Error(`ERR_INVALID_ACCOUNT_OR_APP_ID: invalid accountId (${accountId}) or appId (${appId})`)
    }

    const steamPath = await this.resolveSteamPath()
    const normAcc = this.normalizeAccountId(accountId) || ''

    const resolved = await this.withRetry(() => {
      const target = this.resolveLocalSaveTarget(steamPath, normAcc, appStr, preferredSource)
      if (!target || !fs.existsSync(target.saveDir)) {
        throw new Error('ERR_NO_LOCAL_SAVES')
      }
      const hasSave = target.saveSource === 'cr'
        ? this.checkHasActualSave(target.saveDir)
        : this.inspectPatchSaveDir(target.saveDir).hasSave
      if (!hasSave) {
        throw new Error('ERR_NO_LOCAL_SAVES')
      }
      return target
    }, 2, 150)

    const { saveDir, saveSource, sourceSubpath } = resolved
    if (saveSource === 'cr' && !normAcc) {
      throw new Error(`ERR_INVALID_ACCOUNT_OR_APP_ID: invalid accountId (${accountId}) or appId (${appId})`)
    }
    const effectiveSteamId = normAcc || FALLBACK_PATCH_STEAM_ID

    // 仅 CR 重定向存档执行 session/cn 清洗，绝不污染补丁存档目录
    if (saveSource === 'cr') {
      this.sanitizeSessionAndEnsureCn(saveDir)
    }

    const gameName =
      (steamPath ? this.parseAcfGameName(steamPath, appStr) : null) ||
      this.findGameNameInDb(appStr) ||
      `AppID: ${appStr}`
    const gameMetaPath = path.join(saveDir, 'meta.json')
    const hasGameOwnMeta = fs.existsSync(gameMetaPath) && !this.isTcGeneratedMeta(gameMetaPath)
    const metaPath = hasGameOwnMeta ? path.join(saveDir, TC_ENVELOPE_META_NAME) : gameMetaPath
    const meta: Record<string, any> = {
      app_id: appStr,
      game_name: gameName,
      steam_id: effectiveSteamId,
      account_id: effectiveSteamId,
      save_source: saveSource,
      packaged_at: new Date().toISOString(),
      source_path: saveDir
    }
    if (sourceSubpath) {
      meta.source_subpath = sourceSubpath
    }
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf-8')

    const tmpDir = path.join(Db.getDataRoot(), 'TitanTemp', 'cloudsave')
    if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true })

    const zipPath = path.join(tmpDir, `TC${appStr}_${Date.now()}.zip`)
    try {
      await ArchiveService.compressDir(saveDir, zipPath)
      if (!fs.existsSync(zipPath) || fs.statSync(zipPath).size === 0) {
        try { fs.unlinkSync(zipPath) } catch {}
        throw new Error('ERR_EMPTY_SAVE_ARCHIVE')
      }
      return { zipPath, saveSource, resolvedAccountId: effectiveSteamId }
    } finally {
      if (fs.existsSync(metaPath)) {
        try { fs.unlinkSync(metaPath) } catch {}
      }
    }
  }

  // ================= 云存档链：上传 =================
  static async uploadSave(
    accountId: string,
    appId: string,
    gameName: string,
    saveSource?: SaveSourceId
  ): Promise<{ success: boolean; msg: string }> {
    const serverUrl = getServerUrl()
    const token = getAuthToken()
    if (!serverUrl) return { success: false, msg: 'ERR_CLOUD_SERVER_NOT_CONFIGURED' }
    if (!token) return { success: false, msg: 'ERR_LOGIN_REQUIRED' }

    const appStr = String(appId ?? '').trim()
    if (!/^\d+$/.test(appStr)) {
      return { success: false, msg: 'ERR_INVALID_ACCOUNT_OR_APP_ID' }
    }

    const requestedSource = saveSource ? this.parseSaveSource(saveSource) : undefined
    const normAcc = this.normalizeAccountId(accountId) || ''

    let zipPath = ''

    try {
      const packed = await this.packSaveDir(normAcc, appStr, requestedSource)
      zipPath = packed.zipPath
      // 后端 cloudsave.php 会拒绝空/0 的 steam_id：CR 必须用真实账号，补丁存档兜底使用非零数字 ID
      const uploadSteamId = packed.saveSource === 'cr'
        ? (normAcc || '')
        : (normAcc || packed.resolvedAccountId || FALLBACK_PATCH_STEAM_ID)
      if (!uploadSteamId || uploadSteamId === '0') {
        throw new Error('ERR_INVALID_ACCOUNT_OR_APP_ID')
      }

      const fileSize = fs.statSync(zipPath).size
      if (fileSize <= 0) {
        throw new Error('ERR_EMPTY_SAVE_ARCHIVE')
      }

      const authRes = await axios.post(
        `${serverUrl}/titan/cloudsave.php`,
        {
          action: 'authorize_upload',
          steam_id: uploadSteamId,
          app_id: appStr,
          file_size: fileSize,
          game_name: gameName
        },
        {
          headers: { 'X-Titan-Token': token, 'Content-Type': 'application/json' },
          timeout: 15000
        }
      )

      const authData = authRes.data
      if (authData.code !== 200) {
        fs.unlinkSync(zipPath)
        return { success: false, msg: authData.msg || 'ERR_CLOUD_UPLOAD_AUTH' }
      }

      const totalChunks = Math.ceil(fileSize / CHUNK_SIZE)
      const fd = fs.openSync(zipPath, 'r')
      try {
        for (let i = 0; i < totalChunks; i++) {
          const buffer = Buffer.alloc(CHUNK_SIZE)
          const bytesRead = fs.readSync(fd, buffer, 0, CHUNK_SIZE, i * CHUNK_SIZE)
          const chunk = buffer.subarray(0, bytesRead)

          const postChunk = () => axios.post(`${serverUrl}/titan/cloudsave.php`, chunk, {
            headers: {
              'X-Titan-Token': token,
              'Content-Type': 'application/octet-stream',
              'X-Chunk-Index': String(i),
              'X-Total-Chunks': String(totalChunks),
              'X-App-Id': appStr,
              'X-Steam-Id': uploadSteamId,
              'X-Game-Name': encodeURIComponent(gameName)
            },
            timeout: 60000,
            maxBodyLength: Infinity,
            maxContentLength: Infinity
          })

          try {
            await postChunk()
          } catch (chunkErr: any) {
            const status = chunkErr?.response?.status
            const isNonRetryableClientErr = typeof status === 'number' && status >= 400 && status < 500 && status !== 408 && status !== 429
            if (isNonRetryableClientErr) throw chunkErr
            await new Promise((r) => setTimeout(r, 500))
            await postChunk()
          }
        }
      } finally {
        fs.closeSync(fd)
      }

      const confirmRes = await axios.post(
        `${serverUrl}/titan/cloudsave.php`,
        {
          action: 'confirm_upload',
          steam_id: uploadSteamId,
          app_id: appStr,
          file_size: fileSize,
          game_name: gameName
        },
        {
          headers: { 'X-Titan-Token': token, 'Content-Type': 'application/json' },
          timeout: 15000
        }
      )

      fs.unlinkSync(zipPath)

      if (confirmRes.data?.code === 200) {
        return { success: true, msg: 'SUCCESS_CLOUD_UPLOADED' }
      }
      return { success: false, msg: confirmRes.data?.msg || 'ERR_CLOUD_CONFIRM_FAILED' }
    } catch (e: any) {
      if (zipPath) {
        try { fs.unlinkSync(zipPath) } catch {}
      }
      Logger.error('CloudSaveService', '云存档上传失败:', { accountId, appId, gameName, error: e?.message || e })
      return { success: false, msg: this.formatCloudError(e, 'ERR_NETWORK_ERROR') }
    }
  }

  // ================= 本地链：原子替换存档目录并清洗 CR 元数据 =================
  private static async replaceSaveDirAtomically(
    srcRoot: string,
    targetDir: string,
    steamPath: string | null,
    targetAccountId: string,
    appId: string,
    isPatchSave = false
  ): Promise<void> {
    const hasValidSave = (dir: string) =>
      isPatchSave ? this.inspectPatchSaveDir(dir).hasSave : this.checkHasActualSave(dir)

    if (!hasValidSave(srcRoot)) {
      throw new Error('ERR_EMPTY_SAVE_ARCHIVE')
    }

    fs.mkdirSync(path.dirname(targetDir), { recursive: true })
    const swapBackupDir = `${targetDir}.bak61`
    if (fs.existsSync(swapBackupDir)) {
      await this.withRetry(() => fs.rmSync(swapBackupDir, { recursive: true, force: true }), 3, 150)
    }
    if (fs.existsSync(targetDir)) {
      await this.withRetry(() => fs.renameSync(targetDir, swapBackupDir), 3, 150)
    }

    try {
      await this.withRetry(() => fs.cpSync(srcRoot, targetDir, { recursive: true }), 3, 150)
      const envelopeInTarget = path.join(targetDir, TC_ENVELOPE_META_NAME)
      if (fs.existsSync(envelopeInTarget)) {
        try { fs.unlinkSync(envelopeInTarget) } catch {}
      }
      const metaInTarget = path.join(targetDir, 'meta.json')
      if (fs.existsSync(metaInTarget) && this.isTcGeneratedMeta(metaInTarget)) {
        try { fs.unlinkSync(metaInTarget) } catch {}
      }
      if (!hasValidSave(targetDir)) {
        throw new Error('ERR_CLOUD_RESTORE_VERIFY_FAILED')
      }
    } catch (swapErr) {
      // 拷贝或校验失败：立即从 .bak61 回滚旧档，绝不留下损坏或空窗
      try { fs.rmSync(targetDir, { recursive: true, force: true }) } catch {}
      if (fs.existsSync(swapBackupDir)) {
        try { fs.renameSync(swapBackupDir, targetDir) } catch {}
      }
      throw swapErr
    }

    if (fs.existsSync(swapBackupDir)) {
      try { fs.rmSync(swapBackupDir, { recursive: true, force: true }) } catch {}
    }

    if (!isPatchSave) {
      this.sanitizeSessionAndEnsureCn(targetDir)

      const nativeRemoteCache = steamPath ? this.getNativeRemoteCacheVdfPath(steamPath, targetAccountId, appId) : ''
      if (nativeRemoteCache && fs.existsSync(nativeRemoteCache)) {
        try { fs.unlinkSync(nativeRemoteCache) } catch {}
      }
    }
  }

  // ================= 云存档链：下载恢复 =================
  static async downloadSave(
    accountId: string,
    appId: string,
    expectedSource?: SaveSourceId
  ): Promise<{ success: boolean; msg: string }> {
    const serverUrl = getServerUrl()
    const token = getAuthToken()
    if (!serverUrl) return { success: false, msg: 'ERR_CLOUD_SERVER_NOT_CONFIGURED' }
    if (!token) return { success: false, msg: 'ERR_LOGIN_REQUIRED' }

    const appStr = String(appId ?? '').trim()
    if (!/^\d+$/.test(appStr)) {
      return { success: false, msg: 'ERR_INVALID_ACCOUNT_OR_APP_ID' }
    }

    const hintSource = expectedSource ? this.parseSaveSource(expectedSource) : undefined
    if (hintSource === 'cr' && this.isSteamRunning()) {
      return { success: false, msg: 'ERR_STEAM_RUNNING' }
    }

    let authRes: any
    try {
      authRes = await axios.post(
        `${serverUrl}/titan/cloudsave.php`,
        { action: 'authorize_download', app_id: appStr },
        { headers: { 'X-Titan-Token': token, 'Content-Type': 'application/json' }, timeout: 15000 }
      )
    } catch (e: any) {
      // Round26: 透传后端业务提示（如熔断 500 的中文 msg），不再抛原始 AxiosError 穿 IPC
      return { success: false, msg: this.formatCloudError(e, 'ERR_CLOUD_AUTH_FAILED') }
    }

    const authData = authRes?.data
    if (!authData || typeof authData !== 'object' || authData.code !== 200) {
      return { success: false, msg: authData?.msg || 'ERR_CLOUD_URL_FAILED' }
    }

    const directUrl = authData.data?.direct_url
    if (!directUrl) {
      return { success: false, msg: 'ERR_CLOUD_FILE_GONE' }
    }

    const cloudSteamId = this.normalizeAccountId(authData.data?.steam_id) || ''
    const fallbackAccId = this.normalizeAccountId(accountId) || ''

    const tmpDir = path.join(Db.getDataRoot(), 'TitanTemp', 'cloudsave')
    if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true })
    const stamp = Date.now()
    const zipPath = path.join(tmpDir, `restore_${appId}_${stamp}.zip`)
    const stageDir = path.join(tmpDir, `restore_${appId}_${stamp}.stage`)

    try {
      // 不设总下载时长上限（兼容大存档慢速网络）；仅对连续 15 秒无任何数据到达判定网络超时
      const IDLE_TIMEOUT_MS = 15000
      const abortController = new AbortController()
      let idleTimedOut = false

      let headerTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
        idleTimedOut = true
        abortController.abort()
      }, IDLE_TIMEOUT_MS)

      let response: any
      try {
        response = await axios.get(directUrl, {
          responseType: 'stream',
          timeout: 0,
          signal: abortController.signal,
          headers: { 'User-Agent': 'TitanCore/2.0' }
        })
      } catch (reqErr: any) {
        if (idleTimedOut) throw new Error('ERR_CLOUD_DOWNLOAD_IDLE_TIMEOUT')
        throw reqErr
      } finally {
        if (headerTimer) {
          clearTimeout(headerTimer)
          headerTimer = null
        }
      }

      await new Promise<void>((resolve, reject) => {
        const writer = fs.createWriteStream(zipPath)
        const stream = response.data
        let settled = false
        let streamEnded = false
        let writerClosed = false
        let idleTimer: ReturnType<typeof setTimeout> | null = null

        const clearIdleTimer = () => {
          if (idleTimer) {
            clearTimeout(idleTimer)
            idleTimer = null
          }
        }

        const failAndCleanup = (err: any) => {
          if (settled) return
          settled = true
          clearIdleTimer()
          try { stream.destroy() } catch {}
          if (writerClosed) {
            reject(err)
            return
          }
          // 等待 WriteStream 真正触发 close 释放句柄，避免 Windows 下 catch 内 unlinkSync 报 EBUSY
          const fallbackTimer = setTimeout(() => reject(err), 1500)
          writer.once('close', () => {
            clearTimeout(fallbackTimer)
            reject(err)
          })
          try {
            if (!writer.destroyed) writer.destroy()
          } catch {
            clearTimeout(fallbackTimer)
            reject(err)
          }
        }

        const resetIdleTimer = () => {
          clearIdleTimer()
          idleTimer = setTimeout(() => {
            idleTimedOut = true
            try { abortController.abort() } catch {}
            failAndCleanup(new Error('ERR_CLOUD_DOWNLOAD_IDLE_TIMEOUT'))
          }, IDLE_TIMEOUT_MS)
        }

        writer.once('close', () => {
          writerClosed = true
        })

        stream.on('data', resetIdleTimer)
        stream.on('end', () => {
          streamEnded = true
          clearIdleTimer()
        })
        stream.on('aborted', () => {
          failAndCleanup(new Error(idleTimedOut ? 'ERR_CLOUD_DOWNLOAD_IDLE_TIMEOUT' : 'ERR_NETWORK_ERROR'))
        })
        stream.on('close', () => {
          if (!settled && !streamEnded) {
            failAndCleanup(new Error(idleTimedOut ? 'ERR_CLOUD_DOWNLOAD_IDLE_TIMEOUT' : 'ERR_NETWORK_ERROR'))
          }
        })
        stream.on('error', (err: any) => {
          failAndCleanup(idleTimedOut ? new Error('ERR_CLOUD_DOWNLOAD_IDLE_TIMEOUT') : err)
        })

        writer.on('finish', () => {
          if (settled) return
          if (!streamEnded) {
            failAndCleanup(new Error('ERR_NETWORK_ERROR'))
            return
          }
          settled = true
          clearIdleTimer()
          if (writerClosed) {
            resolve()
          } else {
            const onPostFinishErr = (err: any) => {
              writer.removeListener('close', onCloseResolve)
              reject(err)
            }
            const onCloseResolve = () => {
              writer.removeListener('error', onPostFinishErr)
              resolve()
            }
            writer.once('error', onPostFinishErr)
            writer.once('close', onCloseResolve)
          }
        })
        writer.on('error', (err: any) => {
          failAndCleanup(err)
        })

        if (stream.errored) {
          failAndCleanup(stream.errored)
          return
        }
        if (stream.destroyed && !stream.readableEnded) {
          failAndCleanup(new Error(idleTimedOut ? 'ERR_CLOUD_DOWNLOAD_IDLE_TIMEOUT' : 'ERR_NETWORK_ERROR'))
          return
        }

        resetIdleTimer()
        stream.pipe(writer)
      })

      if (!fs.existsSync(zipPath) || fs.statSync(zipPath).size === 0) {
        throw new Error('ERR_EMPTY_SAVE_ARCHIVE')
      }

      const steamPath = await this.resolveSteamPath()
      // batch61: 先解到临时 stage 目录，解压成功后才替换目标目录——恢复失败不再清空旧档
      if (fs.existsSync(stageDir)) fs.rmSync(stageDir, { recursive: true, force: true })

      await ArchiveService.extract(zipPath, stageDir)

      fs.unlinkSync(zipPath)

      // 兼容手工打包连带了最外层 <appId> 目录的情况
      let extractRoot = stageDir
      const stageEntries = fs.readdirSync(stageDir, { withFileTypes: true })
      if (stageEntries.length === 1 && stageEntries[0].isDirectory() && stageEntries[0].name === appStr) {
        extractRoot = path.join(stageDir, appStr)
      }

      const meta = this.readExtractArchiveMeta(stageDir, extractRoot)
      const archiveSource = this.parseSaveSource(meta.save_source)

      if (archiveSource !== 'cr') {
        const sourceSubpath = typeof meta.source_subpath === 'string' ? meta.source_subpath : undefined
        const patchTargetDir = this.resolvePatchRestoreDir(archiveSource, appStr, sourceSubpath)
        await this.replaceSaveDirAtomically(extractRoot, patchTargetDir, steamPath, '', appStr, true)
        fs.rmSync(stageDir, { recursive: true, force: true })
        return { success: true, msg: 'SUCCESS_CLOUD_RESTORED_PATCH', restoredAccountId: fallbackAccId || undefined } as any
      }

      if (this.isSteamRunning()) {
        throw new Error('ERR_STEAM_RUNNING')
      }

      // 跨账号恢复：优先写入当前界面选中的本机 Steam 账号目录，仅当未选中账号时兜底使用云端记录的归属 ID
      const targetAccountId = fallbackAccId || cloudSteamId
      if (!targetAccountId) {
        throw new Error('ERR_INVALID_ACCOUNT_OR_APP_ID')
      }
      const targetDir = this.getSaveRoot(steamPath, targetAccountId, appStr)
      const sourceAccountId = cloudSteamId || this.normalizeAccountId(meta.account_id || meta.steam_id) || ''
      if (sourceAccountId && sourceAccountId !== targetAccountId) {
        this.remapExtractedAccountSegments(extractRoot, sourceAccountId, targetAccountId)
      }

      // batch61: 解压已成功——统一走带备份原子替换（失败自动回滚旧档，无空窗损坏风险）
      await this.replaceSaveDirAtomically(extractRoot, targetDir, steamPath, targetAccountId, appStr, false)
      fs.rmSync(stageDir, { recursive: true, force: true })

      if (targetAccountId !== fallbackAccId) {
        return { success: true, msg: `SUCCESS_CLOUD_RESTORED_ALIGNED:${targetAccountId}`, restoredAccountId: targetAccountId } as any
      }
      return { success: true, msg: 'SUCCESS_CLOUD_RESTORED', restoredAccountId: targetAccountId } as any
    } catch (e: any) {
      try { fs.unlinkSync(zipPath) } catch {}
      try { if (fs.existsSync(stageDir)) fs.rmSync(stageDir, { recursive: true, force: true }) } catch {}
      Logger.error('CloudSaveService', '云存档下载恢复失败:', { accountId, appId, error: e?.message || e })
      return { success: false, msg: this.formatCloudError(e, 'ERR_CLOUD_RESTORE_FAILED') }
    }
  }

  // ================= 本地链：手动打包 =================
  static async manualPack(
    accountId: string,
    appId: string,
    saveSource?: SaveSourceId
  ): Promise<{ success: boolean; path?: string; msg?: string }> {
    let zipPath = ''

    try {
      const requestedSource = saveSource ? this.parseSaveSource(saveSource) : undefined
      const packed = await this.packSaveDir(accountId, appId, requestedSource)
      zipPath = packed.zipPath

      const win = this.getActiveWindow()
      if (!win) {
        return { success: false, msg: 'ERR_NO_WINDOW' }
      }

      const { filePath } = await dialog.showSaveDialog(win, {
        title: '保存存档备份',
        defaultPath: `TC-${appId}-local.zip`,
        filters: [{ name: 'ZIP 存档', extensions: ['zip'] }]
      })

      if (!filePath) {
        return { success: false, msg: 'ERR_CANCELLED' }
      }

      fs.copyFileSync(zipPath, filePath)

      return { success: true, path: filePath }
    } catch (e: any) {
      Logger.error('CloudSaveService', '手动打包存档失败:', { accountId, appId, error: e?.message || e })
      return { success: false, msg: this.formatCloudError(e, 'ERR_PACK_FAIL') }
    } finally {
      if (zipPath && fs.existsSync(zipPath)) {
        try { fs.unlinkSync(zipPath) } catch {}
      }
    }
  }

  // ================= 本地链：手动恢复 =================
  static async manualRestore(
    accountId: string,
    appId: string,
    preferredSource?: SaveSourceId
  ): Promise<{ success: boolean; msg: string }> {
    const appStr = String(appId ?? '').trim()
    if (!/^\d+$/.test(appStr)) {
      return { success: false, msg: 'ERR_INVALID_ACCOUNT_OR_APP_ID' }
    }

    const requestedSource = preferredSource ? this.parseSaveSource(preferredSource) : undefined
    if (requestedSource === 'cr' && this.isSteamRunning()) {
      return { success: false, msg: 'ERR_STEAM_RUNNING' }
    }

    const win = this.getActiveWindow()
    if (!win) return { success: false, msg: 'ERR_NO_WINDOW' }

    const { filePaths } = await dialog.showOpenDialog(win, {
      title: '选择存档备份文件',
      filters: [{ name: 'ZIP 存档', extensions: ['zip'] }],
      properties: ['openFile']
    })

    if (!filePaths || filePaths.length === 0) return { success: false, msg: 'ERR_CANCELLED' }

    const zipPath = filePaths[0]
    const tmpDir = path.join(Db.getDataRoot(), 'TitanTemp', 'cloudsave', `restore_${appStr}_${Date.now()}`)
    if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true })

    try {
      await ArchiveService.extract(zipPath, tmpDir)

      // 兼容用户手工压缩时多包了一层 <appId> 目录的情况
      let contentRoot = tmpDir
      const rootEntries = fs.readdirSync(tmpDir, { withFileTypes: true })
      if (rootEntries.length === 1 && rootEntries[0].isDirectory() && rootEntries[0].name === appStr) {
        contentRoot = path.join(tmpDir, appStr)
      }

      const meta = this.readExtractArchiveMeta(tmpDir, contentRoot)

      if (meta.app_id && String(meta.app_id) !== appStr) {
        throw new Error(`ERR_SAVE_MISMATCH:${meta.app_id}`)
      }

      const baseAccountId = this.normalizeAccountId(accountId) || ''
      const hasExplicitMetaSource = typeof meta.save_source === 'string' && meta.save_source.trim().length > 0
      const archiveSource: SaveSourceId = hasExplicitMetaSource
        ? this.parseSaveSource(meta.save_source)
        : (requestedSource && requestedSource !== 'cr' ? requestedSource : 'cr')

      if (archiveSource !== 'cr') {
        const sourceSubpath = typeof meta.source_subpath === 'string' ? meta.source_subpath : undefined
        const patchTargetDir = this.resolvePatchRestoreDir(archiveSource, appStr, sourceSubpath)
        await this.replaceSaveDirAtomically(contentRoot, patchTargetDir, null, '', appStr, true)
        return { success: true, msg: 'SUCCESS_CLOUD_RESTORED_PATCH', restoredAccountId: baseAccountId || undefined } as any
      }

      if (this.isSteamRunning()) {
        throw new Error('ERR_STEAM_RUNNING')
      }

      const metaAccountId = this.normalizeAccountId(meta.account_id || meta.steam_id) || ''

      // 跨账号恢复：优先写入当前界面的选中账号，仅未选账号时兜底读取包内原账号 ID
      const targetAccountId = baseAccountId || metaAccountId
      if (!targetAccountId) {
        throw new Error(`ERR_INVALID_ACCOUNT_OR_APP_ID: invalid accountId (${accountId})`)
      }
      const isDiffAccount = targetAccountId !== baseAccountId

      if (metaAccountId && metaAccountId !== targetAccountId) {
        this.remapExtractedAccountSegments(contentRoot, metaAccountId, targetAccountId)
      }

      const steamPath = await this.resolveSteamPath()
      const targetDir = this.getSaveRoot(steamPath, targetAccountId, appStr)
      await this.replaceSaveDirAtomically(contentRoot, targetDir, steamPath, targetAccountId, appStr, false)

      if (isDiffAccount) {
        return { success: true, msg: `SUCCESS_CLOUD_RESTORED_ALIGNED_LOCAL:${targetAccountId}`, restoredAccountId: targetAccountId } as any
      }
      return { success: true, msg: 'SUCCESS_CLOUD_RESTORED_LOCAL', restoredAccountId: targetAccountId } as any
    } catch (e: any) {
      return { success: false, msg: this.formatCloudError(e, 'ERR_CLOUD_RESTORE_FAILED') }
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }) } catch {}
    }
  }

  // ================= 本地链：清理全部候选 CR 根目录与账号别名下的指定 App 存档目录 =================
  private static async deleteLocalCrSaveDirs(
    steamPath: string | null | undefined,
    accountId: string,
    appId: string
  ): Promise<void> {
    const appStr = String(appId ?? '').trim()
    const aliases = this.getAccountFolderAliases(accountId)
    if (!/^\d+$/.test(appStr) || aliases.length === 0) {
      throw new Error('ERR_INVALID_ACCOUNT_OR_APP_ID')
    }

    const targets = new Set<string>()
    for (const crRoot of this.getCrRootCandidates(steamPath)) {
      for (const accFolder of aliases) {
        const candidate = path.join(crRoot, 'cloud_redirect', 'storage', accFolder, appStr)
        targets.add(candidate)
        targets.add(`${candidate}.bak61`)
      }
    }

    for (const dirPath of targets) {
      if (!fs.existsSync(dirPath)) continue
      try {
        await this.withRetry(() => fs.rmSync(dirPath, { recursive: true, force: true }), 3, 150)
      } catch {
        // Check existence below to decide if lock persists
      }
      if (fs.existsSync(dirPath)) {
        throw new Error('ERR_LOCAL_SAVE_LOCKED')
      }
    }
  }

  private static async deleteLocalPatchSaveDir(
    source: Exclude<SaveSourceId, 'cr'>,
    appId: string,
    sourceSubpath?: string
  ): Promise<void> {
    const appStr = String(appId ?? '').trim()
    if (!/^\d+$/.test(appStr)) {
      throw new Error('ERR_INVALID_ACCOUNT_OR_APP_ID')
    }
    const spec = this.getPatchSourceSpecs().find(s => s.id === source)
    if (!spec) return

    const targets = new Set<string>()
    if (spec.nestedAccountDir) {
      const explicitSub = typeof sourceSubpath === 'string' && /^\d+$/.test(sourceSubpath.trim())
        ? sourceSubpath.trim()
        : ''
      if (explicitSub) {
        const candidate = path.join(spec.baseDir, explicitSub, appStr)
        targets.add(candidate)
        targets.add(`${candidate}.bak61`)
      } else if (fs.existsSync(spec.baseDir)) {
        const matchedAccounts: string[] = []
        try {
          for (const entry of fs.readdirSync(spec.baseDir, { withFileTypes: true })) {
            if (!entry.isDirectory() || !/^\d+$/.test(entry.name)) continue
            const candidate = path.join(spec.baseDir, entry.name, appStr)
            if (fs.existsSync(candidate) || fs.existsSync(`${candidate}.bak61`)) {
              matchedAccounts.push(entry.name)
            }
          }
        } catch {}
        if (matchedAccounts.length > 1) {
          throw new Error('ERR_INVALID_ACCOUNT_OR_APP_ID')
        }
        if (matchedAccounts.length === 1) {
          const candidate = path.join(spec.baseDir, matchedAccounts[0], appStr)
          targets.add(candidate)
          targets.add(`${candidate}.bak61`)
        }
      }
    } else {
      const candidate = path.join(spec.baseDir, appStr)
      targets.add(candidate)
      targets.add(`${candidate}.bak61`)
    }

    for (const dirPath of targets) {
      if (!fs.existsSync(dirPath)) continue
      try {
        await this.withRetry(() => fs.rmSync(dirPath, { recursive: true, force: true }), 3, 150)
      } catch {
        // Check existence below to decide if lock persists
      }
      if (fs.existsSync(dirPath)) {
        throw new Error('ERR_LOCAL_SAVE_LOCKED')
      }
    }
  }

  // ================= 云存档链：删除（支持仅云端 / 仅本地 / 同时删除） =================
  static async deleteSave(
    appId: string,
    options?: { scope?: DeleteSaveScope; accountId?: string; saveSource?: SaveSourceId; sourceSubpath?: string }
  ): Promise<{ success: boolean; msg: string; partialCloudDeleted?: boolean }> {
    const appStr = String(appId ?? '').trim()
    if (!/^\d+$/.test(appStr)) {
      return { success: false, msg: 'ERR_INVALID_ACCOUNT_OR_APP_ID' }
    }

    const rawScope = options?.scope
    const scope: DeleteSaveScope = rawScope === 'local' || rawScope === 'both' ? rawScope : 'cloud'
    const needCloud = scope === 'cloud' || scope === 'both'
    const needLocal = scope === 'local' || scope === 'both'
    const targetSource = this.parseSaveSource(options?.saveSource)

    const serverUrl = getServerUrl()
    const token = getAuthToken()
    if (needCloud) {
      if (!serverUrl) return { success: false, msg: 'ERR_CLOUD_SERVER_NOT_CONFIGURED' }
      if (!token) return { success: false, msg: 'ERR_LOGIN_REQUIRED' }
    }

    let normAcc = ''
    if (needLocal && targetSource === 'cr') {
      if (this.isSteamRunning()) {
        return { success: false, msg: 'ERR_LOCAL_DELETE_STEAM_RUNNING' }
      }
      normAcc = this.normalizeAccountId(options?.accountId) || ''
      if (!normAcc) {
        return { success: false, msg: 'ERR_INVALID_ACCOUNT_OR_APP_ID' }
      }
    }

    // Dual deletion deletes cloud first so a network/auth failure never wipes the user's last local copy
    let cloudDeleted = false
    if (needCloud) {
      try {
        const res = await axios.post(
          `${serverUrl}/titan/cloudsave.php`,
          { action: 'delete', app_id: appStr },
          { headers: { 'X-Titan-Token': token, 'Content-Type': 'application/json' }, timeout: 15000 }
        )
        if (res.data?.code !== 200) {
          return { success: false, msg: res.data?.msg || 'ERR_CLOUD_DELETE_FAILED' }
        }
        cloudDeleted = true
      } catch (e: any) {
        return { success: false, msg: this.formatCloudError(e, 'ERR_NETWORK_ERROR') }
      }
    }

    if (needLocal) {
      try {
        if (targetSource !== 'cr') {
          await this.deleteLocalPatchSaveDir(targetSource, appStr, options?.sourceSubpath)
        } else {
          const steamPath = await this.resolveSteamPath()
          await this.deleteLocalCrSaveDirs(steamPath, normAcc, appStr)
        }
      } catch (e: any) {
        Logger.error('CloudSaveService', '删除本地存档失败:', { accountId: normAcc, appId: appStr, source: targetSource, error: e?.message || e })
        return {
          success: false,
          msg: this.formatCloudError(e, 'ERR_LOCAL_SAVE_LOCKED'),
          partialCloudDeleted: cloudDeleted
        }
      }
    }

    return { success: true, msg: 'SUCCESS_CLOUD_DELETED' }
  }

  // ================= 云存档链：列表 =================
  static async listCloudSaves(): Promise<any> {
    const serverUrl = getServerUrl()
    const token = getAuthToken()
    if (!serverUrl || !token) {
      return { code: 0, error: true, data: { apps: [], quota: {} } }
    }

    try {
      const res = await titanFetch(`${serverUrl}/titan/cloudsave.php`, {
        method: 'POST',
        headers: { 'X-Titan-Token': token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'list' }),
        timeout: 8000
      })
      const data = await res.json().catch(() => null)
      if (!data || typeof data !== 'object') {
        return { code: 0, error: true, data: { apps: [], quota: {} } }
      }
      return data
    } catch (e: any) {
      Logger.warn('CloudSaveService', '拉取云存档列表失败:', e?.message || e)
      return { code: 0, error: true, data: { apps: [], quota: {} } }
    }
  }

  // ================= 工具方法 =================
  private static copyDir(src: string, dest: string): void {
    fs.mkdirSync(dest, { recursive: true })
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
      const s = path.join(src, entry.name)
      const d = path.join(dest, entry.name)
      if (entry.isDirectory()) this.copyDir(s, d)
      else fs.copyFileSync(s, d)
    }
  }

  // ================= TC-CR 自有网盘全自动同步配置底座 =================

  private static activeOAuthServer: http.Server | null = null
  private static activeOAuthAbort: (() => void) | null = null
  private static reconcileInFlight: Promise<any> | null = null

  private static readonly ONEDRIVE_CLIENT_ID = process.env.TITAN_ONEDRIVE_CLIENT_ID || ''
  private static readonly ONEDRIVE_CLIENT_SECRET = process.env.TITAN_ONEDRIVE_CLIENT_SECRET || ''
  private static readonly ONEDRIVE_SCOPE = 'Files.ReadWrite offline_access'
  private static readonly ONEDRIVE_REDIRECT_URI = 'http://localhost:53682/'
  private static readonly ONEDRIVE_AUTH_URL = 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize'
  private static readonly ONEDRIVE_TOKEN_URL = 'https://login.microsoftonline.com/common/oauth2/v2.0/token'

  private static getCurrentTcUserId(): string {
    try {
      const ticket = Db.getEncrypted<any>('auth_ticket')
      if (ticket?.userId) {
        return String(ticket.userId).trim()
      }
      const up = Db.get<any>('user_profile')
      const raw = up?.id ?? up?.user_id ?? up?.uid ?? ''
      return String(raw || '').trim()
    } catch {
      return ''
    }
  }

  private static getProfileCacheKey(uid?: string): string {
    const clean = String(uid || '').trim()
    return clean ? `cr_auto_profile_cache:u_${clean}` : 'cr_auto_profile_cache:u_guest'
  }

  private static readUserProviderCache(
    uid: string,
    provider: string
  ): { provider: string; sync_path: string; cred_file: string; cred_json: string; updated_at: number } | null {
    const normProvider = provider === 'dav' ? 'webdav' : String(provider || '').toLowerCase().trim()
    const key = this.getProfileCacheKey(uid)
    const store = Db.getEncrypted<any>(key)
    if (store && typeof store === 'object' && store.providers && typeof store.providers === 'object') {
      const hit = store.providers[normProvider]
      if (hit && typeof hit === 'object') {
        return {
          provider: String(hit.provider || normProvider),
          sync_path: String(hit.sync_path || ''),
          cred_file: String(hit.cred_file || ''),
          cred_json: String(hit.cred_json || ''),
          updated_at: Number(hit.updated_at || 0)
        }
      }
    }
    // Safe one-way migration from pre-UID global cr_auto_profile_cache ONLY if no conflicting owner_uid exists
    const legacy = Db.getEncrypted<any>('cr_auto_profile_cache')
    if (legacy && typeof legacy === 'object' && legacy.provider) {
      const { configDir } = this.resolveCrConfigDir()
      const meta = this.readSyncMeta(configDir)
      if (!meta.owner_uid || !uid || meta.owner_uid === uid) {
        const legProv = legacy.provider === 'dav' ? 'webdav' : String(legacy.provider || '').toLowerCase().trim()
        this.writeUserProviderCache(uid, {
          provider: legProv,
          sync_path: String(legacy.sync_path || ''),
          cred_file: String(legacy.cred_file || ''),
          cred_json: String(legacy.cred_json || '')
        })
        if (uid) {
          Db.setEncrypted('cr_auto_profile_cache', null)
        }
        if (legProv === normProvider) {
          return {
            provider: legProv,
            sync_path: String(legacy.sync_path || ''),
            cred_file: String(legacy.cred_file || ''),
            cred_json: String(legacy.cred_json || ''),
            updated_at: Math.floor(Date.now() / 1000)
          }
        }
      }
    }
    if (uid) {
      const guestStore = Db.getEncrypted<any>('cr_auto_profile_cache:u_guest')
      if (guestStore && typeof guestStore === 'object' && guestStore.providers && typeof guestStore.providers === 'object') {
        const { configDir } = this.resolveCrConfigDir()
        const meta = this.readSyncMeta(configDir)
        if (!meta.owner_uid || meta.owner_uid === uid) {
          for (const entry of Object.values<any>(guestStore.providers)) {
            if (entry?.provider) {
              this.writeUserProviderCache(uid, {
                provider: String(entry.provider),
                sync_path: String(entry.sync_path || ''),
                cred_file: String(entry.cred_file || ''),
                cred_json: String(entry.cred_json || '')
              })
            }
          }
          Db.setEncrypted('cr_auto_profile_cache:u_guest', null)
          const migratedHit = guestStore.providers[normProvider]
          if (migratedHit && typeof migratedHit === 'object') {
            return {
              provider: String(migratedHit.provider || normProvider),
              sync_path: String(migratedHit.sync_path || ''),
              cred_file: String(migratedHit.cred_file || ''),
              cred_json: String(migratedHit.cred_json || ''),
              updated_at: Number(migratedHit.updated_at || 0)
            }
          }
        }
      }
    }
    return null
  }

  private static writeUserProviderCache(
    uid: string,
    entry: { provider: string; sync_path: string; cred_file: string; cred_json: string }
  ): void {
    const normProvider = entry.provider === 'dav' ? 'webdav' : String(entry.provider || '').toLowerCase().trim()
    if (!normProvider) return
    const key = this.getProfileCacheKey(uid)
    const prev = Db.getEncrypted<any>(key)
    const nextStore = {
      uid: String(uid || ''),
      active: normProvider,
      providers: {
        ...(prev?.providers && typeof prev.providers === 'object' ? prev.providers : {}),
        [normProvider]: {
          provider: normProvider,
          sync_path: String(entry.sync_path || ''),
          cred_file: String(entry.cred_file || ''),
          cred_json: String(entry.cred_json || ''),
          updated_at: Math.floor(Date.now() / 1000)
        }
      }
    }
    Db.setEncrypted(key, nextStore)
  }

  static clearSessionSyncState(): void {
    this.reconcileInFlight = null
    try {
      Db.setEncrypted('cr_auto_profile_cache', null)
    } catch {}
  }

  private static atomicWriteUtf8(filePath: string, content: string): void {
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    const uniq = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}`
    const tmp = `${filePath}.${uniq}.tmp`
    try {
      fs.writeFileSync(tmp, content, { encoding: 'utf8', mode: 0o600 })
      fs.renameSync(tmp, filePath)
    } catch (e) {
      try {
        if (fs.existsSync(tmp)) fs.unlinkSync(tmp)
      } catch {}
      throw e
    }
  }

  private static resolveCrConfigDir(): { stateRoot: string; configDir: string } {
    let stateRoot = this.getCrRoot(SteamDetector.lastDetectedPath || undefined)
    if (!stateRoot) {
      stateRoot = ModeSwitchService.ostDir
    }
    return {
      stateRoot,
      configDir: path.join(stateRoot, 'cloud_redirect')
    }
  }

  private static readCrConfigJson(configDir: string): Record<string, any> {
    const base: Record<string, any> = { cloud_redirect: true }
    const cfgPath = path.join(configDir, 'config.json')
    try {
      if (fs.existsSync(cfgPath)) {
        const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'))
        if (parsed && typeof parsed === 'object') {
          return { ...base, ...parsed }
        }
      }
    } catch {}
    return base
  }

  private static writeCrConfigJson(configDir: string, cfg: Record<string, any>): void {
    const cfgPath = path.join(configDir, 'config.json')
    this.atomicWriteUtf8(cfgPath, JSON.stringify(cfg, null, 2))
  }

  private static detectLocalSyncFolders(): Array<{ label: string; path: string; kind: string }> {
    const out: Array<{ label: string; path: string; kind: string }> = []
    const seen = new Set<string>()
    const home = os.homedir()

    const add = (kind: string, label: string, parentDir: string) => {
      if (!parentDir) return
      try {
        const cleanParent = path.resolve(parentDir)
        if (!fs.existsSync(cleanParent) || !fs.statSync(cleanParent).isDirectory()) return
        const target = path.join(cleanParent, 'TitanSaveSync')
        const key = target.toLowerCase()
        if (seen.has(key)) return
        seen.add(key)
        out.push({ kind, label, path: target })
      } catch {}
    }

    for (const k of ['OneDriveConsumer', 'OneDrive', 'OneDriveCommercial']) {
      if (process.env[k]) add('onedrive', 'OneDrive 同步目录', process.env[k]!)
    }
    for (const nut of [
      path.join(home, 'Nutstore', '1', '我的坚果云'),
      path.join(home, 'Documents', '我的坚果云'),
      'D:\\我的坚果云',
      'E:\\我的坚果云'
    ]) {
      add('jianguoyun', '坚果云同步目录（免应用密码）', nut)
    }
    for (const bd of [path.join(home, 'BaiduNetdiskSync'), 'D:\\BaiduNetdiskSync']) {
      add('baidu', '百度网盘同步空间', bd)
    }
    add('aliyun', '阿里云盘同步盘', path.join(home, 'AliyunDrive'))
    return out
  }

  private static ensureCrCliReady(stateRoot: string): string {
    const cliPath = path.join(stateRoot, 'cloud_redirect_cli.exe')
    let cachedCli = ModeSwitchService.findInDir(ModeSwitchService.toolsDir, 'cloud_redirect_cli.exe')
    if (!cachedCli || !fs.existsSync(cachedCli)) {
      ModeSwitchService.tryExtractToolsCache()
      cachedCli = ModeSwitchService.findInDir(ModeSwitchService.toolsDir, 'cloud_redirect_cli.exe')
    }
    if (cachedCli && fs.existsSync(cachedCli)) {
      let needsCopy = !fs.existsSync(cliPath)
      if (!needsCopy) {
        try {
          if (fs.statSync(cachedCli).size !== fs.statSync(cliPath).size) needsCopy = true
        } catch {
          needsCopy = true
        }
      }
      if (needsCopy) {
        try {
          if (!fs.existsSync(stateRoot)) fs.mkdirSync(stateRoot, { recursive: true })
          fs.copyFileSync(cachedCli, cliPath)
        } catch {}
      }
    }
    return cliPath
  }

  private static classifyCrCliError(
    err: any,
    fallbackDetail = ''
  ): { code: 'CLI_EPERM' | 'CLI_MISSING' | 'CLI_EXEC_FAIL'; detail: string } {
    const errCode = String(err?.code || '').toUpperCase()
    const msg = String(err?.message || '')
    if (errCode === 'EPERM' || errCode === 'EACCES' || /\b(EPERM|EACCES)\b/i.test(msg)) {
      return { code: 'CLI_EPERM', detail: errCode || 'EPERM' }
    }
    if (errCode === 'ENOENT' || /\bENOENT\b/i.test(msg)) {
      return { code: 'CLI_MISSING', detail: errCode || 'ENOENT' }
    }
    const detail = String(fallbackDetail || msg || errCode || 'CLI_EXEC_FAIL').trim().slice(0, 240)
    return { code: 'CLI_EXEC_FAIL', detail: detail || 'CLI_EXEC_FAIL' }
  }

  private static formatCrCliErrorMsg(
    code: 'CLI_EPERM' | 'CLI_MISSING' | 'CLI_EXEC_FAIL',
    detail?: string
  ): string {
    if (code === 'CLI_EPERM') {
      return '云存档诊断工具 (cloud_redirect_cli.exe) 启动被系统拦截或无权限 (EPERM)，请将 TitanCore 与工具目录加入安全软件/Windows Defender 白名单，或到设置页点一次“环境修复”。'
    }
    if (code === 'CLI_MISSING') {
      return '未找到 cloud_redirect_cli.exe 诊断工具，请到设置页点一次“环境修复”更新工具包。'
    }
    return `云存档诊断工具 (cloud_redirect_cli.exe) 运行异常${detail ? `（${detail}）` : ''}，请到设置页点一次“环境修复”或重试。`
  }

  private static runCrCliAuthStatus(
    stateRoot: string,
    provider: string
  ): Promise<{
    ok: boolean
    error?: string
    cliErrorCode?: 'CLI_EPERM' | 'CLI_MISSING' | 'CLI_EXEC_FAIL'
    cliErrorDetail?: string
  }> {
    const cliPath = this.ensureCrCliReady(stateRoot)
    if (!fs.existsSync(cliPath)) {
      return Promise.resolve({
        ok: false,
        cliErrorCode: 'CLI_MISSING',
        cliErrorDetail: 'ENOENT',
        error: 'CLI_MISSING'
      })
    }
    return new Promise((resolve) => {
      try {
        execFile(
          cliPath,
          ['auth-status', provider],
          {
            cwd: stateRoot,
            timeout: 10000,
            windowsHide: true,
            env: { ...process.env, CR_STATE_DIR: stateRoot }
          },
          (err, stdout, stderr) => {
            try {
              const lines = String(stdout || '').trim().split(/\r?\n/)
              for (let i = lines.length - 1; i >= 0; i--) {
                const line = lines[i].trim()
                if (line.startsWith('{') && line.endsWith('}')) {
                  const j = JSON.parse(line)
                  resolve({ ok: !!j.authenticated, error: j.error || '' })
                  return
                }
              }
            } catch {}
            const classified = this.classifyCrCliError(err, String(stderr || stdout || '').trim())
            console.warn('[CloudSaveService] runCrCliAuthStatus failed:', classified.code, classified.detail)
            resolve({
              ok: false,
              cliErrorCode: classified.code,
              cliErrorDetail: classified.detail,
              error: classified.detail
            })
          }
        )
      } catch (syncErr: any) {
        const classified = this.classifyCrCliError(syncErr)
        console.warn('[CloudSaveService] runCrCliAuthStatus spawn threw:', classified.code, classified.detail)
        resolve({
          ok: false,
          cliErrorCode: classified.code,
          cliErrorDetail: classified.detail,
          error: classified.detail
        })
      }
    })
  }

  static async getAutoCloudConfig() {
    const { stateRoot, configDir } = this.resolveCrConfigDir()
    const cfg = this.readCrConfigJson(configDir)
    const provider = String(cfg.provider || 'local').toLowerCase().trim() || 'local'
    const syncPath = String(cfg.sync_path || '')
    let webdavUrl = String(cfg.webdav_url || '')
    let webdavUser = String(cfg.webdav_user || '')

    const credFileMap: Record<string, string> = {
      webdav: 'webdav_credentials.json',
      dav: 'webdav_credentials.json',
      onedrive: 'onedrive_tokens.json'
    }
    const credFile = credFileMap[provider] || ''
    const credFullPath = credFile ? path.join(configDir, credFile) : ''
    let hasCredentials = false

    if (provider === 'local' || provider === 'none') {
      hasCredentials = true
    } else if (provider === 'folder') {
      hasCredentials = !!syncPath && fs.existsSync(syncPath)
    } else if (credFullPath && fs.existsSync(credFullPath)) {
      try {
        const rawBuf = fs.readFileSync(credFullPath)
        hasCredentials = rawBuf.length > 2
        // Legacy plaintext JSON fallback before DLL/CLI converts to DPAPI
        if (rawBuf.length > 2 && rawBuf[0] === 0x7b && (provider === 'webdav' || provider === 'dav')) {
          const parsed = JSON.parse(rawBuf.toString('utf8'))
          if (!webdavUrl && parsed.url) webdavUrl = String(parsed.url)
          if (!webdavUser && parsed.username) webdavUser = String(parsed.username)
        }
      } catch {}
    }

    let authenticated = hasCredentials
    let authError = ''
    let cliErrorCode: '' | 'CLI_EPERM' | 'CLI_MISSING' | 'CLI_EXEC_FAIL' = ''
    let cliErrorDetail = ''
    if (provider !== 'local' && provider !== 'none' && provider !== 'folder' && hasCredentials) {
      const cliRes = await this.runCrCliAuthStatus(stateRoot, provider)
      if (cliRes.cliErrorCode) {
        cliErrorCode = cliRes.cliErrorCode
        cliErrorDetail = cliRes.cliErrorDetail || ''
      } else {
        authenticated = cliRes.ok
        authError = cliRes.error || ''
      }
    }

    const uid = this.getCurrentTcUserId()
    const hasSavedWebdav = Boolean(
      cfg.webdav_url &&
        (fs.existsSync(path.join(configDir, 'webdav_credentials.json')) || this.readUserProviderCache(uid, 'webdav')?.cred_json)
    )

    return {
      provider: provider === 'dav' ? 'webdav' : provider,
      syncPath,
      webdavUrl,
      webdavUser,
      hasCredentials,
      hasSavedWebdav,
      authenticated,
      authError,
      cliErrorCode,
      cliErrorDetail,
      steamRunning: WinNative.isProcessRunning('steam.exe'),
      hasCrDll: fs.existsSync(path.join(stateRoot, 'cloud_redirect.dll')),
      detectedSyncDirs: this.detectLocalSyncFolders()
    }
  }

  static async pickAutoSyncDirectory(): Promise<{ canceled: boolean; path: string }> {
    const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0]
    const res = await dialog.showOpenDialog(win, {
      title: '选择网盘同步文件夹（如 OneDrive / 我的坚果云 / 百度同步空间）',
      properties: ['openDirectory', 'createDirectory']
    })
    if (res.canceled || !res.filePaths?.[0]) {
      return { canceled: true, path: '' }
    }
    return { canceled: false, path: res.filePaths[0] }
  }

  static async saveAutoFolderProvider(syncPath: string): Promise<{ success: boolean; msg?: string; steamRunning?: boolean }> {
    const clean = String(syncPath || '').trim()
    if (!clean) return { success: false, msg: '请选择有效的同步文件夹路径' }
    try {
      fs.mkdirSync(clean, { recursive: true })
      const { configDir } = this.resolveCrConfigDir()
      const cfg = this.readCrConfigJson(configDir)
      cfg.cloud_redirect = true
      cfg.provider = 'folder'
      cfg.sync_path = clean
      this.writeCrConfigJson(configDir, cfg)
      this.recordLocalLogicalProfile(configDir, 'folder', clean, '', '')
      return { success: true, steamRunning: WinNative.isProcessRunning('steam.exe') }
    } catch (e: any) {
      return { success: false, msg: e?.message || '无法创建或写入同步目录' }
    }
  }

  static async testAutoWebDav(input: { url: string; username: string; password: string }): Promise<{ success: boolean; msg: string }> {
    let u = String(input?.url || '').trim()
    const username = String(input?.username || '').trim()
    const password = String(input?.password || '').trim()

    if (!u) return { success: false, msg: 'WebDAV 服务器地址不能为空' }
    if (!/^https?:\/\//i.test(u)) return { success: false, msg: '服务器地址需以 https:// 或 http:// 开头' }
    if (!u.endsWith('/')) u += '/'

    // If password left blank and credentials already exist, delegate check to CLI (DPAPI-aware)
    if (!password) {
      const { stateRoot, configDir } = this.resolveCrConfigDir()
      if (fs.existsSync(path.join(configDir, 'webdav_credentials.json'))) {
        const cliRes = await this.runCrCliAuthStatus(stateRoot, 'webdav')
        if (cliRes.ok) return { success: true, msg: '已保存的加密凭据验证通过' }
        if (cliRes.cliErrorCode) {
          return { success: false, msg: this.formatCrCliErrorMsg(cliRes.cliErrorCode, cliRes.cliErrorDetail) }
        }
      }
      return { success: false, msg: '请输入 WebDAV 密码 / 坚果云 16 位应用密码' }
    }

    const target = u.toLowerCase().endsWith('/cloudredirect/') ? u : `${u}CloudRedirect/`
    const authHeader = username
      ? 'Basic ' + Buffer.from(`${username}:${password}`, 'utf8').toString('base64')
      : ''

    const reqOnce = async (method: string) => {
      return await axios.request({
        method: method as any,
        url: target,
        timeout: 15000,
        validateStatus: () => true,
        headers: {
          ...(authHeader ? { Authorization: authHeader } : {}),
          ...(method === 'PROPFIND' ? { Depth: '0' } : {})
        }
      })
    }

    try {
      const r = await reqOnce('PROPFIND')
      if (r.status === 401 || r.status === 403) {
        if (u.toLowerCase().includes('jianguoyun.com')) {
          return {
            success: false,
            msg: '坚果云鉴权失败（401）：请填写坚果云「客户端 → 账号设置 → 第三方应用管理」里生成的 16 位应用密码，不能填登录密码'
          }
        }
        return { success: false, msg: `账号或应用密码不正确（HTTP ${r.status}）` }
      }
      if (r.status === 207 || r.status === 200) {
        return { success: true, msg: '连接与目录权限验证通过' }
      }
      if (r.status === 404) {
        const mk = await reqOnce('MKCOL')
        if ([200, 201, 204, 405].includes(mk.status)) {
          return { success: true, msg: '连接通过，已自动创建 CloudRedirect 同步目录' }
        }
        if (mk.status === 401 || mk.status === 403) {
          return { success: false, msg: `无目录写入权限（HTTP ${mk.status}），请确认应用密码权限` }
        }
        return { success: false, msg: `创建远端目录返回异常状态码 HTTP ${mk.status}` }
      }
      return { success: false, msg: `服务器返回异常状态码 HTTP ${r.status}` }
    } catch (e: any) {
      return { success: false, msg: `无法连接到服务器：${e?.message || '网络异常'}` }
    }
  }

  static async saveAutoWebDavProvider(input: {
    url: string
    username: string
    password: string
  }): Promise<{ success: boolean; msg?: string; needsReauthForTcSync?: boolean; steamRunning?: boolean }> {
    let url = String(input?.url || '').trim()
    const username = String(input?.username || '').trim()
    const password = String(input?.password || '').trim()
    if (!url) return { success: false, msg: '服务器地址不能为空' }
    if (!url.endsWith('/')) url += '/'

    const { stateRoot, configDir } = this.resolveCrConfigDir()
    const credPath = path.join(configDir, 'webdav_credentials.json')
    const cfg = this.readCrConfigJson(configDir)
    const uid = this.getCurrentTcUserId()
    const prevCache = this.readUserProviderCache(uid, 'webdav')

    let cachedCredJson = ''
    let needsReauthForTcSync = false

    const canReuseDiskOrCache =
      !password &&
      String(cfg.webdav_url || '') === url &&
      String(cfg.webdav_user || '') === username &&
      (fs.existsSync(credPath) || Boolean(prevCache?.cred_json))

    if (!canReuseDiskOrCache && !password && prevCache?.cred_json) {
      // Allow seamless switching back to cached WebDAV if URL/user matches cached entry even after using OneDrive/Folder
      try {
        const parsed = JSON.parse(prevCache.cred_json)
        if (String(parsed.url || '') === url && String(parsed.username || '') === username && parsed.password) {
          const testRes = await this.testAutoWebDav({ url, username, password: String(parsed.password) })
          if (!testRes.success) return { success: false, msg: testRes.msg }
          cachedCredJson = prevCache.cred_json
          this.atomicWriteUtf8(credPath, cachedCredJson)
        }
      } catch {}
    }

    if (!cachedCredJson) {
      if (!canReuseDiskOrCache) {
        const testRes = await this.testAutoWebDav({ url, username, password })
        if (!testRes.success) return { success: false, msg: testRes.msg }

        cachedCredJson = JSON.stringify({ url, username, password, auth: 'basic' }, null, 2)
        this.atomicWriteUtf8(credPath, cachedCredJson)
      } else {
        // Reusing saved DPAPI credentials or cached entry on unchanged URL/user
        if (prevCache?.cred_json) {
          cachedCredJson = prevCache.cred_json
          if (!fs.existsSync(credPath)) {
            this.atomicWriteUtf8(credPath, cachedCredJson)
          }
          try {
            const parsed = JSON.parse(cachedCredJson)
            if (parsed.password) {
              const testRes = await this.testAutoWebDav({ url, username, password: String(parsed.password) })
              if (!testRes.success) return { success: false, msg: testRes.msg }
            }
          } catch {}
        } else {
          // Legacy DPAPI-only credPath without plaintext cache: validate via CLI
          const cliCheck = await this.runCrCliAuthStatus(stateRoot, 'webdav')
          if (!cliCheck.ok) {
            if (cliCheck.cliErrorCode) {
              return { success: false, msg: this.formatCrCliErrorMsg(cliCheck.cliErrorCode, cliCheck.cliErrorDetail) }
            }
            return { success: false, msg: cliCheck.error || '已保存的加密凭据验证未通过，请重新输入密码' }
          }
          needsReauthForTcSync = Boolean(uid)
        }
      }
    }

    cfg.cloud_redirect = true
    cfg.provider = 'webdav'
    cfg.webdav_url = url
    cfg.webdav_user = username
    cfg.token_paths = { ...(cfg.token_paths || {}), webdav: credPath }
    this.writeCrConfigJson(configDir, cfg)

    // Immediately trigger C++ CLI once if present so plaintext JSON upgrades in-place to Windows DPAPI
    await this.runCrCliAuthStatus(stateRoot, 'webdav')

    if (cachedCredJson) {
      this.recordLocalLogicalProfile(configDir, 'webdav', '', 'webdav_credentials.json', cachedCredJson)
    } else {
      const meta = this.readSyncMeta(configDir)
      meta.locally_disabled = false
      if (uid) meta.owner_uid = uid
      this.saveSyncMeta(configDir, meta)
    }

    return {
      success: true,
      needsReauthForTcSync,
      steamRunning: WinNative.isProcessRunning('steam.exe')
    }
  }

  static cancelAutoOneDriveAuth(): void {
    if (this.activeOAuthAbort) {
      try { this.activeOAuthAbort() } catch {}
      this.activeOAuthAbort = null
    }
    if (this.activeOAuthServer) {
      try { this.activeOAuthServer.close() } catch {}
      this.activeOAuthServer = null
    }
  }

  static async authorizeAutoOneDrive(): Promise<{ success: boolean; msg?: string; steamRunning?: boolean }> {
    // Clean up any dangling listener on port 53682 first to prevent EADDRINUSE deadlock
    this.cancelAutoOneDriveAuth()

    const state = crypto.randomBytes(16).toString('hex')

    let code: string
    try {
      code = await new Promise<string>((resolve, reject) => {
        let settled = false
        const finish = (err?: Error, authCode?: string) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          this.activeOAuthAbort = null
          if (this.activeOAuthServer) {
            try { this.activeOAuthServer.close() } catch {}
            this.activeOAuthServer = null
          }
          if (err) reject(err)
          else resolve(authCode || '')
        }

        const timer = setTimeout(() => {
          finish(new Error('等待浏览器登录超时（3 分钟），请重试'))
        }, 180000)

        this.activeOAuthAbort = () => finish(new Error('已取消 OneDrive 授权'))

        const srv = http.createServer((req, res) => {
          try {
            const reqUrl = new URL(req.url || '/', this.ONEDRIVE_REDIRECT_URI)
            const errParam = reqUrl.searchParams.get('error')
            if (errParam) {
              res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
              res.end('<html><body style="background:#0e1117;color:#e6edf3;font-family:sans-serif;text-align:center;padding:60px;"><h2>授权未完成</h2><p>可关闭此页面并返回 TitanCore 重试。</p></body></html>')
              finish(new Error(`微软授权未完成：${errParam}`))
              return
            }
            if (reqUrl.searchParams.get('state') !== state) {
              res.writeHead(400)
              res.end('Invalid state')
              return
            }
            const gotCode = reqUrl.searchParams.get('code') || ''
            if (!gotCode) {
              res.writeHead(400)
              res.end('Missing code')
              return
            }
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
            res.end('<html><body style="background:#0e1117;color:#e6edf3;font-family:Microsoft YaHei,sans-serif;text-align:center;padding:64px;"><div style="max-width:420px;margin:0 auto;padding:32px;border:1px solid #262d38;border-radius:16px;background:#161b22;"><div style="font-size:42px;color:#10b981;margin-bottom:10px;">✓</div><h2>OneDrive 授权成功</h2><p style="color:#8b949e;">请关闭此网页，返回 TitanCore 客户端。</p></div></body></html>')
            finish(undefined, gotCode)
          } catch (e: any) {
            finish(e)
          }
        })

        srv.on('error', (err: any) => {
          if (err?.code === 'EADDRINUSE') {
            finish(new Error('本地回调端口 53682 被其他程序占用，请关闭其他 rclone/OneDrive 授权工具后重试'))
          } else {
            finish(err)
          }
        })

        this.activeOAuthServer = srv
        srv.listen(53682, '127.0.0.1', () => {
          const params = new URLSearchParams({
            client_id: this.ONEDRIVE_CLIENT_ID,
            response_type: 'code',
            redirect_uri: this.ONEDRIVE_REDIRECT_URI,
            scope: this.ONEDRIVE_SCOPE,
            state,
            prompt: 'select_account'
          })
          shell.openExternal(`${this.ONEDRIVE_AUTH_URL}?${params.toString()}`).catch((e) => finish(e))
        })
      })
    } catch (e: any) {
      return { success: false, msg: e?.message || 'OneDrive 授权已取消' }
    }

    try {
      const form = new URLSearchParams({
        client_id: this.ONEDRIVE_CLIENT_ID,
        client_secret: this.ONEDRIVE_CLIENT_SECRET,
        code,
        redirect_uri: this.ONEDRIVE_REDIRECT_URI,
        grant_type: 'authorization_code',
        scope: this.ONEDRIVE_SCOPE
      })
      const tokenRes = await axios.post(this.ONEDRIVE_TOKEN_URL, form.toString(), {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        timeout: 25000
      })
      const tok = tokenRes.data
      if (!tok?.refresh_token || !tok?.access_token) {
        return { success: false, msg: '未获取到有效的 OneDrive refresh_token' }
      }

      const { stateRoot, configDir } = this.resolveCrConfigDir()
      const credPath = path.join(configDir, 'onedrive_tokens.json')
      const tokenPayload = JSON.stringify(
        {
          access_token: tok.access_token,
          refresh_token: tok.refresh_token,
          expires_at: Math.floor(Date.now() / 1000) + Number(tok.expires_in || 3600)
        },
        null,
        2
      )
      this.atomicWriteUtf8(credPath, tokenPayload)

      const cfg = this.readCrConfigJson(configDir)
      cfg.cloud_redirect = true
      cfg.provider = 'onedrive'
      cfg.token_paths = { ...(cfg.token_paths || {}), onedrive: credPath }
      this.writeCrConfigJson(configDir, cfg)

      // Trigger C++ CLI once so plaintext JSON upgrades in-place to Windows DPAPI
      await this.runCrCliAuthStatus(stateRoot, 'onedrive')

      this.recordLocalLogicalProfile(configDir, 'onedrive', '', 'onedrive_tokens.json', tokenPayload)

      return { success: true, steamRunning: WinNative.isProcessRunning('steam.exe') }
    } catch (e: any) {
      return { success: false, msg: `换取 OneDrive 令牌失败：${e?.message || '网络超时（若直连缓慢可改用同步文件夹模式）'}` }
    }
  }

  static async disableAutoCloudProvider(): Promise<{ success: boolean; steamRunning: boolean }> {
    const { configDir } = this.resolveCrConfigDir()
    const cfg = this.readCrConfigJson(configDir)
    cfg.cloud_redirect = true
    cfg.provider = 'local'
    this.writeCrConfigJson(configDir, cfg)

    const meta = this.readSyncMeta(configDir)
    meta.locally_disabled = true
    meta.updated_at = Math.floor(Date.now() / 1000)
    this.saveSyncMeta(configDir, meta)

    return { success: true, steamRunning: WinNative.isProcessRunning('steam.exe') }
  }

  private static hasLocalCrStorageAccounts(configDir: string): boolean {
    try {
      const storageDir = path.join(configDir, 'storage')
      if (!fs.existsSync(storageDir)) return false
      return fs.readdirSync(storageDir, { withFileTypes: true }).some(e => e.isDirectory() && /^\d+$/.test(e.name))
    } catch {
      return false
    }
  }

  static async verifyAutoCloudLive(): Promise<{
    success: boolean
    code: 'NOT_ENABLED' | 'FOLDER_MISSING' | 'FOLDER_OK' | 'FOLDER_ERR' | 'CLI_MISSING' | 'CLI_EPERM' | 'CLI_EXEC_FAIL' | 'LIVE_OK' | 'LIVE_OK_FRESH_PC' | 'LIVE_FAIL'
    remoteAppCount?: number
    params?: Record<string, string | number>
    msg: string
  }> {
    const { stateRoot, configDir } = this.resolveCrConfigDir()
    const cfg = this.readCrConfigJson(configDir)
    const provider = String(cfg.provider || 'local').toLowerCase().trim()

    if (!provider || provider === 'local' || provider === 'none') {
      return { success: false, code: 'NOT_ENABLED', msg: '当前处于纯本地隔离模式，尚未启用远端网盘' }
    }
    if (provider === 'folder') {
      const syncPath = String(cfg.sync_path || '').trim()
      if (!syncPath || !fs.existsSync(syncPath)) {
        return { success: false, code: 'FOLDER_MISSING', params: { path: syncPath || '-' }, msg: `同步目录不存在或无法访问：${syncPath || '(未设置)'}` }
      }
      try {
        const probe = path.join(syncPath, `.tc_probe_${Date.now()}`)
        fs.writeFileSync(probe, 'ok')
        fs.unlinkSync(probe)
        return { success: true, code: 'FOLDER_OK', params: { path: syncPath }, msg: `本机同步目录读写正常：${syncPath}` }
      } catch (e: any) {
        return { success: false, code: 'FOLDER_ERR', params: { detail: e?.message || '' }, msg: `同步目录无法写入：${e?.message || '权限不足'}` }
      }
    }

    const cliPath = this.ensureCrCliReady(stateRoot)
    const verifyFreshPcDirectly = async (): Promise<{
      success: boolean
      code: 'LIVE_OK_FRESH_PC' | 'CLI_MISSING' | 'CLI_EPERM' | 'CLI_EXEC_FAIL' | 'LIVE_FAIL'
      remoteAppCount?: number
      params?: Record<string, string | number>
      msg: string
    }> => {
      if (provider === 'webdav' || provider === 'dav') {
        const uid = this.getCurrentTcUserId()
        const cached = this.readUserProviderCache(uid, 'webdav')
        if (cached?.cred_json) {
          try {
            const p = JSON.parse(cached.cred_json)
            if (p.url && p.password) {
              const testRes = await this.testAutoWebDav({
                url: String(p.url),
                username: String(p.username || ''),
                password: String(p.password)
              })
              if (testRes.success) {
                return {
                  success: true,
                  code: 'LIVE_OK_FRESH_PC',
                  remoteAppCount: 0,
                  msg: 'WebDAV 远端连接与读写权限正常！本机尚无 Steam 存档缓存，后续直接开玩游戏即可自动同步。'
                }
              }
              return {
                success: false,
                code: 'LIVE_FAIL',
                params: { detail: testRes.msg },
                msg: testRes.msg
              }
            }
          } catch {}
        }
      }
      if (fs.existsSync(cliPath)) {
        const authRes = await this.runCrCliAuthStatus(stateRoot, provider)
        if (authRes.ok) {
          return {
            success: true,
            code: 'LIVE_OK_FRESH_PC',
            remoteAppCount: 0,
            msg: '云端账号授权与配置就绪！本机尚无 Steam 存档缓存，后续直接启动游戏即可自动拉取/上传。'
          }
        }
        if (authRes.cliErrorCode) {
          return {
            success: false,
            code: authRes.cliErrorCode,
            params: { detail: authRes.cliErrorDetail || '' },
            msg: this.formatCrCliErrorMsg(authRes.cliErrorCode, authRes.cliErrorDetail)
          }
        }
        return {
          success: false,
          code: 'LIVE_FAIL',
          params: { detail: authRes.error || 'AUTH_FAILED' },
          msg: `云端鉴权未通过：${authRes.error || '请重新授权或检查网络代理'}`
        }
      }
      return {
        success: false,
        code: 'LIVE_FAIL',
        params: { detail: 'CLI_MISSING' },
        msg: `未在 ${stateRoot} 下找到 cloud_redirect_cli.exe 诊断工具，请先点一次设置页环境修复更新工具包`
      }
    }

    // 新电脑或重装未玩游戏时，storage/ 尚空：直接跳过 scan-all（避免 C++ 报 No accounts），做实盘握手校验
    if (!this.hasLocalCrStorageAccounts(configDir)) {
      return await verifyFreshPcDirectly()
    }

    if (!fs.existsSync(cliPath)) {
      return { success: false, code: 'CLI_MISSING', params: { root: stateRoot }, msg: `未在 ${stateRoot} 下找到 cloud_redirect_cli.exe 诊断工具，请先点一次设置页环境修复更新工具包` }
    }

    return await new Promise((resolve) => {
      try {
        execFile(
          cliPath,
          ['scan-all', provider],
          {
            cwd: stateRoot,
            timeout: 25000,
            windowsHide: true,
            env: { ...process.env, CR_STATE_DIR: stateRoot }
          },
          async (err, stdout, stderr) => {
            try {
              const lines = String(stdout || '').trim().split(/\r?\n/)
              for (let i = lines.length - 1; i >= 0; i--) {
                const line = lines[i].trim()
                if (line.startsWith('{') && line.endsWith('}')) {
                  const j = JSON.parse(line)
                  if (j.success) {
                    const cnt = Array.isArray(j.apps) ? j.apps.length : 0
                    resolve({
                      success: true,
                      code: 'LIVE_OK',
                      remoteAppCount: cnt,
                      params: { count: cnt },
                      msg: `已与云端实时握手成功！当前网盘中已存有 ${cnt} 款 Steam 游戏云存档记录。后续直接开关游戏即可自动同步。`
                    })
                    return
                  }
                  if (String(j.error || '').includes('No accounts found')) {
                    resolve(await verifyFreshPcDirectly())
                    return
                  }
                  resolve({ success: false, code: 'LIVE_FAIL', params: { detail: j.error || '' }, msg: j.error || '云端返回未就绪状态' })
                  return
                }
              }
            } catch {}
            const classified = this.classifyCrCliError(err, String(stderr || stdout || '').trim() || 'TIMEOUT')
            console.warn('[CloudSaveService] verifyAutoCloudLive scan-all failed:', classified.code, classified.detail)
            resolve({
              success: false,
              code: classified.code,
              params: { detail: classified.detail },
              msg: this.formatCrCliErrorMsg(classified.code, classified.detail)
            })
          }
        )
      } catch (syncErr: any) {
        const classified = this.classifyCrCliError(syncErr)
        console.warn('[CloudSaveService] verifyAutoCloudLive spawn threw:', classified.code, classified.detail)
        resolve({
          success: false,
          code: classified.code,
          params: { detail: classified.detail },
          msg: this.formatCrCliErrorMsg(classified.code, classified.detail)
        })
      }
    })
  }

  // ================= Phase 2B: TC 账号换机免重配（动态一次性 RSA-2048 信封同步） =================

  private static readSyncMeta(configDir: string): {
    config_hash: string
    revision: number
    updated_at: number
    tc_cloud_sync_enabled: boolean
    owner_uid: string
    locally_disabled: boolean
  } {
    const def = {
      config_hash: '',
      revision: 0,
      updated_at: 0,
      tc_cloud_sync_enabled: true,
      owner_uid: '',
      locally_disabled: false
    }
    try {
      const p = path.join(configDir, 'sync_meta.json')
      if (fs.existsSync(p)) {
        const parsed = JSON.parse(fs.readFileSync(p, 'utf8'))
        if (parsed && typeof parsed === 'object') {
          return {
            config_hash: String(parsed.config_hash || ''),
            revision: Number(parsed.revision || 0),
            updated_at: Number(parsed.updated_at || 0),
            tc_cloud_sync_enabled: parsed.tc_cloud_sync_enabled !== false,
            owner_uid: String(parsed.owner_uid || ''),
            locally_disabled: Boolean(parsed.locally_disabled)
          }
        }
      }
    } catch {}
    return def
  }

  private static saveSyncMeta(
    configDir: string,
    meta: {
      config_hash: string
      revision: number
      updated_at: number
      tc_cloud_sync_enabled: boolean
      owner_uid?: string
      locally_disabled?: boolean
    }
  ): void {
    const p = path.join(configDir, 'sync_meta.json')
    this.atomicWriteUtf8(
      p,
      JSON.stringify(
        {
          config_hash: meta.config_hash,
          revision: meta.revision,
          updated_at: meta.updated_at,
          tc_cloud_sync_enabled: meta.tc_cloud_sync_enabled,
          owner_uid: meta.owner_uid || '',
          locally_disabled: Boolean(meta.locally_disabled)
        },
        null,
        2
      )
    )
  }

  private static computeLogicalConfigHash(provider: string, syncPath: string, credJson: string): string {
    const h = crypto.createHash('sha256')
    h.update(Buffer.from(String(provider || '').toLowerCase().trim(), 'utf8'))
    h.update(Buffer.from([0]))
    h.update(Buffer.from(String(syncPath || '').trim(), 'utf8'))
    h.update(Buffer.from([0]))
    h.update(Buffer.from(String(credJson || ''), 'utf8'))
    return h.digest('hex')
  }

  private static recordLocalLogicalProfile(
    configDir: string,
    provider: string,
    syncPath: string,
    credFile: string,
    credJson: string
  ): void {
    const normProvider = provider === 'dav' ? 'webdav' : String(provider || '').toLowerCase().trim()
    const uid = this.getCurrentTcUserId()
    this.writeUserProviderCache(uid, {
      provider: normProvider,
      sync_path: syncPath,
      cred_file: credFile,
      cred_json: credJson
    })
    const hash = this.computeLogicalConfigHash(normProvider, syncPath, credJson)
    const meta = this.readSyncMeta(configDir)
    const ownerChanged = Boolean(uid && meta.owner_uid !== uid)
    if (meta.config_hash !== hash || meta.revision < 1 || meta.locally_disabled || ownerChanged) {
      meta.config_hash = hash
      meta.revision = Math.max(1, meta.revision + 1)
      meta.updated_at = Math.floor(Date.now() / 1000)
      meta.locally_disabled = false
      if (uid) meta.owner_uid = uid
      this.saveSyncMeta(configDir, meta)
    }
  }

  private static async callSyncProfileApi(body: Record<string, any>): Promise<any> {
    const serverUrl = getServerUrl().replace(/\/+$/, '')
    const token = getAuthToken()
    if (!serverUrl || !token) {
      throw new Error('UNLINKED')
    }
    const res = await titanFetch(`${serverUrl}/titan/sync_profile.php`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Titan-Token': token
      },
      body: JSON.stringify(body),
      timeout: 15000
    })
    const wrapper = await res.json().catch(() => null)
    if (!wrapper || typeof wrapper !== 'object') {
      throw new Error(`HTTP_${res.status || 0}`)
    }
    if (res.status !== 200 || wrapper.code !== 200) {
      throw new Error(String(wrapper.msg || `HTTP_${res.status}`))
    }
    return wrapper.data || {}
  }

  static async pushProfileToTcCloud(forceBumpAboveRev?: number) {
    const { configDir } = this.resolveCrConfigDir()
    const cfg = this.readCrConfigJson(configDir)
    const rawProvider = String(cfg.provider || 'local').toLowerCase().trim()
    const provider = rawProvider === 'dav' ? 'webdav' : rawProvider
    if (!provider || provider === 'local' || provider === 'none') {
      throw new Error('当前为纯本地模式，无远端网盘配置可托管')
    }
    const uid = this.getCurrentTcUserId()
    const syncPath = String(cfg.sync_path || '')
    let credFile = ''
    let credJson = ''
    if (provider !== 'folder') {
      const cache = this.readUserProviderCache(uid, provider)
      if (!cache || !cache.cred_json) {
        throw new Error('当前电脑的网盘凭据处于旧版 DPAPI 锁定状态或归属其他账号，请重新点一次授权/保存密码后再推送')
      }
      credFile = String(cache.cred_file || (provider === 'onedrive' ? 'onedrive_tokens.json' : 'webdav_credentials.json'))
      credJson = String(cache.cred_json || '')
    }

    const hash = this.computeLogicalConfigHash(provider, syncPath, credJson)
    const meta = this.readSyncMeta(configDir)
    let targetRev = meta.revision
    if (forceBumpAboveRev !== undefined && forceBumpAboveRev >= targetRev) {
      targetRev = forceBumpAboveRev + 1
    } else if (targetRev < 1) {
      targetRev = 1
    }

    const profileJson = JSON.stringify({
      version: 1,
      provider,
      sync_path: syncPath,
      cred_file: credFile,
      cred_json: credJson
    })
    const data = await this.callSyncProfileApi({
      action: 'push',
      profile_json: profileJson,
      config_hash: hash,
      revision: targetRev
    })

    // Persist local sync_meta ONLY after remote server confirms 200 OK
    const confirmedRev = Number(data.revision || targetRev)
    const confirmedTs = Number(data.updated_at || Math.floor(Date.now() / 1000))
    const confirmedUid = uid || String(data.user_id || meta.owner_uid || '')
    meta.config_hash = String(data.config_hash || hash)
    meta.revision = confirmedRev
    meta.updated_at = confirmedTs
    meta.locally_disabled = false
    if (confirmedUid) meta.owner_uid = confirmedUid
    this.saveSyncMeta(configDir, meta)

    return {
      config_hash: meta.config_hash,
      revision: confirmedRev,
      updated_at: confirmedTs
    }
  }

  static async pullProfileFromTcCloud() {
    const { stateRoot, configDir } = this.resolveCrConfigDir()
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
    })

    const data = await this.callSyncProfileApi({
      action: 'pull',
      client_pub_pem: publicKey
    })
    if (!data?.exists) {
      return { exists: false as const }
    }

    const encKey = Buffer.from(String(data.enc_key || ''), 'base64')
    const iv = Buffer.from(String(data.iv || ''), 'base64')
    const tag = Buffer.from(String(data.tag || ''), 'base64')
    const ct = Buffer.from(String(data.ciphertext || ''), 'base64')

    const aesKey = crypto.privateDecrypt(
      {
        key: privateKey,
        padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
        oaepHash: 'sha1'
      },
      encKey
    )
    let plainBuf: Buffer
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', aesKey, iv)
      decipher.setAAD(Buffer.from(`TitanSaveSync-v1:${Number(data.user_id || 0)}`, 'utf8'))
      decipher.setAuthTag(tag)
      plainBuf = Buffer.concat([decipher.update(ct), decipher.final()])
    } finally {
      aesKey.fill(0)
    }

    let bundle: any
    try {
      bundle = JSON.parse(plainBuf.toString('utf8'))
    } finally {
      plainBuf.fill(0)
    }

    const rawProvider = String(bundle?.provider || '').toLowerCase().trim()
    const provider = rawProvider === 'dav' ? 'webdav' : rawProvider
    const syncPath = String(bundle?.sync_path || '')
    const credFile = String(bundle?.cred_file || '')
    const credJson = String(bundle?.cred_json || '')
    if (!provider) {
      throw new Error('云端配置缺少 provider 字段')
    }

    const cfg = this.readCrConfigJson(configDir)
    cfg.cloud_redirect = true
    cfg.provider = provider
    if (syncPath) {
      cfg.sync_path = syncPath
    }
    if (credFile && credJson) {
      const credPath = path.join(configDir, credFile)
      this.atomicWriteUtf8(credPath, credJson)
      cfg.token_paths = { ...(cfg.token_paths || {}), [provider]: credPath }
      if (provider === 'webdav') {
        try {
          const parsed = JSON.parse(credJson)
          if (parsed.url) cfg.webdav_url = String(parsed.url)
          if (parsed.username) cfg.webdav_user = String(parsed.username)
        } catch {}
      }
    }
    this.writeCrConfigJson(configDir, cfg)

    if (credFile && credJson) {
      await this.runCrCliAuthStatus(stateRoot, provider)
    }

    const ownerUid = this.getCurrentTcUserId() || String(data.user_id || '')
    this.writeUserProviderCache(ownerUid, {
      provider,
      sync_path: syncPath,
      cred_file: credFile,
      cred_json: credJson
    })

    const cloudHash = String(data.config_hash || this.computeLogicalConfigHash(provider, syncPath, credJson))
    const cloudRev = Number(data.revision || 1)
    const meta = this.readSyncMeta(configDir)
    meta.config_hash = cloudHash
    meta.revision = cloudRev
    meta.updated_at = Math.floor(Date.now() / 1000)
    meta.locally_disabled = false
    if (ownerUid) meta.owner_uid = ownerUid
    this.saveSyncMeta(configDir, meta)

    return {
      exists: true as const,
      config_hash: cloudHash,
      revision: cloudRev,
      steamRunning: WinNative.isProcessRunning('steam.exe')
    }
  }

  static reconcileTcCloudProfile(): Promise<{
    linked: boolean
    enabled: boolean
    status:
      | 'unlinked'
      | 'disabled'
      | 'locally_disabled'
      | 'other_account_local'
      | 'in_sync'
      | 'auto_restored'
      | 'pushed'
      | 'conflict'
      | 'local_empty'
      | 'needs_reauth'
      | 'offline'
    message: string
    errorDetail?: string
    localRevision: number
    cloudExists: boolean
    cloudRevision: number
    cloudUpdatedAt: number
    steamRunning?: boolean
  }> {
    if (this.reconcileInFlight) {
      return this.reconcileInFlight
    }
    const p = this.doReconcileTcCloudProfile().finally(() => {
      if (this.reconcileInFlight === p) {
        this.reconcileInFlight = null
      }
    })
    this.reconcileInFlight = p
    return p
  }

  private static async doReconcileTcCloudProfile() {
    const { configDir } = this.resolveCrConfigDir()
    const meta = this.readSyncMeta(configDir)
    const cfg = this.readCrConfigJson(configDir)
    const rawProvider = String(cfg.provider || 'local').toLowerCase().trim()
    const provider = rawProvider === 'dav' ? 'webdav' : rawProvider
    const serverUrl = getServerUrl()
    const token = getAuthToken()

    const base = {
      linked: Boolean(serverUrl && token),
      enabled: meta.tc_cloud_sync_enabled,
      localRevision: meta.revision,
      cloudExists: false,
      cloudRevision: 0,
      cloudUpdatedAt: 0
    }

    if (!base.linked) {
      return { ...base, status: 'unlinked' as const, message: '未登录 TitanCore 账号（不影响本地及网盘正常运行）' }
    }
    if (!meta.tc_cloud_sync_enabled) {
      return { ...base, status: 'disabled' as const, message: '已关闭 TC 账号换机配置同步' }
    }

    let cloudHash = ''
    let cloudUserId = ''
    try {
      const cloudMeta = await this.callSyncProfileApi({ action: 'meta' })
      base.cloudExists = Boolean(cloudMeta?.exists)
      base.cloudRevision = Number(cloudMeta?.revision || 0)
      base.cloudUpdatedAt = Number(cloudMeta?.updated_at || 0)
      cloudHash = String(cloudMeta?.config_hash || '').toLowerCase()
      if (cloudMeta?.user_id) cloudUserId = String(cloudMeta.user_id)
    } catch (e: any) {
      const detail = String(e?.message || '')
      return {
        ...base,
        status: 'offline' as const,
        errorDetail: detail,
        message: `暂无法连接 TC 云配置服务（${detail || '网络异常'}）`
      }
    }

    const currentUid = this.getCurrentTcUserId() || cloudUserId
    const credFileMap: Record<string, string> = {
      webdav: 'webdav_credentials.json',
      onedrive: 'onedrive_tokens.json'
    }
    const localHasRemote =
      provider !== '' &&
      provider !== 'local' &&
      provider !== 'none' &&
      (provider === 'folder'
        ? Boolean(cfg.sync_path)
        : Boolean(credFileMap[provider] && fs.existsSync(path.join(configDir, credFileMap[provider]))))

    // Guard 1: User intentionally clicked "停用" locally -> never silently re-enable from cloud!
    if (!localHasRemote && meta.locally_disabled) {
      return {
        ...base,
        status: 'locally_disabled' as const,
        message: base.cloudExists
          ? '本机已手动停用网盘托管（保留纯本地模式；如需重新托管可点右侧“恢复云端”或重新配置）'
          : '本机已手动停用自有网盘托管'
      }
    }

    // Guard 2: Cross-account local drive isolation -> never push Account A's drive credentials into Account B's cloud!
    if (localHasRemote && meta.owner_uid && currentUid && meta.owner_uid !== currentUid) {
      return {
        ...base,
        status: 'other_account_local' as const,
        message: base.cloudExists
          ? '检测到本机网盘配置属于其他 TC 账号（已安全隔离）。可点击“拉取云端”恢复当前账号自己的网盘配置'
          : '检测到本机网盘配置属于其他 TC 账号，已安全隔离，不会串推到当前账号。请在本机重新绑定或授权你的网盘'
      }
    }

    // Case 1: New PC (local unconfigured & not intentionally disabled) & cloud has encrypted profile -> auto pull via ephemeral RSA!
    if (!localHasRemote && base.cloudExists) {
      try {
        const pulled = await this.pullProfileFromTcCloud()
        if (pulled.exists) {
          Logger.info?.('CloudSaveService', `已通过动态一次性信封自动恢复 TC 云端网盘配置 (rev=${pulled.revision})`)
          return {
            ...base,
            localRevision: pulled.revision,
            status: 'auto_restored' as const,
            steamRunning: pulled.steamRunning,
            message: '已自动恢复你在 TC 账号加密托管的网盘配置（换机免重配）'
          }
        }
      } catch (e: any) {
        const detail = String(e?.message || e || '')
        return {
          ...base,
          status: 'offline' as const,
          errorDetail: detail,
          message: `自动恢复云端配置失败：${detail}`
        }
      }
    }

    // Case 2: Both unconfigured
    if (!localHasRemote && !base.cloudExists) {
      return { ...base, status: 'local_empty' as const, message: '已连接 TC 账号，配好网盘后将自动加密托管，换电脑登录即恢复' }
    }

    // Case 3: Folder provider created externally before sync_meta existed -> synthesize logical cache
    let localHash = meta.config_hash
    if (provider === 'folder' && !localHash) {
      const sp = String(cfg.sync_path || '')
      this.recordLocalLogicalProfile(configDir, 'folder', sp, '', '')
      const updated = this.readSyncMeta(configDir)
      localHash = updated.config_hash
      base.localRevision = updated.revision
    } else if (!meta.owner_uid && currentUid) {
      // Backfill owner_uid for legacy pre-isolation single-user profile
      meta.owner_uid = currentUid
      this.saveSyncMeta(configDir, meta)
    }

    // Case 4: Exact SHA match -> zero downloads, zero overwrites!
    if (base.cloudExists && localHash && cloudHash === localHash.toLowerCase()) {
      return { ...base, status: 'in_sync' as const, message: `本机配置指纹与 TC 云端完全一致（v${base.localRevision}，私有设备免拉取）` }
    }

    // Check if local has readable plaintext cache under CURRENT user's namespace
    const cache = this.readUserProviderCache(currentUid, provider)
    const canPush = provider === 'folder' || Boolean(cache && cache.cred_json)

    if (!canPush) {
      if (base.cloudExists) {
        return {
          ...base,
          status: 'conflict' as const,
          message: '本机与 TC 云端均存在网盘配置且指纹不一致，请选择保留哪一端'
        }
      }
      return {
        ...base,
        status: 'needs_reauth' as const,
        message: '本机网盘在开启云托管前已绑定（已被 Windows 本机密钥锁定），点一次“重新授权 / 修改配置”即可自动推上 TC 云端'
      }
    }

    // Case 5: Cloud empty or local revision strictly newer -> push local up
    if (!base.cloudExists || base.localRevision > base.cloudRevision) {
      try {
        const pushed = await this.pushProfileToTcCloud()
        return {
          ...base,
          cloudExists: true,
          cloudRevision: pushed.revision,
          cloudUpdatedAt: pushed.updated_at,
          localRevision: pushed.revision,
          status: 'pushed' as const,
          message: `已加密同步本机网盘配置至 TC 云端（v${pushed.revision}）`
        }
      } catch (e: any) {
        const detail = String(e?.message || e || '')
        return {
          ...base,
          status: 'offline' as const,
          errorDetail: detail,
          message: `推送云端配置失败：${detail}`
        }
      }
    }

    // Case 6: Diverged with cloud revision >= local -> NEVER overwrite silently!
    return {
      ...base,
      status: 'conflict' as const,
      message: `检测到另一台设备更新了网盘配置（云端 v${base.cloudRevision} vs 本机 v${base.localRevision}），请选择保留哪一端`
    }
  }

  static async setTcCloudSyncEnabled(enabled: boolean) {
    const { configDir } = this.resolveCrConfigDir()
    const meta = this.readSyncMeta(configDir)
    meta.tc_cloud_sync_enabled = Boolean(enabled)
    this.saveSyncMeta(configDir, meta)
    return await this.reconcileTcCloudProfile()
  }

  static async deleteTcCloudProfile() {
    await this.callSyncProfileApi({ action: 'delete' })
    return await this.reconcileTcCloudProfile()
  }
}

export function registerCloudSaveService() {
  ipcMain.removeHandler('cloudsave:scan-accounts')
  ipcMain.handle('cloudsave:scan-accounts', async () => {
    return await CloudSaveService.scanAccountsDetailed()
  })

  ipcMain.removeHandler('cloudsave:scan-saves')
  ipcMain.handle('cloudsave:scan-saves', async (_e, accountId: string) => {
    return await CloudSaveService.scanSaves(accountId)
  })

  ipcMain.removeHandler('cloudsave:upload')
  ipcMain.handle('cloudsave:upload', async (_e, accountId: string, appId: string, gameName: string, saveSource?: SaveSourceId) => {
    return await CloudSaveService.uploadSave(accountId, appId, gameName, saveSource)
  })

  ipcMain.removeHandler('cloudsave:download')
  ipcMain.handle('cloudsave:download', async (_e, accountId: string, appId: string, saveSource?: SaveSourceId) => {
    return await CloudSaveService.downloadSave(accountId, appId, saveSource)
  })

  ipcMain.removeHandler('cloudsave:manual-pack')
  ipcMain.handle('cloudsave:manual-pack', async (_e, accountId: string, appId: string, saveSource?: SaveSourceId) => {
    return await CloudSaveService.manualPack(accountId, appId, saveSource)
  })

  ipcMain.removeHandler('cloudsave:manual-restore')
  ipcMain.handle('cloudsave:manual-restore', async (_e, accountId: string, appId: string, saveSource?: SaveSourceId) => {
    return await CloudSaveService.manualRestore(accountId, appId, saveSource)
  })

  ipcMain.removeHandler('cloudsave:delete')
  ipcMain.handle('cloudsave:delete', async (_e, appId: string, options?: { scope?: DeleteSaveScope; accountId?: string; saveSource?: SaveSourceId; sourceSubpath?: string }) => {
    return await CloudSaveService.deleteSave(appId, options)
  })

  ipcMain.removeHandler('cloudsave:list')
  ipcMain.handle('cloudsave:list', async () => {
    return await CloudSaveService.listCloudSaves()
  })

  ipcMain.removeHandler('cloudsave:migrate-cr')
  ipcMain.handle('cloudsave:migrate-cr', async () => CloudSaveService.migrateCrStorage())

  // 自有网盘全自动同步配置通道（全部归属已放行的 cloudsave:* 命名空间）
  ipcMain.removeHandler('cloudsave:auto-get-config')
  ipcMain.handle('cloudsave:auto-get-config', async () => CloudSaveService.getAutoCloudConfig())

  ipcMain.removeHandler('cloudsave:auto-pick-dir')
  ipcMain.handle('cloudsave:auto-pick-dir', async () => CloudSaveService.pickAutoSyncDirectory())

  ipcMain.removeHandler('cloudsave:auto-save-folder')
  ipcMain.handle('cloudsave:auto-save-folder', async (_e, syncPath: string) => CloudSaveService.saveAutoFolderProvider(syncPath))

  ipcMain.removeHandler('cloudsave:auto-test-webdav')
  ipcMain.handle('cloudsave:auto-test-webdav', async (_e, input: { url: string; username: string; password: string }) => CloudSaveService.testAutoWebDav(input))

  ipcMain.removeHandler('cloudsave:auto-save-webdav')
  ipcMain.handle('cloudsave:auto-save-webdav', async (_e, input: { url: string; username: string; password: string }) => CloudSaveService.saveAutoWebDavProvider(input))

  ipcMain.removeHandler('cloudsave:auto-auth-onedrive')
  ipcMain.handle('cloudsave:auto-auth-onedrive', async () => CloudSaveService.authorizeAutoOneDrive())

  ipcMain.removeHandler('cloudsave:auto-cancel-onedrive')
  ipcMain.handle('cloudsave:auto-cancel-onedrive', async () => {
    CloudSaveService.cancelAutoOneDriveAuth()
    return { success: true }
  })

  ipcMain.removeHandler('cloudsave:auto-disable')
  ipcMain.handle('cloudsave:auto-disable', async () => CloudSaveService.disableAutoCloudProvider())

  ipcMain.removeHandler('cloudsave:auto-verify-live')
  ipcMain.handle('cloudsave:auto-verify-live', async () => CloudSaveService.verifyAutoCloudLive())

  ipcMain.removeHandler('cloudsave:tc-sync-reconcile')
  ipcMain.handle('cloudsave:tc-sync-reconcile', async () => CloudSaveService.reconcileTcCloudProfile())

  ipcMain.removeHandler('cloudsave:tc-sync-toggle')
  ipcMain.handle('cloudsave:tc-sync-toggle', async (_e, enabled: boolean) => CloudSaveService.setTcCloudSyncEnabled(enabled))

  ipcMain.removeHandler('cloudsave:tc-sync-push')
  ipcMain.handle('cloudsave:tc-sync-push', async (_e, forceBumpAboveRev?: number) => {
    const pushed = await CloudSaveService.pushProfileToTcCloud(forceBumpAboveRev)
    const state = await CloudSaveService.reconcileTcCloudProfile()
    return { ...state, pushed }
  })

  ipcMain.removeHandler('cloudsave:tc-sync-pull')
  ipcMain.handle('cloudsave:tc-sync-pull', async () => {
    const pulled = await CloudSaveService.pullProfileFromTcCloud()
    const state = await CloudSaveService.reconcileTcCloudProfile()
    return { ...state, pulledExists: pulled.exists, steamRunning: (pulled as any).steamRunning }
  })

  ipcMain.removeHandler('cloudsave:tc-sync-delete')
  ipcMain.handle('cloudsave:tc-sync-delete', async () => CloudSaveService.deleteTcCloudProfile())
}