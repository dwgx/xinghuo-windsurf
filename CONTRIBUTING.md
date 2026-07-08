# 贡献指南

感谢参与 xinghuo-windsurf 的开发。

## 开发环境

- Node.js 18+（建议 20+）
- Electron `26.6.10`（见 `package.json` devDependencies）

```bash
npm install
npm run check     # 提交前必跑：逐文件 node --check 语法自检
npm start         # 本地启动
```

## 代码规范

- 沟通、注释、提交信息优先使用中文。
- 遵循现有代码风格与命名，不做无关的大规模重构。
- 最小改动原则：只改与本次目的相关的代码。
- 涉及用户提示文案时，注意换行用真正的 `\n`，不要写成字面 `\\n`。

## 目录约定

- 主进程能力放 `main.js`，并以 `ipcMain.handle("channel", ...)` 暴露；渲染侧用 `window.ipcRenderer.invoke("channel", ...)` 调用。新增 IPC 通道时，务必同时补齐两端，避免“调用了但没有 handler”。
- 渲染侧业务模块放 `js/`，后台服务放 `src/`。
- 第三方压缩库（如 `js/qrcode.min.js`）不要手动改动。

## 提交 PR

1. 从最新主分支拉取。
2. 一个 PR 只做一件事，标题简洁。
3. 描述里说明：改了什么、为什么、怎么验证的。
4. 确认 `npm run check` 通过。

## 报告问题

在 Issues 中描述复现步骤、期望行为、实际行为，附上系统环境和版本号。已知问题请先查阅 [KNOWN-ISSUES.md](./KNOWN-ISSUES.md)。
