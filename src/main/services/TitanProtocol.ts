import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { app, BrowserWindow } from 'electron';
import axios from 'axios';
import { spawn } from 'child_process';
import util from 'util';
import { Db } from '../db';
import { ArchiveService } from '../utils/ArchiveService';
import { RacingDownloader } from '../utils/RacingDownloader';
import { WinNative } from '../utils/winNative';
import { DepotKeyService } from './DepotKeyService'; 
import { ModeSwitchService } from './ModeSwitchService'
import { CloudSaveService } from './CloudSaveService';
import { PatternSyncService } from './PatternSyncService';
import { DepotHealerService } from './DepotHealerService';

export interface ProtocolConfig {
    app_id: string;
    tool_url?: string;
    tool_mirrors?: string[];
    tool_sha256?: string;
    manifest_url?: string;
    manifest_mirrors?: string[];
    target_dlls?: string[];
    fast_mode?: boolean;
    expected_engine_version?: number;
    allow_during_mode_switch?: boolean;
}

export interface ProtocolResult {
    success: boolean;
    msg: string;
    path?: string;
    needRestartSteam?: boolean;
}

export interface DiagnosticItem {
    name: string;
    ok: boolean;
    message: string;
    warning?: boolean;
}

export interface SteamConflictReport {
    hasConflict: boolean;
    quarantineFiles: string[];
    quarantineDirs: string[];
    tamperedOfficialFiles: string[];
    modeConflictFiles: { dir: string; file: string }[];
    rogueProcesses: string[];
    rogueServices: string[];
    registryHijacks: { root: 'HKLM'; subKey: string; valueName: string; value: string }[];
    summaryLabels: string[];
}

export class TitanProtocol {
    
    private static get TEMP_ROOT() { 
        return path.join(Db.getDataRoot(), 'TitanTemp'); 
    }
    
    private static readonly PLUGIN_DIR_NAME_OST = 'lua';
    
    private static deploymentLocks: Map<string, number> = new Map();
    private static readonly LOCK_TTL_MS = 300000;
    private static activeGlobalLockToken: symbol | null = null;
    private static readonly GLOBAL_LOCK_KEY = 'GLOBAL_REPAIR';
    private static manifestCacheInMemory: Record<string, Array<{ depotId: string; manifestId: string; ts: number }>> | null = null;

    // ================= [ 云存档 DLL 实用工具 ] =================

    private static get CLOUD_REDIRECT_CACHE_DIR(): string { 
        return path.join(Db.getDataRoot(), 'TitanCache', 'ost'); 
    }

    static hasCloudRedirectCache(): boolean { 
        return fs.existsSync(path.join(this.CLOUD_REDIRECT_CACHE_DIR, 'cloud_redirect.dll')); 
    }

    private static isCrOstArtifact(name: string): boolean {
        const lower = name.toLowerCase();
        return lower === 'cloud_redirect.dll' || lower === 'cloud_redirect_cli.exe';
    }

    // ================= [ 第三方冲突扫描与安全隔离 (对齐排毒工具) ] =================

    private static readonly STEAM_CLEAN_ROOT_BINARIES = [
        'aom.dll', 'crashhandler.dll', 'crashhandler64.dll', 'cserhelper.dll',
        'd3dcompiler_46.dll', 'd3dcompiler_46_64.dll', 'dav1d.dll',
        'gameoverlayrenderer.dll', 'gameoverlayrenderer64.dll', 'gameoverlayui.exe', 'gameoverlayui64.exe',
        'gfnruntimesdk.dll', 'libavcodec-62.dll', 'libavfilter-11.dll', 'libavformat-62.dll',
        'libavif-16.dll', 'libavutil-60.dll', 'libpng16-16.dll', 'libpyrowave-shared-1.dll',
        'libswresample-6.dll', 'libswscale-9.dll', 'libusb-1.0.dll', 'openvr_api.dll',
        'sdl3.dll', 'sdl3_image.dll', 'sdl3_ttf.dll', 'steam.dll', 'steam.exe', 'steam2.dll',
        'steamclient.dll', 'steamclient64.dll', 'steamerrorreporter.exe', 'steamerrorreporter64.exe',
        'steamoverlayvulkanlayer.dll', 'steamoverlayvulkanlayer64.dll', 'steamsysinfo.exe',
        'steamui.dll', 'steamwebrtc.dll', 'steamwebrtc64.dll', 'streaming_client.exe',
        'tier0_s.dll', 'tier0_s64.dll', 'uninstall.exe', 'video.dll', 'video64.dll',
        'vklayer_steam_fossilize.dll', 'vklayer_steam_fossilize64.dll', 'vstdlib_s.dll', 'vstdlib_s64.dll',
        'writeminidump.exe'
    ];

    private static readonly STEAM_CLEAN_BIN_BINARIES = [
        'audio.dll', 'audio64.dll', 'chromehtml.dll', 'cpuidsdk.dll', 'drivers.exe',
        'filesystem_stdio.dll', 'fossilize-replay.exe', 'fossilize-replay64.exe', 'friendsui.dll',
        'gameoverlayui.dll', 'gldriverquery.exe', 'gldriverquery64.exe',
        'mss32.dll', 'mss64.dll', 'mssdsp.flt', 'mssmp3.asi', 'mssvoice.asi', 'nattypeprobe.dll',
        'secure_desktop_capture.exe', 'steamservice.dll', 'steamservice.exe',
        'steamxboxutil.exe', 'steamxboxutil64.exe', 'steam_monitor.exe', 'vgui2_s.dll',
        'vulkandriverquery.exe', 'vulkandriverquery64.exe', 'x64launcher.exe', 'x86launcher.exe',
        'xinput1_3.dll', 'xpad.dll'
    ];

    private static readonly STEAM_CLEAN_CEF_BINARIES = [
        'chrome_elf.dll', 'd3dcompiler_47.dll', 'dbgcore.dll', 'dxcompiler.dll', 'dxil.dll',
        'eventlog_provider.dll', 'libcef.dll', 'libegl.dll', 'libglesv2.dll', 'msdia140.dll',
        'msvcp140.dll', 'openvr_api.dll', 'sdl3.dll', 'steamwebhelper.exe', 'tier0_s64.dll',
        'vccorlib140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll', 'vkicd_mock_icd.dll',
        'vklayer_khronos_validation.dll', 'vk_swiftshader.dll', 'vstdlib_s64.dll', 'vulkan-1.dll', 'winh264.dll'
    ];

    private static readonly STEAM_SCAN_REL_DIRS = ['', 'bin', 'bin\\cef', 'bin\\cef\\cef.win64', 'bin\\cef\\cef.win7x64'];
    private static readonly STEAM_EXEC_EXTS = new Set(['.dll', '.asi', '.flt', '.exe', '.drv', '.ocx', '.bat', '.cmd', '.vbs', '.ps1', '.pyd']);
    private static readonly STEAM_BIN_ROGUE_DIR_RE = /^(shikieiki|steamtools|keysteam|greenluma|millennium|hook|inject|plugins)$/i;
    private static readonly STEAM_ROGUE_REL_DIRS = ['config\\stplug-in', 'stplug-in', 'AppList', 'millennium', 'ext'];
    private static readonly STEAM_ROGUE_EXES = [
        'Steamtools.exe', 'Steamtools UI.exe', 'KeySteam.exe', 'shikieiki.exe',
        'GreenLuma.exe', 'GreenLuma_2024_x64.exe', 'GreenLuma_2024_x86.exe',
        'DLLInjector.exe', 'Millennium.exe', 'stplug-in.exe'
    ];
    private static readonly STEAM_CORE_INTEGRITY_TARGETS = [
        'steam.exe', 'steamui.dll', 'steamclient.dll', 'steamclient64.dll',
        'tier0_s64.dll', 'vstdlib_s64.dll', 'gameoverlayrenderer64.dll'
    ];

