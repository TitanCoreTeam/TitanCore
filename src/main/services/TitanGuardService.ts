import path from 'path'
import fs from 'fs'
import { spawn } from 'child_process'
import { ModeSwitchService } from './ModeSwitchService'
import { ShareGateService } from './ShareGateService'
import { ElectronProxyService } from './ElectronProxyService'
import { Db } from '../db'
import { ToolService } from './ToolService'

export type DetectedGameEngine = 'unity_mono' | 'unity_il2cpp' | 'unity' | 'electron' | 'other'

export interface GuardAppConfig {
  appId: string
  name?: string
  exeName?: string
  type?: 'mono_http' | 'il2cpp_http' | 'custom'
}

export interface DiscoveredGameInfo {
  appId: string
  hasActiveLua: boolean
  activeLuaDir: string
  gameDir: string | null
  engine: DetectedGameEngine
  isSuspectedFmv: boolean
}

const VIDEO_EXTS = new Set(['.mp4', '.mkv', '.webm', '.mov', '.avi', '.m4v', '.flv', '.ts', '.mi7'])
const LARGE_MEDIA_EXTS = new Set(['.u3d', '.bundle', '.pak', '.dat', '.assets'])
const LARGE_MEDIA_THRESHOLD = 30 * 1024 * 1024

export class TitanGuardService {
  /**
   * 跟随当前活根（经典模式: Steam/config/lua；纯净模式: ost/config/lua）读取所有已入库 appid.lua
   */
  static getActiveLuaAppIds(steamPath: string): Set<string> {
    const ids = new Set<string>()
    if (!steamPath) return ids
    try {
      const luaDir = ModeSwitchService.getActiveLuaDir(steamPath)
      if (!fs.existsSync(luaDir)) return ids
      for (const name of fs.readdirSync(luaDir)) {
        const m = /^(\d+)\.lua$/i.exec(name)
        if (m) ids.add(m[1])
      }
    } catch (e: any) {
      console.warn('[TitanGuard] 读取活根 lua 目录失败:', e?.message)
    }
    return ids
  }

  static hasActiveLua(appId: string, steamPath: string): boolean {
    if (!steamPath) return false
    const cleanId = String(appId).replace(/^steam_gate_/, '').trim()
    if (!/^\d+$/.test(cleanId)) return false
    const luaPath = path.join(ModeSwitchService.getActiveLuaDir(steamPath), `${cleanId}.lua`)
    return fs.existsSync(luaPath)
  }

  /**
   * 读取可选的本地自定义覆盖配置（不再内置任何硬编码 AppID）
   */
  static getCustomRegistry(): Record<string, GuardAppConfig> {
    try {
      const configPath = path.join(ModeSwitchService.ostDir, 'config', 'guard_registry.json')
      if (fs.existsSync(configPath)) {
        const custom = JSON.parse(fs.readFileSync(configPath, 'utf-8'))
        if (custom && typeof custom === 'object') {
          return custom
        }
      }
    } catch (e: any) {
      console.warn('[TitanGuard] 读取本地自定义守卫名单失败:', e?.message)
    }
    return {}
  }

  /**
   * 探测游戏目录引擎类型（Unity Mono / IL2CPP / Electron / Other）
   */
  static detectEngine(gameDir: string): DetectedGameEngine {
    try {
      if (fs.existsSync(path.join(gameDir, 'UnityPlayer.dll'))) {
        if (fs.existsSync(path.join(gameDir, 'GameAssembly.dll'))) {
          return 'unity_il2cpp'
        }
        if (
          fs.existsSync(path.join(gameDir, 'mono-2.0-bdwgc.dll')) ||
          fs.existsSync(path.join(gameDir, 'MonoBleedingEdge'))
        ) {
          return 'unity_mono'
        }
        return 'unity'
      }

      if (
        fs.existsSync(path.join(gameDir, 'resources', 'app.asar')) ||
        fs.existsSync(path.join(gameDir, 'resources', 'app', 'package.json')) ||
        fs.existsSync(path.join(gameDir, 'chrome_100_percent.pak'))
      ) {
        return 'electron'
      }
    } catch {}
    return 'other'
  }

