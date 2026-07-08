# 已知问题 / 修复记录

## 已修复

### 1. `js/windsurfPatchService.js` 正则语法错误导致模块无法加载
接管 Windsurf URI 回调的正则字面量误用了双反斜杠（`\\.`、`\\(`、`\\s`），在正则字面量里构成非法分组，导致整个文件无法被 `require`，OAuth URI 补丁功能失效。已将相关正则改回单反斜杠。

### 2. `detect-windsurf-paths` IPC 通道缺少 handler
设置页调用 `detect-windsurf-paths` 检测 Windsurf 配置路径，但主进程未注册该 handler，导致调用报错。已在 `main.js` 补齐 handler，返回 `{ 路径名: { path, exists } }`。

### 3. 提示词与提示文案显示字面 `\n`
部分字符串把换行写成了字面 `\\n`（AI 提示词默认值、插件安装失败提示），显示时露出 `\n` 而非换行。已修正为真正的换行符。此外新增启动自愈逻辑 `repairLiteralNewlines()`：会把本地已存储的、内容含字面 `\n` 的提示词（包括用户自建 / 导入的）自动还原为真正换行。

## 待处理

### `check-maintenance-mode` IPC 通道无 handler
渲染进程在检测到 API 维护提示时会调用 `check-maintenance-mode` 做二次确认，但主进程未注册该 handler。维护模式当前主要由主进程的全局状态与推送事件驱动，此通道为辅助的手动重查，调用会失败但不影响主流程。补齐需明确维护状态的判定来源（服务端契约），暂缓。

## 环境相关（非缺陷）

- **插件安装失败**：若本机未安装 Windsurf（无 CLI、无扩展目录），一键安装会失败并提示手动安装，这是预期行为，非代码缺陷。