    private static loadSteamOfficialManifest(steamPath: string): { allowlist: Set<string>; expectedSizes: Map<string, number> } {
        const allowlist = new Set<string>();
        const expectedSizes = new Map<string, number>();
        for (const f of this.STEAM_CLEAN_ROOT_BINARIES) allowlist.add(f);
        for (const f of this.STEAM_CLEAN_BIN_BINARIES) allowlist.add(`bin\\${f}`);
        for (const f of this.STEAM_CLEAN_CEF_BINARIES) {
            allowlist.add(`bin\\cef\\cef.win64\\${f}`);
            allowlist.add(`bin\\cef\\cef.win7x64\\${f}`);
        }

        const pkgDir = path.join(steamPath, 'package');
        if (!fs.existsSync(pkgDir)) return { allowlist, expectedSizes };
        try {
            const installedFiles = fs.readdirSync(pkgDir)
                .filter(name => /win64.*\.installed$/i.test(name))
                .map(name => {
                    const full = path.join(pkgDir, name);
                    return { full, mtime: fs.statSync(full).mtimeMs };
                })
                .sort((a, b) => b.mtime - a.mtime);
            if (installedFiles.length === 0) return { allowlist, expectedSizes };

            const content = fs.readFileSync(installedFiles[0].full, 'utf-8');
            for (const line of content.split(/\r?\n/)) {
                const m = line.match(/^([^,]+),(-?\d+);\d+;\d+/);
                if (!m) continue;
                const relKey = m[1].replace(/\//g, '\\').toLowerCase();
                const sz = Number(m[2]);
                if (sz >= 0) {
                    allowlist.add(relKey);
                    expectedSizes.set(relKey, sz);
                }
            }
        } catch {}
        return { allowlist, expectedSizes };
    }

    private static isSafeSteamChildPath(steamPath: string, targetPath: string): boolean {
        const root = path.resolve(steamPath);
        const resolved = path.resolve(targetPath);
        const winDir = (process.env.SystemRoot || 'C:\\Windows').toLowerCase();
        if (!root || root.length <= 3 || root.toLowerCase().startsWith(winDir)) return false;
        if (resolved.toLowerCase().startsWith(winDir)) return false;
        return resolved.toLowerCase().startsWith((root.endsWith(path.sep) ? root : root + path.sep).toLowerCase());
    }

    static scanSteamConflicts(steamPath: string): SteamConflictReport {
        const report: SteamConflictReport = {
            hasConflict: false,
            quarantineFiles: [],
            quarantineDirs: [],
            tamperedOfficialFiles: [],
            modeConflictFiles: [],
            rogueProcesses: [],
            rogueServices: [],
            registryHijacks: [],
            summaryLabels: []
        };
        if (!steamPath || !fs.existsSync(steamPath)) return report;
        const resolvedSteam = path.resolve(steamPath);
        if (resolvedSteam.length <= 3) return report;

        const isPureMode = ModeSwitchService.getMode() === 'pure';
        const ostDir = ModeSwitchService.ostDir;
        const pushLabel = (label: string) => {
            if (!report.summaryLabels.includes(label)) report.summaryLabels.push(label);
        };

        // 1. TC 跨模式错位文件、旧版 .bak 与历史 diversion 残留
        const modeCandidates: { dir: string; file: string; label: string }[] = [
            { dir: steamPath, file: 'dwmapi.dll', label: 'dwmapi.dll' },
            { dir: steamPath, file: 'dwmapi.dll.bak', label: 'dwmapi.dll.bak' },
            { dir: steamPath, file: 'xinput1_4.dll.bak', label: 'xinput1_4.dll.bak' },
            { dir: steamPath, file: 'OpenSteamTool.dll.bak', label: 'OpenSteamTool.dll.bak' },
            { dir: steamPath, file: 'opensteamtool.toml.bak', label: 'opensteamtool.toml.bak' },
            { dir: steamPath, file: path.join('bin', 'diversion.dll'), label: 'bin\\diversion.dll' },
            { dir: steamPath, file: path.join('bin', 'diversion64.dll'), label: 'bin\\diversion64.dll' },
            { dir: steamPath, file: 'cloud_redirect.dll', label: 'Steam\\cloud_redirect.dll' },
            { dir: steamPath, file: 'cloud_redirect_cli.exe', label: 'Steam\\cloud_redirect_cli.exe' },
            { dir: ostDir, file: 'xinput1_4.dll', label: 'ost\\xinput1_4.dll' },
            { dir: ostDir, file: 'xinput1_4.dll.bak', label: 'ost\\xinput1_4.dll.bak' },
            { dir: ostDir, file: 'OpenSteamTool.dll.bak', label: 'ost\\OpenSteamTool.dll.bak' }
        ];
        if (isPureMode) {
            modeCandidates.push(
                { dir: steamPath, file: 'xinput1_4.dll', label: 'xinput1_4.dll' },
                { dir: steamPath, file: 'OpenSteamTool.dll', label: 'Steam\\OpenSteamTool.dll' },
                { dir: steamPath, file: 'opensteamtool.toml', label: 'Steam\\opensteamtool.toml' }
            );
        } else {
            modeCandidates.push(
                { dir: ostDir, file: 'OpenSteamTool.dll', label: 'ost\\OpenSteamTool.dll' },
                { dir: ostDir, file: 'opensteamtool.toml', label: 'ost\\opensteamtool.toml' }
            );
        }
        const tcManagedRootNames = new Set([
            'xinput1_4.dll', 'opensteamtool.dll', 'cloud_redirect.dll', 'cloud_redirect_cli.exe', 'dwmapi.dll'
        ]);
        for (const item of modeCandidates) {
            if (fs.existsSync(path.join(item.dir, item.file))) {
                report.modeConflictFiles.push({ dir: item.dir, file: item.file });
                pushLabel(item.label);
            }
        }

        // 2. 官方纯净基线比对（root / bin / bin\cef\*）：扫描三方野生/劫持可执行组件
        const { allowlist, expectedSizes } = this.loadSteamOfficialManifest(steamPath);
        for (const relDir of this.STEAM_SCAN_REL_DIRS) {
            const scanDir = relDir ? path.join(steamPath, relDir) : steamPath;
            if (!fs.existsSync(scanDir)) continue;
            try {
                for (const entry of fs.readdirSync(scanDir, { withFileTypes: true })) {
                    if (!entry.isFile()) continue;
                    const ext = path.extname(entry.name).toLowerCase();
                    if (!this.STEAM_EXEC_EXTS.has(ext)) continue;

                    const relFile = relDir ? path.join(relDir, entry.name) : entry.name;
                    const relLower = relFile.toLowerCase();

                    // TC 自身组件已在 modeCandidates 单独处理（经典模式放行 xinput1_4 / OpenSteamTool）
                    if (!relDir && tcManagedRootNames.has(relLower)) continue;
                    if (relLower === 'bin\\diversion.dll' || relLower === 'bin\\diversion64.dll') continue;

                    if (!allowlist.has(relLower)) {
                        report.quarantineFiles.push(relFile);
                        pushLabel(relFile);
                    }
                }
            } catch {}
        }

        // 3. 检查核心官方二进制是否被篡改替换（与官方安装清单字节大小对照）
        for (const coreRel of this.STEAM_CORE_INTEGRITY_TARGETS) {
            const expectedSize = expectedSizes.get(coreRel);
            if (expectedSize === undefined) continue;
            const fullPath = path.join(steamPath, coreRel);
            if (!fs.existsSync(fullPath)) continue;
            try {
                if (fs.statSync(fullPath).size !== expectedSize) {
                    report.tamperedOfficialFiles.push(coreRel);
                    pushLabel(`${coreRel}(校验异常)`);
                }
            } catch {}
        }

        // 4. bin\ 野生注入子目录
        const binDir = path.join(steamPath, 'bin');
        if (fs.existsSync(binDir)) {
            try {
                for (const entry of fs.readdirSync(binDir, { withFileTypes: true })) {
                    if (entry.isDirectory() && this.STEAM_BIN_ROGUE_DIR_RE.test(entry.name)) {
                        const rel = path.join('bin', entry.name);
                        report.quarantineDirs.push(rel);
                        pushLabel(rel);
                    }
                }
            } catch {}
        }

        // 5. 三方调试钩子开关、BootStrapperInhibitAll 锁死配置、常见插件残余目录
        if (fs.existsSync(path.join(steamPath, '.cef-enable-remote-debugging'))) {
            report.quarantineFiles.push('.cef-enable-remote-debugging');
            pushLabel('.cef-enable-remote-debugging');
        }
        const steamCfgPath = path.join(steamPath, 'steam.cfg');
        if (fs.existsSync(steamCfgPath)) {
            try {
                const cfgText = fs.readFileSync(steamCfgPath, 'utf-8');
                if (/BootStrapperInhibitAll\s*=\s*enable/i.test(cfgText)) {
                    report.quarantineFiles.push('steam.cfg');
                    pushLabel('steam.cfg');
                }
            } catch {}
        }
        for (const rDir of this.STEAM_ROGUE_REL_DIRS) {
            if (fs.existsSync(path.join(steamPath, rDir))) {
                report.quarantineDirs.push(rDir);
                pushLabel(rDir);
            }
        }

        // 6. 三方冲突进程与系统注册表劫持 (IFEO / AppInit_DLLs / 三方系统服务)
        for (const exe of this.STEAM_ROGUE_EXES) {
            if (WinNative.isProcessRunning(exe)) {
                report.rogueProcesses.push(exe);
                pushLabel(exe);
            }
        }
        const ifeoKey = 'SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Image File Execution Options\\steam.exe';
        for (const valName of ['Debugger', 'VerifierDlls']) {
            const v = WinNative.regReadString('HKLM', ifeoKey, valName);
            if (v && v.trim()) {
                report.registryHijacks.push({ root: 'HKLM', subKey: ifeoKey, valueName: valName, value: v.trim() });
                pushLabel(`IFEO:${valName}`);
            }
        }
        for (const winKey of [
            'SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Windows',
            'SOFTWARE\\WOW6432Node\\Microsoft\\Windows NT\\CurrentVersion\\Windows'
        ]) {
            const appInit = WinNative.regReadString('HKLM', winKey, 'AppInit_DLLs');
            if (appInit && /(steamtools|keysteam|shikieiki|greenluma|millennium|dllinjector|hook|inject)/i.test(appInit)) {
                report.registryHijacks.push({ root: 'HKLM', subKey: winKey, valueName: 'AppInit_DLLs', value: appInit.trim() });
                pushLabel('AppInit_DLLs');
            }
        }
        try {
            const svcPaths = WinNative.regQuerySubkeyStrings('HKLM', 'SYSTEM\\CurrentControlSet\\Services', 'ImagePath');
            for (const p of svcPaths) {
                if (!/steamservice\.exe/i.test(p) && /(steamtools|keysteam|shikieiki|greenluma)/i.test(p)) {
                    const exeMatch = p.trim().match(/^"([^"]+)"|^(\S+)/);
                    const svcExe = exeMatch ? (exeMatch[1] || exeMatch[2] || '') : '';
                    if (!svcExe || fs.existsSync(svcExe)) {
                        report.rogueServices.push(p);
                        pushLabel('三方后台服务');
                        break;
                    }
                }
            }
        } catch {}

        report.hasConflict = report.quarantineFiles.length > 0
            || report.quarantineDirs.length > 0
            || report.tamperedOfficialFiles.length > 0
            || report.modeConflictFiles.length > 0
            || report.rogueProcesses.length > 0
            || report.rogueServices.length > 0
            || report.registryHijacks.length > 0
            || report.summaryLabels.length > 0;

        return report;
    }

    private static quarantineRelativeItem(steamPath: string, quarantineRoot: string, relPath: string): boolean {
        const src = path.join(steamPath, relPath);
        if (!fs.existsSync(src) || !this.isSafeSteamChildPath(steamPath, src)) return false;
        const dest = path.join(quarantineRoot, relPath);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        // 仅同盘原子重命名移动，绝不读取/重写第三方可疑 DLL 字节；直接抛出供上层 retryFileOpAsync 重试瞬时占用
        fs.renameSync(src, dest);
        return true;
    }

    static async cleanAndQuarantineConflicts(steamPath: string): Promise<{
        quarantinedCount: number;
        clearedModeFiles: number;
        remainingConflicts: SteamConflictReport;
    }> {
        const pre = this.scanSteamConflicts(steamPath);
        const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 15).replace(/^(\d{8})(\d{6}).*/, '$1_$2');
        const quarantineRoot = path.join(steamPath, `_TC_Quarantine_${stamp}`);
        let quarantinedCount = 0;
        let clearedModeFiles = 0;

        for (const item of pre.modeConflictFiles) {
            await this.retryFileOpAsync(() => {
                const target = path.join(item.dir, item.file);
                if (fs.existsSync(target)) {
                    fs.unlinkSync(target);
                    clearedModeFiles++;
                }
            }).catch(() => {});
        }

        for (const relFile of pre.quarantineFiles) {
            await this.retryFileOpAsync(() => {
                if (this.quarantineRelativeItem(steamPath, quarantineRoot, relFile)) {
                    quarantinedCount++;
                }
            }).catch(() => {});
        }

        for (const relDir of pre.quarantineDirs) {
            await this.retryFileOpAsync(() => {
                if (this.quarantineRelativeItem(steamPath, quarantineRoot, relDir)) {
                    quarantinedCount++;
                }
            }).catch(() => {});
        }

        if (quarantinedCount === 0 && fs.existsSync(quarantineRoot)) {
            try { fs.rmSync(quarantineRoot, { recursive: true, force: true }); } catch {}
        }

