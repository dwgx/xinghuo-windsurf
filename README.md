# xinghuo-windsurf

> Windsurf Account Automation Tool — Electron Desktop App (Core Source Code)
>
> 星火无痕 · Windsurf 账号自动化管理工具（Electron 桌面应用，应用本体源码）

## Overview / 概述

A cross-platform Electron desktop application for automated Windsurf account management: batch registration, account import/export, seamless account switching, quota & expiration alerts, usage statistics visualization, and more. Built for individuals who maintain multiple Windsurf accounts.

一款基于 Electron 的跨平台桌面应用，用于自动化管理 Windsurf 账号：批量注册、账号导入导出、无感换号、到期与额度提醒、使用统计可视化等。面向需要集中维护多个 Windsurf 账号的个人用户。

Current version: **v8.4.8**

This repository contains the application core source. Building release-ready installers requires the Electron runtime shell and installer packaging configuration, which live outside this repo.

本仓库为应用本体源码。要打出与正式发布一致的安装包，还需要 Electron 运行时外壳与安装器打包配置，这部分不在本仓库内。

## Features / 功能

**Account Management / 账号管理**
- Batch registration, import/export, grouping, search and switching
- 批量注册、导入导出、分组、账号查询与切换

**Seamless Account Switching / 无感换号**
- Works with the companion Windsurf extension to switch accounts inside the editor without restart
- Auto-switch when quota is exhausted, quota polling, message-anchored switching, hotkey switching
- 配合配套的 Windsurf 扩展在编辑器内免重启切换账号
- 支持额度用尽自动切换、配额轮询、消息锚定切号、快捷键换号

**Usage Statistics / 使用统计**
- Quota, credits, request trend visualization
- 额度、积分、请求趋势可视化

**AI Prompt Management / AI 提示词管理**
- Define rules as project-level or global; auto-heals literal `\n` in stored prompts on startup
- 可将规则定义为项目级/全局规则；启动时自愈已存储提示词中的字面 `\n`

**Extension Integration / 插件联动**
- One-click install/update of the companion Windsurf extension, automatic account data sync
- 一键安装/更新配套的 Windsurf 扩展，账号数据自动同步

**Temp Email / 临时邮箱**
- Built-in temp email services (IMAP / API / Puppeteer scraping) for registration code retrieval
- 内置多家临时邮箱服务（IMAP / API / Puppeteer 抓取多种实现）用于注册流程收码

**Auxiliary / 辅助能力**
- Machine ID reset, registration bot, GitHub OAuth login (with TOTP), auto card binding
- 机器码重置、注册机、GitHub OAuth 登录（含 TOTP）、自动绑卡

<!-- TODO: "破甲 / autoBindCard" 等能力的具体行为未逐行核验，如需在 README 中详述请再确认。 -->

## Tech Stack / 技术栈

- Runtime: **Electron 26.6.10** (devDependency)
- Key dependencies: `axios`, `cheerio`, `puppeteer` / `puppeteer-real-browser`, `chrome-launcher`, `sql.js`, `mailparser`, `imap`, `uuid`, `lucide`

~60k lines of JavaScript. Full dependency list in [`package.json`](./package.json).

## Project Structure / 项目结构

```
main.js            Main process (Electron entry: windows, IPC handlers, system integration, proxy isolation)
renderer.js        Renderer process main script
index.html         UI (inline scripts & styles)
js/                Renderer-side modules (accounts, stats, updates, plugins, payments, Windsurf patches)
  github/          GitHub OAuth / Cookie / form parsing / TOTP
src/               Backend service modules (registration bot, temp email, machine ID reset, account file lock)
scripts/           Build scripts (syntax-check.js)
LICENSE            MIT
CONTRIBUTING.md    Contribution guide
KNOWN-ISSUES.md    Known issues / fix log
```

## Getting Started / 快速开始

**Prerequisites / 环境要求**
- Node.js 18+ (20+ recommended)
- Electron 26.6.10

**Install & Run / 安装与运行**

```bash
npm install
npm run check     # Syntax check: node --check per file (skips node_modules & vendor min files)
npm start         # electron . — launches the app
```

## Architecture / 架构简述

- **Main process (`main.js`)**: Window creation, all IPC handlers, system integration (files, processes, hotkeys), global state management (version detection, maintenance mode). Isolates `HTTP_PROXY` and other proxy env vars on startup to avoid interfering with internal requests.
- **Renderer (`renderer.js` + `index.html` + `js/`)**: UI and business logic, calls main process via `window.ipcRenderer.invoke(channel, ...)`.
- **Backend services (`src/`)**: Independent modules — registration bot, temp email, machine ID reset.
- Remote services handle versioning/auth, registration relay, and store; the client communicates over HTTP.

---

- **主进程（`main.js`）**：创建窗口、注册全部 IPC handler、集成系统能力（文件、进程、快捷键等），统一管理版本检测、维护模式等全局状态；启动时隔离 `HTTP_PROXY` 等代理环境变量以避免干扰内部请求。
- **渲染进程（`renderer.js` + `index.html` + `js/`）**：UI 与业务逻辑，通过 `window.ipcRenderer.invoke(channel, ...)` 调用主进程能力。
- **后台服务（`src/`）**：注册机、临时邮箱、机器码重置等独立模块。
- 版本/授权、注册中转、商店等由远端服务提供；客户端通过 HTTP 调用。

## Configuration / 配置

- Remote API endpoints, Worker access keys, Firebase API Key, and other constants are centralized in [`js/constants.js`](./js/constants.js) (includes `REQUEST_TIMEOUT`, etc.).
- Runtime data is written to a shared data directory under the user's home (`.xinghuowindsurf/shared-data`). Path resolution logic is in [`js/envPaths.js`](./js/envPaths.js). `data/` and `*.local` are gitignored.

---

- 远端接口地址、Worker 访问密钥、Firebase API Key 等常量集中在 [`js/constants.js`](./js/constants.js) 中（含 `REQUEST_TIMEOUT` 等）。
- 应用运行时数据默认写入用户目录下的共享数据目录（`.xinghuowindsurf/shared-data`），路径解析逻辑见 [`js/envPaths.js`](./js/envPaths.js)；`data/` 与 `*.local` 已在 `.gitignore` 中忽略。

## Status / 状态

Active development — v8.4.8. Known issues and fix history: [KNOWN-ISSUES.md](./KNOWN-ISSUES.md).

活跃开发中（当前 v8.4.8）。已知问题与修复记录见 [KNOWN-ISSUES.md](./KNOWN-ISSUES.md)。

## Contributing / 贡献

Issues and PRs welcome. Read [CONTRIBUTING.md](./CONTRIBUTING.md) before submitting — one PR, one thing. Run `npm run check` before pushing. Communication, comments, and commit messages in Chinese preferred.

欢迎 Issue 和 PR。提交前请阅读 [CONTRIBUTING.md](./CONTRIBUTING.md)，一个 PR 只做一件事，并确认 `npm run check` 通过。沟通、注释、提交信息优先使用中文。

## License / 许可证

[MIT](./LICENSE)
