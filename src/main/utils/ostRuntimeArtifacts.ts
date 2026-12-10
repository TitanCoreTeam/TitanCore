// 文件名: src/main/utils/ostRuntimeArtifacts.ts
// OST 动态运行产物解析与校验公共模块（单一事实来源：兼容后端 target_dlls 热更指令）
import fs from 'node:fs'
import path from 'node:path'
import { Db } from '../db'

export const DEFAULT_RUNTIME_DLL = 'tc_runtime_x64.dll'
export const DEFAULT_CLASSIC_PROXY_DLL = 'xinput1_4.dll'
export const DEFAULT_CR_ARTIFACTS = ['cloud_redirect.dll', 'cloud_redirect_cli.exe']
export const DEFAULT_TOML_FILE = 'opensteamtool.toml'
export const DEFAULT_TARGET_DLLS = [
  DEFAULT_CLASSIC_PROXY_DLL,
  DEFAULT_RUNTIME_DLL,
  ...DEFAULT_CR_ARTIFACTS
]

// 历史退役运行时与代理文件名（仅当未出现在当前后端下发清单时纳入清理与冲突检查）
const BASE_RETIRED_FILES = ['OpenSteamTool.dll', 'dwmapi.dll']
export const LEGACY_DIVERSION_FILES = [
  path.join('bin', 'diversion.dll'),
  path.join('bin', 'diversion64.dll')
]

const PROXY_DLL_NAMES = new Set([
  'xinput1_4.dll',
  'dwmapi.dll',
  'version.dll',
  'winmm.dll',
  'dbghelp.dll'
])

const CR_ARTIFACT_NAMES = new Set([
  'cloud_redirect.dll',
  'cloud_redirect_cli.exe',
  'cloud_redirect.log'
])

export interface OstArtifactSpec {
  targetDlls: string[]
  runtimeDll: string
  proxyDlls: string[]
  crArtifacts: string[]
  retiredDlls: string[]
}

export interface ConflictScanEntry {
  dir: string
  file: string
  label: string
}

export interface InspectArtifactsOptions {
  mode: 'pure' | 'classic'
  activeRoot: string
  ostDir: string
  toolsDir: string
  spec?: OstArtifactSpec
  tomlMode?: 'exists' | 'healthy_only' | 'healthy_and_mode'
  compareRootSizeWithTools?: boolean
}

export interface InspectArtifactsResult {
  missingOrMismatched: string[]
  missingRootDlls: string[]
  missingCrArtifacts: string[]
  tomlInvalid: boolean
}

export function normalizeArtifactName(name: string): string {
  return path.basename(String(name || '').trim())
}

export function mergeUniqueNames(...lists: Array<readonly string[] | undefined | null>): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const list of lists) {
    if (!Array.isArray(list)) continue
    for (const raw of list) {
      const normalized = normalizeArtifactName(raw)
      if (!normalized) continue
      const key = normalized.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      out.push(normalized)
    }
  }
  return out
}

export function isProxyDll(name: string): boolean {
  return PROXY_DLL_NAMES.has(normalizeArtifactName(name).toLowerCase())
}

export function isCrArtifact(name: string): boolean {
  return CR_ARTIFACT_NAMES.has(normalizeArtifactName(name).toLowerCase())
}

export function isTomlFile(name: string): boolean {
  return normalizeArtifactName(name).toLowerCase() === DEFAULT_TOML_FILE
}

export function isTomlContentHealthy(content: string): boolean {
  if (!content || !content.trim()) return false
  if (content.includes('\0') || content.includes('\uFFFD')) return false
  return /^\s*\[manifest\]/im.test(content) && /^\s*\[diversion\]/im.test(content)
}