        const remainingConflicts = this.scanSteamConflicts(steamPath);
        return { quarantinedCount, clearedModeFiles, remainingConflicts };
    }

    // ================= [ 诊断 ] =================

    static async runDiagnostics(steamPath: string, engine: 'ost' = 'ost', manifestProbeResult?: { url: string } | null): Promise<DiagnosticItem[]> {
        const results: DiagnosticItem[] = []

        // 1. DLL 完整性(TC-P8: 跟随引擎模式活根, 纯净模式工件在 TC\ost; CR 恒定钉死 ostDir)
        const ostRoot = ModeSwitchService.getRootSync(steamPath) || steamPath
        // TC-P32: 纯净模式 ost 不再含 xinput 代理入口，自检清单依模式分离
        const dlls = ModeSwitchService.getMode() === 'pure'
            ? ['OpenSteamTool.dll', 'cloud_redirect.dll', 'cloud_redirect_cli.exe', 'opensteamtool.toml']
            : ['xinput1_4.dll', 'OpenSteamTool.dll', 'cloud_redirect.dll', 'cloud_redirect_cli.exe', 'opensteamtool.toml'];
        const missingDlls = dlls.filter(d => {
            const checkDir = this.isCrOstArtifact(d)
                ? ModeSwitchService.ostDir
                : ostRoot;
            const deployedPath = path.join(checkDir, d);
            if (!fs.existsSync(deployedPath)) return true;
            if (d.toLowerCase().endsWith('.dll') || d.toLowerCase() === 'cloud_redirect_cli.exe') {
                const cachedDll = this.findDllInDir(ModeSwitchService.toolsDir, d);
                if (cachedDll && fs.existsSync(cachedDll)) {
                    try {
                        if (fs.statSync(deployedPath).size !== fs.statSync(cachedDll).size) return true;
                    } catch { return true; }
                }
            }
            if (d.toLowerCase() === 'opensteamtool.toml') {
                try {
                    const tomlContent = fs.readFileSync(deployedPath, 'utf-8');
                    const divSec = tomlContent.match(/\[diversion\][^\[]*/i);
                    const enabledMatch = divSec ? divSec[0].match(/enabled\s*=\s*(true|false)/i) : null;
                    const actualDiv = enabledMatch ? enabledMatch[1].toLowerCase() === 'true' : false;
                    if (actualDiv !== (ModeSwitchService.getMode() === 'pure')) return true;
                } catch { return true; }
            }
            return false;
        })
        const toolsMeta = this.readToolsVersionMeta(ModeSwitchService.toolsDir);
        const hasPendingToolsExtract = toolsMeta.version > 0 && toolsMeta.extractedVersion < toolsMeta.version;
        const diagOk = missingDlls.length === 0 && !hasPendingToolsExtract;
        results.push({
            name: 'DIAG_OST_DLL',
            ok: diagOk,
            message: diagOk 
                ? 'DIAG_OST_OK'
                : 'DIAG_OST_MISSING'
        })
        

        // 4. 清单 URL 连通性（仅 OST）
        if (engine === 'ost') {
            const urlOk = manifestProbeResult?.url != null
            results.push({
                name: 'DIAG_MANIFEST_URL',
                ok: urlOk,
                message: urlOk 
                    ? 'DIAG_URL_OK'
                    : 'DIAG_URL_FAIL'
            })
        }
        
        // 5. 游戏配置检测：若当前活根无 .lua 但另一侧有未迁移的 .lua 才报红（一键修复自动迁入）；均无 .lua 说明尚未入库游戏，保底建好目录并报绿
        const pluginDirName = this.PLUGIN_DIR_NAME_OST
        const activeRoot = ModeSwitchService.getActiveRoot(steamPath)
        const otherRoot = ModeSwitchService.getMode() === 'pure' ? steamPath : ModeSwitchService.ostDir
        const luaDir = path.join(activeRoot, 'config', pluginDirName)
        const otherLuaDir = path.join(otherRoot, 'config', pluginDirName)
        const hasLuaInDir = (dir: string): boolean => {
            if (!fs.existsSync(dir)) return false
            try {
                return fs.readdirSync(dir).some(f => f.toLowerCase().endsWith('.lua'))
            } catch {
                return false
            }
        }
        const hasActiveLua = hasLuaInDir(luaDir)
        const hasOtherLua = hasLuaInDir(otherLuaDir)
        const gameCfgOk = hasActiveLua || !hasOtherLua
        results.push({
            name: 'DIAG_GAME_CFG',
            ok: gameCfgOk,
            message: gameCfgOk
                ? 'DIAG_GAME_CFG_OK'
                : 'DIAG_GAME_CFG_NOT_READY'
        })
        
        // TC-P13: 云存档存储统一检查(Steam 根有旧数据或旧日志 -> 亮灯提示, 弹窗右下角一键迁移)
        const legacyCrDir = path.join(steamPath, 'cloud_redirect')
        const legacyCrLog = path.join(steamPath, 'cloud_redirect.log')
        const hasLegacyCr = fs.existsSync(legacyCrDir) || fs.existsSync(legacyCrLog)
        results.push({
            name: 'DIAG_CR_STORAGE_LEGACY',
            ok: !hasLegacyCr,
            message: hasLegacyCr ? 'DIAG_CR_STORAGE_MIGRATE' : 'DIAG_CR_STORAGE_OK',
        })

        // 引擎冲突与三方脏文件只读检测：可隔离文件报红交由修复清理；外部进程/服务/注册表等系统层异常仅黄字提醒用户自查
        const conflictReport = this.scanSteamConflicts(steamPath);
        const hasCleanableConflict = conflictReport.quarantineFiles.length > 0
            || conflictReport.quarantineDirs.length > 0
            || conflictReport.modeConflictFiles.length > 0;
        const hasExternalWarning = conflictReport.tamperedOfficialFiles.length > 0
            || conflictReport.rogueProcesses.length > 0
            || conflictReport.rogueServices.length > 0
            || conflictReport.registryHijacks.length > 0;
        if (hasCleanableConflict) {
            results.push({
                name: 'DIAG_ENGINE_CONFLICT',
                ok: false,
                message: `DIAG_ENGINE_CONFLICTED:${conflictReport.summaryLabels.slice(0, 4).join(', ')}`,
            });
        } else if (hasExternalWarning) {
            results.push({
                name: 'DIAG_ENGINE_CONFLICT',
                ok: false,
                warning: true,
                message: `DIAG_ENGINE_EXTERNAL_WARN:${conflictReport.summaryLabels.slice(0, 4).join(', ')}`,
            });
        } else {
            results.push({
                name: 'DIAG_ENGINE_CONFLICT',
                ok: true,
                message: 'DIAG_ENGINE_CLEAN',
            });
        }

        // 指挥官硬要求：防止用户把 TC 也安装到 Program Files 下（黄字警告，出现在系统自检上）
        const appPath = process.execPath || (app ? app.getAppPath() : '')
        const isProtectedDir = /program files/i.test(appPath)
        results.push({
            name: 'DIAG_TC_INSTALL_DIR',
            ok: !isProtectedDir,
            warning: isProtectedDir,
            message: isProtectedDir ? 'DIAG_TC_DIR_PROTECTED_WARN' : 'DIAG_TC_DIR_OK',
        })

        // 纯净模式影子隔离洁净度与看门狗状态检测
        const modulesDir = path.join(ModeSwitchService.ostDir, 'modules')
        const strayFolders = ['config', 'logs', 'appcache'].filter(d => fs.existsSync(path.join(modulesDir, d)))
        const watchdogClean = strayFolders.length === 0
        results.push({
            name: 'DIAG_OST_WATCHDOG',
            ok: watchdogClean,
            message: watchdogClean ? 'DIAG_WATCHDOG_CLEAN' : 'DIAG_WATCHDOG_LEAK',
        })

        // 核心收敛文案（排除仅为 warning 的项）
        const allOk = results.every(r => r.ok || r.warning)
        if (!allOk) {
            results.push({
                name: 'DIAG_ADVICE',
                ok: false,
                message: 'DIAG_ADVICE_DEPLOY',
            })
        }
        
        return results
    }

    // ================= [ Lua 自动更新开关与黄牌智能分流 ] =================

    // 内置 titan_radar.php 黄牌名单兜底（仅黄牌需默认关闭自动更新保护补丁，红牌与普通游戏绝不越权）
    private static readonly DEFAULT_YELLOW_APPIDS = new Set<string>([
        '33230', '801800', '3483510', '1912410', '1774580', '4570720', '953580', '2161700',
        '2842040', '1971870', '287700', '2751000', '271590', '3240220', '4356430', '4855450',
        '916440', '3751950', '517630', '3818020', '3764200', '2840770', '3321460', '48190',
        '201870', '911400', '242050', '277590', '311560', '289650', '368500', '582160',
        '812140', '3035570', '220240', '233270', '298110', '552520', '371660', '939960',
        '2369390', '243470', '447040', '2239550', '460930', '260230', '2221920', '2290180',
        '950050', '393380', '2680010', '3159330', '990080', '2806050', '668580', '2358720',
        '2668510', '1174180', '1466860', '3489700', '2807960', '1941540', '2215200', '779340',
        '1693980', '2373990', '3357650', '2322560', '2685620', '2963550', '3167180', '3185890',
        '3218600', '3282390', '3395300', '3406910', '3412900', '3421840', '3543040', '3831120',
        '4005300', '4104120'
    ]);

    // 内存级 Lua 状态高速缓存：以文件 mtimeMs + size 为指纹，3000 个 .lua 重复检测耗时 < 2ms，文件一旦被外部修改立即感知
    private static luaAutoUpdateCache = new Map<string, { mtimeMs: number; size: number; autoUpdate: boolean }>();

    /**
     * 判断指定 AppID 是否属于【黄牌】游戏（仅黄牌默认关闭自动更新，红牌及普通游戏默认开启更新）
     */
    static isYellowCardGame(appId: string): boolean {
        const cleanId = String(appId).replace(/^steam_gate_/, '').trim();
        if (!cleanId) return false;
        try {
            const rules = Db.get<any>('radar_denuvo_rules');
            if (rules && Array.isArray(rules.yellow) && rules.yellow.length > 0) {
                return rules.yellow.some((id: any) => String(id).trim() === cleanId);
            }
        } catch {}
        return this.DEFAULT_YELLOW_APPIDS.has(cleanId);
    }

    /**
     * 实时监测磁盘 .lua 文件的真实自动更新状态（真防呆，摒弃不可信的数据库持久化状态）
     * - 存在未注释的 setManifestid(...) -> 返回 false（已关闭自动更新 / 版本锁定）
     * - 所有 setManifestid 均被 -- 注释或无此行 -> 返回 true（已开启自动更新）
     */
    static inspectLuaAutoUpdate(steamPath: string, appId: string): boolean {
        const cleanId = String(appId).replace(/^steam_gate_/, '').trim();
        if (!/^\d+$/.test(cleanId)) return true;
        if (!steamPath) return !this.isYellowCardGame(cleanId);

        const pluginDirName = this.PLUGIN_DIR_NAME_OST;
        const activeLuaPath = path.join(ModeSwitchService.getActiveRoot(steamPath), 'config', pluginDirName, `${cleanId}.lua`);
        const legacyLuaPath = path.join(steamPath, 'config', pluginDirName, `${cleanId}.lua`);

        let luaPath = '';
        if (fs.existsSync(activeLuaPath)) {
            luaPath = activeLuaPath;
        } else if (fs.existsSync(legacyLuaPath)) {
            luaPath = legacyLuaPath;
        } else {
            return !this.isYellowCardGame(cleanId);
        }

        try {
            const stat = fs.statSync(luaPath);
            const cached = this.luaAutoUpdateCache.get(luaPath);
            if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
                return cached.autoUpdate;
            }

            const content = fs.readFileSync(luaPath, 'utf-8');
            const lines = content.split(/\r?\n/);
            // 只要存在任何一行未以 -- 注释开头的 setManifestid（大小写不敏感），即代表当前物理锁定了版本（关闭自动更新）
            let hasActiveManifestLock = false;
            for (const line of lines) {
                if (/setmanifestid\s*\(/i.test(line)) {
                    const trimmed = line.trim();
                    if (!trimmed.startsWith('--')) {
                        hasActiveManifestLock = true;
                        break;
                    }
                }
            }

            const autoUpdate = !hasActiveManifestLock;
            this.luaAutoUpdateCache.set(luaPath, { mtimeMs: stat.mtimeMs, size: stat.size, autoUpdate });
            return autoUpdate;
        } catch {
            return !this.isYellowCardGame(cleanId);
        }
    }

    static getSteamLibraryRoots(steamPath: string): string[] {
        const rawSteamPath = String(steamPath || '').trim();
        if (!rawSteamPath) return [];

        const roots: string[] = [];
        const seen = new Set<string>();
        const addRoot = (candidate: string) => {
            const cleaned = String(candidate || '').replace(/\\\\/g, '\\').trim();
            if (!cleaned) return;
            const normalized = path.win32.normalize(cleaned).replace(/([^:\\])[\\/]+$/, '$1');
            const key = normalized.toLowerCase();
            if (!seen.has(key)) {
                seen.add(key);
                roots.push(normalized);
            }
        };

        addRoot(rawSteamPath);

        try {
            const vdfPath = path.join(rawSteamPath, 'steamapps', 'libraryfolders.vdf');
            if (fs.existsSync(vdfPath)) {
                const content = fs.readFileSync(vdfPath, 'utf-8');
                // Modern VDF format: "path" "E:\\SteamLibrary"
                for (const m of content.matchAll(/"path"\s+"([^"]+)"/gi)) {
                    addRoot(m[1]);
                }
                // Legacy VDF format: "1" "E:\\SteamLibrary" (drive prefix avoids matching "apps" entries)
                for (const m of content.matchAll(/^\s*"\d+"\s+"([A-Za-z]:[\\/][^"]+)"/gm)) {
                    addRoot(m[1]);
                }
            }
        } catch {
            // Fall back to primary steamPath on VDF read failure
        }

        return roots;
    }

    static parseInstalledDepotsFromAcf(acfContent: string): Array<{ depotId: string; manifestId: string }> {
        if (!acfContent) return [];
        const sectionMatch = /"InstalledDepots"\s*\{/i.exec(acfContent);
        if (!sectionMatch) return [];

        // Track brace depth within "InstalledDepots" only, ignoring braces inside quoted strings
        const bodyStart = sectionMatch.index + sectionMatch[0].length;
        let depth = 1;
        let inQuote = false;
        let escaped = false;
        let bodyEnd = -1;

        for (let i = bodyStart; i < acfContent.length; i++) {
            const ch = acfContent[i];
            if (inQuote) {
                if (escaped) {
                    escaped = false;
                } else if (ch === '\\') {
                    escaped = true;
                } else if (ch === '"') {
                    inQuote = false;
                }
                continue;
            }
            if (ch === '"') {
                inQuote = true;
            } else if (ch === '{') {
                depth++;
            } else if (ch === '}') {
                depth--;
                if (depth === 0) {
                    bodyEnd = i;
                    break;
                }
            }
        }

        if (bodyEnd === -1) return [];
        const block = acfContent.slice(bodyStart, bodyEnd);
        const depotMap = new Map<string, string>();
        const re = /"(\d+)"\s*\{[^}]*"manifest"\s+"(\d+)"[^}]*\}/gi;
        let m: RegExpExecArray | null;
        while ((m = re.exec(block)) !== null) {
            if (m[2] !== '0') {
                depotMap.set(m[1], m[2]);
            }
        }
        return Array.from(depotMap, ([depotId, manifestId]) => ({ depotId, manifestId }));
    }

    private static findInstalledDepotsFromAcf(steamPath: string, appId: string): Array<{ depotId: string; manifestId: string }> {
        const cleanId = String(appId || '').replace(/^steam_gate_/, '').trim();
        if (!/^\d+$/.test(cleanId)) return [];

        for (const libRoot of this.getSteamLibraryRoots(steamPath)) {
            try {
                const acfPath = path.join(libRoot, 'steamapps', `appmanifest_${cleanId}.acf`);
                if (fs.existsSync(acfPath)) {
                    const content = fs.readFileSync(acfPath, 'utf-8');
                    const parsed = this.parseInstalledDepotsFromAcf(content);
                    if (parsed.length > 0) return parsed;
                }
            } catch {
                // Skip unreadable library root and check remaining roots
            }
        }
        return [];
    }

    static toggleLuaAutoUpdate(steamPath: string, appId: string, enabled: boolean, engine: 'ost' = 'ost'): boolean {
        const pluginDirName = this.PLUGIN_DIR_NAME_OST;
        const activeLuaDir = path.join(ModeSwitchService.getActiveRoot(steamPath), 'config', pluginDirName);
        const activeLuaPath = path.join(activeLuaDir, `${appId}.lua`);
        const legacyLuaPath = path.join(steamPath, 'config', pluginDirName, `${appId}.lua`);
        let luaPath = activeLuaPath;
        if (!fs.existsSync(activeLuaPath) && fs.existsSync(legacyLuaPath)) {
            try {
                fs.mkdirSync(activeLuaDir, { recursive: true });
                fs.copyFileSync(legacyLuaPath, activeLuaPath);
                fs.unlinkSync(legacyLuaPath);
            } catch { luaPath = legacyLuaPath; }
        }
        
        if (!fs.existsSync(luaPath)) {
            console.warn(`[TitanProtocol] Lua 文件不存在，跳过切换: ${luaPath}`);
            return false;
        }
        
        try {
            const content = fs.readFileSync(luaPath, 'utf-8');
            const lines = content.split(/\r?\n/);
            let processedLines: string[];

            if (enabled) {
                processedLines = lines.map(line => {
                    if (/^\s*setmanifestid\s*\(/i.test(line)) {
                        return '-- ' + line;
                    }
                    return line;
                });
            } else {
                const installedDepots = this.findInstalledDepotsFromAcf(steamPath, appId);
                if (installedDepots.length > 0) {
                    // Priority 1: Lock strictly to the actually installed depots and manifest GIDs on disk
                    const installedMap = new Map(installedDepots.map(e => [e.depotId, e.manifestId]));
                    const writtenDepots = new Set<string>();
                    processedLines = lines.map(line => {
                        const m = line.match(/^(\s*)(?:--\s*)*setmanifestid\s*\(\s*(\d+)\s*,/i);
                        if (!m) return line;
                        const [, indent, depotId] = m;
                        if (installedMap.has(depotId) && !writtenDepots.has(depotId)) {
                            writtenDepots.add(depotId);
                            return `${indent}setManifestid(${depotId}, "${installedMap.get(depotId)}")`;
                        }
                        // Keep non-installed/shared/duplicate depot lines commented out
                        return line.trim().startsWith('--') ? line : '-- ' + line;
                    });
                    for (const [depotId, manifestId] of installedMap) {
                        if (!writtenDepots.has(depotId)) {
                            processedLines.push(`setManifestid(${depotId}, "${manifestId}")`);
                        }
                    }
                } else {
                    // Priority 2 fallback (not yet downloaded): uncomment existing lua locks or read manifest_cache.json
                    processedLines = lines.map(line => {
                        const m = line.match(/^(\s*)(?:--\s*)+(setmanifestid\s*\(.*)/i);
                        return m ? (m[1] + m[2]) : line;
                    });
                    if (!processedLines.some(l => /^\s*setmanifestid\s*\(/i.test(l))) {
                        const lockLines = this.buildManifestLockLines(steamPath, appId);
                        if (lockLines.length === 0) {
                            console.warn(`[TitanProtocol] 无 manifest 数据源，无法锁定: ${appId}`);
                            return false;
                        }
                        processedLines.push(...lockLines);
                    }
                }
            }

            fs.writeFileSync(luaPath, processedLines.join('\n'), 'utf-8');
            try {
                const stat = fs.statSync(luaPath);
                this.luaAutoUpdateCache.set(luaPath, { mtimeMs: stat.mtimeMs, size: stat.size, autoUpdate: enabled });
            } catch {
                this.luaAutoUpdateCache.delete(luaPath);
            }
            console.log(`[TitanProtocol] 自动更新已${enabled ? '开启' : '关闭'}: ${appId}.lua`);
            return true;
        } catch (e) {
            console.error('[TitanProtocol] 切换 Lua 自动更新失败:', e);
            return false;
        }
    }

    private static buildManifestLockLines(steamPath: string, appId: string): string[] {
        const acfEntries = this.findInstalledDepotsFromAcf(steamPath, appId);
        if (acfEntries.length > 0) {
            return acfEntries.map(e => `setManifestid(${e.depotId}, "${e.manifestId}")`);
        }

        const entries: Array<{ depotId: string; manifestId: string }> = [];
        try {
            const cachePath = path.join(Db.getDataRoot(), 'cache', 'manifest_cache.json');
            if (fs.existsSync(cachePath)) {
                const cache = JSON.parse(fs.readFileSync(cachePath, 'utf-8'));
                const list = cache?.[appId];
                if (Array.isArray(list)) {
                    for (const e of list) {
                        if (e && /^\d+$/.test(String(e.depotId)) && /^\d+$/.test(String(e.manifestId))) {
                            entries.push({ depotId: String(e.depotId), manifestId: String(e.manifestId) });
                        }
                    }
                }
            }
        } catch { /* cache 读取失败返回空 */ }
        return entries.map(e => `setManifestid(${e.depotId}, "${e.manifestId}")`);
    }

    // ================= [ 核心部署与清理流程 ] =================

    public static translateError(e: any, fallbackCode = 'ERR_UNKNOWN_DEPLOY'): string {
        const raw = String(e?.message || e || '').replace(/[\r\n]+/g, ' ').trim();
        const codeHead = raw.split(':')[0].trim().toUpperCase();
        const PRESERVED_CODES = new Set([
            'ERR_RACE_ALL_FAILED',
            'ERR_NO_TOOL_NODE',
            'ERR_NO_NODE',
            'ERR_NO_URLS',
            'ERR_INVALID_ZIP_HEADER',
            'ERR_INVALID_ARCHIVE',
            'ERR_SIZE_TOO_SMALL',
            'ERR_SHA256_MISMATCH',
            'ERR_STEAM_MISSING',
            'ERR_DIR_PERMISSION',
            'ERR_LOCAL_COMPONENT_MISSING',
            'ERR_ALL_NODES_DOWN',
            'ERR_STEAM_LOCKING',
            'STEAM_STILL_RUNNING',
            'STEAM_NOT_FOUND',
            'STEAM_NOT_FOUND_EXE',
            'TOOLS_PULL_FAIL',
            'TOOLS_PULL_INCOMPLETE',
            'TOOLS_MISSING',
            'DEPLOY_IN_PROGRESS',
            'DEPLOY_FAIL',
            'REPAIR_FAIL',
            'VERIFY_FAIL',
            'PREREQ_MISSING',
            'ERR_GATEWAY_EXCEPTION',
            'ERR_SERVER_REQUIRED',
            'ERR_NETWORK_ERROR',
            'NETWORK_ERROR',
            'BUSY',
            'BUSY_DEPLOYING',
            'BAD_ARG',
            'NO_LEGACY_DATA',
            'ENV_WRITE_FAIL',
            'ERR_UNKNOWN',
            'ERR_ENGINE_SWITCH_FAIL'
        ]);
        if (PRESERVED_CODES.has(codeHead)) {
            const colonIdx = raw.indexOf(':');
            if (colonIdx === -1) return codeHead;
            const detail = raw.slice(colonIdx + 1).trim();
            return detail ? `${codeHead}:${detail}` : codeHead;
        }

        const unzipMatch = raw.match(/7Z_EXTRACT_FAILED_CODE_(\d+)/i);
        if (unzipMatch) {
            return `ERR_UNZIP_EXIT:${unzipMatch[1]}`;
        }

        const msg = raw.toLowerCase();
        if (msg.includes('enoent') || msg.includes('no such file') || msg.includes('未找到')) {
            return 'ERR_LOCAL_COMPONENT_MISSING';
        }
        if (msg.includes('eacces') || msg.includes('eperm') || msg.includes('access denied') || msg.includes('permission denied')) {
            return 'ERR_DIR_PERMISSION';
        }
        if (msg.includes('ebusy') || msg.includes('locked')) {
            return 'ERR_STEAM_LOCKING';
        }
        if (msg.includes('network') || msg.includes('timeout') || msg.includes('econnreset') || msg.includes('econnrefused') || msg.includes('etimedout') || msg.includes('enotfound') || msg.includes('fetch failed') || msg.includes('断开')) {
            return 'ERR_ALL_NODES_DOWN';
        }
        return fallbackCode === 'ERR_UNKNOWN_DEPLOY' ? `ERR_UNKNOWN_DEPLOY:${raw}` : fallbackCode;
    }

    private static async killSteam(): Promise<void> {
        this.broadcast(null, 'protocol.STATUS_KILL_STEAM', 'clean');
        await ModeSwitchService.ensureSteamDead();
    }

    private static assertWritableDir(dir: string): void {
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        const probe = path.join(dir, `.tc_probe_${process.pid}_${Date.now()}`);
        try {
            fs.writeFileSync(probe, '1');
            fs.unlinkSync(probe);
        } catch (e: any) {
            const code = String(e?.code || e?.message || '').toUpperCase();
            if (code.includes('EACCES') || code.includes('EPERM') || code.includes('EROFS')) {
                throw new Error('ERR_DIR_PERMISSION');
            }
            throw e;
        }
    }
    
    private static prefetchingPromise: Promise<boolean> | null = null;

    static async waitForPrefetch(): Promise<void> {
        if (this.prefetchingPromise) {
            try { await this.prefetchingPromise; } catch {}
        }
    }

    /**
     * 后台静默预拉取最新引擎工具包压缩档（仅缓存校验通过的 tool.zip，不解压任何 DLL，避免启动期触发杀软 DLL 拦截）
     */
    static async prefetchToolsCache(remoteConfig: any): Promise<boolean> {
        if (this.prefetchingPromise) return this.prefetchingPromise;
        this.prefetchingPromise = (async () => {
            if (!remoteConfig || !remoteConfig.success) return false;
            if (this.hasActiveDeployment() || ModeSwitchService.isBusy()) return false;

            const toolsDir = ModeSwitchService.toolsDir;
            const expectedVersion = Number(remoteConfig.engine_version || 0);
            const expectedSha256 = typeof remoteConfig.tool_sha256 === 'string'
                ? remoteConfig.tool_sha256.trim().toLowerCase()
                : '';
            const toolMirrors: string[] = Array.isArray(remoteConfig.mirrors) && remoteConfig.mirrors.length > 0
                ? remoteConfig.mirrors
                : (remoteConfig.tool_url ? [remoteConfig.tool_url] : []);

            const destZipPath = path.join(toolsDir, 'tool.zip');
            const currentMeta = this.readToolsVersionMeta(toolsDir);
            const versionSatisfied = expectedVersion <= 0 || currentMeta.version >= expectedVersion;
            if (versionSatisfied && await this.isLocalToolZipValid(destZipPath, expectedSha256)) {
                return true;
            }
            if (toolMirrors.length === 0) return false;

            const taskDir = path.join(this.TEMP_ROOT, `prefetch_${Date.now()}`);
            try {
                this.assertWritableDir(toolsDir);
                fs.mkdirSync(taskDir, { recursive: true });
                const stagedZip = path.join(taskDir, 'tool.zip');
                await RacingDownloader.raceSmallFile(toolMirrors, {
                    destPath: stagedZip,
                    label: 'LABEL_TOOL_PACK_PREFETCH',
                    expectedSha256: expectedSha256 || undefined
                });
                if (this.hasActiveDeployment() || ModeSwitchService.isBusy()) {
                    return false;
                }
                const prevMeta = this.readToolsVersionMeta(toolsDir);
                await this.retryFileOpAsync(() => {
                    this.atomicCopyFile(stagedZip, destZipPath);
                    if (expectedVersion > 0 || expectedSha256) {
                        const resolvedVer = expectedVersion > 0 ? expectedVersion : prevMeta.version;
                        fs.writeFileSync(
                            path.join(toolsDir, 'tool_version.json'),
                            JSON.stringify({
                                version: resolvedVer,
                                extracted_version: prevMeta.extractedVersion,
                                ...(expectedSha256 ? { sha256: expectedSha256 } : {}),
                                ts: Date.now()
                            }),
                            'utf-8'
                        );
                    }
                });
                console.log(`[TitanProtocol] 工具包压缩档静默预热完成 v${expectedVersion}`);
                return true;
            } catch (e: any) {
                console.warn('[TitanProtocol] 工具包缓存静默预热跳过:', e?.message || e);
                return false;
            } finally {
                await this.cleanupDirAsync(taskDir);
            }
        })();

        try {
            return await this.prefetchingPromise;
        } finally {
            this.prefetchingPromise = null;
        }
    }

    static releaseLock(key: string): void {
        if (this.deploymentLocks.has(key)) {
            const lockAge = Date.now() - (this.deploymentLocks.get(key) || 0);
            console.log(`[TitanProtocol] 强制释放锁: ${key} (已持有: ${lockAge}ms)`);
            this.deploymentLocks.delete(key);
            if (key === this.GLOBAL_LOCK_KEY) this.activeGlobalLockToken = null;
        }
    }

    static async forceRestore(steamPath: string): Promise<ProtocolResult> {
        try {
            this.broadcast(10, 'protocol.STATUS_LOCATE_STEAM', 'init');
            
            await this.killSteam();
            
            // 改造：CR 钉死 ostDir，绝对不从 Steam 根误杀；增加 opensteamtool.toml.bak 存量清理
            const targetFiles = [
                'xinput1_4.dll', 'xinput1_4.dll.bak',
                'dwmapi.dll', 'dwmapi.dll.bak',
                'OpenSteamTool.dll', 'OpenSteamTool.dll.bak',
                'opensteamtool.toml', 'opensteamtool.toml.bak',
                'cloud_redirect.dll', 'cloud_redirect_cli.exe',
                'cloud_redirect.log',
                path.join('bin', 'diversion.dll'),
                path.join('bin', 'diversion64.dll')
            ];
            
            let deletedFiles = 0;
            for (const file of targetFiles) {
                const filePath = path.join(steamPath, file);
                if (fs.existsSync(filePath)) {
                    try {
                        fs.unlinkSync(filePath);
                        deletedFiles++;
                    } catch {}
                }
            }
            this.broadcast(40, `protocol.STATUS_CLEAN_COMPONENTS:${deletedFiles}`, 'clean');

            const thirdPartyDirs = ['stplug-in', this.PLUGIN_DIR_NAME_OST, 'opensteamtool', 'cloud_redirect', 'localcloud'];
            for (const dirName of thirdPartyDirs) {
                const tpDir = path.join(steamPath, 'config', dirName);
                const rootTpDir = path.join(steamPath, dirName);
                if (fs.existsSync(tpDir)) { try { fs.rmSync(tpDir, { recursive: true, force: true }); } catch {} }
                if (fs.existsSync(rootTpDir)) { try { fs.rmSync(rootTpDir, { recursive: true, force: true }); } catch {} }
            }
            const cleanRes = await this.cleanAndQuarantineConflicts(steamPath);
            this.broadcast(70, 'protocol.STATUS_CLEAN_MATRIX', 'clean');

            // TC-P7: 模式感知恢复 -- 纯净模式保留 TC\ost 工件, 扫净 Steam 根后关闭分流标记
            if (ModeSwitchService.getMode() === 'pure') {
                this.broadcast(85, 'protocol.STATUS_DIVERSION_OFF', 'clean');
                ModeSwitchService.setTomlKey(path.join(ModeSwitchService.ostDir, 'opensteamtool.toml'), 'diversion', 'enabled', 'false');
            }

            this.broadcast(100, 'protocol.STATUS_RESTORE_DONE', 'done');
            const rem = cleanRes.remainingConflicts;
            const stubbornLabels = [...rem.summaryLabels];
            for (const file of targetFiles) {
                if (fs.existsSync(path.join(steamPath, file)) && !stubbornLabels.includes(file)) {
                    stubbornLabels.push(file);
                }
            }
            for (const dirName of thirdPartyDirs) {
                if (fs.existsSync(path.join(steamPath, 'config', dirName))) {
                    const lbl = path.join('config', dirName);
                    if (!stubbornLabels.includes(lbl)) stubbornLabels.push(lbl);
                }
                if (fs.existsSync(path.join(steamPath, dirName)) && !stubbornLabels.includes(dirName)) {
                    stubbornLabels.push(dirName);
                }
            }
            if (stubbornLabels.length > 0) {
                return { success: true, msg: `SUCCESS_FORCE_RESTORE_PARTIAL:${stubbornLabels.slice(0, 4).join(', ')}` };
            }
            return { success: true, msg: 'FORCE_RESTORE_OK' };

        } catch (e: any) {
            this.broadcast(0, `protocol.STATUS_CLEAN_FAIL:${this.translateError(e)}`, 'error');
            return { success: false, msg: this.translateError(e) };
        }
    }

    static async uninstall(steamPath: string, appId: string, _targetId?: string | number, engine: 'ost' = 'ost'): Promise<ProtocolResult> {
        try {
            this.broadcast(10, `protocol.STATUS_UNINSTALL_INIT:${appId}`, 'init');

            const pluginDirName = this.PLUGIN_DIR_NAME_OST;
            const artifactRoot = ModeSwitchService.getActiveRoot(steamPath);
            const pluginDir = path.join(artifactRoot, 'config', pluginDirName);
            const depotDir = path.join(steamPath, 'depotcache');
            const luaPath = path.join(pluginDir, `${appId}.lua`);
            const legacyLuaPath = path.join(steamPath, 'config', pluginDirName, `${appId}.lua`);

            const ledger = new Map<string, string>();

            const cachePath = path.join(Db.getDataRoot(), 'cache', 'manifest_cache.json');
            if (fs.existsSync(cachePath)) {
                try {
                    const cache = JSON.parse(fs.readFileSync(cachePath, 'utf-8'));
                    const entries = cache[appId];
                    if (Array.isArray(entries)) {
                        for (const entry of entries) {
                            if (entry.depotId && entry.manifestId) ledger.set(entry.depotId, entry.manifestId);
                        }
                    }
                } catch {}
            }

            if (fs.existsSync(luaPath)) {
                const content = fs.readFileSync(luaPath, 'utf-8');
                const re = /setManifestid\s*\(\s*(\d+)\s*,\s*"([^"]+)"\s*(?:,\s*\d+\s*)?\)/g;
                let m: RegExpExecArray | null;
                while ((m = re.exec(content)) !== null) {
                    ledger.set(m[1], m[2]);
                }
                if (fs.existsSync(luaPath)) { try { fs.unlinkSync(luaPath) } catch { } }
                if (fs.existsSync(legacyLuaPath)) { try { fs.unlinkSync(legacyLuaPath) } catch { } }
                const pureLuaPath = path.join(ModeSwitchService.ostDir, 'config', pluginDirName, `${appId}.lua`);
                if (fs.existsSync(pureLuaPath)) { try { fs.unlinkSync(pureLuaPath) } catch { } }
                this.broadcast(40, `protocol.STATUS_CLEAN_LUA:${appId}`, 'clean');
            }

            const acfPath = path.join(steamPath, 'steamapps', `appmanifest_${appId}.acf`);
            if (fs.existsSync(acfPath)) {
                const content = fs.readFileSync(acfPath, 'utf-8');
                const re = /"(\d+)"\s*\{[^}]*"manifest"\s*"(\d+)"[^}]*\}/g;
                let m: RegExpExecArray | null;
                while ((m = re.exec(content)) !== null) {
                    ledger.set(m[1], m[2]);
                }
            }

            let manifestRemoved = 0;
            for (const [depotId, manifestId] of ledger) {
                const f = path.join(depotDir, `${depotId}_${manifestId}.manifest`);
                if (fs.existsSync(f)) {
                    fs.unlinkSync(f);
                    manifestRemoved++;
                }
            }

            this.broadcast(70, `protocol.STATUS_CLEAN_MANIFEST:${manifestRemoved}`, 'clean');
            this.broadcast(100, 'protocol.STATUS_UNINSTALL_DONE', 'done');
            return { success: true, msg: 'UNINSTALL_OK' };

        } catch (e: any) {
            this.broadcast(0, `protocol.STATUS_UNINSTALL_FAIL:${this.translateError(e)}`, 'error');
            return { success: false, msg: this.translateError(e) };
        }
    }

    static async deploy(steamPath: string, config: ProtocolConfig, engine: 'ost' = 'ost'): Promise<ProtocolResult> {
        if (!config.allow_during_mode_switch && ModeSwitchService.isBusy()) {
            this.broadcast(0, 'protocol.STATUS_MODE_SWITCHING', 'error');
            return { success: false, msg: 'MODE_SWITCHING' };
        }

        this.cleanExpiredLocks();

        if (this.deploymentLocks.has(this.GLOBAL_LOCK_KEY)) {
            if (Date.now() - this.deploymentLocks.get(this.GLOBAL_LOCK_KEY)! < this.LOCK_TTL_MS) {
                return { success: false, msg: 'DEPLOY_IN_PROGRESS' };
            }
            this.deploymentLocks.delete(this.GLOBAL_LOCK_KEY);
        }

        const lockToken = Symbol('deploy');
        this.deploymentLocks.set(this.GLOBAL_LOCK_KEY, Date.now());
        this.activeGlobalLockToken = lockToken;

        const taskDir = path.join(this.TEMP_ROOT, `deploy_${config.app_id}_${Date.now()}`);

        try {
            if (!steamPath || !fs.existsSync(steamPath)) {
                throw new Error('ERR_STEAM_MISSING');
            }
            if (!fs.existsSync(taskDir)) fs.mkdirSync(taskDir, { recursive: true });

            // 存量自愈：旧时代 dwmapi 劫持与早期 bin/diversion*.dll 影子克隆已废弃，部署时检测到则静默清理
            for (const deadFile of ['dwmapi.dll', 'dwmapi.dll.bak', path.join('bin', 'diversion.dll'), path.join('bin', 'diversion64.dll')]) {
                const deadPath = path.join(steamPath, deadFile);
                if (fs.existsSync(deadPath)) {
                    try { fs.unlinkSync(deadPath); } catch {}
                }
            }

            // 绑定系统自检同款 Pattern 对齐检测与静默自愈（复用 PatternSyncService 现成能力）
            if (engine === 'ost') {
                try {
                    const alignCheck = PatternSyncService.diagnoseAlignment(steamPath);
                    if (!alignCheck.ok) {
                        this.broadcast(8, 'protocol.STATUS_HEAL_PATTERN', 'sync');
                        await PatternSyncService.validatePatterns();
                    }
                } catch (err: any) {
                    console.warn('[TitanProtocol] 部署前 Pattern 对齐自愈异常:', err?.message);
                }
            }
            
            const pluginDirName = this.PLUGIN_DIR_NAME_OST;
            const ostArtifactRoot = ModeSwitchService.getRootSync(steamPath) || steamPath;
            this.assertWritableDir(steamPath);
            if (ostArtifactRoot !== steamPath) {
                this.assertWritableDir(ostArtifactRoot);
            }
            if (ModeSwitchService.getMode() === 'pure' && ModeSwitchService.ostDir !== ostArtifactRoot && ModeSwitchService.ostDir !== steamPath) {
                this.assertWritableDir(ModeSwitchService.ostDir);
            }

            // TC-P32: 源头收敛(Single Source of Truth) -- 纯净模式默认工件剔除 xinput，且收敛过滤入参
            const fallbackDlls = ModeSwitchService.getMode() === 'pure'
                ? ['OpenSteamTool.dll', 'cloud_redirect.dll', 'cloud_redirect_cli.exe']
                : ['xinput1_4.dll', 'OpenSteamTool.dll', 'cloud_redirect.dll', 'cloud_redirect_cli.exe'];
            const rawTargetDlls = config.target_dlls && config.target_dlls.length > 0 ? config.target_dlls : fallbackDlls;
            const effectiveTargetDlls = ModeSwitchService.getMode() === 'pure'
                ? rawTargetDlls.filter(d => d.toLowerCase() !== 'xinput1_4.dll')
                : rawTargetDlls;

            const toolMirrors = config.tool_mirrors && config.tool_mirrors.length > 0 ? config.tool_mirrors : (config.tool_url ? [config.tool_url] : []);
            let manifestMirrors = config.manifest_mirrors && config.manifest_mirrors.length > 0 ? config.manifest_mirrors : (config.manifest_url ? [config.manifest_url] : []);

            let skipEnvironmentSetup = false;
            
            if (config.fast_mode) {
                this.broadcast(5, 'protocol.STATUS_CHECK_ENV', 'check');
                if (this.checkEnvironment(steamPath, effectiveTargetDlls, pluginDirName, engine, config.expected_engine_version)) {
                    skipEnvironmentSetup = true;
                    this.broadcast(10, 'protocol.STATUS_ENV_GREEN', 'check');
                }
            }

            if (!skipEnvironmentSetup) {
                await this.waitForPrefetch();
                const toolsDir = ModeSwitchService.toolsDir;
                this.assertWritableDir(toolsDir);
                const toolZipPath = path.join(toolsDir, 'tool.zip');
                
                const expectedToolSha256 = typeof config.tool_sha256 === 'string'
                    ? config.tool_sha256.trim().toLowerCase()
                    : '';

                // 优先检查本地 toolsDir 工具包缓存是否齐全
                let cacheHit = this.checkToolsCache(toolsDir, effectiveTargetDlls, engine, config.expected_engine_version, expectedToolSha256);

                // 若文件未齐全但本地存在有有效版本号证明的 tool.zip，先经隔离暂存区解压校验再覆盖 toolsDir；缺少版本号、SHA不匹配或损坏时视为过期并重新拉取
                if (!cacheHit && fs.existsSync(toolZipPath)) {
                    let localZipOutdated = false;
                    const verFile = path.join(toolsDir, 'tool_version.json');
                    if (config.expected_engine_version && config.expected_engine_version > 0) {
                        localZipOutdated = true;
                        try {
                            if (fs.existsSync(verFile)) {
                                const cachedVer = JSON.parse(fs.readFileSync(verFile, 'utf-8'))?.version || 0;
                                if (cachedVer >= config.expected_engine_version) localZipOutdated = false;
                            }
                        } catch {
                            localZipOutdated = true;
                        }
                    } else if (!fs.existsSync(verFile) && toolMirrors.length > 0) {
                        localZipOutdated = true;
                    }
                    if (!localZipOutdated && !(await this.isLocalToolZipValid(toolZipPath, expectedToolSha256))) {
                        localZipOutdated = true;
                    }
                    if (!localZipOutdated) {
                        try {
                            const localStageDir = path.join(taskDir, 'local_tool_stage');
                            await this.stageAndPromoteToolZip(toolZipPath, localStageDir, toolsDir, effectiveTargetDlls, config.expected_engine_version, expectedToolSha256);
                            cacheHit = this.checkToolsCache(toolsDir, effectiveTargetDlls, engine, config.expected_engine_version, expectedToolSha256);
                        } catch {}
                    }
                }

                // 仅当本地缓存不可用时，才走网络竞速下载（先下载并解压到隔离暂存区校验，完整后再覆盖 toolsDir）
                if (!cacheHit) {
                    if (toolMirrors.length === 0) throw new Error('ERR_NO_TOOL_NODE');
                    const stagedToolZip = path.join(taskDir, 'tool.zip');
                    const stagedToolDir = path.join(taskDir, 'tool_stage');
                    await this.downloadWithMirrors(toolMirrors, stagedToolZip, 'LABEL_TOOL_PACK', expectedToolSha256 || undefined);
                    this.broadcast(40, 'protocol.STATUS_EXTRACT_COMPONENTS', 'extract');
                    await this.stageAndPromoteToolZip(stagedToolZip, stagedToolDir, toolsDir, effectiveTargetDlls, config.expected_engine_version, expectedToolSha256);
                } else {
                    this.broadcast(40, 'protocol.STATUS_CACHE_HIT', 'check');
                }

                await this.killSteam();

                this.broadcast(60, 'protocol.STATUS_VERIFY_IO', 'install');

                // TC-P32: 纯净模式下执行双根物理净化(tc/ost 与 Steam 根)，彻底铲除历史 xinput 及其备份残留 (带退避重试)
                if (ModeSwitchService.getMode() === 'pure') {
                    for (const f of ['xinput1_4.dll', 'xinput1_4.dll.bak']) {
                        await this.retryFileOpAsync(() => {
                            const ostTarget = path.join(ostArtifactRoot, f);
                            if (fs.existsSync(ostTarget)) fs.unlinkSync(ostTarget);
                            const steamTarget = path.join(steamPath, f);
                            if (fs.existsSync(steamTarget)) fs.unlinkSync(steamTarget);
                        });
                    }
                }

                // 改造：CR 运行件恒装 ostDir，从 rootDlls 中剔除，两模式下绝对不向 Steam 根写入 CR
                const rootDlls = effectiveTargetDlls.filter(d => !this.isCrOstArtifact(d));
                await this.installDLL(toolsDir, ostArtifactRoot, rootDlls);
                const crArtifacts: string[] = [];
                if (effectiveTargetDlls.some(d => d.toLowerCase() === 'cloud_redirect.dll')) {
                    crArtifacts.push('cloud_redirect.dll');
                }
                if (effectiveTargetDlls.some(d => d.toLowerCase() === 'cloud_redirect_cli.exe') || this.findDllInDir(toolsDir, 'cloud_redirect_cli.exe')) {
                    crArtifacts.push('cloud_redirect_cli.exe');
                }
                if (crArtifacts.length > 0) {
                    await this.installDLL(toolsDir, ModeSwitchService.ostDir, crArtifacts);
                }
                
                // toml 纯覆盖安装（删去 bak）
                await this.installToml(toolsDir, ostArtifactRoot, engine);
                // template toml overwrote mode/cloud flags: rewrite both to current state
                const tomlNow = ModeSwitchService.getActiveTomlPath(steamPath);
                ModeSwitchService.setTomlKey(tomlNow, 'diversion', 'enabled', ModeSwitchService.getMode() === 'pure' ? 'true' : 'false');
                const cloudEnabled = Db.get<boolean>('user_pref_cloud_save') ?? true;
                CloudSaveService.setTomlCloudEnabled(steamPath, cloudEnabled);

                // 存量云存档自动兜底平滑迁移：部署完成后若检测到 Steam 根残留，静默迁移入 TC/ost
                try {
                    const legacyCrDir = path.join(steamPath, 'cloud_redirect');
                    const legacyCrLog = path.join(steamPath, 'cloud_redirect.log');
                    if (fs.existsSync(legacyCrDir) || fs.existsSync(legacyCrLog)) {
                        await CloudSaveService.migrateCrStorage();
                    }
                } catch {}

                // 全量更新工具包成功后，持久化对齐的引擎版号与就绪状态
                const promotedMeta = this.readToolsVersionMeta(toolsDir);
                const persistedVer = Math.max(config.expected_engine_version || 0, promotedMeta.extractedVersion || 0);
                if (persistedVer > 0) {
                    const oldCfg = Db.get<any>(`engine_config_${engine}`) || {};
                    Db.set(`engine_config_${engine}`, {
                        ...oldCfg,
                        version: persistedVer,
                        engine_status: 'ready',
                        updated_at: Date.now()
                    });
                }
            }

            if (manifestMirrors.length > 0) {
                const manifestZipPath = path.join(taskDir, 'manifest.zip');
                const manifestDir = path.join(taskDir, 'manifest_extract');
                
                await this.downloadWithMirrors(manifestMirrors, manifestZipPath, '清单协议矩阵');
                
                this.broadcast(75, 'protocol.STATUS_EXTRACT_MANIFEST', 'extract');
                await ArchiveService.extract(manifestZipPath, manifestDir);

                await this.distributeResources(manifestDir, steamPath, pluginDirName, config.app_id);
            } else {
                this.broadcast(80, 'protocol.STATUS_NO_MANIFEST', 'init');
            }

            await this.cleanupDirAsync(taskDir);
            this.broadcast(100, 'protocol.STATUS_DEPLOY_DONE', 'done');
            return { success: true, msg: 'DEPLOY_OK', path: steamPath, needRestartSteam: false };

        } catch (e: any) {
            await this.cleanupDirAsync(taskDir);
            const translatedErr = this.translateError(e);
            this.broadcast(0, `protocol.STATUS_DEPLOY_FAIL:${translatedErr}`, 'error');
            return { success: false, msg: translatedErr };
        } finally {
            if (this.activeGlobalLockToken === lockToken) {
                this.activeGlobalLockToken = null;
                this.deploymentLocks.delete(this.GLOBAL_LOCK_KEY);
            }
            this.deploymentLocks.delete(config.app_id);
        }
    }

    private static cleanExpiredLocks(): void {
        const now = Date.now();
        for (const [appId, lockTime] of this.deploymentLocks.entries()) {
            if (now - lockTime > this.LOCK_TTL_MS) this.deploymentLocks.delete(appId);
        }
    }

    static hasActiveDeployment(): boolean {
        this.cleanExpiredLocks();
        return this.deploymentLocks.size > 0;
    }

    // 改造：CR 探测单独定向到 ostDir，并严格校验引擎版号对齐
    private static checkEnvironment(steamPath: string, targetDlls: string[], pluginDirName: string, engine: 'ost' = 'ost', expectedVersion?: number): boolean {
        if (!fs.existsSync(path.join(ModeSwitchService.getActiveRoot(steamPath), 'config', pluginDirName))) return false;
        if (!targetDlls || targetDlls.length === 0) return false;
        const toolsDir = ModeSwitchService.toolsDir;
        for (const dll of targetDlls) {
            const checkDir = this.isCrOstArtifact(dll)
                ? ModeSwitchService.ostDir
                : ModeSwitchService.getActiveRoot(steamPath);
            const deployedDll = path.join(checkDir, dll);
            if (!fs.existsSync(deployedDll)) return false;
            // 校验已部署 DLL 与本地 tools 最新包尺寸是否一致，不一致则判定需要补覆盖更新
            const cachedDll = this.findDllInDir(toolsDir, dll);
            if (cachedDll && fs.existsSync(cachedDll)) {
                try {
                    if (fs.statSync(deployedDll).size !== fs.statSync(cachedDll).size) return false;
                } catch { return false; }
            }
        }
        if (!targetDlls.some(d => d.toLowerCase() === 'cloud_redirect_cli.exe')) {
            const cachedCli = this.findDllInDir(toolsDir, 'cloud_redirect_cli.exe');
            if (cachedCli && fs.existsSync(cachedCli)) {
                const deployedCli = path.join(ModeSwitchService.ostDir, 'cloud_redirect_cli.exe');
                try {
                    if (!fs.existsSync(deployedCli) || fs.statSync(deployedCli).size !== fs.statSync(cachedCli).size) {
                        return false;
                    }
                } catch { return false; }
            }
        }
        if (!fs.existsSync(ModeSwitchService.getActiveTomlPath(steamPath))) return false;
        const toolsMeta = this.readToolsVersionMeta(toolsDir);
        if (toolsMeta.version > 0 && toolsMeta.extractedVersion < toolsMeta.version) {
            return false;
        }

        // 版号对齐校验：若指定了期望版号，且本地记录版号落后，则环境校验失败，强制全量拉取
        if (expectedVersion && expectedVersion > 0) {
            const localVer = Db.get<any>(`engine_config_${engine}`)?.version || 0;
            if (localVer < expectedVersion) {
                console.log(`[TitanProtocol] 引擎版号未对齐后端最新 (本地: v${localVer}, 期望: v${expectedVersion})，环境校验失败`);
                return false;
            }
        }
        return true;
    }

    private static readToolsVersionMeta(toolsDir: string): { version: number; extractedVersion: number; sha256: string } {
        try {
            const verFile = path.join(toolsDir, 'tool_version.json');
            if (!fs.existsSync(verFile)) return { version: 0, extractedVersion: 0, sha256: '' };
            const data = JSON.parse(fs.readFileSync(verFile, 'utf-8'));
            const version = Number(data?.version || 0);
            const extractedVersion = typeof data?.extracted_version === 'number' ? data.extracted_version : version;
            const sha256 = typeof data?.sha256 === 'string' ? data.sha256.trim().toLowerCase() : '';
            return { version, extractedVersion, sha256 };
        } catch {
            return { version: 0, extractedVersion: 0, sha256: '' };
        }
    }

    private static computeFileSha256(filePath: string): Promise<string> {
        return new Promise((resolve, reject) => {
            const hash = crypto.createHash('sha256');
            const stream = fs.createReadStream(filePath);
            stream.on('data', chunk => hash.update(chunk));
            stream.on('end', () => resolve(hash.digest('hex').toLowerCase()));
            stream.on('error', err => reject(err));
        });
    }

    private static async isLocalToolZipValid(zipPath: string, expectedSha256?: string): Promise<boolean> {
        if (!fs.existsSync(zipPath)) return false;
        const archiveOk = await ArchiveService.test(zipPath);
        if (!archiveOk) return false;
        const normalizedExpected = (expectedSha256 || '').trim().toLowerCase();
        if (normalizedExpected) {
            try {
                const actual = await this.computeFileSha256(zipPath);
                if (actual !== normalizedExpected) return false;
            } catch {
                return false;
            }
        }
        return true;
    }

    private static atomicCopyFile(srcPath: string, destPath: string): void {
        const tmpPath = `${destPath}.tmp-${process.pid}-${Date.now()}`;
        try {
            fs.copyFileSync(srcPath, tmpPath);
            fs.renameSync(tmpPath, destPath);
        } catch (err) {
            try {
                if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
            } catch {}
            throw err;
        }
    }

    private static checkToolsCache(toolsDir: string, targetDlls: string[], engine: 'ost' = 'ost', expectedVersion?: number, expectedSha256?: string): boolean {
        if (!fs.existsSync(toolsDir)) return false;
        for (const dll of targetDlls) {
            if (!this.findDllInDir(toolsDir, dll)) return false;
        }
        if (!fs.existsSync(path.join(toolsDir, 'opensteamtool.toml'))) return false;

        const verFile = path.join(toolsDir, 'tool_version.json');
        const meta = this.readToolsVersionMeta(toolsDir);
        // 若静默预热已缓存新版 tool.zip 但尚未解压，旧散装文件视为过期
        if (meta.version > 0 && meta.extractedVersion < meta.version) return false;

        // 若后端下发了强 SHA-256 校验值，必须与本地记录一字不差
        const normalizedSha = (expectedSha256 || '').trim().toLowerCase();
        if (normalizedSha && meta.sha256 !== normalizedSha) return false;

        // 缓存版号校验：若期望版号高于已解压版号，旧缓存失效
        if (expectedVersion && expectedVersion > 0) {
            if (!fs.existsSync(verFile)) return false;
            if (meta.extractedVersion < expectedVersion) return false;
        }
        return true;
    }

    private static async downloadWithMirrors(mirrors: string[], dest: string, label: string, expectedSha256?: string): Promise<void> {
        if (mirrors.length === 0) throw new Error(`ERR_NO_NODE:${label}`);
        this.broadcast(null, JSON.stringify({ key: 'protocol.STATUS_DOWNLOAD_NODE', params: { node: `NODE_RACING:${mirrors.length}`, label } }), 'download');
        await RacingDownloader.raceSmallFile(mirrors, { destPath: dest, label, expectedSha256 });
    }

    private static delay(ms: number): Promise<void> {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    private static async retryFileOpAsync<T>(op: () => T): Promise<T> {
        let lastErr: any;
        for (let i = 0; i < 3; i++) {
            try {
                return op();
            } catch (e: any) {
                lastErr = e;
                const msg = String(e?.message || e?.code || '').toLowerCase();
                if (i < 2 && (msg.includes('ebusy') || msg.includes('eperm') || msg.includes('eacces') || msg.includes('locked'))) {
                    await this.delay(500 * (i + 1));
                    continue;
                }
                throw e;
            }
        }
        throw lastErr;
    }

    // 改造：公开为 static 供外部同构调用，纯覆盖部署，彻底删去 .bak 备份分支
    static async installToml(sourceDir: string, steamPath: string, engine: 'ost' = 'ost'): Promise<void> {
        const sourceToml = path.join(sourceDir, 'opensteamtool.toml');
        const targetToml = ModeSwitchService.getActiveTomlPath(steamPath);

        if (!fs.existsSync(sourceToml)) {
            console.warn('[TitanProtocol] 源 toml 不存在，跳过: ' + sourceToml);
            return;
        }

        const targetDir = path.dirname(targetToml);
        if (!fs.existsSync(targetDir)) {
            fs.mkdirSync(targetDir, { recursive: true });
        }

        await this.retryFileOpAsync(() => {
            fs.copyFileSync(sourceToml, targetToml);
        });

        console.log('[TitanProtocol] opensteamtool.toml 已纯覆盖部署');
    }

    private static async distributeResources(sourceDir: string, steamRoot: string, pluginDirName: string, appId?: string) {
        const pluginDir = path.join(ModeSwitchService.getActiveRoot(steamRoot), 'config', pluginDirName);
        const depotDir = path.join(steamRoot, 'depotcache');

        if (!fs.existsSync(pluginDir)) fs.mkdirSync(pluginDir, { recursive: true });
        if (!fs.existsSync(depotDir)) fs.mkdirSync(depotDir, { recursive: true });

        const manifestEntries: Array<{ depotId: string; manifestId: string; ts: number }> = [];
        const MANIFEST_RE = /^(\d+)_(\d+)\.manifest$/;

        const walkManifests = async (dir: string) => {
            if (!fs.existsSync(dir)) return;
            const files = fs.readdirSync(dir);
            for (const file of files) {
                const filePath = path.join(dir, file);
                if (fs.statSync(filePath).isDirectory()) {
                    await walkManifests(filePath);
                } else if (file.includes('_manifest') || file.endsWith('.manifest')) {
                    if (DepotHealerService.isCorruptManifest(filePath)) {
                        console.warn(`[TitanProtocol] 拦截损坏清单 (空文件名防崩溃): ${file}`);
                        continue;
                    }
                    const m = file.match(MANIFEST_RE);
                    if (m) {
                        manifestEntries.push({ depotId: m[1], manifestId: m[2], ts: Date.now() });
                    }
                    await this.retryFileOpAsync(() => {
                        fs.copyFileSync(filePath, path.join(depotDir, file));
                    });
                }
            }
        };
        await walkManifests(sourceDir);

        if (manifestEntries.length > 0 && appId) {
            try {
                const cacheDir = path.join(Db.getDataRoot(), 'cache');
                if (!fs.existsSync(cacheDir)) fs.mkdirSync(cacheDir, { recursive: true });
                const cachePath = path.join(cacheDir, 'manifest_cache.json');
                if (!this.manifestCacheInMemory) {
                    if (fs.existsSync(cachePath)) {
                        try { this.manifestCacheInMemory = JSON.parse(fs.readFileSync(cachePath, 'utf-8')); } catch {}
                    }
                    if (!this.manifestCacheInMemory) this.manifestCacheInMemory = {};
                }
                this.manifestCacheInMemory[appId] = manifestEntries;
                fs.writeFileSync(cachePath, JSON.stringify(this.manifestCacheInMemory, null, 2), 'utf-8');
            } catch (e: any) {
                console.warn('[TitanProtocol] 部署写入 manifest_cache.json 失败:', e.message);
            }
        }

        const walkLua = async (dir: string) => {
            if (!fs.existsSync(dir)) return;
            const files = fs.readdirSync(dir);
            for (const file of files) {
                const filePath = path.join(dir, file);
                if (fs.statSync(filePath).isDirectory()) {
                    await walkLua(filePath);
                } else if (file.endsWith('.lua')) {
                    const targetLuaPath = path.join(pluginDir, file);
                    const fileAppId = path.basename(file, '.lua');
                    const targetAppId = (appId && /^\d+$/.test(appId)) ? appId : fileAppId;

                    // ① 从临时解压文件读取原始 Lua 内容
                    let luaContent = fs.readFileSync(filePath, 'utf-8');

                    // ② 智能更新分流：仅【黄牌】游戏锁定版本（保留 setManifestid）；普通与红牌游戏默认开启更新（注释 setManifestid）
                    const isYellow = this.isYellowCardGame(targetAppId);
                    if (!isYellow) {
                        const lines = luaContent.split(/\r?\n/);
                        luaContent = lines.map(line => {
                            if (/setmanifestid\s*\(/i.test(line)) {
                                const trimmed = line.trim();
                                if (!trimmed.startsWith('--')) {
                                    return '-- ' + line;
                                }
                            }
                            return line;
                        }).join('\n');
                    }

                    // ③ 联动 DepotKey 密钥库静默注入（纯内存操作，单次组装）
                    luaContent = DepotKeyService.patchLuaContent(targetAppId, luaContent);

                    // ④ 单次原子写入生产目录，彻底杜绝连续覆写引发的 FileWatcher 抖动与状态竞争
                    await this.retryFileOpAsync(() => {
                        fs.writeFileSync(targetLuaPath, luaContent, 'utf-8');
                    });

                    // ⑤ 同步更新内存高速指纹缓存
                    try {
                        const stat = fs.statSync(targetLuaPath);
                        this.luaAutoUpdateCache.set(targetLuaPath, {
                            mtimeMs: stat.mtimeMs,
                            size: stat.size,
                            autoUpdate: !isYellow
                        });
                    } catch {
                        this.luaAutoUpdateCache.delete(targetLuaPath);
                    }
                }
            }
        };
        await walkLua(sourceDir);
    }

    private static async installDLL(sourceDir: string, steamPath: string, targetDlls: string[]) {
        for (const dllName of targetDlls) {
            const sourceDllPath = this.findDllInDir(sourceDir, dllName);
            const targetDll = path.join(steamPath, dllName);

            if (sourceDllPath) {
                if (!fs.existsSync(steamPath)) {
                    fs.mkdirSync(steamPath, { recursive: true });
                }
                await this.retryFileOpAsync(() => {
                    fs.copyFileSync(sourceDllPath, targetDll);
                });
            }
        }
    }

    private static findDllInDir(dir: string, dllName: string): string | null {
        if (!fs.existsSync(dir)) return null;
        for (const file of fs.readdirSync(dir)) {
            const fullPath = path.join(dir, file);
            if (fs.statSync(fullPath).isDirectory()) {
                const found = this.findDllInDir(fullPath, dllName);
                if (found) return found;
            } else if (file.toLowerCase() === dllName.toLowerCase()) {
                return fullPath;
            }
        }
        return null;
    }

    private static cleanEngineArtifactsInDir(dir: string): void {
        if (!fs.existsSync(dir)) return;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                this.cleanEngineArtifactsInDir(full);
                try {
                    if (fs.readdirSync(full).length === 0) fs.rmdirSync(full);
                } catch {}
            } else {
                const lower = entry.name.toLowerCase();
                if (lower.endsWith('.dll') || lower === 'opensteamtool.toml' || lower === 'cloud_redirect_cli.exe') {
                    fs.unlinkSync(full);
                }
            }
        }
    }

    private static async stageAndPromoteToolZip(
        zipPath: string,
        stageDir: string,
        toolsDir: string,
        targetDlls: string[],
        expectedEngineVersion?: number,
        expectedSha256?: string
    ): Promise<void> {
        // 按需解压：纯净模式不需要 xinput1_4.dll，直接由 7z 跳过不落盘
        const needsXinput = targetDlls.some(d => d.toLowerCase() === 'xinput1_4.dll');
        await ArchiveService.extract(zipPath, stageDir, needsXinput ? {} : { exclude: ['xinput1_4.dll'] });
        for (const dll of targetDlls) {
            if (!this.findDllInDir(stageDir, dll)) {
                throw new Error('TOOLS_PULL_INCOMPLETE');
            }
        }
        if (!fs.existsSync(path.join(stageDir, 'opensteamtool.toml'))) {
            throw new Error('TOOLS_PULL_INCOMPLETE');
        }
        const existingMeta = this.readToolsVersionMeta(toolsDir);
        const resolvedVersion = (expectedEngineVersion && expectedEngineVersion > 0)
            ? expectedEngineVersion
            : existingMeta.version;
        const resolvedSha256 = (expectedSha256 || '').trim().toLowerCase() || existingMeta.sha256;
        const destZipPath = path.join(toolsDir, 'tool.zip');
        await this.retryFileOpAsync(() => {
            this.cleanEngineArtifactsInDir(toolsDir);
            fs.cpSync(stageDir, toolsDir, { recursive: true, force: true });
            if (path.resolve(zipPath).toLowerCase() !== path.resolve(destZipPath).toLowerCase()) {
                this.atomicCopyFile(zipPath, destZipPath);
            }
            if (resolvedVersion > 0 || resolvedSha256) {
                fs.writeFileSync(
                    path.join(toolsDir, 'tool_version.json'),
                    JSON.stringify({
                        version: resolvedVersion,
                        extracted_version: resolvedVersion,
                        ...(resolvedSha256 ? { sha256: resolvedSha256 } : {}),
                        ts: Date.now()
                    }),
                    'utf-8'
                );
            }
        });
    }

    private static async cleanupDirAsync(dir: string) {
        if (!fs.existsSync(dir)) return;
        for (let i = 0; i < 3; i++) {
            try {
                fs.rmSync(dir, { recursive: true, force: true });
                return;
            } catch (e: any) {
                if (i === 2) {
                    console.warn(`[TitanProtocol] 临时目录残留清理失败: ${e?.message || e}，将在下次启动回收`);
                    return;
                }
                await this.delay(250 * (i + 1));
            }
        }
    }

    private static broadcast(progress: number | null, msg: string, step: string) {
        const win = BrowserWindow.getAllWindows()[0];
        if (win) {
            win.webContents.send('titan:protocol-log', { step, progress: progress ?? -1, msg });
        }
    }
}