  /**
   * 轻量扫描游戏目录（最多 4 层、上限 500 项）判断是否包含本地视频/大体积媒体资源包（疑似影游标记）
   */
  private static detectSuspectedFmv(gameDir: string): boolean {
    try {
      if (
        fs.existsSync(path.join(gameDir, 'resources', 'app', 'src', 'res', 'hash')) ||
        fs.existsSync(path.join(gameDir, 'StreamingAssets', 'yoo')) ||
        fs.existsSync(path.join(gameDir, 'StreamingAssets', 'aa'))
      ) {
        return true
      }
      let visited = 0
      const scanDir = (dir: string, depth: number): boolean => {
        if (depth > 4 || visited >= 500) return false
        let entries: fs.Dirent[]
        try {
          entries = fs.readdirSync(dir, { withFileTypes: true })
        } catch {
          return false
        }
        for (const ent of entries) {
          if (++visited > 500) return false
          const full = path.join(dir, ent.name)
          if (ent.isFile()) {
            const ext = path.extname(ent.name).toLowerCase()
            if (VIDEO_EXTS.has(ext)) return true
            if (LARGE_MEDIA_EXTS.has(ext)) {
              try {
                if (fs.statSync(full).size >= LARGE_MEDIA_THRESHOLD) return true
              } catch {}
            }
          } else if (ent.isDirectory() && depth < 4) {
            if (scanDir(full, depth + 1)) return true
          }
        }
        return false
      }
      return scanDir(gameDir, 0)
    } catch {}
    return false
  }

  /**
   * 读取 PE 文件头判断二进制位数（x86=0x014c, x64=0x8664）
   */
  private static readPeArch(filePath: string): 'x86' | 'x64' | null {
    let fd: number | null = null
    try {
      if (!fs.existsSync(filePath)) return null
      fd = fs.openSync(filePath, 'r')
      const dosBuf = Buffer.alloc(64)
      if (fs.readSync(fd, dosBuf, 0, 64, 0) < 64) return null
      if (dosBuf[0] !== 0x4d || dosBuf[1] !== 0x5a) return null // 'MZ'
      const peOffset = dosBuf.readUInt32LE(0x3c)
      const peBuf = Buffer.alloc(6)
      if (fs.readSync(fd, peBuf, 0, 6, peOffset) < 6) return null
      if (peBuf[0] !== 0x50 || peBuf[1] !== 0x45 || peBuf[2] !== 0 || peBuf[3] !== 0) return null // 'PE\0\0'
      const machine = peBuf.readUInt16LE(4)
      if (machine === 0x014c) return 'x86'
      if (machine === 0x8664) return 'x64'
    } catch {} finally {
      if (fd !== null) {
        try {
          fs.closeSync(fd)
        } catch {}
      }
    }
    return null
  }

  /**
   * 探测游戏进程目标架构（优先检查 UnityPlayer.dll，其次主程序 exe，默认返回 x64）
   */
  static detectGameArch(gameDir: string | null, preferredExeName?: string): 'x86' | 'x64' {
    if (!gameDir) return 'x64'
    try {
      const unityPlayerArch = this.readPeArch(path.join(gameDir, 'UnityPlayer.dll'))
      if (unityPlayerArch) return unityPlayerArch

      if (preferredExeName) {
        const prefArch = this.readPeArch(path.join(gameDir, preferredExeName))
        if (prefArch) return prefArch
      }

      const skipPrefixes = ['unitycrashhandler', 'crashreportclient', 'vcredist', 'dxsetup']
      const entries = fs.readdirSync(gameDir, { withFileTypes: true })
      for (const ent of entries) {
        if (!ent.isFile()) continue
        const lower = ent.name.toLowerCase()
        if (!lower.endsWith('.exe')) continue
        if (skipPrefixes.some((p) => lower.startsWith(p))) continue
        const exeArch = this.readPeArch(path.join(gameDir, ent.name))
        if (exeArch) return exeArch
      }
    } catch {}
    return 'x64'
  }

  /**
   * 综合活根 lua 与本地 Steam 库目录完成游戏自发现
   */
  static discoverGame(appId: string, steamPath: string): DiscoveredGameInfo {
    const cleanId = String(appId).replace(/^steam_gate_/, '').trim()
    const activeLuaDir = steamPath ? ModeSwitchService.getActiveLuaDir(steamPath) : ''
    const hasActiveLua = steamPath ? this.hasActiveLua(cleanId, steamPath) : false
    const gameDir = steamPath ? ShareGateService.findGameInstallDir(steamPath, cleanId) : null
    const engine: DetectedGameEngine = gameDir ? this.detectEngine(gameDir) : 'other'
    const isSuspectedFmv = gameDir ? this.detectSuspectedFmv(gameDir) : false

    return {
      appId: cleanId,
      hasActiveLua,
      activeLuaDir,
      gameDir,
      engine,
      isSuspectedFmv
    }
  }