export function isTomlDiversionMatching(content: string, expectedPure: boolean): boolean {
  const divSec = content.match(/\[diversion\][^\[]*/i)
  const enabledMatch = divSec ? divSec[0].match(/enabled\s*=\s*(true|false)/i) : null
  const actualDiv = enabledMatch ? enabledMatch[1].toLowerCase() === 'true' : false
  return actualDiv === expectedPure
}

export function resolveRuntimeDll(targetDlls?: readonly string[] | null, explicitRuntimeDll?: string | null): string {
  const explicit = explicitRuntimeDll ? normalizeArtifactName(explicitRuntimeDll) : ''
  if (explicit && explicit.toLowerCase().endsWith('.dll')) {
    return explicit
  }
  if (Array.isArray(targetDlls)) {
    for (const raw of targetDlls) {
      const name = normalizeArtifactName(raw)
      if (!name) continue
      const lower = name.toLowerCase()
      if (lower.endsWith('.dll') && !isProxyDll(name) && !isCrArtifact(name) && !isTomlFile(name)) {
        return name
      }
    }
  }
  return DEFAULT_RUNTIME_DLL
}

export function computeRetiredDlls(
  prevConfig: any,
  nextTargetDlls: readonly string[],
  nextRuntimeDll?: string
): string[] {
  const normalizedNext = mergeUniqueNames(nextTargetDlls)
  const resolvedRuntime = resolveRuntimeDll(normalizedNext, nextRuntimeDll)
  const activeLower = new Set(
    mergeUniqueNames(normalizedNext, [resolvedRuntime]).map(f => f.toLowerCase())
  )
  const candidates = mergeUniqueNames(
    Array.isArray(prevConfig?.retired_dlls) ? prevConfig.retired_dlls : [],
    Array.isArray(prevConfig?.target_dlls) ? prevConfig.target_dlls : [],
    typeof prevConfig?.runtime_dll === 'string' ? [prevConfig.runtime_dll] : [],
    BASE_RETIRED_FILES
  )
  return candidates.filter(
    name => !isCrArtifact(name) && !isTomlFile(name) && !activeLower.has(name.toLowerCase())
  )
}

export function getConfiguredSpec(override?: { target_dlls?: readonly string[]; runtime_dll?: string }): OstArtifactSpec {
  const cfg = Db.get<any>('engine_config_ost')
  const rawSource =
    override?.target_dlls && override.target_dlls.length > 0
      ? override.target_dlls
      : Array.isArray(cfg?.target_dlls) && cfg.target_dlls.length > 0
        ? cfg.target_dlls
        : DEFAULT_TARGET_DLLS

  const runtimeDll = resolveRuntimeDll(
    rawSource,
    override?.runtime_dll ?? (typeof cfg?.runtime_dll === 'string' ? cfg.runtime_dll : undefined)
  )
  const targetDlls = mergeUniqueNames(rawSource, [runtimeDll])
  const proxyDlls = targetDlls.filter(isProxyDll)
  const crArtifacts = targetDlls.some(isCrArtifact)
    ? mergeUniqueNames(targetDlls.filter(isCrArtifact), DEFAULT_CR_ARTIFACTS)
    : []
  const retiredDlls = computeRetiredDlls(
    { retired_dlls: Array.isArray(cfg?.retired_dlls) ? cfg.retired_dlls : [] },
    targetDlls,
    runtimeDll
  )

  return {
    targetDlls,
    runtimeDll,
    proxyDlls,
    crArtifacts,
    retiredDlls
  }
}

export function resolveLaunchRuntimeArtifact(
  rootDir: string,
  spec: OstArtifactSpec = getConfiguredSpec()
): { expectedDll: string; resolvedPath: string | null } {
  const expectedDll = spec.runtimeDll
  for (const cand of mergeUniqueNames([expectedDll, DEFAULT_RUNTIME_DLL])) {
    const fullPath = path.join(rootDir, cand)
    if (fs.existsSync(fullPath)) {
      return { expectedDll, resolvedPath: fullPath }
    }
  }
  return { expectedDll, resolvedPath: null }
}

export function getExcludedProxyPatterns(targetDlls: readonly string[]): string[] {
  const activeLower = new Set(targetDlls.map(d => normalizeArtifactName(d).toLowerCase()))
  return Array.from(PROXY_DLL_NAMES).filter(proxy => !activeLower.has(proxy))
}

export function getRootDllsForMode(
  mode: 'pure' | 'classic',
  spec: OstArtifactSpec = getConfiguredSpec()
): string[] {
  if (mode === 'pure') {
    return mergeUniqueNames(
      [spec.runtimeDll],
      spec.targetDlls.filter(f => !isProxyDll(f) && !isCrArtifact(f) && !isTomlFile(f))
    )
  }
  return mergeUniqueNames(
    [spec.runtimeDll],
    spec.proxyDlls,
    spec.targetDlls.filter(f => !isCrArtifact(f) && !isTomlFile(f))
  )
}

export function getDeployTargetDllsForMode(
  mode: 'pure' | 'classic',
  spec: OstArtifactSpec = getConfiguredSpec()
): string[] {
  return mergeUniqueNames(getRootDllsForMode(mode, spec), spec.crArtifacts)
}

export function getRequiredArtifactsForMode(
  mode: 'pure' | 'classic',
  spec: OstArtifactSpec = getConfiguredSpec()
): string[] {
  return [...getDeployTargetDllsForMode(mode, spec), DEFAULT_TOML_FILE]
}

export function findArtifactInDir(dir: string, targetName: string): string | null {
  if (!dir || !fs.existsSync(dir)) return null
  const cleanName = normalizeArtifactName(targetName)
  if (!cleanName) return null
  const direct = path.join(dir, cleanName)
  if (fs.existsSync(direct)) return direct

  const targetLower = cleanName.toLowerCase()
  const walk = (cur: string, depth: number): string | null => {
    if (depth > 4) return null
    try {
      for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
        const full = path.join(cur, entry.name)
        if (entry.isFile() && entry.name.toLowerCase() === targetLower) return full
        if (entry.isDirectory()) {
          const hit = walk(full, depth + 1)
          if (hit) return hit
        }
      }
    } catch {}
    return null
  }
  return walk(dir, 0)
}

