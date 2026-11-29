# TitanCore 构建指南

## 环境要求

| 项 | 要求 |
|---|---|
| OS | Windows 10 / 11 x64 |
| Node.js | 22+（项目在 v22.23.3 上验证） |
| npm | 10+ |
| C++ 工具链 | Visual Studio 2022 Build Tools（"使用 C++ 的桌面开发"）+ CMake |
| 原生依赖 | `better-sqlite3`、`bufferutil`、`utf-8-validate`（`postinstall` 自动 rebuild） |

> 只跑前端类型检查 / 构建不需要 C++ 工具链；`npm ci` 的 `postinstall` 会执行 `electron-rebuild`，需要工具链。临时跳过：`npm ci --ignore-scripts`。

## 常用命令

```bash
npm ci                # 按 lock 文件安装（推荐，勿用 npm install 顶替）
npm run dev           # Vite 开发模式，启动 Electron
npm run build         # 仅构建前端 + 主进程，产物 dist/ 与 dist-electron/
npm run dist          # 完整打包，产物 release/<version>/
npm run build:native  # 通过 cmake-js 单独编译 tc_native.node
npx tsc --noEmit      # 类型检查（esbuild 构建不做类型检查，CI 必须单独跑）
```

## 原生模块

`native/tc_native.cc` 编译后为 `resources/bin/tc_native.node`，由 `src/main/utils/winNative.ts` 按以下顺序查找：

1. `resources/bin/tc_native.node`（打包环境）
2. `native/build/Release/tc_native.node`（开发 / cmake-js 默认输出）

修改 C++ 后必须重新执行 `npm run build:native`，否则主进程会加载旧二进制。

## 环境变量

服务端点与 salts 通过环境变量解耦，未设置时回退到社区默认值：

| 变量 | 用途 |
|---|---|
| `TITAN_SALT` | `SecurityService` 心跳 HMAC 默认盐 |
| `TITAN_PROTOCOL_SALT` | 协议层默认盐 |
| `TITAN_NODE_*` | 私有节点 / 服务端点 |

> 生产部署请在构建与运行环境中显式设置，不要依赖仓库默认值。

## 已知注意事项

- `npm ci` 若报 `node-gyp` / `dlltool.exe` 缺失，说明默认 toolchain 是 `windows-gnu`；原生编译需切到 `x86_64-pc-windows-msvc`。
- 安装包由 NSIS 生成，卸载脚本位于 `build/installer.nsh`。
- 更新器 `TitanUpdater.exe` 由 `package.json` 的 `extraResources` 打入 `resources/bin`，主进程启动时同步到 `%APPDATA%/titan-core/tools`。