  /**
   * 解析 FMV 护航组件目录：优先使用受控工具目录 tools/fmv_guard，开发调试期回退 ostDir
   */
  static resolveGuardRoot(): string {
    try {
      const toolFmvDir = ToolService.getFmvBaseDir()
      if (fs.existsSync(path.join(toolFmvDir, 'titan_guard.dll'))) {
        return toolFmvDir
      }
    } catch {}
    return ModeSwitchService.ostDir
  }

  /**
   * 在游戏启动前，按目录自发现并挂载对应引擎的运行护航（Unity 走内存挂钩，Electron 走本地兼容代理）
   */
  static async armInjector(
    appId: string,
    steamPath = ''
  ): Promise<{ armed: boolean; engine: DetectedGameEngine; proxyPort?: number }> {
    const cleanId = String(appId).replace(/^steam_gate_/, '').trim()
    if (!/^\d+$/.test(cleanId)) return { armed: false, engine: 'other' }

    // 必须由用户在实验功能中开启「影游兼容引擎」总开关才介入
    if (!Db.get<boolean>('pref_enable_fmv_engine')) {
      return { armed: false, engine: 'other' }
    }

    const info = this.discoverGame(cleanId, steamPath)
    const customConfig = this.getCustomRegistry()[cleanId]

    if (info.engine === 'electron') {
      try {
        ElectronProxyService.setContext(cleanId, info.isSuspectedFmv)
        const proxyPort = await ElectronProxyService.ensureStarted()
        console.log(
          `[TitanGuard] 已激活 Electron 本地兼容代理: AppID=${cleanId}, mode=${ModeSwitchService.getMode()}, lua=${info.hasActiveLua}, fmv=${info.isSuspectedFmv}, port=${proxyPort}`
        )
        return { armed: true, engine: info.engine, proxyPort }
      } catch (e: any) {
        console.error('[TitanGuard] 启动 Electron 本地兼容代理失败:', e?.message)
        return { armed: false, engine: info.engine }
      }
    }

    const isUnity = info.engine === 'unity_mono' || info.engine === 'unity_il2cpp' || info.engine === 'unity'
    if (!isUnity && !customConfig?.exeName) {
      return { armed: false, engine: info.engine }
    }

    const ostDir = this.resolveGuardRoot()
    const arch = this.detectGameArch(info.gameDir, customConfig?.exeName)
    const resolveHelperExe = (targetArch: 'x86' | 'x64'): string => {
      const primary = path.join(ostDir, targetArch === 'x86' ? 'titan_compat_helper32.exe' : 'titan_compat_helper.exe')
      if (fs.existsSync(primary)) return primary
      return path.join(ostDir, targetArch === 'x86' ? 'titan_injector_x86.exe' : 'titan_injector.exe')
    }

    let injectorExe = resolveHelperExe(arch)
    let guardDll = path.join(ostDir, arch === 'x86' ? 'titan_guard_x86.dll' : 'titan_guard.dll')

    if (arch === 'x86' && (!fs.existsSync(injectorExe) || !fs.existsSync(guardDll))) {
      console.warn(`[TitanGuard] 32 位守卫工件缺失，回退到 x64 组件: helper=${fs.existsSync(injectorExe)}, guard=${fs.existsSync(guardDll)}`)
      injectorExe = resolveHelperExe('x64')
      guardDll = path.join(ostDir, 'titan_guard.dll')
    }

    if (!fs.existsSync(injectorExe) || !fs.existsSync(guardDll)) {
      console.warn(`[TitanGuard] 守卫核心工件缺失: injector=${fs.existsSync(injectorExe)}, guard=${fs.existsSync(guardDll)} in ${ostDir}`)
      return { armed: false, engine: info.engine }
    }

    const args = info.gameDir
      ? ['--wait-dir', '60', info.gameDir, guardDll]
      : ['--wait', '60', customConfig!.exeName!, guardDll]

    try {
      const child = spawn(injectorExe, args, {
        detached: true,
        stdio: 'ignore',
        windowsHide: true
      })
      child.unref()
      console.log(
        `[TitanGuard] 已激活后台运行护航: AppID=${cleanId}, mode=${ModeSwitchService.getMode()}, lua=${info.hasActiveLua}, engine=${info.engine}, arch=${arch}, fmv=${info.isSuspectedFmv}, target=${info.gameDir || customConfig?.exeName}`
      )
      return { armed: true, engine: info.engine }
    } catch (e: any) {
      console.error('[TitanGuard] 激活后台运行护航失败:', e?.message)
      return { armed: false, engine: info.engine }
    }
  }
}