export function inspectDeployedArtifacts(opts: InspectArtifactsOptions): InspectArtifactsResult {
  const spec = opts.spec || getConfiguredSpec()
  const rootDlls = getRootDllsForMode(opts.mode, spec)
  const crArtifacts = spec.crArtifacts
  const compareRootSize = opts.compareRootSizeWithTools ?? true
  const tomlMode = opts.tomlMode ?? 'healthy_and_mode'

  const missingRootDlls: string[] = []
  const missingCrArtifacts: string[] = []
  const missingOrMismatched: string[] = []
  let tomlInvalid = false

  for (const dll of rootDlls) {
    const deployedPath = path.join(opts.activeRoot, dll)
    let broken = !fs.existsSync(deployedPath)
    if (!broken && compareRootSize) {
      const cachedDll = findArtifactInDir(opts.toolsDir, dll)
      if (cachedDll && fs.existsSync(cachedDll)) {
        try {
          if (fs.statSync(deployedPath).size !== fs.statSync(cachedDll).size) broken = true
        } catch {
          broken = true
        }
      }
    }
    if (broken) {
      missingRootDlls.push(dll)
      missingOrMismatched.push(dll)
    }
  }

  for (const cr of crArtifacts) {
    const deployedPath = path.join(opts.ostDir, cr)
    let broken = !fs.existsSync(deployedPath)
    if (!broken) {
      const cachedCr = findArtifactInDir(opts.toolsDir, cr)
      if (cachedCr && fs.existsSync(cachedCr)) {
        try {
          if (fs.statSync(deployedPath).size !== fs.statSync(cachedCr).size) broken = true
        } catch {
          broken = true
        }
      }
    }
    if (broken) {
      missingCrArtifacts.push(cr)
      missingOrMismatched.push(cr)
    }
  }

  const tomlPath = path.join(opts.activeRoot, DEFAULT_TOML_FILE)
  if (!fs.existsSync(tomlPath)) {
    tomlInvalid = true
  } else if (tomlMode !== 'exists') {
    try {
      const content = fs.readFileSync(tomlPath, 'utf-8')
      if (!isTomlContentHealthy(content)) {
        tomlInvalid = true
      } else if (tomlMode === 'healthy_and_mode' && !isTomlDiversionMatching(content, opts.mode === 'pure')) {
        tomlInvalid = true
      }
    } catch {
      tomlInvalid = true
    }
  }
  if (tomlInvalid) {
    missingOrMismatched.push(DEFAULT_TOML_FILE)
  }

  return {
    missingOrMismatched,
    missingRootDlls,
    missingCrArtifacts,
    tomlInvalid
  }
}

