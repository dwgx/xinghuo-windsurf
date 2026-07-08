# xinghuo-windsurf

> 星火无痕 · Windsurf 账号自动化管理工具

一款基于 Electron 的桌面应用，用于自动化管理 Windsurf 账号：批量注册、账号切换、到期提醒、无感换号等。

当前版本 **v8.4.8**。

## 关于开源

这个项目此前一直以打包好的桌面应用形式发布，没有公开源码。现在把应用本体的源码整理出来开源，方便社区了解实现、反馈问题、参与改进。

本仓库是**应用本体源码**（主进程 / 渲染进程 / 业务模块），不包含 Electron 运行时外壳、原生依赖与安装器打包配置。

## 功能

- **账号管理**：批量注册、导入导出、分组、账号查询与切换
- **无感换号**：配合浏览器扩展在 Windsurf 中免重启切换账号；额度用尽自动切换、配额轮询、消息锚定切号、快捷键换号
- **使用统计**：额度、积分、请求趋势可视化
- **AI 神助**：AI 提示词管理，可将规则定义为项目级 / 全局规则
- **插件联动**：一键安装 / 更新配套的 Windsurf 扩展，账号数据自动同步
- **临时邮箱**：内置多家临时邮箱服务用于注册流程
- **机器码重置、破甲、自动绑卡** 等辅助能力

## 目录结构

```
main.js            主进程（Electron 入口，窗口、IPC、系统集成）
renderer.js        渲染进程主脚本
index.html         UI（含内联脚本与样式）
js/                渲染侧业务模块（账号、统计、更新、插件、支付等 44 个）
  github/          GitHub OAuth / Cookie / TOTP（7 个）
src/               后台服务模块（注册机、临时邮箱、机器码重置等 9 个）
scripts/           工程脚本（语法自检等）
```

约 6.2 万行 JavaScript。

## 技术栈

- Electron `26.6.10`
- axios、cheerio、puppeteer / puppeteer-real-browser、sql.js、mailparser、imap、uuid、lucide

完整依赖见 [`package.json`](./package.json)。

## 运行

```bash
npm install
npm run check     # 语法自检（逐文件 node --check）
npm start         # electron . 启动
```

> 说明：本仓库为应用本体源码。要打出与正式发布一致的安装包，还需要 Electron 运行时外壳与安装器打包配置，这部分不在本仓库内。

## 架构简述

- **主进程（main.js）**：创建窗口、注册全部 IPC handler、集成系统能力（文件、注册表、进程、快捷键），并统一管理版本检测、维护模式等全局状态。
- **渲染进程（renderer.js + index.html + js/）**：UI 与业务逻辑，通过 `window.ipcRenderer.invoke(channel, ...)` 调用主进程能力。
- **后台服务（src/）**：注册机、临时邮箱、机器码重置等偏后台的独立模块。
- 版本与授权、注册、商店等由远端服务提供；客户端通过 HTTP 调用。

## 贡献

欢迎 Issue 和 PR。提交前请阅读 [CONTRIBUTING.md](./CONTRIBUTING.md)，并跑一遍 `npm run check`。

已知问题记录在 [KNOWN-ISSUES.md](./KNOWN-ISSUES.md)。

## 许可

[MIT](./LICENSE) © xinghuo