export function getConflictScanSpec(
  mode: 'pure' | 'classic',
  steamPath: string,
  ostDir: string,
  spec: OstArtifactSpec = getConfiguredSpec()
): { modeCandidates: ConflictScanEntry[]; managedRootNamesLower: Set<string> } {
  const candidates: ConflictScanEntry[] = []
  const seenKey = new Set<string>()
  const push = (dir: string, file: string, label: string) => {
    const k = `${path.resolve(dir).toLowerCase()}|${file.toLowerCase()}`
    if (seenKey.has(k)) return
    seenKey.add(k)
    candidates.push({ dir, file, label })
  }

  const knownNonCr = mergeUniqueNames(
    getRootDllsForMode('classic', spec),
    spec.proxyDlls,
    spec.retiredDlls
  )

  // .bak 备份残留与历史路径
  for (const f of [...knownNonCr, DEFAULT_TOML_FILE]) {
    push(steamPath, `${f}.bak`, `${f}.bak`)
  }
  for (const f of knownNonCr) {
    push(ostDir, `${f}.bak`, `ost\\${f}.bak`)
  }
  for (const divRel of LEGACY_DIVERSION_FILES) {
    push(steamPath, divRel, divRel)
  }
  for (const cr of spec.crArtifacts) {
    push(steamPath, cr, `Steam\\${cr}`)
  }

  // 退役文件名禁止出现在任一根目录
  for (const retired of spec.retiredDlls) {
    push(steamPath, retired, `Steam\\${retired}`)
    push(ostDir, retired, `ost\\${retired}`)
  }

  // 跨模式错位工件检查
  if (mode === 'pure') {
    for (const f of [...getRootDllsForMode('classic', spec), DEFAULT_TOML_FILE]) {
      push(steamPath, f, isProxyDll(f) ? f : `Steam\\${f}`)
    }
    for (const p of spec.proxyDlls) {
      push(ostDir, p, `ost\\${p}`)
    }
  } else {
    for (const f of [...getRootDllsForMode('pure', spec), DEFAULT_TOML_FILE]) {
      push(ostDir, f, `ost\\${f}`)
    }
    for (const p of spec.proxyDlls) {
      push(ostDir, p, `ost\\${p}`)
    }
  }

  const managedRootNamesLower = new Set(
    mergeUniqueNames(
      spec.targetDlls,
      [spec.runtimeDll, DEFAULT_RUNTIME_DLL],
      spec.proxyDlls,
      DEFAULT_CR_ARTIFACTS,
      spec.retiredDlls,
      BASE_RETIRED_FILES
    ).map(f => f.toLowerCase())
  )

  return { modeCandidates: candidates, managedRootNamesLower }
}

export function getCleanupPlan(
  targetMode: 'pure' | 'classic',
  spec: OstArtifactSpec = getConfiguredSpec()
): {
  sourceBakBases: string[]
  steamPurgeFiles: string[]
  ostPurgeFiles: string[]
  forceRestoreSteamFiles: string[]
  retiredWithBak: string[]
} {
  const allNonCr = mergeUniqueNames(
    getRootDllsForMode('classic', spec),
    spec.proxyDlls,
    spec.retiredDlls
  )
  const sourceBakBases = mergeUniqueNames(allNonCr, [DEFAULT_TOML_FILE])
  const retiredWithBak = mergeUniqueNames(
    spec.retiredDlls,
    spec.retiredDlls.map(f => `${f}.bak`)
  )

  const steamPurgeFiles =
    targetMode === 'pure'
      ? mergeUniqueNames(
          getRootDllsForMode('classic', spec),
          [DEFAULT_TOML_FILE],
          spec.crArtifacts,
          ['cloud_redirect.log'],
          spec.retiredDlls
        )
      : mergeUniqueNames(spec.retiredDlls)

  const ostPurgeFiles =
    targetMode === 'pure'
      ? mergeUniqueNames(spec.proxyDlls, spec.retiredDlls)
      : mergeUniqueNames(
          getRootDllsForMode('pure', spec),
          [DEFAULT_TOML_FILE],
          spec.proxyDlls,
          spec.retiredDlls
        )

  const baseRestore = mergeUniqueNames(
    allNonCr,
    [DEFAULT_TOML_FILE],
    spec.crArtifacts,
    DEFAULT_CR_ARTIFACTS
  )
  const forceRestoreSteamFiles = [
    ...baseRestore,
    ...baseRestore.map(f => `${f}.bak`),
    'cloud_redirect.log',
    ...LEGACY_DIVERSION_FILES
  ]

  return {
    sourceBakBases,
    steamPurgeFiles,
    ostPurgeFiles,
    forceRestoreSteamFiles: Array.from(new Set(forceRestoreSteamFiles)),
    retiredWithBak
  }
}
