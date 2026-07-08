const {
  app,
  BrowserWindow,
  ipcMain,
  shell,
  dialog,
  Menu,
  globalShortcut,
  safeStorage,
  screen
} = require("electron");
const path = require("path");
const ApiHelper = require("./js/apiHelper");
const fs = require("fs").promises;
const fsSync = require("fs");
const os = require("os");
const accountsFileLock = require("./src/accountsFileLock");
const envPaths = require("./js/envPaths");
const net = require("net");
const _PROXY_ENV_KEYS = ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "all_proxy", "no_proxy"];
const _savedProxyEnv = {};
let _proxyQuarantineActive = false;
(function _quarantineProxyEnvSync() {
  for (const v1 of _PROXY_ENV_KEYS) {
    const v12 = process.env[v1];
    if (v12 !== undefined && v12 !== "") {
      _savedProxyEnv[v1] = v12;
      try {
        delete process.env[v1];
      } catch {}
    }
  }
  const length = Object.keys(_savedProxyEnv).length;
  if (length > 0) {
    _proxyQuarantineActive = true;
    console.log("[代理隔离] 同步隔离 " + length + " 个代理 env: " + Object.keys(_savedProxyEnv).join(", "));
  }
})();
async function _verifyAndRestoreProxyEnv() {
  const keysResult = Object.keys(_savedProxyEnv);
  if (keysResult.length === 0) {
    return;
  }
  const map = new Map();
  let num = 0;
  let num2 = 0;
  for (const v1 of keysResult) {
    const v12 = _savedProxyEnv[v1];
    let host;
    let v13;
    try {
      const url = new URL(v12);
      host = url.hostname;
      v13 = parseInt(url.port) || (url.protocol === "https:" ? 443 : 80);
    } catch {
      const matchResult = v12.match(/^(?:https?:\/\/)?([^:\/]+):(\d+)/);
      if (matchResult) {
        host = matchResult[1];
        v13 = parseInt(matchResult[2]);
      }
    }
    if (!host || !v13) {
      delete _savedProxyEnv[v1];
      continue;
    }
    const v2 = host + ":" + v13;
    let v3;
    if (map.has(v2)) {
      v3 = map.get(v2);
    } else {
      v3 = await new Promise(arg1 => {
        const v22 = new net.Socket();
        const settimeoutResult = setTimeout(() => {
          try {
            v22.destroy();
          } catch {}
          arg1(false);
        }, 2000);
        v22.once("connect", () => {
          clearTimeout(settimeoutResult);
          try {
            v22.destroy();
          } catch {}
          arg1(true);
        });
        v22.once("error", () => {
          clearTimeout(settimeoutResult);
          try {
            v22.destroy();
          } catch {}
          arg1(false);
        });
        try {
          v22.connect(v13, host);
        } catch {
          arg1(false);
        }
      });
      map.set(v2, v3);
    }
    if (v3) {
      process.env[v1] = v12;
      num++;
      console.log("[代理隔离] 恢复活代理: " + v1 + "=" + v12);
    } else {
      num2++;
      console.log("[代理隔离] 保持隔离死代理: " + v1 + "=" + v12);
    }
    delete _savedProxyEnv[v1];
  }
  if (num2 > 0) {
    _proxyQuarantineActive = true;
    console.log("[代理隔离] " + num2 + " 个死代理保持隔离");
  } else if (num > 0) {
    _proxyQuarantineActive = false;
    console.log("[代理隔离] 全部代理已恢复，隔离解除");
  }
}
setTimeout(() => {
  _verifyAndRestoreProxyEnv().catch(arg1 => console.warn("[代理隔离] 验活异常:", arg1.message));
}, 3000);
const originalReadFile = fs.readFile;
const originalWriteFile = fs.writeFile;
fs.readFile = async function (arg1, arg2) {
  const v3 = typeof arg1 === "string" ? arg1 : String(arg1);
  if (v3.endsWith("accounts.json") || v3.endsWith("config.json") || v3.endsWith("groups.json")) {
    return accountsFileLock.acquire(() => originalReadFile.call(fs, arg1, arg2));
  }
  return originalReadFile.call(fs, arg1, arg2);
};
fs.writeFile = async function (arg1, arg2, arg3) {
  const v4 = typeof arg1 === "string" ? arg1 : String(arg1);
  if (v4.endsWith("accounts.json") || v4.endsWith("config.json") || v4.endsWith("groups.json")) {
    return accountsFileLock.acquire(async () => {
      const v1 = v4 + ".tmp." + Date.now() + Math.random().toString(36).substring(7);
      await originalWriteFile.call(fs, v1, arg2, arg3);
      await fs.rename(v1, v4);
    });
  }
  return originalWriteFile.call(fs, arg1, arg2, arg3);
};
const _isWorkerMode = process.argv.includes("--temp-email-worker");
if (_isWorkerMode) {
  console.log("[主进程] 检测到服务器邮箱辅助进程模式，启动 worker...");
  try {
    require("./src/tempEmailWorker.js");
  } catch (err) {
    console.error("[主进程] 启动服务器邮箱辅助进程失败:", err);
    process.exit(1);
  }
}
if (!_isWorkerMode) {
  const Module = require("module");
  const isPackaged = __dirname.includes("app.asar");
  const unpackedNodeModules = isPackaged ? path.join(__dirname, "..", "app.asar.unpacked", "node_modules") : path.join(__dirname, "node_modules");
  if (isPackaged && !Module.globalPaths.includes(unpackedNodeModules)) {
    Module.globalPaths.unshift(unpackedNodeModules);
  }
  if (isPackaged) {
    const currentNodePath = process.env.NODE_PATH || "";
    process.env.NODE_PATH = unpackedNodeModules + path.delimiter + currentNodePath;
    Module._initPaths();
  }
  const originalResolveFilename = Module._resolveFilename;
  Module._resolveFilename = function (arg1, arg2, arg3, arg4) {
    if (arg1 === "chrome-launcher" || arg1.startsWith("chrome-launcher/")) {
      const joinResult = path.join(unpackedNodeModules, arg1);
      try {
        return originalResolveFilename.call(this, joinResult, arg2, arg3, arg4);
      } catch (err) {}
    }
    return originalResolveFilename.call(this, arg1, arg2, arg3, arg4);
  };
  const {
    exec
  } = require("child_process");
  const util = require("util");
  const execPromise = util.promisify(exec);
  process.stdout.on("error", arg1 => {
    if (arg1.code === "EPIPE") {
      return;
    }
    throw arg1;
  });
  process.stderr.on("error", arg1 => {
    if (arg1.code === "EPIPE") {
      return;
    }
    throw arg1;
  });
  process.on("uncaughtException", error => {
    console.error("[全局异常] 捕获未处理的异常:", error);
    if (error.message && error.message.includes("sql.js")) {
      console.error("[全局异常] 检测到sql.js相关错误，这可能是首次运行时的初始化问题");
    }
  });
  process.on("unhandledRejection", (arg1, arg2) => {
    console.error("[全局异常] 捕获未处理的Promise拒绝:", arg1);
    console.error("[全局异常] Promise:", arg2);
    if (arg1 && arg1.message && arg1.message.includes("sql.js")) {
      console.error("[全局异常] 检测到sql.js相关Promise拒绝，这可能是首次运行时的初始化问题");
    }
  });
  let mainWindow;
  let currentRegistrationBot = null;
  let isForceUpdateActive = false;
  let isMaintenanceModeActive = false;
  let isApiUnavailable = false;
  let versionCheckInterval = null;
  app.setName("Windsurf");
  const appDataPath = app.getPath("appData");
  let toolUserData;
  try {
    const primary = path.join(appDataPath, "xinghuowindsurf");
    const candidates = [primary, path.join(os.homedir(), ".xinghuowindsurf-tool")];
    const pick = envPaths.pickWritableDir(candidates, "xinghuowindsurf-userdata");
    toolUserData = pick.dir;
    if (pick.fallbackUsed) {
      console.warn("[路径兜底] 主 userData 目录不可写，已降级到:", toolUserData, "尝试过:", pick.tried);
    }
  } catch (err) {
    toolUserData = path.join(appDataPath, "xinghuowindsurf");
    console.warn("[路径兜底] userData 探测失败，使用默认路径:", toolUserData, err && err.message);
  }
  app.setPath("userData", toolUserData);
  if (process.platform === "win32") {
    try {
      const cachePath = path.join(toolUserData, "Cache");
      const gpuCachePath = path.join(toolUserData, "GPUCache");
      const shaderCachePath = path.join(toolUserData, "ShaderCache");
      const lockFiles = [path.join(cachePath, "lockfile"), path.join(cachePath, "LOCK"), path.join(gpuCachePath, "lockfile"), path.join(gpuCachePath, "LOCK"), path.join(shaderCachePath, "lockfile"), path.join(shaderCachePath, "LOCK")];
      for (const lockFile of lockFiles) {
        try {
          if (fsSync.existsSync(lockFile)) {
            fsSync.unlinkSync(lockFile);
            console.log("[缓存配置] 已清理锁定文件:", lockFile);
          }
        } catch (err) {}
      }
      if (!fsSync.existsSync(cachePath)) {
        fsSync.mkdirSync(cachePath, {
          recursive: true
        });
      }
      if (!fsSync.existsSync(gpuCachePath)) {
        fsSync.mkdirSync(gpuCachePath, {
          recursive: true
        });
      }
      if (!fsSync.existsSync(shaderCachePath)) {
        fsSync.mkdirSync(shaderCachePath, {
          recursive: true
        });
      }
      app.commandLine.appendSwitch("disk-cache-dir", cachePath);
      app.commandLine.appendSwitch("disk-cache-size", "104857600");
      app.commandLine.appendSwitch("gpu-disk-cache-dir", gpuCachePath);
      console.log("[缓存配置] 缓存路径已配置:", cachePath);
      console.log("[缓存配置] GPU缓存路径已配置:", gpuCachePath);
    } catch (error) {
      console.warn("[缓存配置] 配置缓存路径失败（不影响使用）:", error.message);
    }
  }
  if (process.platform === "win32") {
    const windsurfUserData = path.join(appDataPath, "Windsurf");
    const windsurfLocalState = path.join(windsurfUserData, "Local State");
    const toolLocalState = path.join(toolUserData, "Local State");
    try {
      if (!fsSync.existsSync(toolUserData)) {
        fsSync.mkdirSync(toolUserData, {
          recursive: true
        });
      }
      if (fsSync.existsSync(windsurfLocalState)) {
        const shouldCopy = !fsSync.existsSync(toolLocalState) || fsSync.statSync(windsurfLocalState).mtimeMs > fsSync.statSync(toolLocalState).mtimeMs;
        if (shouldCopy) {
          fsSync.copyFileSync(windsurfLocalState, toolLocalState);
          console.log("[初始化] 已复制 Windsurf Local State 到工具目录");
          console.log("[初始化]    源: " + windsurfLocalState);
          console.log("[初始化]    目标: " + toolLocalState);
        } else {
          console.log("[初始化]   Local State 已是最新，无需复制");
        }
      } else {
        console.warn("[初始化] 未找到 Windsurf Local State，加密可能失败");
        console.warn("[初始化]    期望路径: " + windsurfLocalState);
        console.warn("[初始化]    请确保 Windsurf 已安装并至少运行过一次");
      }
    } catch (error) {
      console.error("[初始化] 复制 Local State 失败:", error.message);
    }
  }
  function getSafePath(arg1, ...paths) {
    return path.join(arg1, ...paths);
  }
  const userDataPath = app.getPath("userData");
  const ACCOUNTS_FILE = getSafePath(userDataPath, "accounts.json");
  function computeOptimalWindowConfig() {
    let num = 1280;
    let num2 = 800;
    try {
      const workareasize = screen.getPrimaryDisplay().workAreaSize;
      num = workareasize.width;
      num2 = workareasize.height;
    } catch (err) {
      console.warn("[窗口自适应] 读取屏幕尺寸失败，使用默认值:", err.message);
    }
    const minResult = Math.min(1280, Math.floor(num * 0.92));
    const minResult2 = Math.min(800, Math.floor(num2 * 0.92));
    const minResult3 = Math.min(1100, Math.floor(num * 0.95));
    const minResult4 = Math.min(680, Math.floor(num2 * 0.95));
    let v1 = minResult;
    let v2 = minResult2;
    let v3;
    let v4;
    let v5 = num < 1024 || num2 < 700;
    try {
      const getpathResult = app.getPath("userData");
      const joinResult = path.join(getpathResult, "windsurf-app-config.json");
      if (fsSync.existsSync(joinResult)) {
        const parseResult = JSON.parse(fsSync.readFileSync(joinResult, "utf-8"));
        const v12 = parseResult && parseResult.windowState;
        if (v12 && typeof v12 === "object") {
          if (typeof v12.width === "number" && typeof v12.height === "number" && v12.width >= minResult3 && v12.width <= num && v12.height >= minResult4 && v12.height <= num2) {
            v1 = v12.width;
            v2 = v12.height;
          }
          if (typeof v12.x === "number" && typeof v12.y === "number" && v12.x >= -10 && v12.y >= 0 && v12.x + v1 <= num + 50 && v12.y + v2 <= num2 + 50) {
            v3 = v12.x;
            v4 = v12.y;
          }
          if (v12.maximized === true) {
            v5 = true;
          }
        }
      }
    } catch (err) {
      console.warn("[窗口自适应] 读取持久化状态失败，使用计算默认值:", err.message);
    }
    console.log("[窗口自适应] 屏幕: " + num + "x" + num2 + ", 应用尺寸: " + v1 + "x" + v2 + ", 最小: " + minResult3 + "x" + minResult4 + ", 位置: " + (v3 ?? "center") + "," + (v4 ?? "center") + ", 最大化: " + v5);
    return {
      width: v1,
      height: v2,
      minWidth: minResult3,
      minHeight: minResult4,
      x: v3,
      y: v4,
      shouldMaximize: v5
    };
  }
  let _saveStateTimer = null;
  function saveWindowStateThrottled() {
    if (_saveStateTimer) {
      clearTimeout(_saveStateTimer);
    }
    _saveStateTimer = setTimeout(saveWindowStateNow, 500);
  }
  function saveWindowStateNow() {
    try {
      if (!mainWindow || mainWindow.isDestroyed()) {
        return;
      }
      const getpathResult = app.getPath("userData");
      const joinResult = path.join(getpathResult, "windsurf-app-config.json");
      let obj = {};
      try {
        if (fsSync.existsSync(joinResult)) {
          obj = JSON.parse(fsSync.readFileSync(joinResult, "utf-8"));
        }
      } catch (err) {
        obj = {};
      }
      const ismaximizedResult = mainWindow.isMaximized();
      const isminimizedResult = mainWindow.isMinimized();
      const isfullscreenResult = mainWindow.isFullScreen();
      const obj2 = {
        maximized: ismaximizedResult
      };
      if (!ismaximizedResult && !isminimizedResult && !isfullscreenResult) {
        const getboundsResult = mainWindow.getBounds();
        obj2.width = getboundsResult.width;
        obj2.height = getboundsResult.height;
        obj2.x = getboundsResult.x;
        obj2.y = getboundsResult.y;
      } else if (obj.windowState) {
        obj2.width = obj.windowState.width;
        obj2.height = obj.windowState.height;
        obj2.x = obj.windowState.x;
        obj2.y = obj.windowState.y;
      }
      obj.windowState = obj2;
      fsSync.writeFileSync(joinResult, JSON.stringify(obj, null, 2), "utf-8");
    } catch (err) {
      console.warn("[窗口状态] 持久化失败:", err.message);
    }
  }
  function createWindow() {
    console.log("开始创建主窗口...");
    console.log("平台:", process.platform);
    console.log("架构:", process.arch);
    console.log("Electron版本:", process.versions.electron);
    console.log("Node版本:", process.versions.node);
    const v1 = process.platform === "win32";
    const v2 = process.platform === "darwin";
    const computeoptimalwindowconfigResult = computeOptimalWindowConfig();
    mainWindow = new BrowserWindow({
      width: computeoptimalwindowconfigResult.width,
      height: computeoptimalwindowconfigResult.height,
      minWidth: computeoptimalwindowconfigResult.minWidth,
      minHeight: computeoptimalwindowconfigResult.minHeight,
      x: computeoptimalwindowconfigResult.x,
      y: computeoptimalwindowconfigResult.y,
      center: computeoptimalwindowconfigResult.x === undefined,
      webPreferences: {
        nodeIntegration: true,
        contextIsolation: false,
        devTools: !app.isPackaged,
        webviewTag: true
      },
      title: "xinghuo-windsurf",
      show: false,
      autoHideMenuBar: !v2,
      frame: false,
      transparent: false,
      hasShadow: true
    });
    console.log("主窗口创建成功");
    if (process.platform === "win32" && mainWindow && mainWindow.webContents) {
      try {
        const joinResult = path.join(toolUserData, "Cache");
        if (!fsSync.existsSync(joinResult)) {
          fsSync.mkdirSync(joinResult, {
            recursive: true
          });
        }
        console.log("[缓存配置] 缓存目录已确保存在:", joinResult);
      } catch (error) {
        console.warn("[缓存配置] 确保缓存目录存在失败（不影响使用）:", error.message);
      }
    }
    mainWindow.once("ready-to-show", () => {
      console.log("窗口准备就绪，开始显示");
      mainWindow.show();
      if (computeoptimalwindowconfigResult.shouldMaximize) {
        try {
          mainWindow.maximize();
        } catch (err) {
          console.warn("[窗口自适应] 自动最大化失败:", err.message);
        }
      }
    });
    mainWindow.on("resize", saveWindowStateThrottled);
    mainWindow.on("move", saveWindowStateThrottled);
    mainWindow.on("maximize", saveWindowStateNow);
    mainWindow.on("unmaximize", saveWindowStateNow);
    mainWindow.on("close", () => {
      if (_saveStateTimer) {
        clearTimeout(_saveStateTimer);
        _saveStateTimer = null;
      }
      saveWindowStateNow();
    });
    mainWindow.webContents.on("crashed", () => {
      console.error("渲染进程崩溃");
      console.error("平台:", process.platform);
      console.error("时间:", new Date().toISOString());
      dialog.showErrorBox("应用崩溃", "渲染进程崩溃，请重启应用\n\n平台: " + process.platform + "\n时间: " + new Date().toLocaleString());
    });
    mainWindow.webContents.on("did-fail-load", (arg1, errorCode, errorDescription) => {
      console.error("页面加载失败:", errorCode, errorDescription);
      console.error("平台:", process.platform);
      console.error("时间:", new Date().toISOString());
      if (process.platform === "win32") {
        console.error("🔧 Windows调试信息:");
        console.error("  - 用户数据路径:", app.getPath("userData"));
        console.error("  - 应用路径:", app.getAppPath());
        console.error("  - 是否打包:", app.isPackaged);
      }
    });
    ipcMain.on("set-force-update-status", (arg1, arg2) => {
      isForceUpdateActive = arg2;
      console.log("强制更新状态:", arg2 ? "激活" : "关闭");
      if (arg2 && app.isPackaged) {
        if (mainWindow.webContents.isDevToolsOpened()) {
          mainWindow.webContents.closeDevTools();
        }
      }
    });
    mainWindow.webContents.on("devtools-opened", () => {
      if (!app.isPackaged) {
        return;
      }
      if (isForceUpdateActive || isMaintenanceModeActive || isApiUnavailable) {
        console.log("检测到开发者工具打开，强制关闭");
        mainWindow.webContents.closeDevTools();
        mainWindow.webContents.send("devtools-blocked", {
          reason: isForceUpdateActive ? "强制更新模式" : isMaintenanceModeActive ? "维护模式" : "API 无法访问"
        });
      }
    });
    mainWindow.webContents.on("before-input-event", (arg1, arg2) => {
      const v3 = arg2.key === "r" && (arg2.meta || arg2.control) || arg2.key === "F5";
      const v4 = arg2.key === "i" && arg2.meta && arg2.alt || arg2.key === "i" && arg2.control && arg2.shift || arg2.key === "F12";
      if (isForceUpdateActive || isMaintenanceModeActive || isApiUnavailable) {
        if (v3 || v4) {
          arg1.preventDefault();
          console.log("已阻止操作:", v3 ? "刷新" : "开发者工具");
          mainWindow.webContents.send("show-force-update-warning");
        }
      } else if (v3 && arg2.type === "keyDown") {
        arg1.preventDefault();
        mainWindow.webContents.reload();
        console.log("页面已刷新 (Cmd/Ctrl+R)");
      }
    });
    mainWindow.loadFile("index.html").catch(arg1 => {
      console.error("加载HTML失败:", arg1);
      dialog.showErrorBox("加载失败", "无法加载应用界面: " + arg1.message);
    });
    if (process.argv.includes("--dev") || !app.isPackaged) {
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.openDevTools({
            mode: "detach"
          });
        }
      }, 1500);
    }
  }
  async function initializeConfigFiles() {
    try {
      const getpathResult = app.getPath("userData");
      const joinResult = path.join(getpathResult, "windsurf-app-config.json");
      try {
        await fs.access(joinResult);
        console.log("Windsurf配置文件已存在: " + joinResult);
      } catch (error) {
        console.log(" 创建默认Windsurf配置文件: " + joinResult);
        const obj = {
          emailDomains: ["example.com"],
          emailConfig: null,
          lastUpdate: new Date().toISOString(),
          platform: process.platform
        };
        await fs.writeFile(joinResult, JSON.stringify(obj, null, 2));
        console.log("默认Windsurf配置文件已创建");
      }
      const joinResult2 = path.join(getpathResult, "accounts.json");
      try {
        await fs.access(joinResult2);
        console.log("账号文件已存在: " + joinResult2);
        try {
          const readfileResult = await fs.readFile(joinResult2, "utf-8");
          const parseResult = JSON.parse(readfileResult);
          if (!Array.isArray(parseResult)) {
            console.warn("账号文件格式错误，修复为空数组");
            await fs.writeFile(joinResult2, JSON.stringify([], null, 2));
          } else {
            console.log("账号文件包含 " + parseResult.length + " 个账号");
          }
        } catch (parseError) {
          console.warn("账号文件解析失败，修复为空数组");
          await fs.writeFile(joinResult2, JSON.stringify([], null, 2));
        }
      } catch (error) {
        console.log(" 账号文件不存在，创建空文件: " + joinResult2);
        await fs.mkdir(path.dirname(joinResult2), {
          recursive: true
        });
        await fs.writeFile(joinResult2, JSON.stringify([], null, 2));
        console.log("空的账号文件已创建");
      }
      try {
        const joinResult3 = path.join(getpathResult, "account-groups.json");
        const readfileResult = await fs.readFile(joinResult3, "utf-8");
        const parseResult = JSON.parse(readfileResult);
        if (Array.isArray(parseResult)) {
          const {
            sharedDataManager: sharedDataManager
          } = require("./js/sharedDataManager");
          await sharedDataManager.ensureDataDir();
          const joinResult4 = path.join(sharedDataManager.getDataDir(), "account-groups.json");
          await fs.writeFile(joinResult4, JSON.stringify(parseResult, null, 2), "utf-8");
          console.log("[启动同步] 分组列表已同步到共享目录（" + parseResult.length + " 个分组）");
        }
      } catch (err) {
        if (err.code !== "ENOENT") {
          console.warn("[启动同步] 同步分组列表失败:", err.message);
        }
      }
    } catch (error) {
      console.error("❗ 初始化配置文件失败:", error);
    }
  }
  app.whenReady().then(async () => {
    await initializeConfigFiles();
    const v1 = process.platform === "darwin";
    const arr = [...(v1 ? [{
      label: "xinghuo-windsurf",
      submenu: [{
        label: "关于 xinghuo-windsurf",
        role: "about"
      }, {
        type: "separator"
      }, {
        label: "隐藏 xinghuo-windsurf",
        role: "hide",
        accelerator: "Cmd+H"
      }, {
        label: "隐藏其他",
        role: "hideOthers",
        accelerator: "Cmd+Option+H"
      }, {
        label: "显示全部",
        role: "unhide"
      }, {
        type: "separator"
      }, {
        label: "退出 xinghuo-windsurf",
        role: "quit",
        accelerator: "Cmd+Q"
      }]
    }] : []), ...(!v1 ? [{
      label: "文件",
      submenu: [{
        label: "退出",
        role: "quit",
        accelerator: "Alt+F4"
      }]
    }] : []), {
      label: "编辑",
      submenu: [{
        label: "撤销",
        role: "undo",
        accelerator: v1 ? "Cmd+Z" : "Ctrl+Z"
      }, {
        label: "重做",
        role: "redo",
        accelerator: v1 ? "Cmd+Shift+Z" : "Ctrl+Y"
      }, {
        type: "separator"
      }, {
        label: "剪切",
        role: "cut",
        accelerator: v1 ? "Cmd+X" : "Ctrl+X"
      }, {
        label: "复制",
        role: "copy",
        accelerator: v1 ? "Cmd+C" : "Ctrl+C"
      }, {
        label: "粘贴",
        role: "paste",
        accelerator: v1 ? "Cmd+V" : "Ctrl+V"
      }, {
        label: "全选",
        role: "selectAll",
        accelerator: v1 ? "Cmd+A" : "Ctrl+A"
      }]
    }, {
      label: "功能",
      submenu: [{
        label: "检查更新",
        click: () => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send("check-for-updates");
          }
        }
      }]
    }];
    const buildfromtemplateResult = Menu.buildFromTemplate(arr);
    Menu.setApplicationMenu(buildfromtemplateResult);
    createWindow();
    setTimeout(async () => {
      try {
        const {
          sharedDataManager: sharedDataManager
        } = require("./js/sharedDataManager");
        const readsharedaccountsResult = await sharedDataManager.readSharedAccounts();
        const v12 = readsharedaccountsResult && readsharedaccountsResult.success && Array.isArray(readsharedaccountsResult.accounts) && readsharedaccountsResult.accounts.length > 0;
        if (v12) {
          console.log("[启动同步] 共享文件已存在，执行反向同步（避免覆盖插件新增账号）");
          const syncfromsharedResult = await sharedDataManager.syncFromShared(path.normalize(ACCOUNTS_FILE));
          if (syncfromsharedResult && syncfromsharedResult.success && syncfromsharedResult.updatedCount > 0) {
            console.log("[启动同步] 已从共享文件吸收: 新增 " + (syncfromsharedResult.addedCount || 0) + " / " + ("删除 " + (syncfromsharedResult.removedCount || 0) + " / 更新 " + syncfromsharedResult.updatedCount));
            try {
              const {
                BrowserWindow: BrowserWindow
              } = require("electron");
              const getallwindowsResult = BrowserWindow.getAllWindows();
              for (const v13 of getallwindowsResult) {
                if (v13 && v13.webContents && !v13.webContents.isDestroyed()) {
                  v13.webContents.send("shared-accounts-changed", {
                    updatedCount: syncfromsharedResult.updatedCount,
                    addedCount: syncfromsharedResult.addedCount || 0,
                    removedCount: syncfromsharedResult.removedCount || 0
                  });
                }
              }
            } catch (err) {
              console.warn("[启动同步] 推送 UI 刷新失败（忽略）:", err && err.message);
            }
          } else {
            console.log("[启动同步] 共享文件与主体一致，无需同步");
          }
        } else {
          console.log("[启动同步] 共享文件为空，初始化为主体数据...");
          const {
            PluginManager: PluginManager
          } = require(path.join(__dirname, "js", "pluginManager"));
          const readfileResult = await fs.readFile(ACCOUNTS_FILE, "utf-8");
          const parseResult = JSON.parse(readfileResult);
          const syncaccountstopluginResult = await PluginManager.syncAccountsToPlugin(parseResult);
          if (syncaccountstopluginResult && syncaccountstopluginResult.success) {
            console.log("[启动同步] 已初始化 " + syncaccountstopluginResult.count + " 个账号到共享文件");
          }
        }
      } catch (error) {
        console.warn("[启动同步] 失败:", error && error.message);
      }
    }, 2000);
  });
  let batchTokenCancelled = false;
  ipcMain.handle("batch-get-all-tokens", async (arg1, selectedAccountIds) => {
    try {
      batchTokenCancelled = false;
      const normalizeResult = path.normalize(ACCOUNTS_FILE);
      const readfileResult = await fs.readFile(normalizeResult, "utf-8");
      const parseResult = JSON.parse(readfileResult);
      if (!selectedAccountIds || !Array.isArray(selectedAccountIds) || selectedAccountIds.length === 0) {
        return {
          success: false,
          error: "请先选择要获取Token的账号（勾选复选框）"
        };
      }
      console.log("[批量获取Token] 开始批量获取 " + selectedAccountIds.length + " 个选中账号的Token...");
      const selectedAccounts = parseResult.filter(arg12 => selectedAccountIds.includes(arg12.id));
      if (selectedAccounts.length === 0) {
        return {
          success: false,
          error: "选中的账号不存在或已被删除"
        };
      }
      const nowResult = Date.now();
      const arr = [];
      const arr2 = [];
      selectedAccounts.forEach(arg12 => {
        if (!arg12.email || !arg12.password) {
          return;
        }
        const v2 = !arg12.idToken || !arg12.idTokenExpiresAt || nowResult >= arg12.idTokenExpiresAt;
        if (v2) {
          arr.push(arg12);
          const v1 = !arg12.idToken ? "Token不存在" : !arg12.idTokenExpiresAt ? "缺少过期时间" : "Token已过期";
          console.log("[批量获取Token] " + arg12.email + " - " + v1);
        } else {
          arr2.push(arg12);
          const roundResult = Math.round((arg12.idTokenExpiresAt - nowResult) / 1000 / 60);
          console.log("[批量获取Token] ⊘ " + arg12.email + " - Token有效 (" + roundResult + "分钟后过期)");
        }
      });
      if (arr.length === 0) {
        return {
          success: false,
          error: "没有需要获取Token的账号（" + arr2.length + "个账号Token都有效）"
        };
      }
      console.log("[批量获取Token] 需要获取: " + arr.length + "个, 跳过: " + arr2.length + "个");
      const AccountLogin = require(path.join(__dirname, "js", "accountLogin"));
      const arr3 = [];
      let num = 0;
      let num2 = 0;
      const num3 = 5;
      const set = new Set();
      let num4 = 0;
      const processAccountTask = async (arg12, arg2) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send("batch-token-progress", {
            current: num4 + 1,
            total: arr.length,
            email: arg12.email,
            status: "processing"
          });
        }
        try {
          console.log("[批量获取Token] [" + (arg2 + 1) + "/" + arr.length + "] 处理账号: " + arg12.email);
          const loginBot = new AccountLogin();
          const logCallback = arg13 => {
            console.log("[批量获取Token] [" + arg12.email + "] " + arg13);
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send("batch-token-log", {
                email: arg12.email,
                message: arg13
              });
            }
          };
          const loginandgettokensResult = await loginBot.loginAndGetTokens(arg12, logCallback);
          if (loginandgettokensResult.success && loginandgettokensResult.account) {
            const findindexResult = parseResult.findIndex(arg13 => arg13.id === arg12.id || arg13.email === arg12.email);
            if (findindexResult !== -1) {
              const obj = {
                email: loginandgettokensResult.account.email || "",
                name: loginandgettokensResult.account.name || "",
                apiKey: loginandgettokensResult.account.apiKey || "",
                refreshToken: loginandgettokensResult.account.refreshToken || "",
                idToken: loginandgettokensResult.account.idToken || "",
                idTokenExpiresAt: loginandgettokensResult.account.idTokenExpiresAt || 0,
                apiServerUrl: loginandgettokensResult.account.apiServerUrl || ""
              };
              parseResult[findindexResult] = {
                ...parseResult[findindexResult],
                ...obj,
                id: parseResult[findindexResult].id,
                createdAt: parseResult[findindexResult].createdAt,
                group: parseResult[findindexResult].group,
                note: parseResult[findindexResult].note,
                apiKey: obj.apiKey || parseResult[findindexResult].apiKey || ""
              };
            }
            console.log("[批量获取Token] [" + (arg2 + 1) + "/" + arr.length + "] 账号 " + arg12.email + " 的Token已更新到内存");
            num++;
            arr3.push({
              email: arg12.email,
              success: true
            });
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send("batch-token-progress", {
                current: arg2 + 1,
                total: arr.length,
                email: arg12.email,
                status: "success",
                accountUpdated: true
              });
            }
            console.log("[批量获取Token] [" + (arg2 + 1) + "/" + arr.length + "] 成功: " + arg12.email);
          } else {
            num2++;
            arr3.push({
              email: arg12.email,
              success: false,
              error: loginandgettokensResult.error
            });
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send("batch-token-progress", {
                current: arg2 + 1,
                total: arr.length,
                email: arg12.email,
                status: "failed",
                error: loginandgettokensResult.error
              });
            }
            console.log("[批量获取Token] [" + (arg2 + 1) + "/" + arr.length + "] 失败: " + arg12.email + " - " + loginandgettokensResult.error);
          }
          if (arg2 < arr.length - 1) {
            await new Promise(arg13 => setTimeout(arg13, 1000));
          }
        } catch (error) {
          num2++;
          arr3.push({
            email: arg12.email,
            success: false,
            error: error.message
          });
          console.error("[批量获取Token] [" + (arg2 + 1) + "/" + arr.length + "] 异常: " + arg12.email, error);
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send("batch-token-progress", {
              current: arg2 + 1,
              total: arr.length,
              email: arg12.email,
              status: "failed",
              error: error.message
            });
          }
        }
      };
      await fs.writeFile(normalizeResult, JSON.stringify(parseResult, null, 2), "utf-8");
      try {
        const {
          sharedDataManager: sharedDataManager
        } = require("./js/sharedDataManager");
        if (sharedDataManager) {
          await sharedDataManager.syncAccounts(parseResult);
        }
      } catch (err) {
        console.log("[批量获取Token] 同步凭证到插件失败: " + err.message);
      }
      console.log("[批量获取Token] 账号列表最终状态已保存到文件并同步到插件");
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("batch-token-complete", {
          total: arr.length,
          successCount: num,
          failCount: num2,
          results: arr3
        });
      }
      console.log("[批量获取Token] 完成！成功: " + num + ", 失败: " + num2 + ", 取消: " + batchTokenCancelled);
      return {
        success: true,
        cancelled: batchTokenCancelled,
        total: arr.length,
        successCount: num,
        failCount: num2,
        results: arr3
      };
    } catch (error) {
      console.error("[批量获取Token] 失败:", error);
      return {
        success: false,
        cancelled: batchTokenCancelled,
        error: error.message
      };
    }
  });
  ipcMain.handle("cancel-batch-get-tokens", async () => {
    console.log("[批量获取Token] 收到取消请求");
    batchTokenCancelled = true;
    return {
      success: true
    };
  });
  ipcMain.on("quit-app", () => {
    console.log("📢 收到退出应用请求");
    app.quit();
  });
  ipcMain.handle("window-minimize", () => {
    try {
      if (mainWindow) {
        mainWindow.minimize();
        console.log("窗口已最小化");
      }
    } catch (error) {
      console.error("窗口最小化失败:", error);
      throw error;
    }
  });
  ipcMain.handle("window-maximize", () => {
    try {
      if (mainWindow) {
        if (mainWindow.isMaximized()) {
          mainWindow.unmaximize();
          console.log("窗口已还原");
        } else {
          mainWindow.maximize();
          console.log("窗口已最大化");
        }
      }
    } catch (error) {
      console.error("窗口最大化/还原失败:", error);
      throw error;
    }
  });
  ipcMain.handle("window-close", () => {
    try {
      if (mainWindow) {
        mainWindow.close();
        console.log("窗口已关闭");
      }
    } catch (error) {
      console.error("窗口关闭失败:", error);
      throw error;
    }
  });
  ipcMain.handle("focus-window", () => {
    try {
      if (mainWindow) {
        if (mainWindow.isMinimized()) {
          mainWindow.restore();
        }
        mainWindow.focus();
        mainWindow.show();
        if (process.platform === "win32" || process.platform === "linux") {
          mainWindow.setAlwaysOnTop(true);
          setTimeout(() => {
            mainWindow.setAlwaysOnTop(false);
          }, 100);
        }
        console.log("窗口已置顶");
      }
    } catch (error) {
      console.error("窗口置顶失败:", error);
      throw error;
    }
  });
  ipcMain.handle("get-window-state", () => {
    try {
      if (mainWindow) {
        return {
          isMaximized: mainWindow.isMaximized(),
          isMinimized: mainWindow.isMinimized(),
          isFullScreen: mainWindow.isFullScreen()
        };
      }
      return {
        isMaximized: false,
        isMinimized: false,
        isFullScreen: false
      };
    } catch (error) {
      console.error("获取窗口状态失败:", error);
      return {
        isMaximized: false,
        isMinimized: false,
        isFullScreen: false
      };
    }
  });
  app.on("window-all-closed", () => {
    if (versionCheckInterval) {
      clearInterval(versionCheckInterval);
    }
    ipcMain.removeAllListeners("check-version");
    ipcMain.removeAllListeners("set-force-update-status");
    ipcMain.removeAllListeners("quit-app");
    if (process.platform !== "darwin") {
      app.quit();
    }
  });
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
  function isOperationAllowed(arg1) {
    if (isForceUpdateActive || isMaintenanceModeActive || isApiUnavailable) {
      const arr = ["check-for-updates", "open-download-url", "get-file-paths"];
      if (!arr.includes(arg1)) {
        console.log("操作被阻止: " + arg1 + " (状态: 强制更新=" + isForceUpdateActive + ", 维护=" + isMaintenanceModeActive + ", API不可用=" + isApiUnavailable + ")");
        return false;
      }
    }
    return true;
  }
  async function readAccountsSafe() {
    const normalizeResult = path.normalize(ACCOUNTS_FILE);
    await fs.mkdir(path.dirname(normalizeResult), {
      recursive: true
    });
    try {
      const readfileResult = await fs.readFile(normalizeResult, "utf-8");
      const parseResult = JSON.parse(readfileResult);
      if (!Array.isArray(parseResult)) {
        return {
          success: false,
          error: "账号文件格式错误"
        };
      }
      return {
        success: true,
        accounts: parseResult,
        filePath: normalizeResult
      };
    } catch (error) {
      if (error.code === "ENOENT") {
        return {
          success: true,
          accounts: [],
          filePath: normalizeResult
        };
      }
      return {
        success: false,
        error: "读取账号文件失败: " + error.message
      };
    }
  }
  async function writeAndSyncAccounts(arg1, arg2, arg3 = {}) {
    const v4 = arg2 || path.normalize(ACCOUNTS_FILE);
    await fs.writeFile(v4, JSON.stringify(arg1, null, 2), {
      encoding: "utf-8"
    });
    try {
      const {
        sharedDataManager: sharedDataManager
      } = require("./js/sharedDataManager");
      await sharedDataManager.syncAccounts(arg1, arg3);
    } catch (syncError) {
      console.warn("[共享数据] 同步失败（不影响主功能）:", syncError.message);
    }
  }
  try {
    const {
      sharedDataManager
    } = require("./js/sharedDataManager");
    const onSharedAccountsChanged = arg1 => {
      try {
        const {
          BrowserWindow: BrowserWindow
        } = require("electron");
        const getallwindowsResult = BrowserWindow.getAllWindows();
        for (const v1 of getallwindowsResult) {
          if (v1 && v1.webContents && !v1.webContents.isDestroyed()) {
            v1.webContents.send("shared-accounts-changed", arg1 || {});
          }
        }
      } catch (err) {
        console.warn("[共享数据] 推送 shared-accounts-changed 失败（忽略）:", err && err.message);
      }
    };
    const sharedWatcher = sharedDataManager.watchSharedFile(path.normalize(ACCOUNTS_FILE), onSharedAccountsChanged);
    if (sharedWatcher) {
      app.on("will-quit", () => {
        try {
          sharedWatcher.close();
        } catch (err) {}
      });
      console.log("[共享数据] ✅ 已启动共享文件反向同步监听");
    }
  } catch (err) {
    console.warn("[共享数据] 启动反向同步监听失败（不影响主功能）:", err.message);
  }
  ipcMain.handle("get-usage-stats", async () => {
    try {
      const {
        sharedDataManager: sharedDataManager
      } = require("./js/sharedDataManager");
      const joinResult = path.join(sharedDataManager.getDataDir(), "usage-stats.json");
      try {
        const readfileResult = await fs.readFile(joinResult, "utf-8");
        return {
          success: true,
          stats: JSON.parse(readfileResult)
        };
      } catch (err) {}
      try {
        const {
          execSync: childProcess
        } = require("child_process");
        const os = require("os");
        let v1;
        if (process.platform === "darwin") {
          v1 = path.join(os.homedir(), "Library", "Application Support", "Windsurf", "User", "globalStorage", "state.vscdb");
        } else if (process.platform === "win32") {
          v1 = path.join(process.env.APPDATA || "", "Windsurf", "User", "globalStorage", "state.vscdb");
        } else {
          v1 = path.join(os.homedir(), ".config", "Windsurf", "User", "globalStorage", "state.vscdb");
        }
        const arr = ["SparkCore.xinghuo-windsurf", "SparkCore.anti-remote-pro", "windsurfSwitch.xinghuo-windsurf"];
        let v2 = null;
        for (const v12 of arr) {
          try {
            const v13 = "sqlite3 \"" + v1 + "\" \"SELECT value FROM ItemTable WHERE key = '" + v12 + "';\" 2>/dev/null";
            const trimResult = childProcess(v13, {
              encoding: "utf-8",
              timeout: 5000
            }).trim();
            if (trimResult) {
              const parseResult = JSON.parse(trimResult);
              const v14 = parseResult["windsurfSwitch.usageStats"];
              if (v14) {
                v2 = JSON.parse(v14);
                break;
              }
            }
          } catch {}
        }
        if (!v2) {
          return {
            success: true,
            stats: null
          };
        }
        const sliceResult = new Date().toISOString().slice(0, 10);
        const v3 = v2.dayBuckets?.[sliceResult];
        const arr2 = [];
        for (let num = 6; num >= 0; num--) {
          const date = new Date();
          date.setDate(date.getDate() - num);
          const sliceResult2 = date.toISOString().slice(0, 10);
          const v12 = v2.dayBuckets?.[sliceResult2];
          arr2.push({
            date: sliceResult2,
            messageSent: v12?.messageSent ?? 0,
            switchCount: v12?.switchCount ?? 0,
            dailyQuotaConsumed: v12?.dailyQuotaConsumed ?? 0
          });
        }
        const obj = {
          todayMessageSent: v3?.messageSent ?? 0,
          todaySwitchCount: v3?.switchCount ?? 0,
          todayDailyQuotaConsumed: v3?.dailyQuotaConsumed ?? 0,
          todayPeakHour: v3?.peakHour ?? 0,
          todayEstimatedPromptTokens: v3?.estimatedPromptTokens ?? 0,
          todayErrorCount: v3?.errorCount ?? 0,
          totalMessageSent: v2.totalMessageSent ?? 0,
          totalSwitchCount: v2.totalSwitchCount ?? 0,
          totalDailyQuotaConsumed: v2.totalDailyQuotaConsumed ?? 0,
          totalEstimatedPromptTokens: v2.totalEstimatedPromptTokens ?? 0,
          totalErrorCount: v2.totalErrorCount ?? 0,
          streakDays: v2.streakDays ?? 0,
          maxStreakDays: v2.maxStreakDays ?? 0,
          last7Days: arr2,
          totalActiveDays: Object.keys(v2.dayBuckets || {}).length
        };
        return {
          success: true,
          stats: obj
        };
      } catch {
        return {
          success: true,
          stats: null
        };
      }
    } catch (error) {
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("get-analytics-data", async () => {
    try {
      const requireResult = require(path.join(__dirname, "js", "analyticsService"));
      const getaggregateddataResult = await requireResult.getAggregatedData();
      return {
        success: true,
        data: getaggregateddataResult
      };
    } catch (error) {
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("get-accounts", async () => {
    return await accountsFileLock.acquire(async () => {
      try {
        await fs.mkdir(path.dirname(ACCOUNTS_FILE), {
          recursive: true
        });
        try {
          const readfileResult = await fs.readFile(ACCOUNTS_FILE, "utf-8");
          if (!readfileResult || readfileResult.trim() === "") {
            return {
              success: true,
              accounts: []
            };
          }
          const parseResult = JSON.parse(readfileResult);
          console.log("📖 读取账号列表: " + (Array.isArray(parseResult) ? parseResult.length : 0) + " 个账号");
          return {
            success: true,
            accounts: Array.isArray(parseResult) ? parseResult : []
          };
        } catch (error) {
          console.error("读取账号文件失败:", error);
          return {
            success: true,
            accounts: []
          };
        }
      } catch (error) {
        console.error("创建账号目录失败:", error);
        return {
          success: false,
          error: error.message
        };
      }
    });
  });
  ipcMain.on("open-devin-auto-login", async (arg1, arg2) => {
    console.log("[Devin AutoLogin] 收到打开请求: " + arg2.email);
    try {
      const readaccountssafeResult = await readAccountsSafe();
      let v1 = arg2;
      if (readaccountssafeResult.success) {
        const findResult2 = readaccountssafeResult.accounts.find(arg12 => arg12.id === arg2.id);
        if (findResult2) {
          v1 = findResult2;
        }
      }
      let findResult = [v1.devinAuth1Token, v1.auth1Token, v1.devin_auth1_token, v1.refreshToken, v1.idToken, arg2.devinAuth1Token, arg2.idToken].find(arg12 => !!arg12 && typeof arg12 === "string" && arg12.startsWith("auth1_"));
      let v2 = v1.devinUserId || v1.devinAccountId || arg2.devinUserId || arg2.devinAccountId || "";
      if (!findResult || !v2) {
        console.log(!findResult ? "[Devin AutoLogin] 无缓存 Token，先登录获取..." : "[Devin AutoLogin] 缓存缺少 userId，先登录补齐（Devin 前端登录必需）...");
        const loginData = await _devinAutoLoginFetchToken(v1, readaccountssafeResult);
        if (loginData) {
          findResult = loginData.token || findResult;
          v2 = loginData.userId || v2;
        } else if (!findResult) {
          dialog.showErrorBox("登录失败", "无法获取 Devin 凭证，请确认账号密码正确");
          return;
        }
      }
      console.log("[Devin AutoLogin] Token: " + findResult.substring(0, 15) + "... userId: " + (v2 || "(空)"));
      try {
        const requireResult = require(path.join(__dirname, "js", "devinAutomation"));
        const resolveorgResult = await requireResult.resolveOrg(findResult, v1.devinPrimaryOrgId || arg2.devinPrimaryOrgId);
        if (resolveorgResult && resolveorgResult.orgId) {
          await requireResult.skipGitOnboarding(findResult, resolveorgResult.orgId);
          console.log("[Devin AutoLogin] ✅ 已跳过 GitHub onboarding (org=" + resolveorgResult.orgId + ")");
        }
      } catch (err) {
        console.warn("[Devin AutoLogin] 跳过 GitHub onboarding 失败（不影响打开）: " + err.message);
      }
      const v3 = "persist:devin_" + arg2.id;
      const browserwindow = new BrowserWindow({
        width: 1280,
        height: 800,
        webPreferences: {
          partition: v3,
          nodeIntegration: false,
          contextIsolation: true,
          webSecurity: true
        },
        title: "Devin - " + arg2.email
      });
      browserwindow.setMenuBarVisibility(false);
      const session = browserwindow.webContents.session;
      await session.cookies.set({
        url: "https://app.devin.ai",
        name: "webapp_logged_in",
        value: "true",
        domain: ".devin.ai",
        path: "/"
      });
      let v4 = false;
      const v5 = async (arg12, arg22) => {
        const obj = {
          token: arg12,
          userId: arg22 || ""
        };
        const stringifyResult = JSON.stringify(obj);
        console.log("[Devin AutoLogin] 注入数据: token=" + arg12.substring(0, 15) + "... userId=" + (arg22 || "(空)"));
        await browserwindow.webContents.executeJavaScript("localStorage.setItem('auth1_session', " + JSON.stringify(stringifyResult) + ");");
      };
      browserwindow.webContents.on("dom-ready", async () => {
        const geturlResult = browserwindow.webContents.getURL();
        console.log("[Devin AutoLogin] dom-ready: " + geturlResult);
        if (!v4 && geturlResult.includes("app.devin.ai")) {
          v4 = true;
          console.log("[Devin AutoLogin] 注入 Token...");
          try {
            await browserwindow.webContents.executeJavaScript("localStorage.clear();");
            await v5(findResult, v2);
            console.log("[Devin AutoLogin] ✅ 注入成功，刷新页面（等待 SPA 自动跳转）...");
            browserwindow.webContents.reload();
          } catch (err) {
            console.error("[Devin AutoLogin] 注入失败:", err.message);
          }
        }
      });
      let loginSucceeded = false;
      browserwindow.webContents.on("did-navigate-in-page", (arg12, arg22) => {
        console.log("[Devin AutoLogin] SPA导航: " + arg22);
        if (arg22.includes("app.devin.ai") && !arg22.includes("/auth")) {
          loginSucceeded = true;
          console.log("[Devin AutoLogin] ✅ 登录成功！已进入工作台");
        }
      });
      setTimeout(async () => {
        if (loginSucceeded || browserwindow.isDestroyed()) {
          return;
        }
        const geturlResult = browserwindow.webContents.getURL();
        if (!geturlResult.includes("/auth")) {
          return;
        }
        console.log("[Devin AutoLogin] ⚠️ 8秒超时，Token 可能已过期，尝试重新获取...");
        if (v1.password) {
          const loginData = await _devinAutoLoginFetchToken(v1, readaccountssafeResult);
          if (loginData && !browserwindow.isDestroyed()) {
            v2 = loginData.userId || v2;
            console.log("[Devin AutoLogin] 获得新 Token，重新注入...");
            try {
              await v5(loginData.token, v2);
              console.log("[Devin AutoLogin] ✅ 新 Token 注入成功，再次刷新...");
              browserwindow.webContents.reload();
            } catch (err) {
              console.error("[Devin AutoLogin] 新 Token 注入失败:", err.message);
            }
          }
        }
      }, 8000);
      browserwindow.loadURL("https://app.devin.ai/auth/login?redirect=%2F");
    } catch (error) {
      console.error("[Devin AutoLogin] 失败:", error);
      dialog.showErrorBox("打开 Devin 失败", error.message);
    }
  });
  async function _devinAutoLoginFetchToken(arg1, arg2) {
    if (arg1.totpSecret) {
      try {
        const mainlogingithubaccountfortokenResult = await _mainLoginGithubAccountForToken(arg1.email, arg1.password || "", arg1.totpSecret, "Devin AutoLogin:github");
        if (mainlogingithubaccountfortokenResult && mainlogingithubaccountfortokenResult.success && mainlogingithubaccountfortokenResult.account && mainlogingithubaccountfortokenResult.account.idToken) {
          const idtoken = mainlogingithubaccountfortokenResult.account.idToken;
          const v1 = mainlogingithubaccountfortokenResult.account.devinAccountId || mainlogingithubaccountfortokenResult.account.devinUserId || "";
          console.log("[Devin AutoLogin] GitHub OAuth 返回: token=" + idtoken.substring(0, 15) + "..., userId=" + (v1 || "(空)"));
          if (arg2 && arg2.success) {
            const findindexResult = arg2.accounts.findIndex(arg12 => arg12.id === arg1.id);
            if (findindexResult !== -1) {
              arg2.accounts[findindexResult] = {
                ...arg2.accounts[findindexResult],
                devinAuth1Token: mainlogingithubaccountfortokenResult.account.devinAuth1Token || idtoken,
                devinAccountId: v1,
                devinUserId: v1,
                devinPrimaryOrgId: mainlogingithubaccountfortokenResult.account.devinPrimaryOrgId || arg2.accounts[findindexResult].devinPrimaryOrgId || "",
                authProvider: "devin",
                authMethod: "devin-auth",
                idToken: idtoken,
                refreshToken: mainlogingithubaccountfortokenResult.account.refreshToken || idtoken,
                updatedAt: new Date().toISOString()
              };
              await writeAndSyncAccounts(arg2.accounts, arg2.filePath);
              console.log("[Devin AutoLogin] GitHub OAuth Token + userId 已写回账号文件");
            }
          }
          return {
            token: idtoken,
            userId: v1
          };
        }
        console.warn("[Devin AutoLogin] GitHub OAuth 登录失败: " + (mainlogingithubaccountfortokenResult && mainlogingithubaccountfortokenResult.error));
        return null;
      } catch (err) {
        console.error("[Devin AutoLogin] GitHub OAuth 异常:", err.message);
        return null;
      }
    }
    if (!arg1.password) {
      return null;
    }
    try {
      const AccountLogin = require(path.join(__dirname, "js", "accountLogin"));
      const loginBot = new AccountLogin();
      const loginResult = await loginBot.loginAndGetTokens({
        email: arg1.email,
        password: arg1.password
      }, arg12 => console.log("[Devin AutoLogin:login] " + arg12));
      if (loginResult && loginResult.success && loginResult.account) {
        const account = loginResult.account;
        const findResult = [account.idToken, account.refreshToken].find(arg12 => !!arg12 && typeof arg12 === "string" && arg12.startsWith("auth1_"));
        const v1 = account.devinUserId || "";
        console.log("[Devin AutoLogin] 登录返回: token=" + (findResult ? findResult.substring(0, 15) + "..." : "无") + ", userId=" + (v1 || "(空)"));
        if (findResult) {
          if (arg2 && arg2.success) {
            const findindexResult = arg2.accounts.findIndex(arg12 => arg12.id === arg1.id);
            if (findindexResult !== -1) {
              arg2.accounts[findindexResult] = {
                ...arg2.accounts[findindexResult],
                devinAuth1Token: findResult,
                devinUserId: v1,
                authProvider: "devin",
                authMethod: account.authMethod || "devin-auth",
                idToken: account.idToken || arg2.accounts[findindexResult].idToken,
                refreshToken: account.refreshToken || arg2.accounts[findindexResult].refreshToken,
                updatedAt: new Date().toISOString()
              };
              await writeAndSyncAccounts(arg2.accounts, arg2.filePath);
              console.log("[Devin AutoLogin] 新 Token + userId 已写回账号文件");
            }
          }
          return {
            token: findResult,
            userId: v1
          };
        }
      }
      console.warn("[Devin AutoLogin] 登录未返回 auth1_ Token");
      return null;
    } catch (err) {
      console.error("[Devin AutoLogin] 登录异常:", err.message);
      return null;
    }
  }
  ipcMain.handle("verify-account", async (arg1, {
    email: arg2,
    password: arg3
  }) => {
    try {
      console.log("[账号验证] 开始验证账号: " + arg2);
      const AccountLogin = require(path.join(__dirname, "js", "accountLogin"));
      const loginBot = new AccountLogin();
      const loginwithemailpasswordResult = await loginBot.loginWithEmailPassword(arg2, arg3);
      if (loginwithemailpasswordResult && loginwithemailpasswordResult.idToken) {
        console.log("[账号验证] 验证成功: " + arg2);
        return {
          success: true,
          message: "账号验证成功",
          idToken: loginwithemailpasswordResult.idToken,
          refreshToken: loginwithemailpasswordResult.refreshToken,
          expiresIn: loginwithemailpasswordResult.expiresIn,
          localId: loginwithemailpasswordResult.localId
        };
      } else {
        console.log("[账号验证] 验证失败: " + arg2 + " - 未获取到有效 Token");
        return {
          success: false,
          error: "验证失败：未获取到有效 Token"
        };
      }
    } catch (error) {
      console.error("[账号验证] 验证失败: " + arg2, error.message);
      let errorMessage = error.message;
      if (errorMessage.includes("邮箱不存在")) {
        errorMessage = "该邮箱未在 Windsurf 注册";
      } else if (errorMessage.includes("密码错误") || errorMessage.includes("INVALID_PASSWORD")) {
        errorMessage = "密码错误";
      } else if (errorMessage.includes("邮箱或密码错误") || errorMessage.includes("INVALID_LOGIN_CREDENTIALS")) {
        errorMessage = "邮箱或密码错误";
      } else if (errorMessage.includes("账号已被禁用")) {
        errorMessage = "该账号已被 Windsurf 禁用";
      } else if (errorMessage.includes("尝试次数过多")) {
        errorMessage = "登录尝试次数过多，请稍后再试";
      }
      return {
        success: false,
        error: errorMessage
      };
    }
  });
  ipcMain.handle("add-account", async (arg1, arg2) => {
    if (!isOperationAllowed("add-account")) {
      return {
        success: false,
        error: "当前状态下无法执行此操作"
      };
    }
    return await accountsFileLock.acquire(async () => {
      try {
        const mainnormalizegithubcredentialsResult = _mainNormalizeGithubCredentials(arg2);
        if (mainnormalizegithubcredentialsResult.inferred) {
          arg2 = {
            ...arg2,
            email: mainnormalizegithubcredentialsResult.email,
            password: mainnormalizegithubcredentialsResult.password,
            totpSecret: mainnormalizegithubcredentialsResult.totpSecret
          };
        }
        if (!arg2 || !arg2.email || !arg2.password && !arg2.totpSecret) {
          return {
            success: false,
            error: "账号数据不完整，缺少邮箱/用户名或密码"
          };
        }
        const normalizeResult = path.normalize(ACCOUNTS_FILE);
        const dirnameResult = path.dirname(normalizeResult);
        await fs.mkdir(dirnameResult, {
          recursive: true
        });
        console.log("账号目录已准备: " + dirnameResult);
        let arr = [];
        try {
          const readfileResult = await fs.readFile(normalizeResult, "utf-8");
          arr = JSON.parse(readfileResult);
          if (!Array.isArray(arr)) {
            console.warn("账号文件格式错误，尝试从备份恢复");
            try {
              const readfileResult2 = await fs.readFile(normalizeResult + ".backup", "utf-8");
              arr = JSON.parse(readfileResult2);
              console.log("已从备份恢复账号数据");
            } catch (backupError) {
              console.error("备份文件也损坏，重置为空数组");
              arr = [];
            }
          }
        } catch (error) {
          if (error.code === "ENOENT") {
            console.log(" 账号文件不存在，将创建新文件");
          } else {
            console.error("账号文件损坏:", error.message);
            try {
              const readfileResult = await fs.readFile(normalizeResult + ".backup", "utf-8");
              arr = JSON.parse(readfileResult);
              console.log("已从备份恢复账号数据");
            } catch (backupError) {
              console.error("无法恢复，使用空数组");
              arr = [];
            }
          }
        }
        const trimResult = arg2.email.toLowerCase().trim();
        const findResult = arr.find(arg12 => arg12.email && arg12.email.toLowerCase().trim() === trimResult);
        if (findResult) {
          return {
            success: false,
            error: "账号 " + arg2.email + " 已存在"
          };
        }
        arg2.id = require("uuid").v4();
        arg2.createdAt = new Date().toISOString();
        if (arg2.group && arg2.group !== "默认分组") {
          try {
            let arr2 = ["默认分组"];
            try {
              const readfileResult = await fs.readFile(GROUPS_CONFIG_FILE, "utf-8");
              arr2 = JSON.parse(readfileResult);
              if (!Array.isArray(arr2)) {
                arr2 = ["默认分组"];
              }
            } catch (err) {}
            if (!arr2.includes(arg2.group)) {
              arr2.push(arg2.group);
              await writeGroupsConfig(arr2);
              console.log("[分组管理] 自动创建分组: " + arg2.group);
            }
          } catch (groupError) {
            console.warn("[分组管理] 自动创建分组失败:", groupError.message);
          }
        }
        arr.push(arg2);
        if (arr.length > 0) {
          try {
            await fs.writeFile(normalizeResult + ".backup", JSON.stringify(arr, null, 2), {
              encoding: "utf-8"
            });
          } catch (backupError) {
            console.warn("创建备份失败:", backupError.message);
          }
        }
        await fs.writeFile(normalizeResult, JSON.stringify(arr, null, 2), {
          encoding: "utf-8"
        });
        console.log("账号已添加: " + arg2.email + " (总数: " + arr.length + ")");
        try {
          const {
            sharedDataManager: sharedDataManager
          } = require("./js/sharedDataManager");
          await sharedDataManager.syncAccounts(arr);
        } catch (syncError) {
          console.warn("[共享数据] 同步失败（不影响主功能）:", syncError.message);
        }
        return {
          success: true,
          account: arg2
        };
      } catch (error) {
        console.error("添加账号失败:", error);
        return {
          success: false,
          error: "添加失败: " + error.message
        };
      }
    });
  });
  ipcMain.handle("add-account-by-session-token", async (arg1, {
    sessionToken: sessionToken,
    email: arg2,
    group: arg3
  }) => {
    if (!isOperationAllowed("add-account")) {
      return {
        success: false,
        error: "当前状态下无法执行此操作"
      };
    }
    try {
      const requireResult = require(path.join(__dirname, "js", "devinSessionImporter"));
      const importdevinaccountResult = await requireResult.importDevinAccount(sessionToken, {
        fallbackEmail: arg2,
        logger: arg12 => console.log(arg12)
      });
      if (!importdevinaccountResult.success) {
        console.warn("[Token导入] 失败: " + importdevinaccountResult.error);
        return {
          success: false,
          error: importdevinaccountResult.error || "Token 验证失败"
        };
      }
      const sessiontoken = importdevinaccountResult.sessionToken;
      const email = importdevinaccountResult.email;
      const v1 = importdevinaccountResult.planStatus || {};
      const v2 = v1.dailyQuotaRemainingPercent ?? null;
      const v3 = v1.weeklyQuotaRemainingPercent ?? null;
      const v4 = v1.dailyQuotaResetAtUnix || null;
      const v5 = v1.weeklyQuotaResetAtUnix || null;
      const v6 = v1.planInfo?.billingStrategy || null;
      const v7 = v1.availablePromptCredits || 0;
      const v8 = v1.availableFlowCredits || 0;
      const v9 = v1.planInfo?.monthlyPromptCredits || 0;
      const v10 = v1.planInfo?.monthlyFlowCredits || 0;
      const v11 = Math.round(v7 / 100) + Math.round(v8 / 100);
      const v12 = v1.planInfo?.planName || "Pro";
      const v13 = v1.planEnd || v1.expiresAt || null;
      let overageBalanceMicros = v1.overageBalanceMicros !== undefined ? Number(v1.overageBalanceMicros) : undefined;
      const trimResult = (sessionToken || "").trim();
      if (trimResult.startsWith("auth1_")) {
        try {
          const requireResult2 = require(path.join(__dirname, "js", "devinAutomation"));
          const v16 = importdevinaccountResult.orgId || "";
          let v22 = v16;
          if (!v22 || !v22.startsWith("org-")) {
            try {
              const resolveorgResult = await requireResult2.resolveOrg(trimResult, v16);
              v22 = resolveorgResult.orgId;
            } catch (err) {
              console.warn("[Token导入] 解析 orgId 失败: " + err.message);
            }
          }
          if (v22) {
            const checkcreditstatusResult = await requireResult2.checkCreditStatus(trimResult, v22);
            if (checkcreditstatusResult && typeof checkcreditstatusResult.overageBalanceMicros === "number") {
              const currentMicros = Number(overageBalanceMicros) || 0;
              const devinMicros = Number(checkcreditstatusResult.overageBalanceMicros) || 0;
              overageBalanceMicros = devinMicros !== 0 ? devinMicros : currentMicros;
              console.log("[Token导入] " + email + " Devin Extra 余额: $" + (overageBalanceMicros / 1000000).toFixed(2));
            }
          }
        } catch (err) {
          console.warn("[Token导入] " + email + " 额外余额查询失败: " + err.message);
        }
      }
      const v14 = importdevinaccountResult.emailSource === "GetCurrentUser" ? "通过 Token 导入" : "通过 Token 导入（邮箱来源：" + importdevinaccountResult.emailSource + "）";
      const v15 = typeof arg3 === "string" && arg3.trim() ? arg3.trim() : "默认分组";
      const obj = {
        id: require("uuid").v4(),
        email: email,
        password: "",
        idToken: sessiontoken,
        idTokenExpiresAt: Date.now() + 1209600000,
        refreshToken: sessiontoken,
        apiKey: importdevinaccountResult.apiKey || "",
        type: v12,
        createdAt: new Date().toISOString(),
        group: v15,
        note: v14,
        authProvider: "devin",
        devinAuth1Token: trimResult.startsWith("auth1_") ? trimResult : undefined,
        devinPrimaryOrgId: typeof resolvedOrgId !== "undefined" ? resolvedOrgId : importdevinaccountResult.orgId || undefined,
        dailyQuotaRemainingPercent: v2,
        weeklyQuotaRemainingPercent: v3,
        dailyQuotaResetAtUnix: v4,
        weeklyQuotaResetAtUnix: v5,
        billingStrategy: v6,
        availablePromptCredits: v7,
        availableFlowCredits: v8,
        monthlyPromptCredits: v9,
        monthlyFlowCredits: v10,
        overageBalanceMicros: overageBalanceMicros,
        totalCredits: v11,
        totalQuota: Math.round(v7 / 100),
        planStart: v1.planStart || null,
        expiresAt: v13,
        planInfo: v1.planInfo || null
      };
      return await accountsFileLock.acquire(async () => {
        const normalizeResult = path.normalize(ACCOUNTS_FILE);
        await fs.mkdir(path.dirname(normalizeResult), {
          recursive: true
        });
        if (obj.group && obj.group !== "默认分组") {
          try {
            let arr2 = ["默认分组"];
            try {
              const readfileResult = await fs.readFile(GROUPS_CONFIG_FILE, "utf-8");
              const parseResult = JSON.parse(readfileResult);
              if (Array.isArray(parseResult)) {
                arr2 = parseResult;
              }
            } catch (err) {}
            if (!arr2.includes(obj.group)) {
              arr2.push(obj.group);
              await writeGroupsConfig(arr2);
              console.log("[Token导入] 自动创建分组: " + obj.group);
            }
          } catch (groupError) {
            console.warn("[Token导入] 自动创建分组失败:", groupError.message);
          }
        }
        let arr = [];
        try {
          const readfileResult = await fs.readFile(normalizeResult, "utf-8");
          arr = JSON.parse(readfileResult);
        } catch (err) {}
        const findindexResult = arr.findIndex(arg12 => arg12.email.toLowerCase() === obj.email.toLowerCase());
        if (findindexResult >= 0) {
          const id = arr[findindexResult].id;
          arr[findindexResult] = {
            ...arr[findindexResult],
            ...obj,
            id: id
          };
        } else {
          arr.push(obj);
        }
        await fs.writeFile(normalizeResult, JSON.stringify(arr, null, 2), {
          encoding: "utf-8"
        });
        console.log("[Token导入] ✅ 账号已写入: " + obj.email + " (planName=" + v12 + ", totalCredits=" + v11 + ")");
        try {
          const {
            sharedDataManager: sharedDataManager
          } = require("./js/sharedDataManager");
          await sharedDataManager.syncAccounts(arr);
        } catch (syncError) {
          console.warn("[Token导入] 同步共享数据失败（不影响主功能）:", syncError.message);
        }
        return {
          success: true,
          account: obj
        };
      });
    } catch (error) {
      console.error("[Token导入] 异常:", error);
      return {
        success: false,
        error: "添加失败: " + error.message
      };
    }
  });
  ipcMain.handle("repair-placeholder-emails", async () => {
    try {
      const requireResult = require(path.join(__dirname, "js", "devinSessionImporter"));
      const normalizeResult = path.normalize(ACCOUNTS_FILE);
      let arr = [];
      try {
        const readfileResult = await fs.readFile(normalizeResult, "utf-8");
        arr = JSON.parse(readfileResult);
      } catch (err) {
        return {
          success: false,
          error: "读取账号文件失败: " + err.message
        };
      }
      const length = arr.filter(arg1 => /@imported/i.test(arg1.email) || /@session\.local/i.test(arg1.email)).length;
      if (length === 0) {
        return {
          success: true,
          repairedCount: 0,
          message: "没有需要修复的占位邮箱账号"
        };
      }
      console.log("[修复占位邮箱] 发现 " + length + " 个占位邮箱账号，开始修复...");
      const repairplaceholderemailsResult = await requireResult.repairPlaceholderEmails(arr, {
        logger: arg1 => console.log(arg1)
      });
      if (repairplaceholderemailsResult.repairedCount > 0) {
        await fs.writeFile(normalizeResult, JSON.stringify(arr, null, 2), {
          encoding: "utf-8"
        });
        console.log("[修复占位邮箱] ✅ 修复完成：" + repairplaceholderemailsResult.repairedCount + "/" + length + " 个");
        try {
          const {
            sharedDataManager: sharedDataManager
          } = require("./js/sharedDataManager");
          await sharedDataManager.syncAccounts(arr);
        } catch (syncError) {
          console.warn("[修复占位邮箱] 同步共享数据失败:", syncError.message);
        }
      }
      return {
        success: true,
        repairedCount: repairplaceholderemailsResult.repairedCount,
        total: length,
        details: repairplaceholderemailsResult.details
      };
    } catch (error) {
      console.error("[修复占位邮箱] 异常:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("devin-email-start", async (arg1, {
    email: arg2,
    mode: arg3,
    product: arg4
  }) => {
    try {
      const requireResult = require(path.join(__dirname, "js", "devinSessionImporter"));
      const emailstartResult = await requireResult.emailStart(arg2, arg3 || "login", arg4 || "Windsurf");
      return emailstartResult;
    } catch (error) {
      return {
        success: false,
        error: "发送验证码异常: " + error.message
      };
    }
  });
  ipcMain.handle("devin-native-email-start", async (arg1, {
    email: arg2,
    mode: arg3
  }) => {
    try {
      const requireResult = require(path.join(__dirname, "js", "devinSessionImporter"));
      const nativeemailstartResult = await requireResult.nativeEmailStart(arg2, arg3 || "signup");
      return nativeemailstartResult;
    } catch (error) {
      return {
        success: false,
        error: "发送验证码异常: " + error.message
      };
    }
  });
  ipcMain.handle("devin-email-complete", async (arg1, arg2) => {
    try {
      const requireResult = require(path.join(__dirname, "js", "devinSessionImporter"));
      if (arg2.source === "devin_native") {
        return await requireResult.nativeEmailComplete(arg2);
      } else {
        return await requireResult.emailComplete(arg2);
      }
    } catch (error) {
      return {
        success: false,
        error: "提交验证码异常: " + error.message
      };
    }
  });
  ipcMain.handle("devin-email-register", async (arg1, arg2) => {
    if (!isOperationAllowed("add-account")) {
      return {
        success: false,
        error: "当前状态下无法执行此操作"
      };
    }
    try {
      const requireResult = require(path.join(__dirname, "js", "devinSessionImporter"));
      const WindsurfPostAuth = require(path.join(__dirname, "js", "windsurfPostAuth"));
      let v1;
      if (arg2.source === "devin_native") {
        v1 = await requireResult.nativeEmailComplete({
          emailVerificationToken: arg2.emailVerificationToken,
          code: arg2.code,
          mode: arg2.mode || "signup"
        });
      } else {
        v1 = await requireResult.emailComplete({
          emailVerificationToken: arg2.emailVerificationToken,
          code: arg2.code,
          mode: arg2.mode || "login",
          password: arg2.password,
          name: arg2.name,
          product: "Windsurf"
        });
      }
      if (!v1.success) {
        return {
          success: false,
          error: v1.error || "验证码验证失败"
        };
      }
      const auth1Token = v1.auth1_token;
      console.log("[邮箱验证码] ✅ 获取 auth1_token 成功");
      let sessionToken;
      try {
        sessionToken = await WindsurfPostAuth.exchangeSessionToken(auth1Token);
        if (!sessionToken || !sessionToken.startsWith("devin-session-token$")) {
          return {
            success: false,
            error: "WindsurfPostAuth 交换失败，未获得有效 session_token"
          };
        }
        console.log("[邮箱验证码] ✅ 已换取 session_token");
      } catch (err) {
        return {
          success: false,
          error: "WindsurfPostAuth 异常: " + err.message
        };
      }
      const getcurrentuserbysessiontokenResult = await requireResult.getCurrentUserBySessionToken(sessionToken);
      const v2 = getcurrentuserbysessiontokenResult.email || v1.email || arg2.email;
      console.log("[邮箱验证码] 账号邮箱: " + v2);
      const getplanstatusbysessiontokenResult = await requireResult.getPlanStatusBySessionToken(sessionToken);
      const v3 = getplanstatusbysessiontokenResult.planStatus || {};
      const v4 = v3.dailyQuotaRemainingPercent ?? null;
      const v5 = v3.weeklyQuotaRemainingPercent ?? null;
      const v6 = v3.availablePromptCredits || 0;
      const v7 = v3.availableFlowCredits || 0;
      const v8 = Math.round(v6 / 100) + Math.round(v7 / 100);
      const v9 = v3.planInfo?.planName || "Free";
      const v10 = typeof arg2.group === "string" && arg2.group.trim() ? arg2.group.trim() : "默认分组";
      const v11 = arg2.source === "devin_native" ? "Devin原生" : "Windsurf侧";
      const v12 = arg2.mode === "signup" ? "注册" : "登录";
      const obj = {
        id: require("uuid").v4(),
        email: v2,
        password: arg2.password || "",
        idToken: sessionToken,
        auth1Token: auth1Token,
        idTokenExpiresAt: Date.now() + 1209600000,
        refreshToken: sessionToken,
        apiKey: getcurrentuserbysessiontokenResult.apiKey || "",
        type: v9,
        createdAt: new Date().toISOString(),
        group: v10,
        note: "通过邮箱验证码" + v12 + "（" + v11 + "）",
        authProvider: "devin",
        dailyQuotaRemainingPercent: v4,
        weeklyQuotaRemainingPercent: v5,
        dailyQuotaResetAtUnix: v3.dailyQuotaResetAtUnix || null,
        weeklyQuotaResetAtUnix: v3.weeklyQuotaResetAtUnix || null,
        billingStrategy: v3.planInfo?.billingStrategy || null,
        availablePromptCredits: v6,
        availableFlowCredits: v7,
        monthlyPromptCredits: v3.planInfo?.monthlyPromptCredits || 0,
        monthlyFlowCredits: v3.planInfo?.monthlyFlowCredits || 0,
        totalCredits: v8,
        totalQuota: Math.round(v6 / 100),
        planStart: v3.planStart || null,
        expiresAt: v3.planEnd || v3.expiresAt || null,
        planInfo: v3.planInfo || null
      };
      return await accountsFileLock.acquire(async () => {
        const normalizeResult = path.normalize(ACCOUNTS_FILE);
        await fs.mkdir(path.dirname(normalizeResult), {
          recursive: true
        });
        if (obj.group && obj.group !== "默认分组") {
          try {
            let arr2 = ["默认分组"];
            try {
              const readfileResult = await fs.readFile(GROUPS_CONFIG_FILE, "utf-8");
              const parseResult = JSON.parse(readfileResult);
              if (Array.isArray(parseResult)) {
                arr2 = parseResult;
              }
            } catch (err) {}
            if (!arr2.includes(obj.group)) {
              arr2.push(obj.group);
              await writeGroupsConfig(arr2);
            }
          } catch (err) {}
        }
        let arr = [];
        try {
          const readfileResult = await fs.readFile(normalizeResult, "utf-8");
          arr = JSON.parse(readfileResult);
        } catch (err) {}
        const findindexResult = arr.findIndex(arg12 => arg12.email.toLowerCase() === obj.email.toLowerCase());
        if (findindexResult >= 0) {
          const id = arr[findindexResult].id;
          arr[findindexResult] = {
            ...arr[findindexResult],
            ...obj,
            id: id
          };
        } else {
          arr.push(obj);
        }
        await fs.writeFile(normalizeResult, JSON.stringify(arr, null, 2), {
          encoding: "utf-8"
        });
        console.log("[邮箱验证码] ✅ 账号已写入: " + obj.email + " (" + v11 + " " + v12 + ")");
        try {
          const {
            sharedDataManager: sharedDataManager
          } = require("./js/sharedDataManager");
          await sharedDataManager.syncAccounts(arr);
        } catch (syncError) {
          console.warn("[邮箱验证码] 同步共享数据失败:", syncError.message);
        }
        return {
          success: true,
          account: obj
        };
      });
    } catch (error) {
      console.error("[邮箱验证码] 异常:", error);
      return {
        success: false,
        error: "注册失败: " + error.message
      };
    }
  });
  let _foolishEcRegCancelled = false;
  ipcMain.handle("foolish-email-code-register-cancel", async () => {
    _foolishEcRegCancelled = true;
    return {
      success: true
    };
  });
  ipcMain.handle("foolish-email-code-register", async (arg1, {
    count: arg2,
    group: arg3,
    source: arg4,
    useCustomDomain: arg5,
    emailConfig: arg6,
    emailDomains: arg7
  }) => {
    if (!isOperationAllowed("add-account")) {
      return {
        success: false,
        error: "当前状态下无法执行此操作"
      };
    }
    _foolishEcRegCancelled = false;
    const sender = arg1.sender;
    const v8 = arg12 => {
      try {
        sender.send("foolish-ec-reg-log", arg12);
      } catch (err) {}
    };
    const v9 = arg12 => {
      try {
        sender.send("foolish-ec-reg-progress", arg12);
      } catch (err) {}
    };
    const requireResult = require(path.join(__dirname, "js", "devinSessionImporter"));
    const WindsurfPostAuth = require(path.join(__dirname, "js", "windsurfPostAuth"));
    const requireResult2 = require(path.join(__dirname, "src", "tempEmailServicePuppeteer"));
    const maxResult = Math.max(1, Math.min(arg2 || 1, 50));
    const v10 = typeof arg3 === "string" && arg3.trim() ? arg3.trim() : "默认分组";
    const v11 = arg4 || "devin_native";
    const v12 = v11 === "devin_native" ? "Devin原生" : "Windsurf侧";
    let num = 0;
    let num2 = 0;
    v8("开始傻瓜式验证码批量注册，目标数量: " + maxResult + "，来源: " + v12);
    if (arg5) {
      v8("  ➡️ 启用自定义域名模式，可选域名数: " + (arg7 ? arg7.length : 0));
    }
    for (let num3 = 0; num3 < maxResult; num3++) {
      if (_foolishEcRegCancelled) {
        v8("⚠️ 用户已取消注册");
        break;
      }
      const v1 = num3 + 1;
      v8("\n━━━━━━━━ [" + v1 + "/" + maxResult + "] 开始注册第 " + v1 + " 个账号 ━━━━━━━━");
      v9({
        current: v1,
        total: maxResult,
        success: num,
        fail: num2
      });
      const requireresult2 = new requireResult2(null, arg12 => v8("  " + arg12));
      let v2 = null;
      let v3 = null;
      try {
        if (arg5) {
          const EmailReceiver = require(path.join(__dirname, "src", "emailReceiver"));
          v3 = new EmailReceiver(arg6, arg12 => v8("  " + arg12));
          const v14 = arg7 && arg7.length > 0 ? arg7[Math.floor(Math.random() * arg7.length)] : "example.com";
          v2 = Math.random().toString(36).substring(2, 10) + "@" + v14;
          v8("  ✅ 邮箱 (自定义): " + v2);
        } else {
          const getnewemailResult = await requireresult2.getNewEmail();
          v2 = getnewemailResult.email;
          v8("  ✅ 邮箱: " + v2);
        }
        if (_foolishEcRegCancelled) {
          v8("⚠️ 用户已取消");
          break;
        }
        v8("  正在发送验证码...");
        let v13;
        let v22;
        if (v11 === "devin_native") {
          v13 = await requireResult.nativeEmailStart(v2, "signup");
        } else {
          v13 = await requireResult.emailStart(v2, "signup", "Windsurf");
        }
        if (!v13.success) {
          throw new Error(v13.error || "发送验证码失败");
        }
        v22 = v13.email_verification_token;
        v8("  ✅ 验证码已发送");
        if (_foolishEcRegCancelled) {
          v8("⚠️ 用户已取消");
          break;
        }
        v8("  正在等待验证码...");
        let v32 = null;
        if (arg5) {
          v32 = await v3.getVerificationCode(v2, 180000);
          if (!v32) {
            throw new Error("获取验证码超时");
          }
        } else {
          v32 = await requireresult2.waitForVerificationCode(null, 180000, 3000);
        }
        v8("  ✅ 获取验证码: " + v32);
        if (_foolishEcRegCancelled) {
          v8("⚠️ 用户已取消");
          break;
        }
        v8("  正在完成注册...");
        const v4 = v2.split("@")[0] + "!Aa1";
        let v5;
        if (v11 === "devin_native") {
          v5 = await requireResult.nativeEmailComplete({
            emailVerificationToken: v22,
            code: v32,
            mode: "signup"
          });
        } else {
          v5 = await requireResult.emailComplete({
            emailVerificationToken: v22,
            code: v32,
            mode: "signup",
            password: v4,
            name: v2.split("@")[0],
            product: "Windsurf"
          });
        }
        if (!v5.success) {
          throw new Error(v5.error || "验证码验证失败");
        }
        const auth1Token = v5.auth1_token;
        v8("  ✅ 获取 auth1_token 成功");
        const sessionToken = await WindsurfPostAuth.exchangeSessionToken(auth1Token);
        if (!sessionToken || !sessionToken.startsWith("devin-session-token$")) {
          throw new Error("WindsurfPostAuth 交换失败");
        }
        v8("  ✅ 已换取 session_token");
        const getcurrentuserbysessiontokenResult = await requireResult.getCurrentUserBySessionToken(sessionToken);
        const v6 = getcurrentuserbysessiontokenResult.email || v5.email || v2;
        const getplanstatusbysessiontokenResult = await requireResult.getPlanStatusBySessionToken(sessionToken);
        const v7 = getplanstatusbysessiontokenResult.planStatus || {};
        const v82 = v7.dailyQuotaRemainingPercent ?? null;
        const v92 = v7.weeklyQuotaRemainingPercent ?? null;
        const v102 = v7.availablePromptCredits || 0;
        const v112 = v7.availableFlowCredits || 0;
        const v122 = Math.round(v102 / 100) + Math.round(v112 / 100);
        const v132 = v7.planInfo?.planName || "Free";
        const obj = {
          id: require("uuid").v4(),
          email: v6,
          password: v11 === "windsurf_side" ? v4 : "",
          idToken: sessionToken,
          auth1Token: auth1Token,
          idTokenExpiresAt: Date.now() + 1209600000,
          refreshToken: sessionToken,
          apiKey: getcurrentuserbysessiontokenResult.apiKey || "",
          type: v132,
          createdAt: new Date().toISOString(),
          group: v10,
          note: "傻瓜式验证码注册（" + v12 + "）",
          authProvider: "devin",
          dailyQuotaRemainingPercent: v82,
          weeklyQuotaRemainingPercent: v92,
          dailyQuotaResetAtUnix: v7.dailyQuotaResetAtUnix || null,
          weeklyQuotaResetAtUnix: v7.weeklyQuotaResetAtUnix || null,
          billingStrategy: v7.planInfo?.billingStrategy || null,
          availablePromptCredits: v102,
          availableFlowCredits: v112,
          monthlyPromptCredits: v7.planInfo?.monthlyPromptCredits || 0,
          monthlyFlowCredits: v7.planInfo?.monthlyFlowCredits || 0,
          totalCredits: v122,
          totalQuota: Math.round(v102 / 100),
          planStart: v7.planStart || null,
          expiresAt: v7.planEnd || v7.expiresAt || null,
          planInfo: v7.planInfo || null
        };
        await accountsFileLock.acquire(async () => {
          const normalizeResult = path.normalize(ACCOUNTS_FILE);
          await fs.mkdir(path.dirname(normalizeResult), {
            recursive: true
          });
          if (obj.group && obj.group !== "默认分组") {
            try {
              let arr2 = ["默认分组"];
              try {
                const readfileResult = await fs.readFile(GROUPS_CONFIG_FILE, "utf-8");
                const parseResult = JSON.parse(readfileResult);
                if (Array.isArray(parseResult)) {
                  arr2 = parseResult;
                }
              } catch (err) {}
              if (!arr2.includes(obj.group)) {
                arr2.push(obj.group);
                await writeGroupsConfig(arr2);
              }
            } catch (err) {}
          }
          let arr = [];
          try {
            const readfileResult = await fs.readFile(normalizeResult, "utf-8");
            arr = JSON.parse(readfileResult);
          } catch (err) {}
          const findindexResult = arr.findIndex(arg12 => arg12.email.toLowerCase() === obj.email.toLowerCase());
          if (findindexResult >= 0) {
            const id = arr[findindexResult].id;
            arr[findindexResult] = {
              ...arr[findindexResult],
              ...obj,
              id: id
            };
          } else {
            arr.push(obj);
          }
          await fs.writeFile(normalizeResult, JSON.stringify(arr, null, 2), {
            encoding: "utf-8"
          });
          try {
            const {
              sharedDataManager: sharedDataManager
            } = require("./js/sharedDataManager");
            await sharedDataManager.syncAccounts(arr);
          } catch (err) {}
        });
        num++;
        v8("  ✅ 第 " + v1 + " 个账号注册成功: " + v6);
        console.log("[傻瓜式验证码注册] ✅ " + v6 + " 注册成功 (" + v1 + "/" + maxResult + ")");
      } catch (err) {
        num2++;
        v8("  ❌ 第 " + v1 + " 个账号注册失败: " + err.message);
        console.error("[傻瓜式验证码注册] ❌ 第 " + v1 + " 个失败:", err.message);
      } finally {
        try {
          await requireresult2.close();
        } catch (err) {}
      }
      if (num3 < maxResult - 1 && !_foolishEcRegCancelled) {
        v8("  等待 3 秒后继续...");
        await new Promise(arg12 => setTimeout(arg12, 3000));
      }
    }
    v8("\n━━━━━━━━━━ 注册完成 ━━━━━━━━━━");
    v8("总计: " + maxResult + " | 成功: " + num + " | 失败: " + num2);
    v9({
      current: maxResult,
      total: maxResult,
      success: num,
      fail: num2,
      done: true
    });
    return {
      success: true,
      total: maxResult,
      successCount: num,
      failCount: num2
    };
  });
  async function _mainQueryPlanStatusStructured(arg1, arg2, arg3 = {}) {
    const CONSTANTS = require(path.join(__dirname, "js", "constants"));
    const axios = require("axios");
    const str = "GetPlanStatus";
    if (!arg1) {
      return {
        success: false,
        error: "配额查询失败 [阶段=Token获取] idToken 为空"
      };
    }
    let v4 = arg1;
    if (arg1.startsWith("auth1_")) {
      if (!arg3.auth1Token) {
        arg3 = {
          ...arg3,
          auth1Token: arg1
        };
      }
      console.log("[" + str + "] " + arg2 + " 检测到 auth1_ Token，正在交换 session token...");
      try {
        const WindsurfPostAuth = require(path.join(__dirname, "js", "windsurfPostAuth"));
        const exchangesessiontokenResult = await WindsurfPostAuth.exchangeSessionToken(arg1, {
          timeout: CONSTANTS.REQUEST_TIMEOUT
        });
        if (exchangesessiontokenResult) {
          v4 = exchangesessiontokenResult;
          console.log("[" + str + "] " + arg2 + " ✓ 交换成功 (" + exchangesessiontokenResult.length + " chars)");
        } else {
          return {
            success: false,
            error: "配额查询失败 [阶段=Token交换] [接口=WindsurfPostAuth] 所有通道均失败"
          };
        }
      } catch (err) {
        return {
          success: false,
          error: "配额查询失败 [阶段=Token交换] [接口=WindsurfPostAuth] 异常: " + err.message
        };
      }
    }
    const v5 = v4.startsWith("devin-session-token$") || !!arg3 && (!!arg3.auth1Token || !!arg3.accountId || !!arg3.primaryOrgId);
    const obj = {
      Authorization: "Bearer " + v4,
      "X-Auth-Token": v4,
      ...(v5 ? {
        "x-devin-session-token": v4
      } : {}),
      ...(arg3 && arg3.auth1Token ? {
        "x-devin-auth1-token": arg3.auth1Token
      } : {}),
      ...(arg3 && arg3.accountId ? {
        "x-devin-account-id": arg3.accountId
      } : {}),
      ...(arg3 && arg3.primaryOrgId ? {
        "x-devin-primary-org-id": arg3.primaryOrgId
      } : {})
    };
    if (v5) {
      try {
        const mainpostworkerjsonResult = await _mainPostWorkerJson("/quota", {
          session_token: v4,
          idToken: v4,
          devinAuth1Token: arg3 && arg3.auth1Token,
          devinAccountId: arg3 && arg3.accountId,
          devinPrimaryOrgId: arg3 && arg3.primaryOrgId
        }, arg2, str);
        if (mainpostworkerjsonResult && (mainpostworkerjsonResult.success || mainpostworkerjsonResult.ok) && mainpostworkerjsonResult.planStatus) {
          console.log("[" + str + "] " + arg2 + " ✓ Worker /quota 查询成功");
          return {
            success: true,
            planStatus: mainpostworkerjsonResult.planStatus
          };
        }
        console.warn("[" + str + "] " + arg2 + " Worker /quota 响应无 planStatus，降级直连");
      } catch (err) {
        console.warn("[" + str + "] " + arg2 + " Worker /quota 失败，降级直连: " + err.message);
      }
    }
    let v6;
    for (let httpAttempt = 0; httpAttempt < 2; httpAttempt++) {
      try {
        const postResult = await axios.post("https://web-backend.windsurf.com/exa.seat_management_pb.SeatManagementService/GetPlanStatus", {
          auth_token: v4
        }, {
          headers: {
            "Content-Type": "application/json",
            Accept: "*/*",
            "connect-protocol-version": "1",
            Origin: "https://windsurf.com",
            Referer: "https://windsurf.com/",
            "User-Agent": "Windsurf/1.4.2",
            ...obj
          },
          timeout: CONSTANTS.REQUEST_TIMEOUT,
          proxy: false
        });
        const v1 = postResult.data.planStatus || postResult.data;
        console.log("[" + str + "] " + arg2 + " ✓ 查询成功" + (httpAttempt > 0 ? "（瞬态重试后）" : ""));
        return {
          success: true,
          planStatus: v1
        };
      } catch (err) {
        v6 = err;
        const httpStatus = err.response?.status;
        const v1 = !err.response || httpStatus === 429 || httpStatus >= 500 && httpStatus < 600 || err.code === "ECONNABORTED" || err.code === "ETIMEDOUT" || err.code === "ECONNRESET" || err.code === "ENOTFOUND";
        if (httpAttempt === 0 && v1) {
          console.warn("[" + str + "] " + arg2 + " 瞬态错误 (" + (httpStatus || err.code || "NETWORK") + ": " + err.message + "), 800ms 后重试...");
          await new Promise(arg12 => setTimeout(arg12, 800));
          continue;
        }
        break;
      }
    }
    const v7 = v6.response?.status;
    const v8 = v6.response?.data;
    let v9;
    if (v8 !== undefined) {
      try {
        const v1 = typeof v8 === "string" ? v8 : JSON.stringify(v8);
        v9 = v1.length > 200 ? v1.slice(0, 200) + "..." : v1;
      } catch (err) {}
    }
    const arr = ["[阶段=HTTP调用]", "[接口=" + str + "]"];
    if (v7 !== undefined) {
      arr.push("[状态=" + v7 + "]");
    }
    arr.push(v6.message || "未知错误");
    if (v9) {
      arr.push("响应=" + v9);
    }
    const errorMsg = "配额查询失败 " + arr.join(" ");
    console.warn("[" + str + "] " + arg2 + " ✗ " + errorMsg);
    return {
      success: false,
      error: errorMsg
    };
  }
  async function _mainRefreshTokenViaWorker(arg1, arg2) {
    const CONSTANTS = require(path.join(__dirname, "js", "constants"));
    const axios = require("axios");
    if (!arg1) {
      return {
        success: false,
        error: "refreshToken 为空，无法刷新"
      };
    }
    const filterResult = [CONSTANTS.WORKER_URL, CONSTANTS.WORKER_URL_BACKUP, CONSTANTS.WORKER_URL_BACKUP_2].filter(Boolean);
    const obj = {
      grant_type: "refresh_token",
      refresh_token: arg1,
      api_key: CONSTANTS.FIREBASE_API_KEY
    };
    const obj2 = {
      "Content-Type": "application/json",
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36"
    };
    let v3;
    try {
      v3 = require(path.join(__dirname, "js", "channelCooldown"));
    } catch (err) {}
    let v4;
    let v5 = true;
    for (const v1 of filterResult) {
      if (v3 && v3.isChannelInCooldown(v1)) {
        console.log("[Token刷新] " + arg2 + " ⏭️ " + v1 + " 在 429 冷却中，跳过");
        continue;
      }
      v5 = false;
      try {
        const postResult = await axios.post(v1 + "/refresh", obj, {
          headers: obj2,
          timeout: CONSTANTS.REQUEST_TIMEOUT,
          proxy: false
        });
        if (postResult.data && postResult.data.id_token) {
          console.log("[Token刷新] " + arg2 + " ✓ " + v1 + " 刷新成功");
          return {
            success: true,
            idToken: postResult.data.id_token,
            idTokenExpiresAt: Date.now() + parseInt(postResult.data.expires_in) * 1000,
            refreshToken: postResult.data.refresh_token
          };
        }
        v4 = new Error("响应无 id_token 字段");
      } catch (err) {
        v4 = err;
        console.warn("[Token刷新] " + arg2 + " ✗ " + v1 + " 失败: " + err.message);
        if (v3 && (err.response?.status === 429 || err.message && err.message.includes("429"))) {
          v3.markChannelCooldown(v1);
        }
      }
    }
    if (v5) {
      return {
        success: false,
        error: "Worker /refresh 所有通道均在 429 冷却中"
      };
    }
    return {
      success: false,
      error: v4 ? "Worker /refresh 全部失败: " + v4.message : "Worker /refresh 所有通道均失败"
    };
  }
  function _mainLooksLikeTotpSecret(arg1) {
    const trimResult = (arg1 || "").trim();
    if (!trimResult) {
      return false;
    }
    try {
      const {
        normalizeSecret: requireResult
      } = require(path.join(__dirname, "js", "github"));
      const requireresultResult = requireResult(trimResult);
      return /^[A-Z2-7]+=*$/.test(requireresultResult) && requireresultResult.replace(/=+$/, "").length >= 16;
    } catch (err) {
      return false;
    }
  }
  function _mainNormalizeGithubCredentials(arg1) {
    let trimResult = (arg1 && arg1.email ? String(arg1.email) : "").trim();
    let trimResult2 = (arg1 && arg1.password ? String(arg1.password) : "").trim();
    let trimResult3 = (arg1 && arg1.totpSecret ? String(arg1.totpSecret) : "").trim();
    let v2 = false;
    if (!trimResult3 && !trimResult2 && trimResult.includes("----")) {
      const mapResult = trimResult.split(/----+/).map(arg12 => arg12.trim());
      if (mapResult.length >= 3 && mapResult[0] && mapResult[1] && mapResult[2]) {
        const v1 = mapResult[mapResult.length - 1];
        if (_mainLooksLikeTotpSecret(v1)) {
          trimResult = mapResult[0];
          trimResult2 = mapResult.slice(1, mapResult.length - 1).join("----");
          trimResult3 = v1;
          v2 = true;
        }
      }
    }
    if (!trimResult3 && trimResult2.includes("----")) {
      const matchResult = trimResult2.match(/^(.*)----+(.+)$/);
      if (matchResult) {
        const trimResult4 = (matchResult[1] || "").trim();
        const trimResult5 = (matchResult[2] || "").trim();
        if (trimResult4 && _mainLooksLikeTotpSecret(trimResult5)) {
          trimResult2 = trimResult4;
          trimResult3 = trimResult5;
          v2 = true;
        }
      }
    }
    return {
      email: trimResult,
      password: trimResult2,
      totpSecret: trimResult3,
      isGithubAccount: !!trimResult3,
      inferred: v2
    };
  }
  function _mainBuildDevinExtra(arg1 = {}) {
    const v2 = arg1.devinAuth1Token || arg1.auth1Token || (arg1.refreshToken && String(arg1.refreshToken).startsWith("auth1_") ? arg1.refreshToken : "") || (arg1.idToken && String(arg1.idToken).startsWith("auth1_") ? arg1.idToken : "");
    const v3 = arg1.devinAccountId || arg1.devinUserId || arg1.accountId || "";
    const v4 = arg1.devinPrimaryOrgId || arg1.primaryOrgId || "";
    const obj = {
      auth1Token: v2 || undefined,
      accountId: v3 || undefined,
      primaryOrgId: v4 || undefined
    };
    if (obj.auth1Token || obj.accountId || obj.primaryOrgId) {
      return obj;
    } else {
      return undefined;
    }
  }
  function _mainGetWorkerUrls() {
    const CONSTANTS = require(path.join(__dirname, "js", "constants"));
    return [CONSTANTS.WORKER_URL, CONSTANTS.WORKER_URL_BACKUP, CONSTANTS.WORKER_URL_BACKUP_2].filter(Boolean);
  }
  async function _mainPostWorkerJson(arg1, arg2, arg3, arg4) {
    const CONSTANTS = require(path.join(__dirname, "js", "constants"));
    const axios = require("axios");
    let v5;
    try {
      v5 = require(path.join(__dirname, "js", "channelCooldown"));
    } catch (err) {}
    const obj = {
      "Content-Type": "application/json",
      "X-Auth-Key": CONSTANTS.WORKER_AUTH_KEY,
      "User-Agent": "Windsurf/1.4.2"
    };
    let v6;
    let v7 = true;
    for (const v1 of _mainGetWorkerUrls()) {
      if (v5 && v5.isChannelInCooldown(v1)) {
        console.log("[" + arg4 + "] " + arg3 + " ⏭️ " + v1 + " 在 429 冷却中，跳过");
        continue;
      }
      v7 = false;
      try {
        const postResult = await axios.post("" + v1 + arg1, arg2, {
          headers: obj,
          timeout: CONSTANTS.REQUEST_TIMEOUT,
          proxy: false
        });
        console.log("[" + arg4 + "] " + arg3 + " ✓ Worker " + v1 + arg1 + " 成功");
        return postResult.data;
      } catch (err) {
        v6 = err;
        console.warn("[" + arg4 + "] " + arg3 + " ✗ Worker " + v1 + arg1 + " 失败: " + err.message);
        if (v5 && (err.response?.status === 429 || err.message && err.message.includes("429"))) {
          v5.markChannelCooldown(v1);
        }
      }
    }
    if (v7) {
      throw new Error("Worker " + arg1 + " 所有通道均在 429 冷却中");
    }
    throw new Error(v6 ? "Worker " + arg1 + " 全部失败: " + v6.message : "Worker " + arg1 + " 全部失败");
  }
  async function _mainLoginGithubAccountViaWorker(arg1, arg2, arg3, logPrefix = "GitHub Worker") {
    const mainpostworkerjsonResult = await _mainPostWorkerJson("/github-login", {
      username: arg1,
      email: arg1,
      password: arg2 || "",
      totpSecret: arg3,
      provider: "github"
    }, arg1, logPrefix);
    const v4 = mainpostworkerjsonResult && (mainpostworkerjsonResult.idToken || mainpostworkerjsonResult.refreshToken || mainpostworkerjsonResult.devinAuth1Token);
    if (!v4 || !String(v4).startsWith("auth1_")) {
      throw new Error("Worker /github-login 返回数据不完整（缺少 auth1_ Token）");
    }
    return {
      success: true,
      account: {
        email: arg1,
        name: mainpostworkerjsonResult.email || arg1,
        apiKey: "",
        refreshToken: mainpostworkerjsonResult.refreshToken || v4,
        idToken: v4,
        idTokenExpiresAt: Date.now() + parseInt(mainpostworkerjsonResult.expiresIn || "86400") * 1000,
        apiServerUrl: "",
        authMethod: "devin-auth",
        authProvider: "devin",
        devinAuth1Token: mainpostworkerjsonResult.devinAuth1Token || v4,
        devinAccountId: mainpostworkerjsonResult.devinAccountId || mainpostworkerjsonResult.localId || "",
        devinUserId: mainpostworkerjsonResult.devinAccountId || mainpostworkerjsonResult.localId || "",
        devinPrimaryOrgId: mainpostworkerjsonResult.devinPrimaryOrgId || ""
      }
    };
  }
  async function _mainPersistInferredGithubCredentials(arg1, arg2, arg3, arg4) {
    if (!arg4 || !arg1 && !arg2) {
      return;
    }
    try {
      await accountsFileLock.acquire(async () => {
        const normalizeResult = path.normalize(ACCOUNTS_FILE);
        const readfileResult = await fs.readFile(normalizeResult, "utf-8");
        const parseResult = JSON.parse(readfileResult);
        if (!Array.isArray(parseResult)) {
          return;
        }
        const trimResult = (arg2 || "").toLowerCase().trim();
        const findindexResult = parseResult.findIndex(arg12 => arg1 && arg12.id === arg1 || trimResult && arg12.email && arg12.email.toLowerCase().trim() === trimResult);
        if (findindexResult === -1) {
          return;
        }
        parseResult[findindexResult] = {
          ...parseResult[findindexResult],
          password: arg3,
          totpSecret: arg4,
          updatedAt: new Date().toISOString()
        };
        await writeAndSyncAccounts(parseResult, normalizeResult);
        console.log("[GitHub账号兼容] 已修正 " + arg2 + " 的三段式账号字段");
      });
    } catch (err) {
      console.warn("[GitHub账号兼容] 修正 " + arg2 + " 字段失败: " + err.message);
    }
  }
  async function _mainLoginGithubAccountForToken(arg1, arg2, arg3, logPrefix = "GitHub OAuth") {
    try {
      return await _mainLoginGithubAccountViaWorker(arg1, arg2, arg3, logPrefix + ":Worker");
    } catch (err) {
      console.warn("[" + logPrefix + "] Worker GitHub 登录失败，降级本地 OAuth: " + err.message);
    }
    const {
      loginDevinWithGithubApi: loginDevinWithGithubApi,
      loadGithubCookies: requireResult,
      saveGithubCookies: requireResult2
    } = require(path.join(__dirname, "js", "github"));
    const getpathResult = app.getPath("userData");
    const requireresultResult = requireResult(getpathResult);
    const logindevinwithgithubapiResult = await loginDevinWithGithubApi({
      username: arg1,
      password: arg2 || "",
      totpSecret: arg3
    }, {
      seedGithubCookies: requireresultResult,
      connectGithub: false,
      log: arg12 => console.log("[" + logPrefix + "] " + arg12)
    });
    if (!logindevinwithgithubapiResult.success) {
      return {
        success: false,
        error: "GitHub OAuth 登录失败（" + logindevinwithgithubapiResult.stage + "）：" + (logindevinwithgithubapiResult.error || "未知错误")
      };
    }
    if (logindevinwithgithubapiResult.githubCookies && Object.keys(logindevinwithgithubapiResult.githubCookies).length > 0) {
      requireResult2(getpathResult, logindevinwithgithubapiResult.githubCookies);
    }
    return {
      success: true,
      account: {
        email: arg1,
        name: logindevinwithgithubapiResult.email || arg1,
        apiKey: "",
        refreshToken: logindevinwithgithubapiResult.token || "",
        idToken: logindevinwithgithubapiResult.token || "",
        idTokenExpiresAt: Date.now() + 86400000,
        apiServerUrl: "",
        authMethod: "devin-auth",
        authProvider: "devin",
        devinAuth1Token: logindevinwithgithubapiResult.token || "",
        devinAccountId: logindevinwithgithubapiResult.userId || "",
        devinUserId: logindevinwithgithubapiResult.userId || "",
        devinPrimaryOrgId: logindevinwithgithubapiResult.orgId || ""
      }
    };
  }
  ipcMain.handle("auto-login-and-refresh", async (arg1, arg2 = {}) => {
    try {
      let {
        email: v1,
        password: v2,
        accountId: v3,
        totpSecret: v4
      } = arg2 || {};
      const mainnormalizegithubcredentialsResult = _mainNormalizeGithubCredentials({
        email: v1,
        password: v2,
        totpSecret: v4
      });
      v1 = mainnormalizegithubcredentialsResult.email;
      v2 = mainnormalizegithubcredentialsResult.password;
      v4 = mainnormalizegithubcredentialsResult.totpSecret;
      if (mainnormalizegithubcredentialsResult.inferred) {
        await _mainPersistInferredGithubCredentials(v3, v1, v2, v4);
      }
      console.log("[自动获取Token] 开始为账号 " + v1 + " 获取 Token 并验证额度...");
      let v5;
      if (v4) {
        console.log("[自动获取Token] 检测到 GitHub 三段式账号 " + v1 + "，走 GitHub OAuth...");
        const mainlogingithubaccountfortokenResult = await _mainLoginGithubAccountForToken(v1, v2, v4);
        if (!mainlogingithubaccountfortokenResult.success) {
          console.error("[自动获取Token] " + v1 + " GitHub OAuth 失败:", mainlogingithubaccountfortokenResult.error);
          return {
            success: false,
            error: mainlogingithubaccountfortokenResult.error
          };
        }
        v5 = mainlogingithubaccountfortokenResult.account;
      } else {
        const AccountLogin = require(path.join(__dirname, "js", "accountLogin"));
        const loginBot = new AccountLogin();
        const loginResult = await loginBot.loginAndGetTokens({
          email: v1,
          password: v2
        });
        if (!loginResult.success || !loginResult.account) {
          const v12 = loginResult.error || "未知错误";
          console.error("[自动获取Token] " + v1 + " 登录失败:", v12);
          return {
            success: false,
            error: "登录失败: " + v12
          };
        }
        v5 = loginResult.account;
      }
      console.log("[自动获取Token] " + v1 + " 登录成功，开始验证额度...");
      const arr = [];
      let mainqueryplanstatusstructuredResult = await _mainQueryPlanStatusStructured(v5.idToken, v1, _mainBuildDevinExtra(v5));
      if (!mainqueryplanstatusstructuredResult.success) {
        arr.push("[尝试1=新登录Token] " + mainqueryplanstatusstructuredResult.error);
        console.warn("[自动获取Token] " + v1 + " 尝试1 失败: " + mainqueryplanstatusstructuredResult.error);
        console.log("[自动获取Token] " + v1 + " 准备重新登录重试...");
        try {
          if (v4) {
            const mainlogingithubaccountfortokenResult = await _mainLoginGithubAccountForToken(v1, v2, v4, "GitHub OAuth retry");
            if (mainlogingithubaccountfortokenResult.success) {
              v5 = mainlogingithubaccountfortokenResult.account;
              mainqueryplanstatusstructuredResult = await _mainQueryPlanStatusStructured(v5.idToken, v1, _mainBuildDevinExtra(v5));
              if (!mainqueryplanstatusstructuredResult.success) {
                arr.push("[尝试2=GitHub OAuth重登] " + mainqueryplanstatusstructuredResult.error);
                console.warn("[自动获取Token] " + v1 + " 尝试2 失败: " + mainqueryplanstatusstructuredResult.error);
              }
            } else {
              arr.push("[尝试2=GitHub OAuth重登] " + mainlogingithubaccountfortokenResult.error);
              console.warn("[自动获取Token] " + v1 + " 尝试2 GitHub OAuth失败: " + mainlogingithubaccountfortokenResult.error);
            }
          } else {
            const AccountLogin = require(path.join(__dirname, "js", "accountLogin"));
            const accountlogin = new AccountLogin();
            const loginandgettokensResult = await accountlogin.loginAndGetTokens({
              email: v1,
              password: v2
            });
            if (loginandgettokensResult.success && loginandgettokensResult.account) {
              v5 = loginandgettokensResult.account;
              mainqueryplanstatusstructuredResult = await _mainQueryPlanStatusStructured(v5.idToken, v1, _mainBuildDevinExtra(v5));
              if (!mainqueryplanstatusstructuredResult.success) {
                arr.push("[尝试2=密码重登] " + mainqueryplanstatusstructuredResult.error);
                console.warn("[自动获取Token] " + v1 + " 尝试2 失败: " + mainqueryplanstatusstructuredResult.error);
              }
            } else {
              const v12 = loginandgettokensResult.error || "未知错误";
              arr.push("[尝试2=密码重登] 登录失败: " + v12);
              console.warn("[自动获取Token] " + v1 + " 尝试2 登录失败: " + v12);
            }
          }
        } catch (err) {
          arr.push("[尝试2=密码重登] 异常: " + err.message);
          console.warn("[自动获取Token] " + v1 + " 尝试2 异常:", err.message);
        }
      }
      const normalizeResult = path.normalize(ACCOUNTS_FILE);
      if (mainqueryplanstatusstructuredResult.success) {
        const v12 = mainqueryplanstatusstructuredResult.planStatus || {};
        const v22 = v12.dailyQuotaRemainingPercent ?? null;
        const v32 = v12.weeklyQuotaRemainingPercent ?? null;
        const v42 = v12.dailyQuotaResetAtUnix || null;
        const v52 = v12.weeklyQuotaResetAtUnix || null;
        const v6 = v12.planInfo?.billingStrategy || null;
        const v7 = v12.availablePromptCredits || 0;
        const v8 = v12.availableFlowCredits || 0;
        const v9 = v12.planInfo?.monthlyPromptCredits || 0;
        const v10 = v12.planInfo?.monthlyFlowCredits || 0;
        const v11 = Math.round(v7 / 100) + Math.round(v8 / 100);
        const v122 = v12.planInfo?.planName || "Free";
        const v13 = v12.planEnd || v12.expiresAt || null;
        let overageBalanceMicros = v12.overageBalanceMicros !== undefined ? Number(v12.overageBalanceMicros) : undefined;
        const v14 = v5.devinAuth1Token || v5.refreshToken || "";
        const v15 = v14 && typeof v14 === "string" && v14.startsWith("auth1_");
        if (v15) {
          try {
            const requireResult = require(path.join(__dirname, "js", "devinAutomation"));
            const v16 = v5.devinPrimaryOrgId || "";
            let v23 = v16;
            if (!v23 || !v23.startsWith("org-")) {
              try {
                const resolveorgResult = await requireResult.resolveOrg(v14, v16);
                v23 = resolveorgResult.orgId;
              } catch (err) {
                console.warn("[自动获取Token] 解析 orgId 失败: " + err.message);
              }
            }
            if (v23) {
              const checkcreditstatusResult = await requireResult.checkCreditStatus(v14, v23);
              if (checkcreditstatusResult && typeof checkcreditstatusResult.overageBalanceMicros === "number") {
                const currentMicros = Number(overageBalanceMicros) || 0;
                const devinMicros = Number(checkcreditstatusResult.overageBalanceMicros) || 0;
                overageBalanceMicros = devinMicros !== 0 ? devinMicros : currentMicros;
                console.log("[自动获取Token] " + v1 + " Devin Extra 余额: $" + (overageBalanceMicros / 1000000).toFixed(2));
              }
            }
          } catch (err) {
            console.warn("[自动获取Token] " + v1 + " 额外余额查询失败: " + err.message);
          }
        }
        console.log("[自动获取Token] " + v1 + " 查询成功: " + v122 + ", 日配额剩余: " + v22 + "%, 周配额剩余: " + v32 + "%");
        const obj = {
          id: v3,
          idToken: v5.idToken,
          idTokenExpiresAt: v5.idTokenExpiresAt,
          refreshToken: v5.refreshToken,
          apiKey: v5.apiKey,
          name: v5.name,
          apiServerUrl: v5.apiServerUrl,
          authMethod: v5.authMethod,
          authProvider: v5.authProvider,
          devinAuth1Token: v5.devinAuth1Token,
          devinAccountId: v5.devinAccountId,
          devinUserId: v5.devinUserId,
          devinPrimaryOrgId: v5.devinPrimaryOrgId,
          ...(v4 ? {
            totpSecret: v4,
            password: v2
          } : {}),
          type: v122,
          dailyQuotaRemainingPercent: v22,
          weeklyQuotaRemainingPercent: v32,
          dailyQuotaResetAtUnix: v42,
          weeklyQuotaResetAtUnix: v52,
          billingStrategy: v6,
          availablePromptCredits: v7,
          availableFlowCredits: v8,
          monthlyPromptCredits: v9,
          monthlyFlowCredits: v10,
          overageBalanceMicros: overageBalanceMicros,
          credits: v11,
          usedCredits: 0,
          totalCredits: v11,
          usage: 0,
          planInfo: v12.planInfo || null,
          planStart: v12.planStart || null,
          queryUpdatedAt: new Date().toISOString()
        };
        if (v13) {
          obj.expiresAt = v13;
        }
        await accountsFileLock.acquire(async () => {
          let arr2 = [];
          try {
            const readfileResult = await fs.readFile(normalizeResult, "utf-8");
            arr2 = JSON.parse(readfileResult);
          } catch (err) {
            console.error("[自动获取Token] 读取账号文件失败:", err);
            return;
          }
          const findindexResult = arr2.findIndex(arg12 => arg12.id === v3 || arg12.email === v1);
          if (findindexResult !== -1) {
            arr2[findindexResult] = {
              ...arr2[findindexResult],
              ...obj,
              group: arr2[findindexResult].group,
              note: arr2[findindexResult].note,
              apiKey: obj.apiKey || arr2[findindexResult].apiKey || "",
              updatedAt: new Date().toISOString()
            };
            await fs.writeFile(normalizeResult, JSON.stringify(arr2, null, 2), "utf-8");
            console.log("[自动获取Token] " + v1 + " 账号信息已保存");
            try {
              const {
                sharedDataManager: sharedDataManager
              } = require("./js/sharedDataManager");
              await sharedDataManager.syncAccounts(arr2);
            } catch (syncError) {
              console.warn("[自动获取Token] 同步到插件失败:", syncError.message);
            }
          }
        });
        return {
          success: true,
          planName: v122,
          type: v122,
          credits: v11,
          dailyQuotaRemainingPercent: v22,
          weeklyQuotaRemainingPercent: v32,
          expiresAt: v13
        };
      }
      const quotaErrorDetail = "配额查询失败（已重试 " + arr.length + " 次）: " + arr.join(" | ");
      console.error("[自动获取Token] " + v1 + " " + quotaErrorDetail);
      try {
        await accountsFileLock.acquire(async () => {
          let arr2 = [];
          try {
            const readfileResult = await fs.readFile(normalizeResult, "utf-8");
            arr2 = JSON.parse(readfileResult);
          } catch (err) {
            console.error("[自动获取Token] 读取账号文件失败:", err);
            return;
          }
          const findindexResult = arr2.findIndex(arg12 => arg12.id === v3 || arg12.email === v1);
          if (findindexResult !== -1) {
            arr2[findindexResult] = {
              ...arr2[findindexResult],
              idToken: v5.idToken,
              idTokenExpiresAt: v5.idTokenExpiresAt,
              refreshToken: v5.refreshToken,
              apiKey: v5.apiKey || arr2[findindexResult].apiKey || "",
              name: v5.name || arr2[findindexResult].name,
              apiServerUrl: v5.apiServerUrl || arr2[findindexResult].apiServerUrl,
              authMethod: v5.authMethod || arr2[findindexResult].authMethod,
              authProvider: v5.authProvider || arr2[findindexResult].authProvider,
              devinAuth1Token: v5.devinAuth1Token || arr2[findindexResult].devinAuth1Token,
              devinAccountId: v5.devinAccountId || arr2[findindexResult].devinAccountId,
              devinUserId: v5.devinUserId || arr2[findindexResult].devinUserId,
              devinPrimaryOrgId: v5.devinPrimaryOrgId || arr2[findindexResult].devinPrimaryOrgId,
              ...(v4 ? {
                totpSecret: v4,
                password: v2
              } : {}),
              updatedAt: new Date().toISOString()
            };
            await fs.writeFile(normalizeResult, JSON.stringify(arr2, null, 2), "utf-8");
            console.log("[自动获取Token] " + v1 + " Token 已保存（额度未验证，保持 Unknown 状态）");
            try {
              const {
                sharedDataManager: sharedDataManager
              } = require("./js/sharedDataManager");
              await sharedDataManager.syncAccounts(arr2);
            } catch (syncError) {
              console.warn("[自动获取Token] 同步到插件失败:", syncError.message);
            }
          }
        });
      } catch (err) {
        console.warn("[自动获取Token] " + v1 + " Token 保存失败:", err.message);
      }
      return {
        success: false,
        error: quotaErrorDetail
      };
    } catch (error) {
      console.error("[自动获取Token] 失败:", error.message);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("update-account", async (arg1, arg2) => {
    return await accountsFileLock.acquire(async () => {
      try {
        const readaccountssafeResult = await readAccountsSafe();
        if (!readaccountssafeResult.success) {
          return readaccountssafeResult;
        }
        const {
          accounts: v1,
          filePath: v2
        } = readaccountssafeResult;
        const findindexResult = v1.findIndex(arg12 => arg12.id === arg2.id);
        if (findindexResult === -1) {
          return {
            success: false,
            error: "账号不存在"
          };
        }
        v1[findindexResult] = {
          ...v1[findindexResult],
          ...arg2,
          updatedAt: new Date().toISOString()
        };
        await writeAndSyncAccounts(v1, v2);
        console.log("账号已更新: " + v1[findindexResult].email + " (总数: " + v1.length + ")");
        return {
          success: true,
          message: "账号更新成功",
          account: v1[findindexResult]
        };
      } catch (error) {
        console.error("更新账号失败:", error);
        return {
          success: false,
          error: "更新失败: " + error.message
        };
      }
    });
  });
  ipcMain.handle("check-pro-trial-eligibility", async (arg1, arg2) => {
    if (!arg2) {
      return {
        success: false,
        error: "账号 ID 为空"
      };
    }
    return await accountsFileLock.acquire(async () => {
      try {
        const readaccountssafeResult = await readAccountsSafe();
        if (!readaccountssafeResult.success) {
          return readaccountssafeResult;
        }
        const {
          accounts: v1,
          filePath: v2
        } = readaccountssafeResult;
        const findindexResult = v1.findIndex(arg12 => arg12.id === arg2);
        if (findindexResult === -1) {
          return {
            success: false,
            error: "账号不存在"
          };
        }
        const findindexresult = v1[findindexResult];
        console.log("[Pro 试用资格] 开始检查账号: " + findindexresult.email);
        const v3 = async arg12 => {
          try {
            v1[findindexResult].idToken = arg12.idToken || v1[findindexResult].idToken;
            v1[findindexResult].idTokenExpiresAt = arg12.idTokenExpiresAt || v1[findindexResult].idTokenExpiresAt;
            v1[findindexResult].refreshToken = arg12.refreshToken || v1[findindexResult].refreshToken;
            v1[findindexResult].apiKey = arg12.apiKey || v1[findindexResult].apiKey;
          } catch (err) {
            console.warn("[Pro 试用资格] Token 持久化回调异常:", err.message);
          }
        };
        const checkprotrialeligibilityResult = await ApiHelper.checkProTrialEligibility(findindexresult, v3);
        try {
          const v12 = checkprotrialeligibilityResult.raw ? JSON.stringify(checkprotrialeligibilityResult.raw).slice(0, 500) : "(无 raw)";
          console.log("[Pro 试用资格] 响应原文 (" + findindexresult.email + "): " + v12);
          if (checkprotrialeligibilityResult.hitField) {
            console.log("[Pro 试用资格] 命中字段: " + checkprotrialeligibilityResult.hitField);
          }
        } catch (logErr) {}
        const nowResult = Date.now();
        if (checkprotrialeligibilityResult.ok) {
          v1[findindexResult].proTrialEligible = checkprotrialeligibilityResult.isEligible ? "eligible" : "not_eligible";
          v1[findindexResult].proTrialCheckedAt = nowResult;
          delete v1[findindexResult].proTrialError;
        } else {
          v1[findindexResult].proTrialEligible = "error";
          v1[findindexResult].proTrialCheckedAt = nowResult;
          v1[findindexResult].proTrialError = checkprotrialeligibilityResult.error || "未知错误";
        }
        v1[findindexResult].updatedAt = new Date().toISOString();
        await writeAndSyncAccounts(v1, v2);
        console.log("[Pro 试用资格] " + findindexresult.email + " 结果: " + v1[findindexResult].proTrialEligible + (checkprotrialeligibilityResult.error ? "（" + checkprotrialeligibilityResult.error + "）" : ""));
        return {
          success: true,
          accountId: arg2,
          email: findindexresult.email,
          eligible: checkprotrialeligibilityResult.ok ? checkprotrialeligibilityResult.isEligible : null,
          status: v1[findindexResult].proTrialEligible,
          error: checkprotrialeligibilityResult.ok ? undefined : checkprotrialeligibilityResult.error,
          httpStatus: checkprotrialeligibilityResult.status,
          checkedAt: nowResult
        };
      } catch (error) {
        console.error("[Pro 试用资格] 检查异常:", error);
        return {
          success: false,
          error: error.message
        };
      }
    });
  });
  ipcMain.handle("batch-check-pro-trial-eligibility", async (arg1, arg2) => {
    if (!Array.isArray(arg2) || arg2.length === 0) {
      return {
        success: false,
        error: "账号列表为空"
      };
    }
    const length = arg2.length;
    const obj = {
      total: length,
      eligible: 0,
      notEligible: 0,
      error: 0,
      results: []
    };
    const num = 2;
    console.log("[Pro 试用资格-批量] 开始检查 " + length + " 个账号，并发=" + num);
    let num2 = 0;
    let num3 = 0;
    const v3 = async arg12 => {
      let obj2 = {
        id: arg12
      };
      try {
        const acquireResult = await accountsFileLock.acquire(async () => {
          const readaccountssafeResult = await readAccountsSafe();
          if (!readaccountssafeResult.success) {
            return {
              ok: false,
              error: readaccountssafeResult.error || "读取账号失败"
            };
          }
          const {
            accounts: v1,
            filePath: v2
          } = readaccountssafeResult;
          const findindexResult = v1.findIndex(arg13 => arg13.id === arg12);
          if (findindexResult === -1) {
            return {
              ok: false,
              error: "账号不存在"
            };
          }
          const findindexresult = v1[findindexResult];
          const v32 = async arg13 => {
            try {
              v1[findindexResult].idToken = arg13.idToken || v1[findindexResult].idToken;
              v1[findindexResult].idTokenExpiresAt = arg13.idTokenExpiresAt || v1[findindexResult].idTokenExpiresAt;
              v1[findindexResult].refreshToken = arg13.refreshToken || v1[findindexResult].refreshToken;
              v1[findindexResult].apiKey = arg13.apiKey || v1[findindexResult].apiKey;
            } catch (err) {}
          };
          const checkprotrialeligibilityResult = await ApiHelper.checkProTrialEligibility(findindexresult, v32);
          const nowResult = Date.now();
          if (checkprotrialeligibilityResult.ok) {
            v1[findindexResult].proTrialEligible = checkprotrialeligibilityResult.isEligible ? "eligible" : "not_eligible";
            v1[findindexResult].proTrialCheckedAt = nowResult;
            delete v1[findindexResult].proTrialError;
          } else {
            v1[findindexResult].proTrialEligible = "error";
            v1[findindexResult].proTrialCheckedAt = nowResult;
            v1[findindexResult].proTrialError = checkprotrialeligibilityResult.error || "未知错误";
          }
          v1[findindexResult].updatedAt = new Date().toISOString();
          await writeAndSyncAccounts(v1, v2);
          return {
            ok: true,
            email: findindexresult.email,
            status: v1[findindexResult].proTrialEligible,
            eligible: checkprotrialeligibilityResult.ok ? checkprotrialeligibilityResult.isEligible : null,
            error: checkprotrialeligibilityResult.ok ? undefined : checkprotrialeligibilityResult.error
          };
        });
        obj2 = {
          id: arg12,
          ...acquireResult
        };
      } catch (err) {
        obj2 = {
          id: arg12,
          ok: false,
          error: err.message
        };
      }
      if (obj2.status === "eligible") {
        obj.eligible++;
      } else if (obj2.status === "not_eligible") {
        obj.notEligible++;
      } else {
        obj.error++;
      }
      obj.results.push(obj2);
      num3++;
      try {
        if (arg1 && arg1.sender && !arg1.sender.isDestroyed()) {
          arg1.sender.send("pro-trial-batch-progress", {
            finished: num3,
            total: length,
            current: obj2,
            summary: {
              eligible: obj.eligible,
              notEligible: obj.notEligible,
              error: obj.error
            }
          });
        }
      } catch (err) {}
    };
    const arr = [];
    for (let num4 = 0; num4 < Math.min(num, length); num4++) {
      arr.push((async () => {
        while (true) {
          const v1 = num2++;
          if (v1 >= length) {
            break;
          }
          await v3(arg2[v1]);
        }
      })());
    }
    await Promise.all(arr);
    console.log("[Pro 试用资格-批量] 完成：合格 " + obj.eligible + " / 不合格 " + obj.notEligible + " / 错误 " + obj.error);
    return {
      success: true,
      ...obj
    };
  });
  ipcMain.handle("update-account-password", async (arg1, {
    accountId: arg2,
    newPassword: arg3
  }) => {
    return await accountsFileLock.acquire(async () => {
      try {
        const readaccountssafeResult = await readAccountsSafe();
        if (!readaccountssafeResult.success) {
          return readaccountssafeResult;
        }
        const {
          accounts: v1,
          filePath: v2
        } = readaccountssafeResult;
        const findindexResult = v1.findIndex(arg12 => arg12.id === arg2);
        if (findindexResult === -1) {
          return {
            success: false,
            error: "账号不存在"
          };
        }
        v1[findindexResult].password = arg3;
        v1[findindexResult].updatedAt = new Date().toISOString();
        await writeAndSyncAccounts(v1, v2);
        console.log("账号密码已更新: " + v1[findindexResult].email);
        return {
          success: true,
          message: "密码修改成功"
        };
      } catch (error) {
        console.error("修改密码失败:", error);
        return {
          success: false,
          error: error.message
        };
      }
    });
  });
  ipcMain.handle("update-account-note", async (arg1, arg2, arg3) => {
    return await accountsFileLock.acquire(async () => {
      try {
        const readaccountssafeResult = await readAccountsSafe();
        if (!readaccountssafeResult.success) {
          return readaccountssafeResult;
        }
        const {
          accounts: v1,
          filePath: v2
        } = readaccountssafeResult;
        const findindexResult = v1.findIndex(arg12 => arg12.id === arg2);
        if (findindexResult === -1) {
          return {
            success: false,
            error: "账号不存在"
          };
        }
        v1[findindexResult].note = arg3;
        v1[findindexResult].updatedAt = new Date().toISOString();
        await writeAndSyncAccounts(v1, v2);
        console.log("账号备注已更新: " + v1[findindexResult].email + " -> " + (arg3 || "(空)"));
        return {
          success: true,
          message: "备注保存成功"
        };
      } catch (error) {
        console.error("保存备注失败:", error);
        return {
          success: false,
          error: error.message
        };
      }
    });
  });
  ipcMain.handle("delete-account", async (arg1, arg2) => {
    if (!isOperationAllowed("delete-account")) {
      return {
        success: false,
        error: "当前状态下无法执行此操作"
      };
    }
    return await accountsFileLock.acquire(async () => {
      try {
        const readaccountssafeResult = await readAccountsSafe();
        if (!readaccountssafeResult.success) {
          return readaccountssafeResult;
        }
        const {
          accounts: v1,
          filePath: v2
        } = readaccountssafeResult;
        const findindexResult = v1.findIndex(arg12 => arg12.id === arg2);
        if (findindexResult === -1) {
          return {
            success: false,
            error: "账号不存在"
          };
        }
        const email = v1[findindexResult].email;
        v1.splice(findindexResult, 1);
        await writeAndSyncAccounts(v1, v2, {
          deletedEmails: [email]
        });
        console.log("账号已删除: " + email + " (剩余: " + v1.length + ")");
        return {
          success: true
        };
      } catch (error) {
        console.error("删除账号失败:", error);
        return {
          success: false,
          error: "删除失败: " + error.message
        };
      }
    });
  });
  ipcMain.handle("delete-all-accounts", async () => {
    return await accountsFileLock.acquire(async () => {
      try {
        const normalizeResult = path.normalize(ACCOUNTS_FILE);
        const dirnameResult = path.dirname(normalizeResult);
        await fs.mkdir(dirnameResult, {
          recursive: true
        });
        try {
          let num = 0;
          try {
            const readfileResult = await fs.readFile(normalizeResult, "utf-8");
            const parseResult = JSON.parse(readfileResult);
            num = Array.isArray(parseResult) ? parseResult.length : 0;
          } catch (err) {}
          await fs.writeFile(normalizeResult, JSON.stringify([], null, 2), {
            encoding: "utf-8"
          });
          try {
            const {
              sharedDataManager: sharedDataManager
            } = require("./js/sharedDataManager");
            await sharedDataManager.syncAccounts([], {
              forceOverwrite: true
            });
          } catch (syncError) {
            console.warn("[共享数据] 清空共享文件失败（不影响主功能）:", syncError.message);
          }
          console.log("已删除全部账号 (共 " + num + " 个)");
          return {
            success: true
          };
        } catch (error) {
          console.error("写入账号文件失败:", error);
          return {
            success: false,
            error: "删除失败: " + error.message
          };
        }
      } catch (error) {
        console.error("创建账号目录失败:", error);
        return {
          success: false,
          error: "删除失败: " + error.message
        };
      }
    });
  });
  ipcMain.handle("delete-windsurf-user", async (arg1, arg2) => {
    if (!isOperationAllowed("delete-windsurf-user")) {
      return {
        success: false,
        error: "当前状态下无法执行此操作"
      };
    }
    try {
      console.log("[注销账号] 开始处理账号ID: " + arg2);
      const normalizeResult = path.normalize(ACCOUNTS_FILE);
      const readfileResult = await fs.readFile(normalizeResult, "utf-8");
      const parseResult = JSON.parse(readfileResult);
      const findResult = parseResult.find(arg12 => arg12.id === arg2);
      if (!findResult) {
        return {
          success: false,
          error: "账号不存在"
        };
      }
      console.log("[注销账号] 处理账号: " + findResult.email);
      let idtoken = findResult.idToken;
      const v1 = findResult.idTokenExpiresAt ? new Date(findResult.idTokenExpiresAt).getTime() : 0;
      const nowResult = Date.now();
      if (!idtoken || v1 < nowResult) {
        console.log("[注销账号] Token 已过期或不存在，尝试刷新...");
        if (!findResult.refreshToken) {
          return {
            success: false,
            error: "Token 已过期且缺少 refreshToken，请先重新获取 Token"
          };
        }
        const AccountLogin = require(path.join(__dirname, "js", "accountLogin"));
        const loginBot = new AccountLogin();
        try {
          const refreshfirebasetokenResult = await loginBot.refreshFirebaseToken(findResult.refreshToken);
          if (refreshfirebasetokenResult && refreshfirebasetokenResult.idToken) {
            idtoken = refreshfirebasetokenResult.idToken;
            console.log("[注销账号] Token 刷新成功");
          } else {
            return {
              success: false,
              error: "Token 刷新失败，请重新获取 Token"
            };
          }
        } catch (refreshError) {
          console.warn("[注销账号] Token 刷新失败，尝试重新登录...", refreshError.message);
          try {
            if (findResult.email && findResult.password) {
              const loginResult = await loginBot.loginWithEmailPassword(findResult.email, findResult.password);
              if (loginResult && loginResult.idToken) {
                idtoken = loginResult.idToken;
                console.log("[注销账号] 通过重新登录成功获取 Token");
              } else {
                return {
                  success: false,
                  error: "Token 刷新失败且重新登录未获取到 Token"
                };
              }
            } else {
              return {
                success: false,
                error: "Token 刷新失败且缺少登录凭据"
              };
            }
          } catch (loginError) {
            console.error("[注销账号] 自动重新登录失败:", loginError.message);
            return {
              success: false,
              error: "Token 刷新失败且重新登录失败: " + loginError.message
            };
          }
        }
      }
      console.log("[注销账号] 获取用户 API Key...");
      const axios = require("axios");
      const fromResult = Buffer.from(idtoken, "utf8");
      const arr = [10];
      if (fromResult.length < 128) {
        arr.push(fromResult.length);
      } else {
        arr.push(fromResult.length & 127 | 128);
        arr.push(fromResult.length >> 7);
      }
      arr.push(...fromResult);
      const postResult = await axios.post("https://web-backend.windsurf.com/exa.seat_management_pb.SeatManagementService/GetCurrentUser", Buffer.from(arr), {
        headers: {
          accept: "*/*",
          "connect-protocol-version": "1",
          "content-type": "application/proto",
          "x-auth-token": idtoken,
          referer: "https://windsurf.com/"
        },
        timeout: 30000,
        responseType: "arraybuffer",
        validateStatus: () => true,
        proxy: false
      });
      if (postResult.status !== 200) {
        console.error("[注销账号] 获取用户信息失败:", postResult.status);
        return {
          success: false,
          error: "获取用户信息失败，请确保 Token 有效"
        };
      }
      const tostringResult = Buffer.from(postResult.data).toString("utf8");
      const matchResult = tostringResult.match(/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/i);
      if (!matchResult) {
        console.error("[注销账号] 无法从响应中提取 API Key");
        return {
          success: false,
          error: "无法获取用户 API Key"
        };
      }
      const v2 = matchResult[0];
      console.log("[注销账号] 获取到 API Key: " + v2);
      const arr2 = [];
      arr2.push(10);
      if (fromResult.length < 128) {
        arr2.push(fromResult.length);
      } else {
        arr2.push(fromResult.length & 127 | 128);
        arr2.push(fromResult.length >> 7);
      }
      arr2.push(...fromResult);
      const fromResult2 = Buffer.from(v2, "utf8");
      arr2.push(26);
      if (fromResult2.length < 128) {
        arr2.push(fromResult2.length);
      } else {
        arr2.push(fromResult2.length & 127 | 128);
        arr2.push(fromResult2.length >> 7);
      }
      arr2.push(...fromResult2);
      const bodyBuffer = Buffer.from(arr2);
      console.log("[注销账号] 请求体大小: " + bodyBuffer.length + " bytes");
      const postResult2 = await axios.post("https://web-backend.windsurf.com/exa.seat_management_pb.SeatManagementService/DeleteUser", bodyBuffer, {
        headers: {
          accept: "*/*",
          "connect-protocol-version": "1",
          "content-type": "application/proto",
          "x-auth-token": idtoken,
          referer: "https://windsurf.com/"
        },
        timeout: 30000,
        validateStatus: () => true,
        proxy: false
      });
      console.log("[注销账号] API 响应状态: " + postResult2.status);
      if (postResult2.status === 200) {
        console.log("[注销账号] 账号 " + findResult.email + " 远程注销成功");
        return {
          success: true,
          message: "账号 " + findResult.email + " 已成功注销"
        };
      } else {
        const errorText = postResult2.data ? typeof postResult2.data === "string" ? postResult2.data : JSON.stringify(postResult2.data) : "未知错误";
        console.error("[注销账号] API 返回错误: " + postResult2.status, errorText);
        let friendlyError = "注销失败 (HTTP " + postResult2.status + ")";
        if (postResult2.status === 403) {
          friendlyError = "注销失败: 权限被拒绝。该账号可能不支持 API 注销";
        } else if (postResult2.status === 401) {
          friendlyError = "注销失败: 认证失败，请先刷新 Token";
        }
        return {
          success: false,
          error: friendlyError
        };
      }
    } catch (error) {
      console.error("[注销账号] 失败:", error.message);
      return {
        success: false,
        error: "注销失败: " + error.message
      };
    }
  });
  const GROUPS_CONFIG_FILE = getSafePath(userDataPath, "account-groups.json");
  async function writeGroupsConfig(arg1) {
    const stringifyResult = JSON.stringify(arg1, null, 2);
    await fs.writeFile(GROUPS_CONFIG_FILE, stringifyResult, "utf-8");
    try {
      const {
        sharedDataManager: sharedDataManager
      } = require("./js/sharedDataManager");
      await sharedDataManager.ensureDataDir();
      const joinResult = path.join(sharedDataManager.getDataDir(), "account-groups.json");
      await fs.writeFile(joinResult, stringifyResult, "utf-8");
    } catch (err) {
      console.warn("[分组管理] 同步分组列表到共享目录失败（不影响主功能）:", err.message);
    }
  }
  ipcMain.handle("get-account-groups", async () => {
    try {
      try {
        const readfileResult = await fs.readFile(GROUPS_CONFIG_FILE, "utf-8");
        const parseResult = JSON.parse(readfileResult);
        return {
          success: true,
          groups: Array.isArray(parseResult) ? parseResult : ["默认分组"]
        };
      } catch (error) {
        if (error.code === "ENOENT") {
          const arr = ["默认分组"];
          await writeGroupsConfig(arr);
          return {
            success: true,
            groups: arr
          };
        }
        console.error("读取分组配置失败:", error);
        return {
          success: true,
          groups: ["默认分组"]
        };
      }
    } catch (error) {
      console.error("获取分组列表失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("add-account-group", async (arg1, arg2) => {
    try {
      if (!arg2 || typeof arg2 !== "string" || !arg2.trim()) {
        return {
          success: false,
          error: "分组名称不能为空"
        };
      }
      const trimResult = arg2.trim();
      let arr = ["默认分组"];
      try {
        const readfileResult = await fs.readFile(GROUPS_CONFIG_FILE, "utf-8");
        arr = JSON.parse(readfileResult);
        if (!Array.isArray(arr)) {
          arr = ["默认分组"];
        }
      } catch (err) {}
      if (arr.some(arg12 => arg12.toLowerCase() === trimResult.toLowerCase())) {
        return {
          success: false,
          error: "分组 \"" + trimResult + "\" 已存在"
        };
      }
      arr.push(trimResult);
      await writeGroupsConfig(arr);
      console.log("[分组管理] 新增分组: " + trimResult);
      return {
        success: true,
        groups: arr
      };
    } catch (error) {
      console.error("添加分组失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("rename-account-group", async (arg1, {
    oldName: arg2,
    newName: arg3
  }) => {
    try {
      if (!arg2 || !arg3 || !arg3.trim()) {
        return {
          success: false,
          error: "分组名称不能为空"
        };
      }
      if (arg2 === "默认分组") {
        return {
          success: false,
          error: "默认分组不能重命名"
        };
      }
      const trimResult = arg3.trim();
      let arr = ["默认分组"];
      try {
        const readfileResult = await fs.readFile(GROUPS_CONFIG_FILE, "utf-8");
        arr = JSON.parse(readfileResult);
        if (!Array.isArray(arr)) {
          arr = ["默认分组"];
        }
      } catch (err) {
        return {
          success: false,
          error: "分组不存在"
        };
      }
      const findindexResult = arr.findIndex(arg12 => arg12 === arg2);
      if (findindexResult === -1) {
        return {
          success: false,
          error: "分组 \"" + arg2 + "\" 不存在"
        };
      }
      if (arr.some(arg12 => arg12.toLowerCase() === trimResult.toLowerCase() && arg12 !== arg2)) {
        return {
          success: false,
          error: "分组 \"" + trimResult + "\" 已存在"
        };
      }
      arr[findindexResult] = trimResult;
      await writeGroupsConfig(arr);
      await accountsFileLock.acquire(async () => {
        try {
          const readfileResult = await fs.readFile(ACCOUNTS_FILE, "utf-8");
          let parseResult = JSON.parse(readfileResult);
          let v1 = false;
          parseResult.forEach(arg12 => {
            if (arg12.group === arg2) {
              arg12.group = trimResult;
              v1 = true;
            }
          });
          if (v1) {
            await fs.writeFile(ACCOUNTS_FILE, JSON.stringify(parseResult, null, 2), "utf-8");
          }
        } catch (err) {
          console.warn("[分组管理] 更新账号分组名称失败:", err.message);
        }
      });
      console.log("[分组管理] 重命名分组: " + arg2 + " -> " + trimResult);
      return {
        success: true,
        groups: arr
      };
    } catch (error) {
      console.error("重命名分组失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("delete-account-group", async (arg1, arg2, arg3 = false) => {
    try {
      if (!arg2) {
        return {
          success: false,
          error: "分组名称不能为空"
        };
      }
      if (arg2 === "默认分组") {
        return {
          success: false,
          error: "默认分组不能删除"
        };
      }
      let arr = ["默认分组"];
      try {
        const readfileResult = await fs.readFile(GROUPS_CONFIG_FILE, "utf-8");
        arr = JSON.parse(readfileResult);
        if (!Array.isArray(arr)) {
          arr = ["默认分组"];
        }
      } catch (err) {
        return {
          success: false,
          error: "分组不存在"
        };
      }
      const findindexResult = arr.findIndex(arg12 => arg12 === arg2);
      if (findindexResult === -1) {
        return {
          success: false,
          error: "分组 \"" + arg2 + "\" 不存在"
        };
      }
      arr.splice(findindexResult, 1);
      if (!arr.includes("默认分组")) {
        arr.unshift("默认分组");
      }
      await writeGroupsConfig(arr);
      await accountsFileLock.acquire(async () => {
        try {
          const readfileResult = await fs.readFile(ACCOUNTS_FILE, "utf-8");
          let parseResult = JSON.parse(readfileResult);
          if (arg3) {
            const length = parseResult.length;
            parseResult = parseResult.filter(arg12 => arg12.group !== arg2);
            const v1 = length - parseResult.length;
            if (v1 > 0) {
              await fs.writeFile(ACCOUNTS_FILE, JSON.stringify(parseResult, null, 2), "utf-8");
              console.log("[分组管理] 已删除 " + v1 + " 个账号（属于分组 \"" + arg2 + "\"）");
            }
          } else {
            let num = 0;
            parseResult.forEach(arg12 => {
              if (arg12.group === arg2) {
                arg12.group = "默认分组";
                num++;
              }
            });
            if (num > 0) {
              await fs.writeFile(ACCOUNTS_FILE, JSON.stringify(parseResult, null, 2), "utf-8");
              console.log("[分组管理] 已将 " + num + " 个账号移至默认分组");
            }
          }
          try {
            const {
              sharedDataManager: sharedDataManager
            } = require("./js/sharedDataManager");
            await sharedDataManager.syncAccounts(parseResult);
          } catch (syncError) {
            console.warn("[分组管理] 同步到插件失败:", syncError.message);
          }
        } catch (err) {
          console.warn("[分组管理] 更新账号分组失败:", err.message);
        }
      });
      console.log("[分组管理] 删除分组: " + arg2 + (arg3 ? "（含账号）" : ""));
      return {
        success: true,
        groups: arr
      };
    } catch (error) {
      console.error("删除分组失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("move-accounts-to-group", async (arg1, {
    accountIds: arg2,
    targetGroup: arg3
  }) => {
    if (!arg2 || !Array.isArray(arg2) || arg2.length === 0) {
      return {
        success: false,
        error: "请选择要移动的账号"
      };
    }
    if (!arg3) {
      return {
        success: false,
        error: "请选择目标分组"
      };
    }
    return await accountsFileLock.acquire(async () => {
      try {
        const readfileResult = await fs.readFile(ACCOUNTS_FILE, "utf-8");
        let parseResult = JSON.parse(readfileResult);
        let num = 0;
        parseResult.forEach(arg12 => {
          if (arg2.includes(arg12.id)) {
            const v1 = arg12.group || "默认分组";
            arg12.group = arg3;
            let v2 = arg12.note || "";
            v2 = v2.replace(/^\[.+?\]\s*/, "").trim();
            if (arg3 !== "默认分组") {
              arg12.note = "[" + arg3 + "]" + (v2 ? " " + v2 : "");
            } else {
              arg12.note = v2 || "";
            }
            arg12.updatedAt = new Date().toISOString();
            num++;
            console.log("[分组管理] 账号 " + arg12.email + ": " + v1 + " -> " + arg3 + ", 备注: " + (arg12.note || "(空)"));
          }
        });
        if (num === 0) {
          return {
            success: false,
            error: "未找到要移动的账号"
          };
        }
        await fs.writeFile(ACCOUNTS_FILE, JSON.stringify(parseResult, null, 2), "utf-8");
        try {
          const {
            sharedDataManager: sharedDataManager
          } = require("./js/sharedDataManager");
          await sharedDataManager.syncAccounts(parseResult);
        } catch (syncError) {
          console.warn("[分组管理] 同步到插件失败:", syncError.message);
        }
        console.log("[分组管理] 已将 " + num + " 个账号移动到分组: " + arg3);
        return {
          success: true,
          movedCount: num
        };
      } catch (error) {
        console.error("移动账号失败:", error);
        return {
          success: false,
          error: error.message
        };
      }
    });
  });
  ipcMain.handle("refresh-account-credits", async (arg1, arg2, arg3 = {}) => {
    try {
      const mainnormalizegithubcredentialsResult = _mainNormalizeGithubCredentials(arg2);
      if (mainnormalizegithubcredentialsResult.inferred) {
        arg2 = {
          ...arg2,
          email: mainnormalizegithubcredentialsResult.email,
          password: mainnormalizegithubcredentialsResult.password,
          totpSecret: mainnormalizegithubcredentialsResult.totpSecret
        };
        await _mainPersistInferredGithubCredentials(arg2.id, arg2.email, arg2.password, arg2.totpSecret);
      }
      const v1 = !!arg2.totpSecret;
      const num = 3600000;
      const v2 = arg3 && arg3.force === true;
      if (!v2 && arg2.queryUpdatedAt) {
        const gettimeResult = new Date(arg2.queryUpdatedAt).getTime();
        const v19 = Date.now() - gettimeResult;
        if (v19 < num && arg2.type) {
          const roundResult = Math.round(v19 / 1000 / 60);
          console.log("[刷新积分] 账号 " + arg2.email + " 的积分数据仍在缓存有效期内 (" + roundResult + "分钟前更新)，跳过 API 请求");
          return {
            success: true,
            cached: true,
            subscriptionType: arg2.type || "-",
            dailyQuotaRemainingPercent: arg2.dailyQuotaRemainingPercent,
            weeklyQuotaRemainingPercent: arg2.weeklyQuotaRemainingPercent,
            dailyQuotaResetAtUnix: arg2.dailyQuotaResetAtUnix,
            weeklyQuotaResetAtUnix: arg2.weeklyQuotaResetAtUnix,
            billingStrategy: arg2.billingStrategy,
            availablePromptCredits: arg2.availablePromptCredits,
            availableFlowCredits: arg2.availableFlowCredits,
            monthlyPromptCredits: arg2.monthlyPromptCredits,
            monthlyFlowCredits: arg2.monthlyFlowCredits,
            credits: arg2.credits || 0,
            usedCredits: arg2.usedCredits || 0,
            usage: arg2.usage || 0,
            expiresAt: arg2.expiresAt || null,
            message: "使用缓存数据 (" + roundResult + "分钟前更新)"
          };
        }
      }
      console.log("[刷新积分] 开始刷新账号 " + arg2.email + " 的积分信息...");
      const AccountQuery = require(path.join(__dirname, "js", "accountQuery"));
      const CONSTANTS = require(path.join(__dirname, "js", "constants"));
      const axios = require("axios");
      if (!arg2.refreshToken && !v1) {
        return {
          success: false,
          error: "账号缺少 refreshToken，无法刷新"
        };
      }
      let v3;
      let v4 = null;
      const nowResult = Date.now();
      const v5 = !arg2.idToken || !arg2.idTokenExpiresAt || nowResult >= arg2.idTokenExpiresAt;
      if (v1) {
        if (!arg2.password) {
          return {
            success: false,
            error: "GitHub 账号缺少密码，无法通过 OAuth 刷新"
          };
        }
        console.log("[刷新积分] 检测到 GitHub 三段式账号，走 GitHub OAuth 刷新 Token...");
        const mainlogingithubaccountfortokenResult = await _mainLoginGithubAccountForToken(arg2.email, arg2.password, arg2.totpSecret, "刷新积分:GitHub OAuth");
        if (!mainlogingithubaccountfortokenResult.success || !mainlogingithubaccountfortokenResult.account) {
          return {
            success: false,
            error: "配额查询失败 [阶段=Token获取] " + (mainlogingithubaccountfortokenResult.error || "GitHub OAuth 登录失败")
          };
        }
        v3 = mainlogingithubaccountfortokenResult.account.idToken;
        v4 = {
          ...mainlogingithubaccountfortokenResult.account,
          password: arg2.password,
          totpSecret: arg2.totpSecret
        };
        console.log("[刷新积分] GitHub OAuth Token 刷新成功");
      } else if (v5) {
        console.log("[刷新积分] Token已过期，正在刷新...");
        try {
          const filterResult = [CONSTANTS.WORKER_URL, CONSTANTS.WORKER_URL_BACKUP, CONSTANTS.WORKER_URL_BACKUP_2].filter(Boolean);
          const obj2 = {
            grant_type: "refresh_token",
            refresh_token: arg2.refreshToken,
            api_key: CONSTANTS.FIREBASE_API_KEY
          };
          const obj3 = {
            "Content-Type": "application/json",
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
          };
          let v19;
          try {
            v19 = require(path.join(__dirname, "js", "channelCooldown"));
          } catch (err) {}
          let v22;
          let lastWorkerError;
          for (const v110 of filterResult) {
            if (v19 && v19.isChannelInCooldown(v110)) {
              console.log("[刷新积分] ⏭️ 通道 " + v110 + " 在 429 冷却中，跳过");
              continue;
            }
            try {
              v22 = await axios.post(v110 + "/refresh", obj2, {
                headers: obj3,
                timeout: CONSTANTS.REQUEST_TIMEOUT,
                proxy: false
              });
              console.log("[刷新积分] 使用域名成功: " + v110);
              break;
            } catch (err) {
              console.warn("[刷新积分] 域名 " + v110 + " 失败: " + err.message);
              lastWorkerError = err;
              if (v19 && (err.response?.status === 429 || err.message && err.message.includes("429"))) {
                v19.markChannelCooldown(v110);
              }
            }
          }
          if (!v22) {
            throw lastWorkerError;
          }
          v3 = v22.data.id_token;
          v4 = {
            idToken: v22.data.id_token,
            idTokenExpiresAt: nowResult + parseInt(v22.data.expires_in) * 1000,
            refreshToken: v22.data.refresh_token
          };
          console.log("[刷新积分] Token刷新成功");
        } catch (tokenError) {
          console.error("[刷新积分] Token刷新失败:", tokenError.message);
          if (arg2.email && arg2.password) {
            console.log("[刷新积分] 尝试使用邮箱密码重新登录...");
            const AccountLogin = require(path.join(__dirname, "js", "accountLogin"));
            const loginBot = new AccountLogin();
            const loginResult = await loginBot.loginAndGetTokens({
              email: arg2.email,
              password: arg2.password
            });
            if (loginResult.success && loginResult.account) {
              v3 = loginResult.account.idToken;
              v4 = {
                idToken: loginResult.account.idToken,
                idTokenExpiresAt: loginResult.account.idTokenExpiresAt,
                refreshToken: loginResult.account.refreshToken,
                apiKey: loginResult.account.apiKey,
                name: loginResult.account.name,
                apiServerUrl: loginResult.account.apiServerUrl
              };
              console.log("[刷新积分] 重新登录成功");
            } else {
              throw new Error(loginResult.error || "重新登录失败");
            }
          } else {
            throw new Error("Token刷新失败: " + tokenError.message);
          }
        }
      } else {
        v3 = arg2.idToken;
        console.log("[刷新积分] 使用本地Token");
      }
      console.log("[刷新积分] 正在查询账号使用情况...");
      const arr = [];
      let mainqueryplanstatusstructuredResult = await _mainQueryPlanStatusStructured(v3, arg2.email, _mainBuildDevinExtra(v4 || arg2));
      if (!mainqueryplanstatusstructuredResult.success) {
        arr.push("[尝试1=当前Token] " + mainqueryplanstatusstructuredResult.error);
        console.warn("[刷新积分] " + arg2.email + " 尝试1 失败: " + mainqueryplanstatusstructuredResult.error);
        if (v1) {
          console.log("[刷新积分] " + arg2.email + " 尝试 GitHub OAuth 重登...");
          try {
            const mainlogingithubaccountfortokenResult = await _mainLoginGithubAccountForToken(arg2.email, arg2.password, arg2.totpSecret, "刷新积分:GitHub OAuth retry");
            if (mainlogingithubaccountfortokenResult.success && mainlogingithubaccountfortokenResult.account) {
              v3 = mainlogingithubaccountfortokenResult.account.idToken;
              v4 = {
                ...mainlogingithubaccountfortokenResult.account,
                password: arg2.password,
                totpSecret: arg2.totpSecret
              };
              mainqueryplanstatusstructuredResult = await _mainQueryPlanStatusStructured(v3, arg2.email, _mainBuildDevinExtra(v4 || arg2));
              if (!mainqueryplanstatusstructuredResult.success) {
                arr.push("[尝试2=GitHub OAuth重登] " + mainqueryplanstatusstructuredResult.error);
                console.warn("[刷新积分] " + arg2.email + " 尝试2 失败: " + mainqueryplanstatusstructuredResult.error);
              }
            } else {
              arr.push("[尝试2=GitHub OAuth重登] " + (mainlogingithubaccountfortokenResult.error || "登录失败"));
              console.warn("[刷新积分] " + arg2.email + " GitHub OAuth 重登失败: " + (mainlogingithubaccountfortokenResult.error || "登录失败"));
            }
          } catch (err) {
            arr.push("[尝试2=GitHub OAuth重登] 异常: " + err.message);
            console.warn("[刷新积分] " + arg2.email + " GitHub OAuth 重登异常:", err.message);
          }
        } else if (arg2.refreshToken) {
          console.log("[刷新积分] " + arg2.email + " 尝试用 refreshToken 强制刷新 Token...");
          const mainrefreshtokenviaworkerResult = await _mainRefreshTokenViaWorker(arg2.refreshToken, arg2.email);
          if (mainrefreshtokenviaworkerResult.success) {
            v3 = mainrefreshtokenviaworkerResult.idToken;
            v4 = {
              idToken: mainrefreshtokenviaworkerResult.idToken,
              idTokenExpiresAt: mainrefreshtokenviaworkerResult.idTokenExpiresAt,
              refreshToken: mainrefreshtokenviaworkerResult.refreshToken
            };
            mainqueryplanstatusstructuredResult = await _mainQueryPlanStatusStructured(v3, arg2.email, _mainBuildDevinExtra(v4 || arg2));
            if (!mainqueryplanstatusstructuredResult.success) {
              arr.push("[尝试2=Worker刷新Token] " + mainqueryplanstatusstructuredResult.error);
              console.warn("[刷新积分] " + arg2.email + " 尝试2 失败: " + mainqueryplanstatusstructuredResult.error);
            }
          } else {
            arr.push("[尝试2=Worker刷新Token] " + mainrefreshtokenviaworkerResult.error);
            console.warn("[刷新积分] " + arg2.email + " 尝试2 刷新失败: " + mainrefreshtokenviaworkerResult.error);
          }
        } else {
          arr.push("[尝试2=Worker刷新Token] 跳过（账号无 refreshToken）");
        }
        if (!v1 && !mainqueryplanstatusstructuredResult.success && arg2.email && arg2.password) {
          console.log("[刷新积分] " + arg2.email + " 尝试密码重登...");
          try {
            const AccountLogin = require(path.join(__dirname, "js", "accountLogin"));
            const loginBot2 = new AccountLogin();
            const loginResult2 = await loginBot2.loginAndGetTokens({
              email: arg2.email,
              password: arg2.password
            });
            if (loginResult2.success && loginResult2.account) {
              v3 = loginResult2.account.idToken;
              v4 = {
                idToken: loginResult2.account.idToken,
                idTokenExpiresAt: loginResult2.account.idTokenExpiresAt,
                refreshToken: loginResult2.account.refreshToken,
                apiKey: loginResult2.account.apiKey,
                name: loginResult2.account.name,
                apiServerUrl: loginResult2.account.apiServerUrl
              };
              mainqueryplanstatusstructuredResult = await _mainQueryPlanStatusStructured(v3, arg2.email, _mainBuildDevinExtra(v4 || arg2));
              if (!mainqueryplanstatusstructuredResult.success) {
                arr.push("[尝试3=密码重登] " + mainqueryplanstatusstructuredResult.error);
                console.warn("[刷新积分] " + arg2.email + " 尝试3 失败: " + mainqueryplanstatusstructuredResult.error);
              }
            } else {
              const loginErr = loginResult2.error || "未知错误";
              arr.push("[尝试3=密码重登] 登录失败: " + loginErr);
              console.warn("[刷新积分] " + arg2.email + " 尝试3 登录失败: " + loginErr);
            }
          } catch (loginExc) {
            arr.push("[尝试3=密码重登] 异常: " + loginExc.message);
            console.warn("[刷新积分] " + arg2.email + " 尝试3 异常:", loginExc.message);
          }
        } else if (!mainqueryplanstatusstructuredResult.success && !v1) {
          arr.push("[尝试3=密码重登] 跳过（账号无密码）");
        }
      }
      if (!mainqueryplanstatusstructuredResult.success) {
        const quotaErrorDetail = "配额查询失败（已重试 " + arr.length + " 次）: " + arr.join(" | ");
        console.error("[刷新积分] " + arg2.email + " " + quotaErrorDetail);
        if (v4) {
          try {
            await accountsFileLock.acquire(async () => {
              const joinResult = path.join(app.getPath("userData"), "accounts.json");
              const readfileResult = await fs.readFile(joinResult, "utf-8");
              const parseResult = JSON.parse(readfileResult);
              const findindexResult = parseResult.findIndex(arg12 => arg12.id === arg2.id || arg12.email === arg2.email);
              if (findindexResult !== -1) {
                parseResult[findindexResult] = {
                  ...parseResult[findindexResult],
                  ...v4,
                  updatedAt: new Date().toISOString()
                };
                await fs.writeFile(joinResult, JSON.stringify(parseResult, null, 2), "utf-8");
                console.log("[刷新积分] " + arg2.email + " Token 已保存（额度未刷新但 Token 已更新）");
              }
            });
          } catch (err) {
            console.warn("[刷新积分] " + arg2.email + " 保存 Token 失败:", err.message);
          }
        }
        return {
          success: false,
          error: quotaErrorDetail
        };
      }
      const v6 = mainqueryplanstatusstructuredResult.planStatus || {};
      const v7 = v6.planInfo?.planName || "Free";
      const v8 = v6.planEnd || v6.expiresAt || null;
      const v9 = v6.dailyQuotaRemainingPercent ?? null;
      const v10 = v6.weeklyQuotaRemainingPercent ?? null;
      const v11 = v6.dailyQuotaResetAtUnix || null;
      const v12 = v6.weeklyQuotaResetAtUnix || null;
      const v13 = v6.planInfo?.billingStrategy || null;
      const v14 = v6.availablePromptCredits || 0;
      const v15 = v6.availableFlowCredits || 0;
      const v16 = v6.planInfo?.monthlyPromptCredits || 0;
      const v17 = v6.planInfo?.monthlyFlowCredits || 0;
      const v18 = Math.round(v14 / 100) + Math.round(v15 / 100);
      console.log("[刷新积分] 查询成功: " + v7 + ", 日配额剩余: " + v9 + "%, 周配额剩余: " + v10 + "%, 配额上限: " + v18);
      const obj = {
        id: arg2.id,
        type: v7,
        dailyQuotaRemainingPercent: v9,
        weeklyQuotaRemainingPercent: v10,
        dailyQuotaResetAtUnix: v11,
        weeklyQuotaResetAtUnix: v12,
        billingStrategy: v13,
        availablePromptCredits: v14,
        availableFlowCredits: v15,
        monthlyPromptCredits: v16,
        monthlyFlowCredits: v17,
        credits: v18,
        usedCredits: 0,
        totalCredits: v18,
        usage: 0,
        planInfo: v6.planInfo || null,
        planStart: v6.planStart || null,
        queryUpdatedAt: new Date().toISOString()
      };
      if (v8) {
        obj.expiresAt = v8;
      }
      if (v4) {
        obj.idToken = v4.idToken;
        obj.idTokenExpiresAt = v4.idTokenExpiresAt;
        obj.refreshToken = v4.refreshToken;
        if (v4.apiKey) {
          obj.apiKey = v4.apiKey;
        }
        if (v4.name) {
          obj.name = v4.name;
        }
        if (v4.apiServerUrl) {
          obj.apiServerUrl = v4.apiServerUrl;
        }
        if (v4.authMethod) {
          obj.authMethod = v4.authMethod;
        }
        if (v4.authProvider) {
          obj.authProvider = v4.authProvider;
        }
        if (v4.devinAuth1Token) {
          obj.devinAuth1Token = v4.devinAuth1Token;
        }
        if (v4.devinAccountId) {
          obj.devinAccountId = v4.devinAccountId;
        }
        if (v4.devinUserId) {
          obj.devinUserId = v4.devinUserId;
        }
        if (v4.devinPrimaryOrgId) {
          obj.devinPrimaryOrgId = v4.devinPrimaryOrgId;
        }
        if (v4.totpSecret) {
          obj.totpSecret = v4.totpSecret;
        }
        if (v4.password) {
          obj.password = v4.password;
        }
      }
      await accountsFileLock.acquire(async () => {
        const joinResult = path.join(app.getPath("userData"), "accounts.json");
        let arr2 = [];
        try {
          const readfileResult = await fs.readFile(joinResult, "utf-8");
          arr2 = JSON.parse(readfileResult);
        } catch (err) {
          console.error("[刷新积分] 读取账号文件失败:", err);
        }
        const findindexResult = arr2.findIndex(arg12 => arg12.id === arg2.id || arg12.email === arg2.email);
        if (findindexResult !== -1) {
          arr2[findindexResult] = {
            ...arr2[findindexResult],
            ...obj,
            updatedAt: new Date().toISOString()
          };
          await fs.writeFile(joinResult, JSON.stringify(arr2, null, 2), "utf-8");
          console.log("[刷新积分] 账号信息已保存到文件");
        }
      });
      return {
        success: true,
        subscriptionType: v7,
        dailyQuotaRemainingPercent: v9,
        weeklyQuotaRemainingPercent: v10,
        dailyQuotaResetAtUnix: v11,
        weeklyQuotaResetAtUnix: v12,
        billingStrategy: v13,
        availablePromptCredits: v14,
        availableFlowCredits: v15,
        monthlyPromptCredits: v16,
        monthlyFlowCredits: v17,
        credits: v18,
        usedCredits: 0,
        usage: 0,
        expiresAt: v8,
        message: "账号信息已刷新"
      };
    } catch (error) {
      console.error("刷新账号信息失败:", error);
      let errorDetail = error.message;
      if (error.response) {
        const status = error.response.status;
        const statustext = error.response.statusText;
        const data = error.response.data;
        console.error("[刷新积分] HTTP状态: " + status + " " + statustext);
        console.error("[刷新积分] 响应数据:", JSON.stringify(data, null, 2));
        if (status === 401) {
          const v1 = error.response.headers?.["www-authenticate"] || "";
          const errorDesc = data?.error?.message || data?.message || data?.error || "";
          console.error("[刷新积分] WWW-Authenticate: " + v1);
          console.error("[刷新积分] 错误描述: " + errorDesc);
          errorDetail = "401认证失败";
          if (errorDesc) {
            errorDetail += ": " + errorDesc;
          }
          if (v1) {
            errorDetail += " (" + v1 + ")";
          }
          if (!errorDesc && !v1) {
            errorDetail += ": Token无效或已过期，请尝试重新登录账号";
          }
        } else {
          errorDetail = "HTTP " + status + ": " + statustext;
          if (data?.error?.message) {
            errorDetail += " - " + data.error.message;
          } else if (data?.message) {
            errorDetail += " - " + data.message;
          }
        }
      } else if (error.code === "ECONNREFUSED") {
        errorDetail = "连接被拒绝，服务器可能不可用";
      } else if (error.code === "ETIMEDOUT") {
        errorDetail = "请求超时，网络连接不稳定";
      } else if (error.code === "ENOTFOUND") {
        errorDetail = "无法解析服务器地址，请检查网络连接";
      }
      return {
        success: false,
        error: errorDetail
      };
    }
  });
  ipcMain.handle("copy-to-clipboard", async (arg1, arg2) => {
    try {
      const {
        clipboard: electron
      } = require("electron");
      electron.writeText(arg2);
      return {
        success: true
      };
    } catch (error) {
      console.error("复制到剪贴板失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("open-download-url", async (arg1, arg2) => {
    try {
      if (arg2) {
        await shell.openExternal(arg2);
        return {
          success: true
        };
      } else {
        return {
          success: false,
          error: "没有可用的下载链接"
        };
      }
    } catch (error) {
      console.error("打开下载链接失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("open-external-url", async (arg1, arg2) => {
    try {
      if (arg2) {
        await shell.openExternal(arg2);
        return {
          success: true
        };
      } else {
        return {
          success: false,
          error: "URL不能为空"
        };
      }
    } catch (error) {
      console.error("打开外部URL失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  function buildSubscribeToPlanBody(token, successUrl, cancelUrl, teamsTier, paymentPeriod, turnstileToken, startTrial = true) {
    const encodeVarint = val => {
      const res = [];
      let v = val;
      while (v >= 128) {
        res.push(v & 127 | 128);
        v >>= 7;
      }
      res.push(v);
      return Buffer.from(res);
    };
    const writeString = (fieldNum, str) => {
      if (!str) {
        return Buffer.alloc(0);
      }
      const tag = fieldNum << 3 | 2;
      const bytes = Buffer.from(str, "utf8");
      return Buffer.concat([Buffer.from([tag]), encodeVarint(bytes.length), bytes]);
    };
    const writeInt = (fieldNum, val) => {
      const tag = fieldNum << 3 | 0;
      return Buffer.concat([Buffer.from([tag]), encodeVarint(val)]);
    };
    const chunks = [];
    chunks.push(writeString(1, token));
    if (startTrial) {
      chunks.push(Buffer.from([24, 1]));
    }
    chunks.push(writeString(4, successUrl));
    chunks.push(writeString(5, cancelUrl));
    chunks.push(writeInt(8, teamsTier));
    chunks.push(writeInt(9, paymentPeriod));
    if (turnstileToken) {
      chunks.push(writeString(10, turnstileToken));
    }
    return Buffer.concat(chunks);
  }
  function parseSubscribeResponse(buffer) {
    try {
      const data = Buffer.from(buffer);
      let offset = 0;
      const readVarint = () => {
        let result = 0;
        let shift = 0;
        while (offset < data.length) {
          const b = data[offset++];
          result |= (b & 127) << shift;
          if ((b & 128) === 0) {
            break;
          }
          shift += 7;
        }
        return result;
      };
      while (offset < data.length) {
        const tag = readVarint();
        const fieldNum = tag >> 3;
        const wireType = tag & 7;
        if (fieldNum === 1 && wireType === 2) {
          const len = readVarint();
          return data.slice(offset, offset + len).toString("utf8");
        }
        if (wireType === 0) {
          readVarint();
        } else if (wireType === 1) {
          offset += 8;
        } else if (wireType === 2) {
          offset += readVarint();
        } else if (wireType === 5) {
          offset += 4;
        } else {
          break;
        }
      }
    } catch (e) {
      console.error("Parse response error:", e);
    }
    return null;
  }
  async function openInIncognito(arg1) {
    const {
      spawn: childProcess
    } = require("child_process");
    const os = require("os");
    const fsSync = require("fs");
    const platformResult = os.platform();
    let browserPath = null;
    let arr = [];
    try {
      const readfileResult = await fs.readFile(CONFIG_FILE, "utf-8");
      const parseResult = JSON.parse(readfileResult);
      if (parseResult.customBrowserPath && fsSync.existsSync(parseResult.customBrowserPath)) {
        browserPath = parseResult.customBrowserPath;
        console.log("[浏览器] 使用用户配置的浏览器路径:", browserPath);
        arr = platformResult === "darwin" ? ["--incognito", "--new-window", arg1] : ["--incognito", "--new-window", arg1];
      }
    } catch (err) {
      console.log("[浏览器] 未找到用户配置的浏览器路径，将自动检测");
    }
    if (!browserPath) {
      if (platformResult === "win32") {
        const arr2 = ["C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe", process.env.LOCALAPPDATA + "\\Google\\Chrome\\Application\\chrome.exe"];
        browserPath = arr2.find(arg12 => fsSync.existsSync(arg12));
        arr = ["--incognito", "--new-window", arg1];
      } else if (platformResult === "darwin") {
        const arr2 = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", os.homedir() + "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"];
        browserPath = arr2.find(arg12 => fsSync.existsSync(arg12));
        arr = ["--incognito", "--new-window", arg1];
      }
    }
    if (!browserPath && platformResult === "win32") {
      const arr2 = ["C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"];
      browserPath = arr2.find(arg12 => fsSync.existsSync(arg12));
      if (browserPath) {
        arr = ["-inprivate", "-new-window", arg1];
      }
    }
    if (browserPath) {
      console.log("[浏览器] 使用无痕模式打开: " + browserPath);
      childProcess(browserPath, arr, {
        detached: true,
        stdio: "ignore"
      }).unref();
      return true;
    } else {
      console.warn("[浏览器] 未找到 Chrome/Edge，降级使用默认浏览器");
      await shell.openExternal(arg1);
      return false;
    }
  }
  ipcMain.handle("open-in-incognito", async (arg1, arg2) => {
    return await openInIncognito(arg2);
  });
  ipcMain.handle("get-turnstile-token", async () => {
    const http = require("http");
    return new Promise(arg1 => {
      let v2 = false;
      let v3 = null;
      let v4 = null;
      const str = "\n<!DOCTYPE html>\n<html lang=\"zh-CN\">\n<head>\n  <meta charset=\"UTF-8\">\n  <meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\">\n  <title>安全验证</title>\n  <script src=\"https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit\" async defer></script>\n  <style>\n    * { margin: 0; padding: 0; box-sizing: border-box; }\n    html, body {\n      background: transparent !important;\n      overflow: hidden;\n      width: 100%;\n      height: 100%;\n    }\n    body {\n      font-family: -apple-system, BlinkMacSystemFont, \"Segoe UI\", Roboto, \"Helvetica Neue\", Arial, sans-serif;\n    }\n    .window {\n      background: #fff;\n      border-radius: 16px;\n      box-shadow: 0 20px 50px rgba(0, 0, 0, 0.25);\n      width: 100%;\n      height: 100%;\n      display: flex;\n      flex-direction: column;\n      overflow: hidden;\n    }\n    .titlebar {\n      display: flex;\n      align-items: center;\n      justify-content: space-between;\n      padding: 14px 16px;\n      background: linear-gradient(180deg, rgba(141, 163, 153, 0.12) 0%, rgba(141, 163, 153, 0.05) 100%);\n      border-bottom: 1px solid rgba(0, 0, 0, 0.06);\n      -webkit-app-region: drag;\n      user-select: none;\n    }\n    .titlebar-title {\n      display: flex;\n      align-items: center;\n      gap: 10px;\n      font-size: 14px;\n      font-weight: 600;\n      color: #1d1d1f;\n    }\n    .titlebar-title svg {\n      width: 18px;\n      height: 18px;\n      color: #8DA399;\n    }\n    .titlebar-close {\n      -webkit-app-region: no-drag;\n      width: 28px;\n      height: 28px;\n      border: none;\n      background: rgba(0, 0, 0, 0.05);\n      border-radius: 50%;\n      cursor: pointer;\n      display: flex;\n      align-items: center;\n      justify-content: center;\n      transition: all 0.2s ease;\n    }\n    .titlebar-close:hover {\n      background: rgba(0, 0, 0, 0.1);\n    }\n    .titlebar-close svg {\n      width: 14px;\n      height: 14px;\n      color: #666;\n    }\n    .content {\n      display: flex;\n      flex-direction: column;\n      align-items: center;\n      padding: 28px 24px 32px;\n    }\n    .icon {\n      width: 52px;\n      height: 52px;\n      background: linear-gradient(135deg, rgba(141, 163, 153, 0.18) 0%, rgba(141, 163, 153, 0.08) 100%);\n      border-radius: 50%;\n      display: flex;\n      align-items: center;\n      justify-content: center;\n      margin-bottom: 16px;\n      position: relative;\n    }\n    .icon.loading::after {\n      content: '';\n      position: absolute;\n      top: -3px; left: -3px; right: -3px; bottom: -3px;\n      border: 2px solid transparent;\n      border-top-color: #8DA399;\n      border-radius: 50%;\n      animation: spin 1s linear infinite;\n    }\n    @keyframes spin { to { transform: rotate(360deg); } }\n    .icon svg { width: 26px; height: 26px; color: #8DA399; }\n    .title { margin: 0 0 4px 0; font-size: 18px; font-weight: 600; color: #1d1d1f; }\n    .subtitle { margin: 0 0 22px 0; font-size: 13px; color: #86868b; }\n    #turnstile-widget { margin-bottom: 16px; min-height: 65px; }\n    .status {\n      font-size: 12px;\n      color: #86868b;\n      padding: 8px 14px;\n      background: rgba(0, 0, 0, 0.03);\n      border-radius: 6px;\n      transition: all 0.3s ease;\n    }\n    .status.success { color: #34c759; background: rgba(52, 199, 89, 0.1); font-weight: 600; }\n    .status.error { color: #ff3b30; background: rgba(255, 59, 48, 0.1); }\n  </style>\n</head>\n<body>\n  <div class=\"window\">\n    <div class=\"titlebar\">\n      <span class=\"titlebar-title\">\n        <svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\">\n          <path d=\"M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z\"/>\n        </svg>\n        安全验证\n      </span>\n      <button class=\"titlebar-close\" onclick=\"window.close()\" title=\"关闭\">\n        <svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\">\n          <line x1=\"18\" y1=\"6\" x2=\"6\" y2=\"18\"></line>\n          <line x1=\"6\" y1=\"6\" x2=\"18\" y2=\"18\"></line>\n        </svg>\n      </button>\n    </div>\n    <div class=\"content\">\n      <div class=\"icon loading\" id=\"icon\">\n        <svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\">\n          <path d=\"M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z\"/>\n        </svg>\n      </div>\n      <h3 class=\"title\">人机验证</h3>\n      <p class=\"subtitle\">请完成以下验证以继续操作</p>\n      <div id=\"turnstile-widget\"></div>\n      <div id=\"status\" class=\"status\">正在加载验证组件...</div>\n    </div>\n  </div>\n  <script>\n    // 等待 Turnstile 脚本加载完成\n    function initTurnstile() {\n      if (typeof turnstile === 'undefined') {\n        setTimeout(initTurnstile, 100);\n        return;\n      }\n      \n      const iconEl = document.getElementById('icon');\n      const statusEl = document.getElementById('status');\n      \n      iconEl.classList.remove('loading');\n      statusEl.textContent = '请点击完成验证';\n      \n      turnstile.render('#turnstile-widget', {\n        sitekey: '0x4AAAAAAA447Bur1xJStKg5',\n        theme: 'light',\n        size: 'normal',\n        callback: function(token) {\n          statusEl.textContent = '✓ 验证成功！';\n          statusEl.classList.add('success');\n          iconEl.innerHTML = '<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"#34c759\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><polyline points=\"20 6 9 17 4 12\"></polyline></svg>';\n          iconEl.style.background = 'linear-gradient(135deg, rgba(52, 199, 89, 0.18) 0%, rgba(52, 199, 89, 0.08) 100%)';\n          \n          // 发送 token 到父窗口\n          console.log('TURNSTILE_TOKEN:' + token);\n        },\n        'error-callback': function(code) {\n          statusEl.textContent = '验证失败: ' + code + '，请重试';\n          statusEl.classList.add('error');\n          console.log('TURNSTILE_ERROR:' + code);\n        },\n        'expired-callback': function() {\n          statusEl.textContent = '验证已过期，请重新验证';\n          statusEl.classList.remove('success');\n        }\n      });\n    }\n    \n    // 页面加载完成后初始化\n    if (document.readyState === 'loading') {\n      document.addEventListener('DOMContentLoaded', initTurnstile);\n    } else {\n      initTurnstile();\n    }\n  </script>\n</body>\n</html>";
      v3 = http.createServer((arg12, arg2) => {
        arg2.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Access-Control-Allow-Origin": "*"
        });
        arg2.end(str);
      });
      v3.listen(0, "localhost", () => {
        const port = v3.address().port;
        console.log("[Turnstile] 本地验证服务器启动在 http://localhost:" + port);
        v4 = new BrowserWindow({
          width: 380,
          height: 420,
          show: true,
          center: true,
          resizable: false,
          frame: false,
          transparent: true,
          title: "安全验证",
          alwaysOnTop: true,
          hasShadow: false,
          backgroundColor: "#00000000",
          webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            webSecurity: true
          }
        });
        v4.setMenuBarVisibility(false);
        v4.webContents.on("console-message", (arg12, arg2, arg3) => {
          if (arg3.startsWith("TURNSTILE_TOKEN:")) {
            const v1 = arg3.split("TURNSTILE_TOKEN:")[1];
            if (!v2 && v1) {
              v2 = true;
              console.log("[Turnstile] 验证成功，已获取 Token");
              setTimeout(() => {
                if (v4 && !v4.isDestroyed()) {
                  v4.close();
                }
                if (v3) {
                  v3.close();
                }
                arg1({
                  success: true,
                  token: v1,
                  cookies: ""
                });
              }, 800);
            }
          } else if (arg3.startsWith("TURNSTILE_ERROR:")) {
            console.error("[Turnstile] 验证错误:", arg3);
          }
        });
        v4.on("closed", () => {
          if (!v2) {
            v2 = true;
            console.log("[Turnstile] 用户关闭了验证窗口");
            if (v3) {
              v3.close();
            }
            arg1({
              success: false,
              error: "用户关闭"
            });
          }
        });
        v4.loadURL("http://localhost:" + port);
      });
      v3.on("error", arg12 => {
        console.error("[Turnstile] 服务器启动失败:", arg12);
        if (!v2) {
          v2 = true;
          arg1({
            success: false,
            error: "验证服务启动失败"
          });
        }
      });
    });
  });
  ipcMain.handle("get-payment-link", async (arg1, {
    email: arg2,
    password: arg3,
    turnstileToken: arg4,
    cookies: cookies
  }) => {
    const logCallback = arg12 => {
      console.log("[绑卡链接] " + arg12);
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("auto-bindcard-log", arg12);
      }
    };
    try {
      console.log("[绑卡链接] 开始获取账号 " + arg2 + " 的支付链接 (纯API模式)...");
      console.log("[绑卡链接] 正在登录...");
      const AccountLogin = require(path.join(__dirname, "js", "accountLogin"));
      const loginBot = new AccountLogin();
      let v1 = null;
      let v2 = true;
      const nowResult = Date.now();
      try {
        const readfileResult = await fs.readFile(ACCOUNTS_FILE, "utf-8");
        const parseResult = JSON.parse(readfileResult);
        const findResult = parseResult.find(arg12 => arg12.email === arg2);
        if (findResult && findResult.idToken && findResult.idTokenExpiresAt) {
          if (nowResult < findResult.idTokenExpiresAt - 300000) {
            v1 = findResult.idToken;
            if (v1 && v1.startsWith("devin-session-token$")) {
              if (findResult.auth1Token && findResult.auth1Token.startsWith("auth1_")) {
                v1 = findResult.auth1Token;
                v2 = false;
                logCallback("使用已保存的 auth1 凭证");
              } else {
                v2 = true;
                logCallback("本地存的是 session token，绑卡需完整 auth1_ 凭证，强制重新登录...");
              }
            } else {
              v2 = false;
              logCallback("使用本地有效 Token (有效期剩余 " + Math.round((findResult.idTokenExpiresAt - nowResult) / 60000) + " 分钟)");
            }
          }
        }
      } catch (readError) {
        console.warn("[绑卡链接] 读取账号文件失败，将尝试重新登录", readError.message);
      }
      if (v2) {
        console.log("[绑卡链接] 本地无有效 Token，正在登录...");
        logCallback("Token已过期或不存在，正在重新登录...");
        const loginResult = await loginBot.loginAndGetTokens({
          email: arg2,
          password: arg3
        }, logCallback);
        if (!loginResult.success || !loginResult.account) {
          logCallback("登录失败: " + loginResult.error);
          return {
            success: false,
            error: loginResult.error
          };
        }
        v1 = loginResult.account.idToken;
        logCallback("登录成功，Token已获取");
      } else {
        console.log("[绑卡链接] 使用本地 Token，跳过登录");
      }
      let v3 = false;
      let sessionToken = v1;
      let v4 = null;
      let v5 = v1;
      let v6 = null;
      const v7 = v1 ? v1.substring(0, 30) : "NULL";
      console.log("[绑卡链接] Token类型诊断: 前缀=\"" + v7 + "...\", 长度=" + (v1 ? v1.length : 0));
      logCallback("Token前缀: " + v7 + "...");
      if (v1 && v1.startsWith("auth1_")) {
        v3 = true;
        logCallback("检测到 Devin 账号 (auth1_ token)，正在交换 session token...");
        try {
          const WindsurfPostAuth = require(path.join(__dirname, "js", "windsurfPostAuth"));
          const exchangefullpostauthResult = await WindsurfPostAuth.exchangeFullPostAuth(v1, {
            timeout: 30000
          });
          if (exchangefullpostauthResult && exchangefullpostauthResult.session_token && exchangefullpostauthResult.session_token.startsWith("devin-session-token$")) {
            sessionToken = exchangefullpostauthResult.session_token;
            v5 = exchangefullpostauthResult.auth1_token || v1;
            v4 = exchangefullpostauthResult.account_id || null;
            v6 = exchangefullpostauthResult.primary_org_id || null;
            console.log("[绑卡链接] WindsurfPostAuth 成功: session=" + sessionToken.length + "c, account_id=" + (v4 || "N/A") + ", primary_org_id=" + (v6 || "N/A"));
            logCallback("✅ Session token 交换成功 (" + sessionToken.length + " chars, 前缀: " + sessionToken.substring(0, 25) + "...)");
          } else {
            logCallback("⚠️ Session token 交换失败：所有通道均失败，将尝试使用原始 token");
            sessionToken = v1;
          }
        } catch (err) {
          logCallback("⚠️ Session token 交换异常: " + err.message);
          console.error("[绑卡链接] WindsurfPostAuth 交换异常:", err.message);
          sessionToken = v1;
        }
      } else if (v1 && v1.startsWith("devin-session-token$")) {
        v3 = true;
        logCallback("检测到已交换的 Devin session token，直接使用");
        console.log("[绑卡链接] Token 已是 devin-session-token$ 格式，跳过交换");
      }
      logCallback("正在请求 Stripe 支付链接... (isDevin=" + v3 + ", tokenLen=" + (sessionToken ? sessionToken.length : 0) + ")");
      const axios = require("axios");
      const str = "https://windsurf.com/billing/payment-success?plan_tier=pro";
      const str2 = "https://windsurf.com/plan?plan_cancelled=true&plan_tier=pro";
      const num = 2;
      const num2 = 1;
      console.log("[绑卡链接] 准备构建请求体: TurnstileToken=" + (arg4 ? arg4.substring(0, 10) + "..." : "NULL") + ", isDevin=" + v3);
      console.log("[绑卡链接] sessionToken 前缀: " + (sessionToken ? sessionToken.substring(0, 30) : "NULL") + "...");
      const buildsubscribetoplanbodyResult = buildSubscribeToPlanBody(sessionToken, str, str2, num, num2, arg4);
      console.log("[绑卡链接] 请求体构建完成, 大小: " + buildsubscribetoplanbodyResult.length + " bytes");
      if (arg4 && !buildsubscribetoplanbodyResult.toString("hex").includes("52")) {
        console.error("[绑卡链接] 严重警告: 请求体中未检测到 Field 10 (Tag 0x52)，构建可能出错");
      }
      const obj = {
        accept: "*/*",
        "accept-language": "zh-CN,zh;q=0.9",
        "cache-control": "no-cache",
        "connect-protocol-version": "1",
        "content-type": "application/proto",
        pragma: "no-cache",
        priority: "u=1, i",
        "sec-ch-ua": "\"Chromium\";v=\"142\", \"Google Chrome\";v=\"142\", \"Not_A Brand\";v=\"99\"",
        "sec-ch-ua-mobile": "?0",
        "sec-ch-ua-platform": process.platform === "darwin" ? "\"macOS\"" : "\"Windows\"",
        "sec-fetch-dest": "empty",
        "sec-fetch-mode": "cors",
        "sec-fetch-site": "same-site",
        authorization: "Bearer " + sessionToken,
        "x-auth-token": sessionToken,
        "x-debug-email": "",
        "x-debug-team-name": "",
        "user-agent": process.platform === "darwin" ? "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36" : "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        referer: "https://windsurf.com/"
      };
      if (v3) {
        obj["x-devin-session-token"] = sessionToken;
        if (v4) {
          obj["x-devin-account-id"] = v4;
        }
        if (v5) {
          obj["x-devin-auth1-token"] = v5;
        }
        if (v6) {
          obj["x-devin-primary-org-id"] = v6;
        }
        console.log("[绑卡链接] 已添加完整 Devin 认证 headers: session=" + !!sessionToken + ", account=" + !!v4 + ", auth1=" + !!v5 + ", org=" + !!v6);
      }
      if (cookies) {
        obj.cookie = cookies;
        console.log("[绑卡链接] 已附加 Cookie 到请求 (" + cookies.length + " chars)");
      } else {
        console.log("[绑卡链接] 未附带 Cookie（参考仓库不依赖 Cookie）");
      }
      let v8;
      try {
        v8 = await axios.post("https://web-backend.windsurf.com/exa.seat_management_pb.SeatManagementService/SubscribeToPlan", buildsubscribetoplanbodyResult, {
          headers: obj,
          responseType: "arraybuffer",
          timeout: 30000,
          proxy: false
        });
      } catch (firstTryError) {
        const v12 = firstTryError.response?.status;
        let str3 = "";
        try {
          str3 = Buffer.from(firstTryError.response?.data || "").toString("utf8");
        } catch (err) {}
        if (v12 === 400 && str3.includes("not eligible for a pro trial")) {
          logCallback("⚠️ 账号不支持试用期，正在以普通订阅模式重试...");
          console.log("[绑卡链接] failed_precondition (trial)，降级 startTrial=false 重试");
          const buildsubscribetoplanbodyResult2 = buildSubscribeToPlanBody(sessionToken, str, str2, num, num2, arg4, false);
          v8 = await axios.post("https://web-backend.windsurf.com/exa.seat_management_pb.SeatManagementService/SubscribeToPlan", buildsubscribetoplanbodyResult2, {
            headers: obj,
            responseType: "arraybuffer",
            timeout: 30000,
            proxy: false
          });
        } else {
          throw firstTryError;
        }
      }
      console.log("[绑卡链接] API 响应状态: " + v8.status);
      if (v8.status === 200) {
        const parsesubscriberesponseResult = parseSubscribeResponse(v8.data);
        if (parsesubscriberesponseResult && parsesubscriberesponseResult.startsWith("http")) {
          logCallback("获取成功！");
          console.log("[绑卡链接] Stripe URL: " + parsesubscriberesponseResult);
          return {
            success: true,
            paymentLink: parsesubscriberesponseResult,
            message: "支付链接已获取"
          };
        } else {
          logCallback("解析支付链接失败");
          console.error("[绑卡链接] 无法从响应中解析 URL", Buffer.from(v8.data).toString("hex").substring(0, 200));
          return {
            success: false,
            error: "解析支付链接失败"
          };
        }
      } else {
        logCallback("API 请求失败: " + v8.status);
        return {
          success: false,
          error: "API 请求失败: " + v8.status
        };
      }
    } catch (error) {
      console.error("[绑卡链接] 异常:", error.message);
      let errorMsg = error.message;
      if (error.response) {
        const status = error.response.status;
        let str = "";
        try {
          str = Buffer.from(error.response.data).toString("utf8");
        } catch (err) {
          str = error.response.data?.toString() || "";
        }
        console.error("[绑卡链接] HTTP " + status + " 响应体: " + str);
        console.error("[绑卡链接] 响应 headers:", JSON.stringify(error.response.headers, null, 2));
        if (status === 500 && str.includes("Subscription already active")) {
          errorMsg = "该账号已有活跃订阅（Pro），无需再绑卡";
          logCallback("⚠️ 账号已有活跃订阅，跳过绑卡");
        } else if (status === 401) {
          errorMsg = "认证失败(401) - " + str.substring(0, 200);
          logCallback("🔴 401 详情: " + str.substring(0, 300));
          try {
            const axios = require("axios");
            const v1 = error.config?.headers?.["x-auth-token"] || "";
            if (v1) {
              logCallback("🔍 正在诊断 Token 有效性 (GetPlanStatus)...");
              const postResult = await axios.post("https://web-backend.windsurf.com/exa.seat_management_pb.SeatManagementService/GetPlanStatus", {
                auth_token: v1
              }, {
                headers: {
                  "Content-Type": "application/json",
                  "X-Auth-Token": v1,
                  "x-devin-session-token": v1,
                  "User-Agent": "Mozilla/5.0",
                  "connect-protocol-version": "1"
                },
                timeout: 10000,
                proxy: false
              });
              logCallback("✅ Token 本身有效 (GetPlanStatus " + postResult.status + ")，SubscribeToPlan 可能需要额外权限或 Turnstile");
              errorMsg = "认证失败(401) - Token有效但SubscribeToPlan被拒。可能需要有效的Turnstile验证token";
            }
          } catch (err) {
            const v1 = err.response?.status || "N/A";
            logCallback("❌ Token 诊断也失败 (GetPlanStatus " + v1 + ")，Token 确实无效");
          }
        } else if (str.includes("CAPTCHA") || str.includes("turnstile")) {
          errorMsg = "需进行人机验证 (Turnstile)，请重试";
        } else {
          errorMsg = "服务器返回错误 (" + status + "): " + str.substring(0, 200);
        }
      }
      logCallback("发生错误: " + errorMsg);
      return {
        success: false,
        error: errorMsg
      };
    }
  });
  ipcMain.handle("auto-fill-payment", async (event, {
    paymentLink,
    card,
    billing
  }) => {
    let browser = null;
    try {
      console.log("[自动填写] 开始自动填写支付表单...");
      const os = require("os");
      const fsSync = require("fs");
      let puppeteer;
      try {
        const resourcesPath = process.resourcesPath || path.join(__dirname, "..");
        const unpackedPath = path.join(resourcesPath, "app.asar.unpacked", "node_modules", "rebrowser-puppeteer-core");
        if (fsSync.existsSync(unpackedPath)) {
          puppeteer = require(unpackedPath);
        } else {
          puppeteer = require("rebrowser-puppeteer-core");
        }
      } catch (e) {
        try {
          puppeteer = require("puppeteer-core");
        } catch (e2) {
          return {
            success: false,
            error: "未安装 puppeteer，请检查依赖是否完整"
          };
        }
      }
      const platform = os.platform();
      let chromePath = null;
      try {
        const configData = await fs.readFile(CONFIG_FILE, "utf-8");
        const config = JSON.parse(configData);
        if (config.customBrowserPath && fsSync.existsSync(config.customBrowserPath)) {
          chromePath = config.customBrowserPath;
          console.log("[自动填写] 使用用户配置的浏览器路径:", chromePath);
        }
      } catch (e) {
        console.log("[自动填写] 未找到用户配置的浏览器路径，将自动检测");
      }
      if (!chromePath) {
        if (platform === "darwin") {
          const possiblePaths = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium", `${os.homedir()}/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`];
          chromePath = possiblePaths.find(p => fsSync.existsSync(p));
        } else if (platform === "win32") {
          const possiblePaths = ["C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe", `${process.env.LOCALAPPDATA}\\Google\\Chrome\\Application\\chrome.exe`];
          chromePath = possiblePaths.find(p => fsSync.existsSync(p));
        } else {
          const possiblePaths = ["/usr/bin/google-chrome", "/usr/bin/chromium-browser", "/usr/bin/chromium"];
          chromePath = possiblePaths.find(p => fsSync.existsSync(p));
        }
      }
      if (!chromePath) {
        return {
          success: false,
          error: "未找到 Chrome 浏览器，请在账号管理 → 右键菜单 → 路径设置 中手动配置浏览器路径"
        };
      }
      console.log("[自动填写] Chrome 路径:", chromePath);
      browser = await puppeteer.launch({
        executablePath: chromePath,
        headless: false,
        defaultViewport: null,
        args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-blink-features=AutomationControlled", "--disable-infobars", "--start-maximized"]
      });
      const page = await browser.newPage();
      const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
      const userAgent = platform === "darwin" ? "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36" : "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
      await page.setUserAgent(userAgent);
      const sendLog = msg => {
        console.log(msg);
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send("auto-fill-log", msg);
        }
      };
      sendLog("[自动填写] 打开支付页面...");
      await page.goto(paymentLink, {
        waitUntil: "domcontentloaded",
        timeout: 60000
      });
      sendLog("[自动填写] 等待页面完全加载...");
      await delay(5000);
      sendLog("[自动填写] 等待支付表单加载...");
      try {
        await page.waitForSelector("button[data-testid=\"card-accordion-item-button\"]", {
          timeout: 30000,
          visible: true
        });
        sendLog("[自动填写] 支付表单已加载");
      } catch (e) {
        sendLog("[自动填写] 等待超时，继续尝试...");
      }
      await delay(3000);
      sendLog("[自动填写] 点击银行卡选项...");
      try {
        const clicked = await page.evaluate(() => {
          const selectors = ["button[data-testid=\"card-accordion-item-button\"]", "button[aria-label*=\"银行卡\"]", "button[aria-label*=\"Card\"]", "[class*=\"Accordion\"] button", "input[type=\"radio\"][value*=\"card\"]", "label:has(input[type=\"radio\"])"];
          for (const sel of selectors) {
            try {
              const el = document.querySelector(sel);
              if (el) {
                el.click();
                return sel;
              }
            } catch (e) {}
          }
          const allElements = document.querySelectorAll("button, div[role=\"button\"], label, [class*=\"Accordion\"]");
          for (const el of allElements) {
            if (el.textContent && el.textContent.includes("银行卡")) {
              el.click();
              return "text:银行卡";
            }
          }
          return null;
        });
        if (clicked) {
          sendLog(`[自动填写] 已点击: ${clicked}`);
        } else {
          sendLog("[自动填写] 未找到银行卡选项，尝试直接填写");
        }
        await delay(3000);
      } catch (e) {
        sendLog("[自动填写] 点击失败: " + e.message);
      }
      await delay(3000);
      sendLog("[自动填写] 填写卡片信息...");
      const frames = page.frames();
      sendLog(`[自动填写] 找到 ${frames.length} 个 frame`);
      let cardFilled = false;
      let expFilled = false;
      let cvvFilled = false;
      for (const frame of frames) {
        try {
          if (!cardFilled) {
            for (const sel of ["input[name=\"cardnumber\"]", "input[autocomplete=\"cc-number\"]", "input[data-elements-stable-field-name=\"cardNumber\"]"]) {
              const el = await frame.$(sel);
              if (el) {
                await el.click();
                await delay(100);
                await el.type(card.cardNumber, {
                  delay: 20
                });
                sendLog("[自动填写] ✓ 卡号已填写");
                cardFilled = true;
                break;
              }
            }
          }
          if (!expFilled) {
            for (const sel of ["input[name=\"exp-date\"]", "input[autocomplete=\"cc-exp\"]", "input[data-elements-stable-field-name=\"cardExpiry\"]"]) {
              const el = await frame.$(sel);
              if (el) {
                await el.click();
                await delay(100);
                const yearPart = String(card.year).slice(-2);
                const expValue = `${card.month}${yearPart}`;
                await el.type(expValue, {
                  delay: 20
                });
                sendLog(`[自动填写] ✓ 有效期已填写: ${card.month}/${yearPart}`);
                expFilled = true;
                break;
              }
            }
          }
          if (!cvvFilled) {
            const cvv3 = String(card.cvv).padStart(3, "0");
            for (const sel of ["input[name=\"cvc\"]", "input[autocomplete=\"cc-csc\"]", "input[data-elements-stable-field-name=\"cardCvc\"]"]) {
              const el = await frame.$(sel);
              if (el) {
                await el.click();
                await delay(100);
                await el.type(cvv3, {
                  delay: 20
                });
                sendLog(`[自动填写] ✓ CVV已填写: ${cvv3}`);
                cvvFilled = true;
                break;
              }
            }
          }
        } catch (e) {}
      }
      sendLog(`[自动填写] 卡片: 卡号=${cardFilled}, 有效期=${expFilled}, CVV=${cvvFilled}`);
      sendLog("[自动填写] 填写账单信息...");
      try {
        await page.type("input[name=\"billingName\"], input[placeholder*=\"Name\"]", billing.name, {
          delay: 30
        });
        sendLog("[自动填写] ✓ 姓名已填写");
      } catch (e) {}
      try {
        await page.select("select[name=\"billingCountry\"]", billing.country);
      } catch (e) {}
      await delay(1000);
      try {
        const province = billing.province || billing.state;
        if (province) {
          sendLog(`[自动填写] 选择省份: ${province}`);
          await page.select("select[id=\"billingAdministrativeArea\"], select[name=\"billingAdministrativeArea\"]", province);
          sendLog("[自动填写] ✓ 省份已选择");
        }
      } catch (e) {
        sendLog("[自动填写] 省份选择失败: " + e.message);
      }
      try {
        if (billing.city) {
          await page.type("input[name=\"billingLocality\"], input[id=\"billingLocality\"]", billing.city, {
            delay: 30
          });
          sendLog("[自动填写] ✓ 城市已填写");
        }
      } catch (e) {}
      try {
        if (billing.district) {
          await page.type("input[id=\"billingDependentLocality\"], input[name=\"billingDependentLocality\"]", billing.district, {
            delay: 30
          });
          sendLog("[自动填写] ✓ 地区已填写");
        }
      } catch (e) {}
      try {
        if (billing.address) {
          await page.type("input[name=\"billingAddressLine1\"], input[id=\"billingAddressLine1\"]", billing.address, {
            delay: 30
          });
          sendLog("[自动填写] ✓ 地址已填写");
        }
      } catch (e) {}
      try {
        if (billing.address2) {
          await page.type("input[id=\"billingAddressLine2\"], input[name=\"billingAddressLine2\"]", billing.address2, {
            delay: 30
          });
        }
      } catch (e) {}
      try {
        if (billing.postalCode) {
          await page.type("input[name=\"billingPostalCode\"], input[id=\"billingPostalCode\"]", billing.postalCode, {
            delay: 30
          });
          sendLog("[自动填写] ✓ 邮编已填写");
        }
      } catch (e) {}
      console.log("[自动填写] 填写完成，请手动确认并提交");
      return {
        success: true
      };
    } catch (error) {
      console.error("[自动填写] 失败:", error.message);
      if (browser) {
        try {
          await browser.close();
        } catch (e) {}
      }
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("batch-register", async (arg1, arg2) => {
    const RegistrationBot = require(path.join(__dirname, "src", "registrationBot"));
    console.log("使用 JavaScript 版本注册机器人");
    const v3 = async arg12 => {
      return await accountsFileLock.acquire(async () => {
        try {
          if (!arg12 || !arg12.email || !arg12.password) {
            return {
              success: false,
              error: "账号数据不完整，缺少邮箱或密码"
            };
          }
          const normalizeResult = path.normalize(ACCOUNTS_FILE);
          const dirnameResult = path.dirname(normalizeResult);
          await fs.mkdir(dirnameResult, {
            recursive: true
          });
          let arr = [];
          try {
            const readfileResult = await fs.readFile(normalizeResult, "utf-8");
            arr = JSON.parse(readfileResult);
            if (!Array.isArray(arr)) {
              arr = [];
            }
          } catch (error) {
            if (error.code !== "ENOENT") {
              console.error("读取账号文件失败:", error.message);
            }
            arr = [];
          }
          const trimResult = arg12.email.toLowerCase().trim();
          const findResult = arr.find(arg13 => arg13.email && arg13.email.toLowerCase().trim() === trimResult);
          if (findResult) {
            return {
              success: false,
              error: "账号 " + arg12.email + " 已存在"
            };
          }
          arg12.id = require("uuid").v4();
          arg12.createdAt = new Date().toISOString();
          arr.push(arg12);
          if (arr.length > 0) {
            try {
              await fs.writeFile(normalizeResult + ".backup", JSON.stringify(arr, null, 2), {
                encoding: "utf-8"
              });
            } catch (backupError) {
              console.warn("创建备份失败:", backupError.message);
            }
          }
          await fs.writeFile(normalizeResult, JSON.stringify(arr, null, 2), {
            encoding: "utf-8"
          });
          console.log("账号已添加: " + arg12.email + " (总数: " + arr.length + ")");
          try {
            const {
              sharedDataManager: sharedDataManager
            } = require("./js/sharedDataManager");
            await sharedDataManager.syncAccounts(arr);
          } catch (syncError) {
            console.warn("[共享数据] 初始同步失败:", syncError.message);
          }
          setImmediate(async () => {
            try {
              console.log("[批量注册] 开始自动获取 Token: " + arg12.email);
              const AccountLogin = require(path.join(__dirname, "js", "accountLogin"));
              const loginBot = new AccountLogin();
              const loginResult = await loginBot.loginAndGetTokens({
                email: arg12.email,
                password: arg12.password
              });
              if (!loginResult.success || !loginResult.account) {
                const v1 = loginResult.error || "未知错误";
                console.warn("[批量注册] " + arg12.email + " 登录失败: " + v1);
                return;
              }
              let account = loginResult.account;
              console.log("[批量注册] " + arg12.email + " 登录成功，开始验证额度...");
              const arr2 = [];
              let mainqueryplanstatusstructuredResult = await _mainQueryPlanStatusStructured(account.idToken, arg12.email, _mainBuildDevinExtra(account));
              if (!mainqueryplanstatusstructuredResult.success) {
                arr2.push("[尝试1=新登录Token] " + mainqueryplanstatusstructuredResult.error);
                console.warn("[批量注册] " + arg12.email + " 尝试1 失败: " + mainqueryplanstatusstructuredResult.error);
                try {
                  const accountlogin = new AccountLogin();
                  const loginandgettokensResult = await accountlogin.loginAndGetTokens({
                    email: arg12.email,
                    password: arg12.password
                  });
                  if (loginandgettokensResult.success && loginandgettokensResult.account) {
                    account = loginandgettokensResult.account;
                    mainqueryplanstatusstructuredResult = await _mainQueryPlanStatusStructured(account.idToken, arg12.email, _mainBuildDevinExtra(account));
                    if (!mainqueryplanstatusstructuredResult.success) {
                      arr2.push("[尝试2=密码重登] " + mainqueryplanstatusstructuredResult.error);
                      console.warn("[批量注册] " + arg12.email + " 尝试2 失败: " + mainqueryplanstatusstructuredResult.error);
                    }
                  } else {
                    const v1 = loginandgettokensResult.error || "未知错误";
                    arr2.push("[尝试2=密码重登] 登录失败: " + v1);
                    console.warn("[批量注册] " + arg12.email + " 尝试2 登录失败: " + v1);
                  }
                } catch (err) {
                  arr2.push("[尝试2=密码重登] 异常: " + err.message);
                  console.warn("[批量注册] " + arg12.email + " 尝试2 异常:", err.message);
                }
              }
              await accountsFileLock.acquire(async () => {
                const readfileResult = await fs.readFile(normalizeResult, "utf-8");
                const parseResult = JSON.parse(readfileResult);
                const findindexResult = parseResult.findIndex(arg13 => arg13.id === arg12.id || arg13.email === arg12.email);
                if (findindexResult === -1) {
                  return;
                }
                if (mainqueryplanstatusstructuredResult.success) {
                  const v1 = mainqueryplanstatusstructuredResult.planStatus || {};
                  const v2 = v1.planInfo?.planName || "Free";
                  const v32 = v1.dailyQuotaRemainingPercent ?? null;
                  const v4 = v1.weeklyQuotaRemainingPercent ?? null;
                  const v5 = v1.dailyQuotaResetAtUnix || null;
                  const v6 = v1.weeklyQuotaResetAtUnix || null;
                  const v7 = v1.planInfo?.billingStrategy || null;
                  const v8 = v1.availablePromptCredits || 0;
                  const v9 = v1.availableFlowCredits || 0;
                  const v10 = v1.planInfo?.monthlyPromptCredits || 0;
                  const v11 = v1.planInfo?.monthlyFlowCredits || 0;
                  const roundResult = Math.round(v8 / 100);
                  const roundResult2 = Math.round(v9 / 100);
                  const v12 = roundResult + roundResult2;
                  const v13 = v1.planEnd || v1.expiresAt || null;
                  parseResult[findindexResult] = {
                    ...parseResult[findindexResult],
                    idToken: account.idToken,
                    idTokenExpiresAt: account.idTokenExpiresAt,
                    refreshToken: account.refreshToken,
                    apiKey: account.apiKey,
                    name: account.name,
                    apiServerUrl: account.apiServerUrl,
                    type: v2,
                    dailyQuotaRemainingPercent: v32,
                    weeklyQuotaRemainingPercent: v4,
                    dailyQuotaResetAtUnix: v5,
                    weeklyQuotaResetAtUnix: v6,
                    billingStrategy: v7,
                    availablePromptCredits: v8,
                    availableFlowCredits: v9,
                    monthlyPromptCredits: v10,
                    monthlyFlowCredits: v11,
                    credits: v12,
                    totalCredits: v12,
                    usedCredits: 0,
                    usage: 0,
                    planInfo: v1.planInfo || null,
                    planStart: v1.planStart || null,
                    ...(v13 ? {
                      expiresAt: v13
                    } : {}),
                    queryUpdatedAt: new Date().toISOString(),
                    tokenUpdatedAt: new Date().toISOString()
                  };
                  await fs.writeFile(normalizeResult, JSON.stringify(parseResult, null, 2), "utf-8");
                  console.log("[批量注册] " + arg12.email + " ✓ Token + 额度获取成功，类型: " + v2 + ", 积分: " + v12 + ", 日剩余: " + v32 + "%, 周剩余: " + v4 + "%");
                } else {
                  parseResult[findindexResult] = {
                    ...parseResult[findindexResult],
                    idToken: account.idToken,
                    idTokenExpiresAt: account.idTokenExpiresAt,
                    refreshToken: account.refreshToken,
                    apiKey: account.apiKey || parseResult[findindexResult].apiKey || "",
                    name: account.name || parseResult[findindexResult].name,
                    apiServerUrl: account.apiServerUrl || parseResult[findindexResult].apiServerUrl,
                    tokenUpdatedAt: new Date().toISOString()
                  };
                  await fs.writeFile(normalizeResult, JSON.stringify(parseResult, null, 2), "utf-8");
                  const quotaErrorDetail = "配额查询失败（已重试 " + arr2.length + " 次）: " + arr2.join(" | ");
                  console.warn("[批量注册] " + arg12.email + " ⚠️ Token 已保存但额度未验证 - " + quotaErrorDetail);
                }
                try {
                  const {
                    sharedDataManager: sharedDataManager
                  } = require("./js/sharedDataManager");
                  await sharedDataManager.syncAccounts(parseResult);
                } catch (syncError) {
                  console.warn("[批量注册] 同步到插件失败:", syncError.message);
                }
              });
            } catch (tokenError) {
              console.error("[批量注册] " + arg12.email + " Token 获取异常:", tokenError.message);
            }
          });
          return {
            success: true,
            account: arg12
          };
        } catch (error) {
          console.error("添加账号失败:", error);
          return {
            success: false,
            error: "添加失败: " + error.message
          };
        }
      });
    };
    const registrationbot = new RegistrationBot(arg2, v3);
    currentRegistrationBot = registrationbot;
    try {
      return await registrationbot.batchRegister(arg2.count, arg2.threads || 4, arg12 => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send("registration-progress", arg12);
        }
      }, log => {
        console.log(log);
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send("registration-log", {
            message: log,
            type: "info"
          });
        }
      });
    } finally {
      currentRegistrationBot = null;
    }
  });
  ipcMain.handle("cancel-batch-register", async () => {
    try {
      const logCallback = log => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send("registration-log", log);
        }
      };
      const registrationbotcancel = require("./src/registrationBotCancel");
      await registrationbotcancel.cancelBatchRegistration(currentRegistrationBot, logCallback);
      currentRegistrationBot = null;
      return {
        success: true,
        message: "批量注册已取消"
      };
    } catch (error) {
      console.error("取消批量注册失败:", error);
      return {
        success: false,
        message: error.message
      };
    }
  });
  ipcMain.handle("get-current-login", async () => {
    try {
      const {
        AccountSwitcher: requireResult
      } = require(path.join(__dirname, "js", "accountSwitcher"));
      const accountPromise = requireResult.getCurrentAccount();
      const timeoutPromise = new Promise(arg1 => setTimeout(() => {
        console.warn("[main.js] get-current-login 账号检测超时，返回null (可能是首次运行)");
        arg1(null);
      }, 8000));
      const raceResult = await Promise.race([accountPromise, timeoutPromise]);
      if (raceResult) {
        let v1 = false;
        if (raceResult.email) {
          try {
            await fs.access(ACCOUNTS_FILE);
            const readfileResult = await fs.readFile(ACCOUNTS_FILE, "utf-8");
            const parseResult = JSON.parse(readfileResult);
            if (Array.isArray(parseResult)) {
              const tolowercaseResult = raceResult.email.toLowerCase();
              const someResult = parseResult.some(arg1 => arg1 && typeof arg1.email === "string" && arg1.email.toLowerCase() === tolowercaseResult);
              v1 = !someResult;
            } else {
              v1 = true;
            }
          } catch {
            v1 = true;
          }
        }
        return {
          success: true,
          email: raceResult.email,
          name: raceResult.name,
          apiKey: raceResult.apiKey,
          planName: raceResult.planName,
          isUnmanaged: v1,
          isLoggedInButNotSynced: !!raceResult.isLoggedInButNotSynced
        };
      }
      return {
        success: false
      };
    } catch (error) {
      console.error("获取当前登录信息失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("test-imap", async (arg1, arg2) => {
    try {
      const EmailReceiver = require(path.join(__dirname, "src", "emailReceiver"));
      const emailreceiver = new EmailReceiver(arg2);
      return await emailreceiver.testConnection();
    } catch (error) {
      return {
        success: false,
        message: error.message
      };
    }
  });
  ipcMain.handle("switch-account", async (arg1, arg2) => {
    if (!isOperationAllowed("switch-account")) {
      return {
        success: false,
        error: "当前状态下无法执行此操作"
      };
    }
    try {
      const {
        AccountSwitcher: requireResult
      } = require(path.join(__dirname, "js", "accountSwitcher"));
      const switchaccountResult = await requireResult.switchAccount(arg2, log => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send("switch-log", log);
        }
      });
      if (switchaccountResult && switchaccountResult.success && arg2 && arg2.email) {
        try {
          const {
            PluginManager: PluginManager
          } = require(path.join(__dirname, "js", "pluginManager"));
          await PluginManager.setCurrentAccountEmail(arg2.email);
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send("switch-log", "[切号] 已同步当前账号到插件: " + arg2.email);
          }
        } catch (syncError) {
          console.warn("[switch-account] 同步当前账号到插件失败:", syncError && syncError.message);
        }
      }
      return switchaccountResult;
    } catch (error) {
      console.error("切换账号失败:", error);
      if (error.code === "WINDSURF_PATH_NOT_FOUND" || error.message && error.message.includes("WINDSURF_PATH_NOT_FOUND")) {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send("windsurf-path-not-found", {
            message: error.userMessage || "未找到 Windsurf 安装路径，请手动选择",
            searchedPaths: error.searchedPaths || 0
          });
        }
        return {
          success: false,
          error: error.userMessage || "未找到 Windsurf 安装路径，请点击\"Windsurf 路径\"按钮手动配置",
          needsPathSelection: true
        };
      }
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("check-patch-status", async () => {
    try {
      const WindsurfPatchService = require(path.join(__dirname, "js", "windsurfPatchService"));
      const ispatchappliedResult = await WindsurfPatchService.isPatchApplied();
      const getextensionpathResult = WindsurfPatchService.getExtensionPath();
      return {
        success: true,
        isApplied: ispatchappliedResult,
        extensionPath: getextensionpathResult
      };
    } catch (error) {
      console.error("检查补丁状态失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("apply-patch", async () => {
    try {
      const WindsurfPatchService = require(path.join(__dirname, "js", "windsurfPatchService"));
      const {
        AccountSwitcher: requireResult
      } = require(path.join(__dirname, "js", "accountSwitcher"));
      const applypatchResult = await WindsurfPatchService.applyPatch();
      if (applypatchResult.success) {
        await requireResult.restartWindsurfAndWait(log => console.log(log), 20000);
      }
      return {
        success: applypatchResult.success,
        error: applypatchResult.error,
        needsRestart: false
      };
    } catch (error) {
      console.error("应用补丁失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("check-and-apply-patch", async () => {
    try {
      const WindsurfPatchService = require(path.join(__dirname, "js", "windsurfPatchService"));
      const {
        AccountSwitcher: requireResult
      } = require(path.join(__dirname, "js", "accountSwitcher"));
      const checkandapplypatchResult = await WindsurfPatchService.checkAndApplyPatch();
      if (!checkandapplypatchResult.error && checkandapplypatchResult.needsRestart) {
        await requireResult.restartWindsurfAndWait(log => console.log(log), 20000);
      }
      return {
        success: !checkandapplypatchResult.error,
        needsRestart: false,
        error: checkandapplypatchResult.error
      };
    } catch (error) {
      console.error("检查并应用补丁失败:", error);
      return {
        success: false,
        needsRestart: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("check-patch-permission", async () => {
    try {
      const WindsurfPatchService = require(path.join(__dirname, "js", "windsurfPatchService"));
      const checkwritepermissionResult = WindsurfPatchService.checkWritePermission();
      return {
        success: checkwritepermissionResult.hasPermission,
        error: checkwritepermissionResult.error
      };
    } catch (error) {
      console.error("检查补丁权限失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("get-patch-debug-info", async () => {
    try {
      const WindsurfPatchService = require(path.join(__dirname, "js", "windsurfPatchService"));
      const debugInfo = WindsurfPatchService.getDebugInfo();
      return debugInfo;
    } catch (error) {
      console.error("获取补丁调试信息失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("analyze-extension-file", async () => {
    try {
      const WindsurfPatchService = require(path.join(__dirname, "js", "windsurfPatchService"));
      const analyzeextensionfileResult = WindsurfPatchService.analyzeExtensionFile();
      return analyzeextensionfileResult;
    } catch (error) {
      console.error("分析 extension.js 文件失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("get-current-windsurf-account", async () => {
    try {
      const CurrentAccountDetector = require(path.join(__dirname, "js", "currentAccountDetector"));
      const accountPromise = CurrentAccountDetector.getCurrentAccount();
      const timeoutPromise = new Promise(arg1 => setTimeout(() => {
        console.warn("[main.js] 账号检测超时，返回null (可能是首次运行)");
        arg1(null);
      }, 8000));
      const raceResult = await Promise.race([accountPromise, timeoutPromise]);
      if (raceResult) {
        let v1 = !!raceResult.email;
        try {
          try {
            await fs.access(ACCOUNTS_FILE);
          } catch {
            console.log("[账号检测] 账号列表文件不存在，使用数据库中的 planName");
            return {
              success: true,
              account: raceResult,
              isUnmanaged: v1
            };
          }
          const readfileResult = await fs.readFile(ACCOUNTS_FILE, "utf-8");
          const parseResult = JSON.parse(readfileResult);
          if (!Array.isArray(parseResult) || parseResult.length === 0) {
            console.log("[账号检测] 账号列表为空，使用数据库中的 planName");
            return {
              success: true,
              account: raceResult,
              isUnmanaged: v1
            };
          }
          const findResult = parseResult.find(arg1 => arg1.email && raceResult.email && arg1.email.toLowerCase() === raceResult.email.toLowerCase());
          if (findResult) {
            v1 = false;
          }
          if (findResult && findResult.refreshToken) {
            try {
              const AccountQuery = require(path.join(__dirname, "js", "accountQuery"));
              const queryaccountResult = await AccountQuery.queryAccount(findResult);
              if (queryaccountResult.success && queryaccountResult.planName) {
                raceResult.planName = queryaccountResult.planName;
                console.log("[账号检测] 从 API 获取到真实套餐信息: " + queryaccountResult.planName);
              } else {
                console.log("[账号检测] API 查询成功但未返回套餐信息，使用数据库中的 planName");
              }
            } catch (apiError) {
              console.warn("[账号检测] 调用 API 获取套餐信息失败，使用数据库中的值:", apiError.message);
            }
          } else {
            console.log("[账号检测] 未找到匹配的账号或账号缺少 refreshToken，使用数据库中的 planName");
          }
        } catch (fileError) {
          console.warn("[账号检测] 读取账号列表失败，使用数据库中的 planName:", fileError.message);
        }
        return {
          success: true,
          account: raceResult,
          isUnmanaged: v1
        };
      } else {
        return {
          success: false,
          account: null
        };
      }
    } catch (error) {
      console.error("获取当前 Windsurf 账号失败:", error);
      return {
        success: false,
        account: null,
        error: error.message
      };
    }
  });
  ipcMain.handle("get-config-path", async () => {
    try {
      const getpathResult = app.getPath("userData");
      const joinResult = path.join(getpathResult, "windsurf-app-config.json");
      return {
        success: true,
        path: joinResult
      };
    } catch (error) {
      console.error("获取配置路径失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("save-windsurf-config", async (arg1, arg2) => {
    try {
      const getpathResult = app.getPath("userData");
      const joinResult = path.join(getpathResult, "windsurf-app-config.json");
      await fs.mkdir(path.dirname(joinResult), {
        recursive: true
      });
      await fs.writeFile(joinResult, JSON.stringify(arg2, null, 2));
      console.log("Windsurf配置已保存 (" + process.platform + "):", joinResult);
      return {
        success: true,
        message: "配置已保存"
      };
    } catch (error) {
      console.error("保存Windsurf配置失败 (" + process.platform + "):", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("detect-windsurf-paths", async () => {
    // 检测 Windsurf 相关配置路径并返回 { key: { path, exists } }（供设置页展示）
    try {
      const {
        WindsurfPathDetector: WindsurfPathDetector
      } = require(path.join(__dirname, "js", "accountSwitcher"));
      const probe = p => {
        try {
          return {
            path: p,
            exists: !!p && fsSync.existsSync(p)
          };
        } catch {
          return {
            path: p,
            exists: false
          };
        }
      };
      return {
        用户数据目录: probe(WindsurfPathDetector.getUserDataPath()),
        状态数据库: probe(WindsurfPathDetector.getDBPath()),
        本地状态: probe(WindsurfPathDetector.getLocalStatePath()),
        存储配置: probe(WindsurfPathDetector.getStorageJsonPath())
      };
    } catch (error) {
      console.error("检测 Windsurf 配置路径失败:", error);
      return {};
    }
  });
  ipcMain.handle("select-windsurf-path", async arg1 => {
    try {
      const {
        dialog: dialog
      } = require("electron");
      const platform = process.platform;
      const arr = [];
      if (platform === "win32") {
        arr.push({
          name: "Windsurf 可执行文件",
          extensions: ["exe"]
        });
      } else if (platform === "darwin") {
        arr.push({
          name: "Windsurf 应用程序",
          extensions: ["app"]
        });
      }
      const showopendialogResult = await dialog.showOpenDialog(mainWindow, {
        properties: ["openFile"],
        title: "选择 Windsurf 可执行文件",
        filters: arr.length > 0 ? arr : undefined
      });
      if (showopendialogResult.canceled) {
        return {
          success: false,
          canceled: true
        };
      }
      const selectedPath = showopendialogResult.filePaths[0];
      const tolowercaseResult = path.basename(selectedPath).toLowerCase();
      if (platform === "win32" && !tolowercaseResult.includes("windsurf") && !tolowercaseResult.endsWith(".exe")) {
        return {
          success: false,
          error: "选择的文件不是有效的 Windsurf 可执行文件"
        };
      }
      return {
        success: true,
        path: selectedPath
      };
    } catch (error) {
      console.error("选择 Windsurf 路径失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("check-windsurf-path", async (arg1, arg2) => {
    try {
      if (!arg2 || typeof arg2 !== "string") {
        return {
          success: false,
          error: "路径无效"
        };
      }
      const fs = require("fs");
      if (!fs.existsSync(arg2)) {
        return {
          success: false,
          error: "文件不存在"
        };
      }
      const statsyncResult = fs.statSync(arg2);
      if (!statsyncResult.isFile()) {
        return {
          success: false,
          error: "路径不是文件"
        };
      }
      const tolowercaseResult = path.basename(arg2).toLowerCase();
      const platform = process.platform;
      if (platform === "win32") {
        if (!tolowercaseResult.endsWith(".exe")) {
          return {
            success: false,
            error: "Windows 系统需要选择 .exe 文件"
          };
        }
        if (!tolowercaseResult.includes("windsurf")) {
          return {
            success: false,
            error: "文件名不包含 windsurf，请确认选择的是 Windsurf 可执行文件"
          };
        }
      } else if (platform === "darwin") {
        if (!tolowercaseResult.endsWith(".app")) {
          return {
            success: false,
            error: "macOS 系统需要选择 .app 文件"
          };
        }
      }
      return {
        success: true
      };
    } catch (error) {
      console.error("检查 Windsurf 路径失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("select-browser-path", async arg1 => {
    try {
      const {
        dialog: dialog
      } = require("electron");
      const platform = process.platform;
      const arr = [];
      if (platform === "win32") {
        arr.push({
          name: "Chrome 可执行文件",
          extensions: ["exe"]
        });
      } else if (platform === "darwin") {
        arr.push({
          name: "Chrome 应用程序",
          extensions: ["app"]
        });
      }
      const showopendialogResult = await dialog.showOpenDialog(mainWindow, {
        properties: ["openFile"],
        title: "选择 Chrome 浏览器可执行文件",
        filters: arr.length > 0 ? arr : undefined
      });
      if (showopendialogResult.canceled) {
        return {
          success: false,
          canceled: true
        };
      }
      const selectedPath = showopendialogResult.filePaths[0];
      const tolowercaseResult = path.basename(selectedPath).toLowerCase();
      if (platform === "win32" && !tolowercaseResult.includes("chrome") && !tolowercaseResult.endsWith(".exe")) {
        return {
          success: false,
          error: "选择的文件不是有效的 Chrome 浏览器可执行文件"
        };
      }
      return {
        success: true,
        path: selectedPath
      };
    } catch (error) {
      console.error("选择浏览器路径失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("check-browser-path", async (arg1, arg2) => {
    try {
      if (!arg2 || typeof arg2 !== "string") {
        return {
          success: false,
          error: "路径无效"
        };
      }
      const fs = require("fs");
      if (!fs.existsSync(arg2)) {
        return {
          success: false,
          error: "文件不存在"
        };
      }
      const statsyncResult = fs.statSync(arg2);
      if (!statsyncResult.isFile()) {
        return {
          success: false,
          error: "路径不是文件"
        };
      }
      const tolowercaseResult = path.basename(arg2).toLowerCase();
      const platform = process.platform;
      if (platform === "win32") {
        if (!tolowercaseResult.endsWith(".exe")) {
          return {
            success: false,
            error: "Windows 系统需要选择 .exe 文件"
          };
        }
        if (!tolowercaseResult.includes("chrome")) {
          return {
            success: false,
            error: "文件名不包含 chrome，请确认选择的是 Chrome 浏览器可执行文件"
          };
        }
      } else if (platform === "darwin") {
        if (!tolowercaseResult.endsWith(".app") && !tolowercaseResult.includes("chrome")) {
          return {
            success: false,
            error: "请确认选择的是 Chrome 浏览器应用程序"
          };
        }
      }
      return {
        success: true
      };
    } catch (error) {
      console.error("检查浏览器路径失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("load-windsurf-config", async arg1 => {
    try {
      const getpathResult = app.getPath("userData");
      const joinResult = path.join(getpathResult, "windsurf-app-config.json");
      try {
        const readfileResult = await fs.readFile(joinResult, "utf-8");
        let parseResult = JSON.parse(readfileResult);
        console.log("Windsurf配置已读取 (" + process.platform + "):", joinResult);
        let v1 = false;
        while (parseResult && typeof parseResult === "object" && parseResult.success !== undefined && parseResult.config) {
          console.log("检测到嵌套配置，正在修复...");
          parseResult = parseResult.config;
          v1 = true;
        }
        if (v1) {
          console.log("配置已修复，保存修复后的配置...");
          await fs.writeFile(joinResult, JSON.stringify(parseResult, null, 2));
        }
        return {
          success: true,
          config: parseResult
        };
      } catch (error) {
        console.log("  Windsurf配置文件不存在或无法读取 (" + process.platform + ")，使用默认配置");
        console.log("   预期路径: " + joinResult);
        return {
          success: true,
          config: {
            emailDomains: ["example.com"],
            emailConfig: null,
            passwordMode: "random"
          }
        };
      }
    } catch (error) {
      console.error("读取Windsurf配置失败 (" + process.platform + "):", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  let membershipManager = null;
  function ensureMembershipManager() {
    if (!membershipManager) {
      membershipManager = require(path.join(__dirname, "js", "membershipManager"));
    }
    return membershipManager;
  }
  let cachedMachineId = null;
  function getMachineIdBackupPaths() {
    const getpathResult = app.getPath("userData");
    const homedirResult = os.homedir();
    return {
      configFile: path.join(getpathResult, "windsurf-app-config.json"),
      appDirBackup: path.join(__dirname, ".machineId.backup"),
      userDirBackup: path.join(homedirResult, ".xinghuowindsurf-machine-id"),
      encryptedMembershipFile: path.join(getpathResult, "encrypted-membership.json")
    };
  }
  async function readMachineIdFromBackup(arg1) {
    try {
      if (require("fs").existsSync(arg1)) {
        const readfileResult = await fs.readFile(arg1, "utf-8");
        const trimResult = readfileResult.trim();
        if (trimResult && /^[a-f0-9]{32}$/i.test(trimResult)) {
          return trimResult;
        }
      }
    } catch (err) {}
    return null;
  }
  async function saveMachineIdToAllBackups(arg1, paths) {
    const savePromises = [];
    savePromises.push(fs.writeFile(paths.appDirBackup, arg1, "utf-8").then(() => console.log("[机器码备份] ✅ 已保存到软件目录")).catch(arg12 => console.warn("[机器码备份] ⚠️ 保存到软件目录失败:", arg12.message)));
    savePromises.push(fs.writeFile(paths.userDirBackup, arg1, "utf-8").then(() => console.log("[机器码备份] ✅ 已保存到用户目录")).catch(arg12 => console.warn("[机器码备份] ⚠️ 保存到用户目录失败:", arg12.message)));
    await Promise.allSettled(savePromises);
  }
  async function getPersistedMachineId() {
    if (cachedMachineId) {
      console.log("[机器码] 使用进程缓存的机器码:", cachedMachineId.substring(0, 8) + "...");
      return cachedMachineId;
    }
    ensureMembershipManager();
    const paths = getMachineIdBackupPaths();
    const {
      configFile: v1,
      appDirBackup: appDirBackup,
      userDirBackup: v2,
      encryptedMembershipFile: v3
    } = paths;
    let v4 = false;
    try {
      if (require("fs").existsSync(v3)) {
        const readfileResult = await fs.readFile(v3, "utf-8");
        const parseResult = JSON.parse(readfileResult);
        if (parseResult && parseResult.type === "Buffer" && parseResult.data && parseResult.data.length > 0) {
          v4 = true;
          console.log("[机器码] ✅ 检测到用户已激活，将保护其机器码不被覆盖");
        }
      }
    } catch (err) {
      console.log("[机器码] 未检测到激活信息");
    }
    const arr = ["c6c842c2a3db971e0f0bb8aa205939ae", "d41d8cd98f00b204e9800998ecf8427e", "0cc175b9c0f1b6a831c399e269772661"];
    const v5 = async (arg1, arg2) => {
      if (!arg1) {
        return null;
      }
      if (arr.includes(arg1)) {
        if (v4) {
          console.warn("[机器码] ⚠️ " + arg2 + "发现黑名单机器码，但用户已激活，保留使用");
          return arg1;
        }
        console.warn("[机器码] ❌ " + arg2 + "发现黑名单机器码，用户未激活，跳过");
        return null;
      }
      console.log("[机器码] ✅ 从" + arg2 + "读取机器码:", arg1.substring(0, 8) + "...");
      return arg1;
    };
    try {
      const readfileResult = await fs.readFile(v1, "utf-8");
      let parseResult = JSON.parse(readfileResult);
      while (parseResult && typeof parseResult === "object" && parseResult.success !== undefined && parseResult.config) {
        parseResult = parseResult.config;
      }
      if (parseResult.machineId) {
        const v5Result = await v5(parseResult.machineId, "配置文件");
        if (v5Result) {
          cachedMachineId = v5Result;
          saveMachineIdToAllBackups(v5Result, paths);
          return v5Result;
        }
      }
    } catch (err) {
      if (err.code === "ENOENT") {
        console.log("[机器码] ℹ️ 配置文件不存在，尝试从备份恢复...");
      } else {
        console.warn("[机器码] ⚠️ 配置文件读取失败:", err.message);
      }
    }
    const appDirMachineId = await readMachineIdFromBackup(appDirBackup);
    if (appDirMachineId) {
      const v5Result = await v5(appDirMachineId, "软件目录备份");
      if (v5Result) {
        cachedMachineId = v5Result;
        console.log("[机器码] 🔄 从软件目录备份恢复成功！");
        await restoreMachineIdToConfig(v5Result, v1);
        saveMachineIdToAllBackups(v5Result, paths);
        return v5Result;
      }
    }
    const readmachineidfrombackupResult = await readMachineIdFromBackup(v2);
    if (readmachineidfrombackupResult) {
      const v5Result = await v5(readmachineidfrombackupResult, "用户目录备份");
      if (v5Result) {
        cachedMachineId = v5Result;
        console.log("[机器码] 🔄 从用户目录备份恢复成功！");
        await restoreMachineIdToConfig(v5Result, v1);
        saveMachineIdToAllBackups(v5Result, paths);
        return v5Result;
      }
    }
    console.log("[机器码] 🔧 所有备份均无有效机器码，生成新的...");
    const crypto = require("crypto");
    const v6 = crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString("hex");
    const tostringResult = crypto.randomBytes(32).toString("hex");
    const nowResult = Date.now();
    const processRandom = process.hrtime.bigint ? process.hrtime.bigint().toString() : Math.random().toString();
    const v7 = v6 + "-" + tostringResult + "-" + nowResult + "-" + processRandom;
    const digestResult = crypto.createHash("md5").update(v7, "utf8").digest("hex");
    console.log("[机器码] 🎲 已生成100%随机唯一机器码:", digestResult.substring(0, 8) + "...");
    cachedMachineId = digestResult;
    await restoreMachineIdToConfig(digestResult, v1);
    await saveMachineIdToAllBackups(digestResult, paths);
    console.log("[机器码] ✅ 新机器码已保存到所有备份位置");
    console.log("[机器码] 📁 主配置:", v1);
    console.log("[机器码] 📁 软件目录备份:", appDirBackup);
    console.log("[机器码] 📁 用户目录备份:", v2);
    return digestResult;
  }
  async function restoreMachineIdToConfig(arg1, arg2) {
    try {
      let obj = {};
      try {
        const readfileResult = await fs.readFile(arg2, "utf-8");
        obj = JSON.parse(readfileResult);
        while (obj && typeof obj === "object" && obj.success !== undefined && obj.config) {
          obj = obj.config;
        }
      } catch (err) {
        console.log("[机器码] 创建新的配置文件");
      }
      obj.machineId = arg1;
      await fs.mkdir(path.dirname(arg2), {
        recursive: true
      });
      await fs.writeFile(arg2, JSON.stringify(obj, null, 2));
      console.log("[机器码] 💾 机器码已保存到主配置文件");
    } catch (saveError) {
      console.error("[机器码] ❌ 保存到主配置文件失败:", saveError.message);
    }
  }
  ipcMain.handle("get-machine-id", async () => {
    try {
      const getpersistedmachineidResult = await getPersistedMachineId();
      return {
        success: true,
        machineId: getpersistedmachineidResult
      };
    } catch (error) {
      console.error("获取机器码失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("get-membership-status", async () => {
    try {
      ensureMembershipManager();
      const getpersistedmachineidResult = await getPersistedMachineId();
      const getpathResult = app.getPath("userData");
      const joinResult = path.join(getpathResult, "encrypted-membership.json");
      const joinResult2 = path.join(getpathResult, "windsurf-app-config.json");
      let v1 = null;
      let v2 = false;
      try {
        if (require("fs").existsSync(joinResult)) {
          const readfileResult = await fs.readFile(joinResult, "utf-8");
          const parseResult = JSON.parse(readfileResult);
          if (parseResult.type === "Buffer" && parseResult.data) {
            const fromResult = Buffer.from(parseResult.data);
            if (safeStorage && safeStorage.isEncryptionAvailable()) {
              const decryptedString = safeStorage.decryptString(fromResult);
              v1 = JSON.parse(decryptedString);
              v2 = v1 && Object.keys(v1).length > 0;
              if (v2) {
                console.log("✅ [授权检查] 成功读取加密的授权信息");
              }
            }
          }
        }
      } catch (err) {
        console.warn("读取加密授权信息失败:", err.message);
        try {
          if (require("fs").existsSync(joinResult)) {
            await fs.unlink(joinResult);
            console.log("⚠️ [授权检查] 已删除无法解密的旧授权文件，将重新从服务器获取");
          }
        } catch (unlinkError) {
          console.warn("⚠️ [授权检查] 删除损坏文件失败:", unlinkError.message);
        }
      }
      if (!v2) {
        try {
          if (require("fs").existsSync(joinResult2)) {
            const readfileResult = await fs.readFile(joinResult2, "utf-8");
            let parseResult = JSON.parse(readfileResult);
            while (parseResult && parseResult.success !== undefined && parseResult.config) {
              parseResult = parseResult.config;
            }
            if (parseResult && parseResult.membership) {
              v1 = parseResult.membership;
              v2 = true;
              console.log("✅ [授权检查] 成功从主配置文件读取授权备用信息");
            }
          }
        } catch (err) {
          console.warn("从主配置文件读取授权失败:", err.message);
        }
      }
      if (v2 && v1) {
        const v12 = v1.isLifetime === true || v1.is_permanent === true || v1.product === "permanent" || v1.product === "lifetime";
        if (!v12 && v1.expireTime) {
          const nowResult = Date.now();
          const expiretime = v1.expireTime;
          const v13 = nowResult > expiretime;
          if (v13) {
            console.log("⚠️ [授权检查] 本地授权已过期");
            v1.authorized = false;
            v1.expired = true;
            const floorResult = Math.floor((expiretime - nowResult) / 86400000);
            v1.daysLeft = floorResult;
          } else {
            console.log("✅ [授权检查] 本地授权在有效期内");
            const ceilResult = Math.ceil((expiretime - nowResult) / 86400000);
            v1.daysLeft = ceilResult;
            v1.authorized = true;
            v1.expired = false;
          }
        } else if (v12) {
          v1.authorized = true;
          v1.expired = false;
        }
        const isvipmemberResult2 = membershipManager.isVipMember(v1);
        console.log("🔍 [授权检查] 最终结果（本地数据）:", {
          isVip: isvipmemberResult2,
          hasMembershipData: true,
          membershipData: v1
        });
        return {
          success: true,
          data: {
            isVip: isvipmemberResult2,
            membershipType: isvipmemberResult2 ? "vip" : "normal",
            membershipData: v1,
            machineId: getpersistedmachineidResult
          }
        };
      }
      console.log("🔄 [授权检查] 本地无授权信息，请求服务器获取最新授权状态...");
      console.log("🔄 [授权检查] 机器码:", getpersistedmachineidResult);
      const axios = require("axios");
      const str = "https://autoregister.jerrylinap.me";
      let v3 = null;
      let v4 = false;
      let v5 = false;
      try {
        console.log("📡 [授权检查] 正在请求服务器:", str + "/api/verify");
        const obj2 = {
          data: await ApiHelper.verifyDevice(str, {
            machine_id: getpersistedmachineidResult
          })
        };
        console.log("📡 [授权检查] 服务器响应:", {
          code: obj2.data?.code,
          authorized: obj2.data?.authorized,
          hasData: !!obj2.data?.data
        });
        if (obj2.data && obj2.data.code === 0) {
          v5 = true;
          v4 = obj2.data.authorized === true;
          console.log("✅ [授权检查] 服务器响应成功, authorized:", v4);
          if (v4 && obj2.data.data) {
            const v12 = obj2.data.data || {};
            const v22 = v12.is_lifetime === true || v12.product === "lifetime" || v12.product === "permanent";
            let v32 = null;
            if (!v22 && v12.expire_time) {
              v32 = v12.expire_time;
            } else if (!v22 && v12.expire_date) {
              const date = new Date(v12.expire_date);
              v32 = date.getTime();
            }
            v3 = {
              authorized: true,
              isLifetime: v22,
              is_permanent: v22,
              expireDate: v12.expire_date || "永久",
              expireTime: v32,
              product: v12.product,
              productName: v12.product_name,
              daysLeft: v12.days_left,
              savedAt: Date.now()
            };
            console.log("✅ [授权检查] 服务器返回已授权:", v3);
            console.log("🎉 [授权检查] 检测到授权信息，加密写入本地文件，以后将直接使用本地数据");
            try {
              if (safeStorage && safeStorage.isEncryptionAvailable()) {
                const jsonString = JSON.stringify(v3);
                const encryptedBuffer = safeStorage.encryptString(jsonString);
                const obj3 = {
                  type: "Buffer",
                  data: Array.from(encryptedBuffer)
                };
                await fs.writeFile(joinResult, JSON.stringify(obj3, null, 2));
                console.log("✅ [授权检查] 授权信息已加密写入本地文件");
              } else {
                console.error("❌ [授权检查] safeStorage 不可用，无法加密存储授权信息");
                throw new Error("safeStorage 不可用，无法加密存储授权信息");
              }
            } catch (err) {
              console.error("保存授权信息到本地失败:", err);
              throw err;
            }
          } else {
            v4 = false;
            console.log("❌ [授权检查] 服务器返回未授权");
          }
          try {
            const {
              PluginManager: PluginManager
            } = require(path.join(__dirname, "js", "pluginManager"));
            await PluginManager.saveConfig({
              isAuthorized: v4,
              machineId: getpersistedmachineidResult
            });
            console.log("🔄 [授权检查] 已同步授权状态到插件配置");
          } catch (syncError) {
            console.warn("⚠️ [授权检查] 同步到插件配置失败:", syncError.message);
          }
        } else {
          console.warn("⚠️ [授权检查] 服务器返回异常响应:", obj2.data);
          v5 = false;
        }
      } catch (error) {
        console.error("❌ [授权检查] 请求服务器失败:", error.message);
        console.error("❌ [授权检查] 错误详情:", {
          code: error.code,
          response: error.response?.data,
          status: error.response?.status
        });
        v5 = false;
        v4 = false;
      }
      let obj = {};
      if (v5) {
        if (v4 === true && v3 !== null) {
          obj = v3;
          console.log("✅ [授权检查] 使用服务器授权数据");
        } else {
          obj = {};
          console.log("❌ [授权检查] 服务器返回未授权，使用空数据");
        }
      } else if (v2 && v1) {
        const v12 = v1.isLifetime === true || v1.is_permanent === true || v1.product === "permanent" || v1.product === "lifetime";
        if (!v12 && v1.expireTime) {
          const nowResult = Date.now();
          const expiretime = v1.expireTime;
          const v13 = nowResult > expiretime;
          if (v13) {
            v1.authorized = false;
            v1.expired = true;
            const floorResult = Math.floor((expiretime - nowResult) / 86400000);
            v1.daysLeft = floorResult;
          } else {
            const ceilResult = Math.ceil((expiretime - nowResult) / 86400000);
            v1.daysLeft = ceilResult;
            v1.expired = false;
          }
        }
        obj = v1;
        console.log("✅ [授权检查] 服务器请求失败，使用本地授权数据（避免网络不稳定导致会员状态丢失）");
      } else {
        obj = {};
        console.log("⚠️ [授权检查] 服务器请求失败，且本地无授权信息，返回未授权状态");
      }
      const isvipmemberResult = membershipManager.isVipMember(obj);
      console.log("🔍 [授权检查] 最终结果:", {
        isVip: isvipmemberResult,
        hasMembershipData: Object.keys(obj).length > 0,
        membershipData: obj
      });
      return {
        success: true,
        data: {
          isVip: isvipmemberResult,
          membershipType: isvipmemberResult ? "vip" : "normal",
          membershipData: obj,
          machineId: getpersistedmachineidResult
        }
      };
    } catch (error) {
      console.error("获取授权状态失败:", error);
      return {
        success: false,
        error: error.message,
        data: {
          isVip: false,
          membershipType: "normal"
        }
      };
    }
  });
  ipcMain.handle("verify-membership", async () => {
    try {
      ensureMembershipManager();
      const getpersistedmachineidResult = await getPersistedMachineId();
      const axios = require("axios");
      const str = "https://autoregister.jerrylinap.me";
      console.log("📡 [验证授权] 开始请求服务器验证...");
      console.log("📡 [验证授权] 机器码:", getpersistedmachineidResult);
      const obj = {
        data: await ApiHelper.verifyDevice(str, {
          machine_id: getpersistedmachineidResult
        })
      };
      console.log("📡 [验证授权] 服务器响应:", JSON.stringify(obj.data, null, 2));
      if (obj.data && obj.data.code === 0) {
        const v1 = obj.data.authorized === true;
        console.log("📡 [验证授权] 服务器返回 code=0, authorized=", v1);
        const getpathResult = app.getPath("userData");
        const joinResult = path.join(getpathResult, "windsurf-app-config.json");
        let obj2 = {};
        let v2 = false;
        try {
          const readfileResult = await fs.readFile(joinResult, "utf-8");
          obj2 = JSON.parse(readfileResult);
          v2 = true;
          while (obj2 && typeof obj2 === "object" && obj2.success !== undefined && obj2.config) {
            obj2 = obj2.config;
          }
        } catch (err) {}
        if (v1) {
          const v12 = obj.data.data || {};
          const v22 = v12.is_lifetime === true || v12.product === "lifetime" || v12.product === "permanent";
          let v3 = null;
          if (!v22 && v12.expire_time) {
            v3 = v12.expire_time;
          } else if (!v22 && v12.expire_date) {
            const date = new Date(v12.expire_date);
            v3 = date.getTime();
          }
          const obj3 = {
            authorized: true,
            isLifetime: v22,
            is_permanent: v22,
            expireDate: v12.expire_date || "永久",
            expireTime: v3,
            product: v12.product,
            productName: v12.product_name,
            daysLeft: v12.days_left,
            savedAt: Date.now()
          };
          const joinResult2 = path.join(getpathResult, "encrypted-membership.json");
          try {
            if (safeStorage && safeStorage.isEncryptionAvailable()) {
              const jsonString = JSON.stringify(obj3);
              const encryptedBuffer = safeStorage.encryptString(jsonString);
              const obj4 = {
                type: "Buffer",
                data: Array.from(encryptedBuffer)
              };
              await fs.writeFile(joinResult2, JSON.stringify(obj4, null, 2));
              console.log("✅ [验证授权] 授权信息已写入加密文件 encrypted-membership.json");
            }
          } catch (encryptError) {
            console.error("⚠️ [验证授权] 写入加密文件失败:", encryptError.message);
          }
          obj2.membership = obj3;
          await fs.writeFile(joinResult, JSON.stringify(obj2, null, 2));
          console.log("✅ [验证授权] 授权验证成功，信息已保存到本地");
          return {
            success: true,
            data: obj3
          };
        } else {
          console.log("❌ [验证授权] 服务器返回未授权");
          if (v2 && obj2.membership) {
            delete obj2.membership;
            await fs.writeFile(joinResult, JSON.stringify(obj2, null, 2));
            console.log("✅ 已清除本地授权数据（服务器未授权）");
          }
          return {
            success: false,
            authorized: false,
            message: obj.data?.msg || "未授权"
          };
        }
      } else {
        console.log("❌ [验证授权] 服务器返回异常 code:", obj.data?.code);
        return {
          success: false,
          authorized: false,
          message: obj.data?.msg || "服务器响应异常"
        };
      }
    } catch (error) {
      console.error("❌ [验证授权] 请求失败:", error.message);
      return {
        success: false,
        authorized: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("get-membership-products", async () => {
    try {
      const axios = require("axios");
      const str = "https://autoregister.jerrylinap.me";
      const getResult = await axios.get(str + "/api/products", {
        headers: {
          "User-Agent": "xinghuowindsurf/1.0"
        },
        timeout: 10000
      });
      if (getResult.data && getResult.data.code === 0) {
        return {
          success: true,
          products: getResult.data.data || []
        };
      } else {
        return {
          success: false,
          message: getResult.data?.msg || "获取产品列表失败",
          products: []
        };
      }
    } catch (error) {
      console.error("获取产品列表失败:", error);
      return {
        success: false,
        error: error.message,
        products: []
      };
    }
  });
  ipcMain.handle("create-membership-payment-order", async (arg1, {
    productId: arg2
  }) => {
    try {
      ensureMembershipManager();
      const getpersistedmachineidResult = await getPersistedMachineId();
      const axios = require("axios");
      const str = "https://autoregister.jerrylinap.me";
      const obj = {
        data: await ApiHelper.createPayOrder(str, {
          product_id: arg2,
          machine_id: getpersistedmachineidResult
        })
      };
      if (obj.data && obj.data.code === 0) {
        const v1 = obj.data.data || {};
        return {
          success: true,
          payUrl: v1.pay_url,
          orderId: v1.order_id
        };
      } else {
        return {
          success: false,
          message: obj.data?.msg || "创建订单失败"
        };
      }
    } catch (error) {
      console.error("创建授权支付订单失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("check-membership-payment-status", async (arg1, {
    orderId: arg2
  }) => {
    console.log("🔍 [支付检查] 开始查询订单状态，订单号:", arg2);
    try {
      const axios = require("axios");
      const str = "https://autoregister.jerrylinap.me";
      console.log("📡 [支付检查] 请求 API:", str + "/check?id=" + arg2);
      const getResult = await axios.get(str + "/check?id=" + arg2, {
        headers: {
          "User-Agent": "xinghuowindsurf/1.0"
        },
        timeout: 10000
      });
      console.log("📡 [支付检查] API 响应:", JSON.stringify(getResult.data));
      const v1 = getResult.data?.status || "ERROR";
      const v2 = v1 === "SUCCESS";
      if (v2) {
        console.log("✅ [支付检查] 检测到支付成功，等待 1.5s 确保服务器数据同步...");
        await new Promise(arg12 => setTimeout(arg12, 1500));
        console.log("✅ [支付检查] 延时结束，开始抓取最新授权信息...");
        try {
          ensureMembershipManager();
          const getpersistedmachineidResult = await getPersistedMachineId();
          const obj = {
            data: await ApiHelper.verifyDevice(str, {
              machine_id: getpersistedmachineidResult
            })
          };
          console.log("📡 [支付检查] 服务器授权验证响应:", {
            code: obj.data?.code,
            authorized: obj.data?.authorized
          });
          if (obj.data?.code === 0 && obj.data?.authorized === true) {
            const v12 = obj.data.data || {};
            const v22 = v12.is_lifetime === true || v12.product === "lifetime" || v12.product === "permanent";
            let v3 = null;
            if (!v22 && v12.expire_time) {
              v3 = v12.expire_time;
            } else if (!v22 && v12.expire_date) {
              const date = new Date(v12.expire_date);
              v3 = date.getTime();
            }
            const obj2 = {
              authorized: true,
              isLifetime: v22,
              is_permanent: v22,
              expireDate: v12.expire_date || "永久",
              expireTime: v3,
              product: v12.product,
              productName: v12.product_name,
              daysLeft: v12.days_left,
              savedAt: Date.now()
            };
            const getpathResult = app.getPath("userData");
            const joinResult = path.join(getpathResult, "encrypted-membership.json");
            if (safeStorage && safeStorage.isEncryptionAvailable()) {
              const jsonString = JSON.stringify(obj2);
              const encryptedBuffer = safeStorage.encryptString(jsonString);
              const obj3 = {
                type: "Buffer",
                data: Array.from(encryptedBuffer)
              };
              await fs.writeFile(joinResult, JSON.stringify(obj3, null, 2));
              console.log("✅ [支付检查] 授权信息已强制写入本地加密文件，覆盖旧数据");
            }
          }
        } catch (verifyError) {
          console.error("⚠️ [支付检查] 获取服务器授权信息失败，但支付已成功:", verifyError.message);
        }
      }
      return {
        success: true,
        status: v1,
        paid: v2
      };
    } catch (error) {
      console.error("查询授权支付状态失败:", error);
      return {
        success: false,
        status: "ERROR",
        paid: false,
        error: error.message
      };
    }
  });
  let keyManager = null;
  function ensureKeyManager() {
    if (!keyManager) {
      const KeyManager = require(path.join(__dirname, "js", "keyManager"));
      const getpathResult = app.getPath("userData");
      keyManager = new KeyManager(getpathResult);
    }
    return keyManager;
  }
  ipcMain.handle("save-key", async (arg1, arg2) => {
    try {
      ensureKeyManager();
      if (!arg2 || !arg2.trim()) {
        return {
          success: false,
          message: "秘钥不能为空"
        };
      }
      const savekeyResult = keyManager.saveKey(arg2.trim());
      if (savekeyResult) {
        return {
          success: true,
          message: "秘钥已保存"
        };
      } else {
        return {
          success: false,
          message: "保存失败"
        };
      }
    } catch (error) {
      console.error("保存秘钥失败:", error);
      return {
        success: false,
        message: error.message
      };
    }
  });
  ipcMain.handle("get-key-info", async () => {
    try {
      ensureKeyManager();
      const getkeyinfoResult = keyManager.getKeyInfo();
      return {
        success: true,
        data: getkeyinfoResult
      };
    } catch (error) {
      console.error("获取秘钥信息失败:", error);
      return {
        success: false,
        message: error.message
      };
    }
  });
  ipcMain.handle("check-key-status", async () => {
    try {
      ensureKeyManager();
      return await keyManager.checkKeyStatus();
    } catch (error) {
      console.error("查询秘钥状态失败:", error);
      return {
        success: false,
        message: error.message
      };
    }
  });
  ipcMain.handle("get-account", async arg1 => {
    try {
      ensureKeyManager();
      const getaccountResult = await keyManager.getAccount();
      return getaccountResult;
    } catch (error) {
      console.error("获取账号失败:", error);
      return {
        success: false,
        message: error.message
      };
    }
  });
  ipcMain.handle("use-key", async (arg1, arg2 = {}) => {
    try {
      ensureKeyManager();
      const usekeyResult = await keyManager.useKey(arg2);
      return usekeyResult;
    } catch (error) {
      console.error("使用秘钥失败:", error);
      return {
        success: false,
        message: error.message
      };
    }
  });
  ipcMain.handle("check-windsurf-running", async () => {
    try {
      const {
        WindsurfPathDetector: requireResult
      } = require(path.join(__dirname, "js", "accountSwitcher"));
      return await requireResult.isRunning();
    } catch (error) {
      console.error("检测 Windsurf 运行状态失败:", error);
      return false;
    }
  });
  ipcMain.handle("close-windsurf", async () => {
    try {
      const {
        WindsurfPathDetector: requireResult
      } = require(path.join(__dirname, "js", "accountSwitcher"));
      await requireResult.closeWindsurf();
      return {
        success: true
      };
    } catch (error) {
      console.error("关闭 Windsurf 失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("check-plugin-status", async () => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      const checkpluginstatusResult = await PluginManager.checkPluginStatus();
      console.log("[插件状态检测] check-plugin-status 结果:", JSON.stringify(checkpluginstatusResult));
      return checkpluginstatusResult;
    } catch (error) {
      console.error("检测插件状态失败:", error);
      return {
        installed: false,
        status: "error",
        message: "检测失败",
        description: error.message
      };
    }
  });
  ipcMain.handle("load-plugin-config", async () => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      return {
        success: true,
        config: await PluginManager.loadConfig()
      };
    } catch (error) {
      console.error("加载插件配置失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("save-plugin-config", async (arg1, arg2) => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      const saveconfigResult = await PluginManager.saveConfig(arg2);
      if (saveconfigResult.success && (arg2.enableAdvancedConversation !== undefined || arg2.advancedConversationOptions !== undefined)) {
        console.log("[插件配置] 涉及高级对话配置，触发规则同步");
        try {
          const syncadvancedconversationrulesResult = await PluginManager.syncAdvancedConversationRules();
          console.log("[插件配置] 规则同步结果:", syncadvancedconversationrulesResult);
        } catch (syncError) {
          console.error("[插件配置] 规则同步失败:", syncError);
        }
      }
      return saveconfigResult;
    } catch (error) {
      console.error("保存插件配置失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("set-auto-switch", async (arg1, arg2) => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      return await PluginManager.setAutoSwitch(arg2);
    } catch (error) {
      console.error("设置无感换号失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("set-token-preheat", async (arg1, arg2) => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      return await PluginManager.setTokenPreheat(arg2);
    } catch (error) {
      console.error("设置自动预热账号失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("set-save-points", async (arg1, arg2) => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      return await PluginManager.setSavePoints(arg2);
    } catch (error) {
      console.error("设置节省积分失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("set-quota-auto-switch", async (arg1, arg2) => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      return await PluginManager.setQuotaAutoSwitch(arg2);
    } catch (error) {
      console.error("设置配额自动换号失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("set-message-anchor", async (arg1, arg2) => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      return await PluginManager.setMessageAnchor(arg2);
    } catch (error) {
      console.error("设置消息锚定失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("set-auto-switch-threshold", async (arg1, arg2) => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      const maxResult = Math.max(0, Math.min(100, Math.round(Number(arg2) || 5)));
      const setautoswitchthresholdResult = await PluginManager.setAutoSwitchThreshold(maxResult);
      return {
        ...setautoswitchthresholdResult,
        threshold: maxResult
      };
    } catch (error) {
      console.error("设置自动切换阈值失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("set-auto-switch-frequency", async (arg1, arg2) => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      const arr = ["ultrafast", "fast", "normal", "slow"];
      const v1 = arr.includes(arg2) ? arg2 : "normal";
      const setautoswitchfrequencyResult = await PluginManager.setAutoSwitchFrequency(v1);
      return {
        ...setautoswitchfrequencyResult,
        frequency: v1
      };
    } catch (error) {
      console.error("设置自动切换频率失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("set-weekly-quota-filter", async (arg1, arg2) => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      return await PluginManager.setWeeklyQuotaFilter(arg2);
    } catch (error) {
      console.error("设置周额度过滤失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("set-weekly-quota-min-threshold", async (arg1, arg2) => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      const maxResult = Math.max(0, Math.min(100, Math.round(Number(arg2) || 10)));
      const setweeklyquotaminthresholdResult = await PluginManager.setWeeklyQuotaMinThreshold(maxResult);
      return {
        ...setweeklyquotaminthresholdResult,
        threshold: maxResult
      };
    } catch (error) {
      console.error("设置周额度最低阈值失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("set-advanced-conversation", async (arg1, arg2) => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      return await PluginManager.setAdvancedConversation(arg2);
    } catch (error) {
      console.error("设置高级持续对话失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("set-no-proxy-switch", async (arg1, arg2) => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      return await PluginManager.setNoProxySwitch(arg2);
    } catch (error) {
      console.error("设置免魔法换号失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("set-auto-run-mode", async (arg1, arg2) => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      return await PluginManager.setAutoRunMode(arg2);
    } catch (error) {
      console.error("设置全自动 AI 无人值守失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("set-disable-proxy", async (arg1, arg2) => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      return await PluginManager.setDisableProxy(arg2);
    } catch (error) {
      console.error("设置禁用代理失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("set-card-compact-mode", async (arg1, arg2) => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      return await PluginManager.setCardCompactMode(arg2);
    } catch (error) {
      console.error("设置账号卡片极简模式失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("set-idle-continue", async (arg1, arg2) => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      return await PluginManager.setIdleContinue(arg2);
    } catch (error) {
      console.error("设置空闲继续监控失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("set-idle-continue-seconds", async (arg1, arg2) => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      const maxResult = Math.max(30, Math.min(300, Math.round(Number(arg2) || 60)));
      const setidlecontinuesecondsResult = await PluginManager.setIdleContinueSeconds(maxResult);
      return {
        ...setidlecontinuesecondsResult,
        seconds: maxResult
      };
    } catch (error) {
      console.error("设置空闲阈值失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("set-ai-question-detect", async (arg1, arg2) => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      return await PluginManager.setAiQuestionDetect(arg2);
    } catch (error) {
      console.error("设置 AI 提问检测失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("set-auto-hide-corrupt-warning", async (arg1, arg2) => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      return await PluginManager.setAutoHideCorruptWarning(arg2);
    } catch (error) {
      console.error("设置自动隐藏修改提示失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("set-truncation-continue", async (arg1, arg2) => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      return await PluginManager.setTruncationContinue(arg2);
    } catch (error) {
      console.error("设置回复截断自动继续失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("set-rate-limit-continue", async (arg1, arg2) => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      return await PluginManager.setRateLimitContinue(arg2);
    } catch (error) {
      console.error("设置限流自动继续失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("load-mcp-config", async () => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      return {
        success: true,
        config: await PluginManager.loadMCPConfig()
      };
    } catch (error) {
      console.error("加载 MCP 配置失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("save-mcp-config", async (arg1, arg2) => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      return await PluginManager.saveMCPConfig(arg2);
    } catch (error) {
      console.error("保存 MCP 配置失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("install-mcp-config", async () => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      return await PluginManager.installMCPConfig();
    } catch (error) {
      console.error("安装 MCP 配置失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("check-mcp-status", async () => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      return await PluginManager.checkMCPStatus();
    } catch (error) {
      console.error("检查 MCP 状态失败:", error);
      return {
        running: false,
        port: 9898,
        error: error.message
      };
    }
  });
  ipcMain.handle("sync-accounts-to-plugin", async (arg1, arg2) => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      return await PluginManager.syncAccountsToPlugin(arg2);
    } catch (error) {
      console.error("同步账号到插件失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("set-current-account-email", async (arg1, arg2) => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      return await PluginManager.setCurrentAccountEmail(arg2);
    } catch (error) {
      console.error("设置当前账号失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("read-accounts-from-plugin", async () => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      return await PluginManager.readAccountsFromPlugin();
    } catch (error) {
      console.error("从插件读取账号失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("get-plugin-shared-dir", async () => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      return {
        success: true,
        path: PluginManager.getSharedDataDir()
      };
    } catch (error) {
      console.error("获取共享数据目录失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("open-plugin-folder", async () => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      const getshareddatadirResult = PluginManager.getSharedDataDir();
      const {
        shell: shell
      } = require("electron");
      await shell.openPath(getshareddatadirResult);
      return {
        success: true
      };
    } catch (error) {
      console.error("打开共享数据目录失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("check-vsix-exists", async () => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      return await PluginManager.checkVsixExists();
    } catch (error) {
      console.error("检查 VSIX 失败:", error);
      return {
        exists: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("install-plugin", async () => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      const installpluginResult = await PluginManager.installPlugin();
      if (installpluginResult && installpluginResult.success === false) {
        showVsixManualGuide(installpluginResult).catch(arg1 => console.warn("[vsix引导] 弹窗异常:", arg1 && arg1.message));
      }
      return installpluginResult;
    } catch (error) {
      console.error("安装插件失败:", error);
      showVsixManualGuide({
        error: error.message
      }).catch(() => {});
      return {
        success: false,
        error: error.message
      };
    }
  });
  async function showVsixManualGuide(arg1) {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      let v1 = null;
      try {
        v1 = await PluginManager.checkVsixExists();
      } catch {}
      const v2 = v1 && v1.path ? v1.path : null;
      const v3 = (() => {
        try {
          return PluginManager.getSharedDataDir();
        } catch {
          return "";
        }
      })();
      const joinResult = ["自动安装失败：" + (arg1 && (arg1.error || arg1.description || arg1.message) || "未知错误"), "", "【手动安装步骤】", "1. 打开 Windsurf 软件", "2. 点击左侧活动栏的\"扩展\"图标（Ctrl+Shift+X / Cmd+Shift+X）", "3. 点击扩展面板右上角的「...」菜单", "4. 选择「Install from VSIX...」（从 VSIX 安装）", v2 ? "5. 选择本地文件：\n   " + v2 : "5. 选择本地 .vsix 文件（位于：" + v3 + "）", "6. 等待安装完成，重启 Windsurf 即可", "", "如果仍然安装不了，可以把上面的错误信息复制，", "去问 豆包 AI 或 DeepSeek，它们能帮你分析具体原因。"].join("\n");
      const arr = [];
      const arr2 = [];
      if (v2) {
        arr.push("打开 VSIX 所在目录");
        arr2.push(() => {
          try {
            shell.showItemInFolder(v2);
          } catch (err) {
            console.warn(err);
          }
        });
      } else if (v3) {
        arr.push("打开插件目录");
        arr2.push(() => {
          try {
            shell.openPath(v3);
          } catch (err) {
            console.warn(err);
          }
        });
      }
      arr.push("去问豆包");
      arr2.push(() => {
        shell.openExternal("https://www.doubao.com/chat/").catch(() => {});
      });
      arr.push("去问 DeepSeek");
      arr2.push(() => {
        shell.openExternal("https://chat.deepseek.com/").catch(() => {});
      });
      arr.push("知道了");
      arr2.push(() => {});
      const showmessageboxResult = await dialog.showMessageBox(mainWindow, {
        type: "warning",
        title: "插件自动安装失败 - 请手动安装",
        message: "星火换号插件自动安装失败",
        detail: joinResult,
        buttons: arr,
        defaultId: arr.length - 1,
        cancelId: arr.length - 1,
        noLink: true
      });
      const v4 = arr2[showmessageboxResult.response];
      if (v4) {
        v4();
      }
    } catch (err) {
      console.error("[vsix引导] 构造失败:", err);
    }
  }
  ipcMain.handle("check-plugin-update", async () => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      return await PluginManager.checkPluginUpdate();
    } catch (error) {
      console.error("检查插件更新失败:", error);
      return {
        hasUpdate: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("select-windsurf-exe-path", async () => {
    try {
      const platform = process.platform;
      const arr = [];
      if (platform === "win32") {
        arr.push({
          name: "Windsurf",
          extensions: ["exe"]
        });
      } else if (platform === "darwin") {
        arr.push({
          name: "Windsurf",
          extensions: ["app"]
        });
      } else {
        arr.push({
          name: "Windsurf",
          extensions: ["*"]
        });
      }
      const showopendialogResult = await dialog.showOpenDialog(mainWindow, {
        properties: ["openFile"],
        title: "选择 Windsurf 可执行文件",
        filters: arr.length > 0 ? arr : undefined
      });
      if (showopendialogResult.canceled) {
        return {
          success: false,
          message: "已取消"
        };
      }
      const v1 = showopendialogResult.filePaths[0];
      const tolowercaseResult = path.basename(v1).toLowerCase();
      if (!tolowercaseResult.includes("windsurf")) {
        return {
          success: false,
          message: "选择的文件不是 Windsurf 可执行文件"
        };
      }
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      const setwindsurfexepathResult = await PluginManager.setWindsurfExePath(v1);
      if (setwindsurfexepathResult.success) {
        return {
          success: true,
          message: "Windsurf 路径已保存",
          data: {
            exePath: v1
          }
        };
      } else {
        return {
          success: false,
          message: setwindsurfexepathResult.error || "保存路径失败"
        };
      }
    } catch (error) {
      console.error("选择 Windsurf 路径失败:", error);
      return {
        success: false,
        message: error.message
      };
    }
  });
  ipcMain.handle("restart-windsurf", async () => {
    try {
      const {
        PluginManager: PluginManager
      } = require(path.join(__dirname, "js", "pluginManager"));
      await PluginManager.restartWindsurf();
      return {
        success: true
      };
    } catch (error) {
      console.error("重启 Windsurf 失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("save-file-dialog", async (arg1, arg2) => {
    try {
      const {
        content: content,
        title: v1,
        defaultPath: v2,
        filters: v3
      } = arg2;
      const showsavedialogResult = await dialog.showSaveDialog(mainWindow, {
        title: v1 || "保存文件",
        defaultPath: v2 || path.join(app.getPath("documents"), "export.txt"),
        filters: v3 || [{
          name: "所有文件",
          extensions: ["*"]
        }],
        properties: ["createDirectory", "showOverwriteConfirmation"]
      });
      if (showsavedialogResult.canceled) {
        return {
          success: false,
          cancelled: true
        };
      }
      const normalizeResult = path.normalize(showsavedialogResult.filePath);
      const dirnameResult = path.dirname(normalizeResult);
      await fs.mkdir(dirnameResult, {
        recursive: true
      });
      await fs.writeFile(normalizeResult, content, {
        encoding: "utf-8",
        flag: "w"
      });
      console.log("文件已保存: " + normalizeResult);
      return {
        success: true,
        filePath: normalizeResult
      };
    } catch (error) {
      console.error("保存文件失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("save-file", async (arg1, arg2) => {
    try {
      const {
        content: content,
        filename: v1,
        filters: v2
      } = arg2;
      const replaceResult = v1.replace(/[<>:"\/\\|?*]/g, "_");
      const joinResult = path.join(app.getPath("documents"), replaceResult);
      const showsavedialogResult = await dialog.showSaveDialog(mainWindow, {
        defaultPath: joinResult,
        filters: v2 || [{
          name: "所有文件",
          extensions: ["*"]
        }],
        properties: ["createDirectory", "showOverwriteConfirmation"]
      });
      if (showsavedialogResult.canceled) {
        return {
          success: false,
          error: "用户取消了保存操作"
        };
      }
      const normalizeResult = path.normalize(showsavedialogResult.filePath);
      const dirnameResult = path.dirname(normalizeResult);
      await fs.mkdir(dirnameResult, {
        recursive: true
      });
      await fs.writeFile(normalizeResult, content, {
        encoding: "utf-8",
        flag: "w"
      });
      console.log("文件已保存: " + normalizeResult);
      return {
        success: true,
        filePath: normalizeResult,
        message: "文件保存成功"
      };
    } catch (error) {
      console.error("保存文件失败:", error);
      return {
        success: false,
        error: "保存失败: " + error.message
      };
    }
  });
  ipcMain.handle("get-user-data-path", () => {
    try {
      return {
        success: true,
        path: app.getPath("userData")
      };
    } catch (error) {
      console.error("获取用户数据路径失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("get-file-paths", () => {
    try {
      const getpathResult = app.getPath("userData");
      const joinResult = path.join(getpathResult, "windsurf-app-config.json");
      const joinResult2 = path.join(getpathResult, "accounts.json");
      return {
        success: true,
        paths: {
          userDataPath: getpathResult,
          configFile: joinResult,
          accountsFile: joinResult2,
          platform: process.platform
        }
      };
    } catch (error) {
      console.error("获取文件路径失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("login-and-get-tokens", async (arg1, arg2) => {
    try {
      const mainnormalizegithubcredentialsResult = _mainNormalizeGithubCredentials(arg2);
      if (mainnormalizegithubcredentialsResult.inferred) {
        arg2 = {
          ...arg2,
          email: mainnormalizegithubcredentialsResult.email,
          password: mainnormalizegithubcredentialsResult.password,
          totpSecret: mainnormalizegithubcredentialsResult.totpSecret
        };
        await _mainPersistInferredGithubCredentials(arg2.id, arg2.email, arg2.password, arg2.totpSecret);
      }
      const {
        email: v1,
        password: v2,
        id: v3
      } = arg2;
      const v4 = arg2.idToken && (arg2.idToken.startsWith("auth1_") || arg2.idToken.startsWith("devin-session-token$"));
      if (!v1 || !v2 && !v4 && !arg2.totpSecret) {
        return {
          success: false,
          error: "邮箱/用户名或密码不能为空"
        };
      }
      if (v4) {
        console.log("[登录获取Token] 检测到 Devin 账号 " + v1 + "，已有有效 Token，跳过密码登录");
        return {
          success: true,
          account: {
            email: arg2.email,
            name: arg2.name || v1.split("@")[0],
            apiKey: arg2.apiKey || "",
            refreshToken: arg2.refreshToken || arg2.idToken,
            idToken: arg2.idToken,
            idTokenExpiresAt: arg2.idTokenExpiresAt || Date.now() + 1209600000,
            apiServerUrl: arg2.apiServerUrl || "",
            authMethod: "devin-auth"
          }
        };
      }
      if (arg2.totpSecret) {
        console.log("[登录获取Token] 检测到 GitHub 三段式账号 " + v1 + "，走 GitHub OAuth...");
        try {
          const mainlogingithubaccountfortokenResult = await _mainLoginGithubAccountForToken(v1, v2 || "", arg2.totpSecret, "登录获取Token:GitHub");
          if (!mainlogingithubaccountfortokenResult.success || !mainlogingithubaccountfortokenResult.account) {
            return {
              success: false,
              error: mainlogingithubaccountfortokenResult.error || "GitHub OAuth 登录失败"
            };
          }
          const obj = {
            success: true,
            account: {
              email: v1,
              ...mainlogingithubaccountfortokenResult.account
            }
          };
          if (obj.account) {
            const normalizeResult = path.normalize(ACCOUNTS_FILE);
            try {
              const readfileResult = await fs.readFile(normalizeResult, "utf-8");
              const parseResult = JSON.parse(readfileResult);
              const findindexResult = parseResult.findIndex(arg12 => arg12.id === v3 || arg12.email === v1);
              if (findindexResult !== -1) {
                parseResult[findindexResult] = {
                  ...parseResult[findindexResult],
                  ...obj.account,
                  id: parseResult[findindexResult].id,
                  createdAt: parseResult[findindexResult].createdAt,
                  group: parseResult[findindexResult].group,
                  note: parseResult[findindexResult].note,
                  totpSecret: parseResult[findindexResult].totpSecret,
                  apiKey: obj.account.apiKey || parseResult[findindexResult].apiKey || ""
                };
                await fs.writeFile(normalizeResult, JSON.stringify(parseResult, null, 2), "utf-8");
                console.log("[登录获取Token] GitHub 账号 " + v1 + " 的 Token 已更新到文件");
              }
            } catch (err) {
              console.warn("[登录获取Token] 写入账号文件失败:", err.message);
            }
          }
          return obj;
        } catch (err) {
          console.error("[登录获取Token] GitHub OAuth 异常:", err);
          return {
            success: false,
            error: "GitHub OAuth 异常: " + err.message
          };
        }
      }
      console.log("[登录获取Token] 开始为账号 " + v1 + " 获取 Token...");
      const AccountLogin = require(path.join(__dirname, "js", "accountLogin"));
      const loginBot = new AccountLogin();
      const logCallback = arg12 => {
        console.log("[登录获取Token] " + arg12);
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send("login-log", arg12);
        }
      };
      const loginandgettokensResult = await loginBot.loginAndGetTokens(arg2, logCallback);
      if (loginandgettokensResult.success && loginandgettokensResult.account) {
        const normalizeResult = path.normalize(ACCOUNTS_FILE);
        const readfileResult = await fs.readFile(normalizeResult, "utf-8");
        const parseResult = JSON.parse(readfileResult);
        const findindexResult = parseResult.findIndex(arg12 => arg12.id === v3 || arg12.email === v1);
        if (findindexResult !== -1) {
          parseResult[findindexResult] = {
            ...parseResult[findindexResult],
            ...loginandgettokensResult.account,
            id: parseResult[findindexResult].id,
            createdAt: parseResult[findindexResult].createdAt,
            group: parseResult[findindexResult].group,
            note: parseResult[findindexResult].note,
            apiKey: loginandgettokensResult.account.apiKey || parseResult[findindexResult].apiKey || ""
          };
          await fs.writeFile(normalizeResult, JSON.stringify(parseResult, null, 2), "utf-8");
          console.log("[登录获取Token] 账号 " + v1 + " 的 Token 已更新到文件");
        }
      }
      return loginandgettokensResult;
    } catch (error) {
      console.error("[登录获取Token] 失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("get-account-token", async (arg1, arg2) => {
    try {
      const mainnormalizegithubcredentialsResult = _mainNormalizeGithubCredentials(arg2);
      if (mainnormalizegithubcredentialsResult.inferred) {
        arg2 = {
          ...arg2,
          email: mainnormalizegithubcredentialsResult.email,
          password: mainnormalizegithubcredentialsResult.password,
          totpSecret: mainnormalizegithubcredentialsResult.totpSecret
        };
        await _mainPersistInferredGithubCredentials(arg2.id, arg2.email, arg2.password, arg2.totpSecret);
      }
      const {
        email: v1,
        password: v2
      } = arg2;
      const v3 = arg2.idToken && (arg2.idToken.startsWith("auth1_") || arg2.idToken.startsWith("devin-session-token$"));
      if (!v1 || !v2 && !v3 && !arg2.totpSecret) {
        return {
          success: false,
          error: "邮箱/用户名或密码不能为空"
        };
      }
      if (v3) {
        console.log("[Token获取] 检测到 Devin 账号 " + v1 + "，已有有效 Token，跳过密码登录");
        const obj = {
          email: arg2.email || "",
          name: arg2.name || v1.split("@")[0],
          apiKey: arg2.apiKey || "",
          refreshToken: arg2.refreshToken || arg2.idToken,
          idToken: arg2.idToken,
          idTokenExpiresAt: arg2.idTokenExpiresAt || Date.now() + 1209600000,
          apiServerUrl: arg2.apiServerUrl || "",
          authMethod: "devin-auth"
        };
        return {
          success: true,
          token: obj.apiKey,
          email: obj.email,
          password: "",
          username: obj.name,
          apiKey: obj.apiKey,
          refreshToken: obj.refreshToken,
          authMethod: obj.authMethod,
          account: obj
        };
      }
      if (arg2.totpSecret) {
        console.log("[Token获取] 检测到 GitHub 三段式账号 " + v1 + "，走 GitHub OAuth 流程...");
        try {
          const mainlogingithubaccountfortokenResult = await _mainLoginGithubAccountForToken(v1, v2 || "", arg2.totpSecret, "Token获取:GitHub");
          if (!mainlogingithubaccountfortokenResult.success || !mainlogingithubaccountfortokenResult.account) {
            return {
              success: false,
              error: mainlogingithubaccountfortokenResult.error || "GitHub OAuth 登录失败"
            };
          }
          const parseResult = JSON.parse(JSON.stringify({
            ...mainlogingithubaccountfortokenResult.account,
            email: v1,
            apiKey: mainlogingithubaccountfortokenResult.account.apiKey || ""
          }));
          return {
            success: true,
            token: parseResult.apiKey,
            email: parseResult.email,
            password: v2,
            username: parseResult.name,
            apiKey: parseResult.apiKey,
            refreshToken: parseResult.refreshToken,
            authMethod: parseResult.authMethod,
            account: parseResult
          };
        } catch (err) {
          console.error("[Token获取] GitHub OAuth 异常:", err);
          return {
            success: false,
            error: "GitHub OAuth 异常: " + err.message
          };
        }
      }
      console.log("开始获取账号 " + v1 + " 的token...");
      console.log("当前平台: " + process.platform);
      const AccountLogin = require(path.join(__dirname, "js", "accountLogin"));
      const loginBot = new AccountLogin();
      const logCallback = arg12 => {
        console.log("[Token获取] " + arg12);
      };
      const loginandgettokensResult = await loginBot.loginAndGetTokens({
        email: v1,
        password: v2
      }, logCallback);
      if (loginandgettokensResult.success && loginandgettokensResult.account) {
        const parseResult = JSON.parse(JSON.stringify({
          email: loginandgettokensResult.account.email || "",
          name: loginandgettokensResult.account.name || "",
          apiKey: loginandgettokensResult.account.apiKey || "",
          refreshToken: loginandgettokensResult.account.refreshToken || "",
          idToken: loginandgettokensResult.account.idToken || "",
          idTokenExpiresAt: loginandgettokensResult.account.idTokenExpiresAt || 0,
          apiServerUrl: loginandgettokensResult.account.apiServerUrl || "",
          authMethod: loginandgettokensResult.account.authMethod || ""
        }));
        return {
          success: true,
          token: parseResult.apiKey,
          email: parseResult.email,
          password: v2,
          username: parseResult.name,
          apiKey: parseResult.apiKey,
          refreshToken: parseResult.refreshToken,
          authMethod: parseResult.authMethod,
          account: parseResult
        };
      }
      return loginandgettokensResult;
    } catch (error) {
      console.error("获取token失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  let updateManager = null;
  function ensureUpdateManager() {
    if (!updateManager) {
      const UpdateManager = require(path.join(__dirname, "js", "updateManager"));
      updateManager = new UpdateManager();
    }
    return updateManager;
  }
  ipcMain.handle("check-for-updates", async () => {
    try {
      ensureUpdateManager();
      const checkforupdatesResult = await updateManager.checkForUpdates();
      return checkforupdatesResult;
    } catch (error) {
      console.error("[版本检查] 失败:", error);
      return {
        success: false,
        hasUpdate: false,
        currentVersion: app.getVersion(),
        latestVersion: null,
        error: error.message
      };
    }
  });
  ipcMain.handle("get-app-version", () => {
    return app.getVersion();
  });
  ipcMain.handle("download-update-file", async (arg1, arg2) => {
    try {
      ensureUpdateManager();
      const v1 = arg12 => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send("download-update-progress", arg12);
        }
      };
      const downloadupdatefileResult = await updateManager.downloadUpdateFile(arg2, v1);
      return downloadupdatefileResult;
    } catch (error) {
      console.error("[下载更新] 失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("quit-app", () => {
    console.log("[退出应用] 收到退出请求，准备退出...");
    setImmediate(() => {
      app.quit();
    });
    return {
      success: true
    };
  });
  ipcMain.handle("run-installer", async (arg1, arg2) => {
    try {
      if (!arg2) {
        return {
          success: false,
          error: "安装程序路径为空",
          solution: "请重新下载安装包"
        };
      }
      const fs = require("fs");
      if (!fs.existsSync(arg2)) {
        return {
          success: false,
          error: "安装程序文件不存在",
          solution: "文件可能被杀毒软件删除或移动，请检查下载文件夹或重新下载",
          errorType: "FILE_NOT_FOUND"
        };
      }
      const statsyncResult = fs.statSync(arg2);
      if (statsyncResult.size < 102400) {
        return {
          success: false,
          error: "安装包文件可能不完整",
          solution: "文件大小异常，可能下载不完整或被杀毒软件修改，请重新下载",
          errorType: "FILE_INCOMPLETE"
        };
      }
      if (process.platform === "win32") {
        try {
          const opensyncResult = fs.openSync(arg2, "r");
          fs.closeSync(opensyncResult);
        } catch (lockError) {
          if (lockError.code === "EBUSY" || lockError.code === "EACCES") {
            return {
              success: false,
              error: "安装包文件正在被其他程序使用",
              solution: "请关闭可能正在扫描此文件的杀毒软件，或稍等几秒后重试",
              errorType: "FILE_LOCKED"
            };
          }
        }
      }
      console.log("[运行安装程序] 开始运行: " + arg2);
      const osType = process.platform;
      let launchSuccess = false;
      let lastError = "";
      if (osType === "win32") {
        try {
          console.log("[运行安装程序] 尝试使用 shell.openPath 启动...");
          const openpathResult = await shell.openPath(arg2);
          if (openpathResult === "") {
            console.log("[运行安装程序] shell.openPath 启动成功");
            launchSuccess = true;
          } else {
            console.warn("[运行安装程序] shell.openPath 返回错误:", openpathResult);
            lastError = openpathResult;
          }
        } catch (shellError) {
          console.warn("[运行安装程序] shell.openPath 异常:", shellError.message);
          lastError = shellError.message;
        }
        if (!launchSuccess) {
          console.log("[运行安装程序] 尝试使用 start 命令启动...");
          const {
            exec: childProcess
          } = require("child_process");
          const v1 = "start \"\" \"" + arg2 + "\"";
          await new Promise(arg12 => {
            childProcess(v1, {
              shell: true,
              windowsHide: false
            }, error => {
              if (error) {
                console.error("[运行安装程序] start 命令错误:", error);
                lastError = error.message;
              } else {
                console.log("[运行安装程序] start 命令执行成功");
                launchSuccess = true;
              }
              arg12();
            });
          });
        }
        await new Promise(arg12 => setTimeout(arg12, 2000));
        if (!launchSuccess) {
          console.error("[运行安装程序] 所有启动方法都失败");
          let str = "";
          let errorType = "LAUNCH_FAILED";
          if (lastError.includes("denied") || lastError.includes("permission") || lastError.includes("access")) {
            str = "可能原因：权限不足\n\n解决方法：\n1. 右键点击安装包，选择\"以管理员身份运行\"\n2. 或者将安装包移动到桌面后再运行";
            errorType = "PERMISSION_DENIED";
          } else if (lastError.includes("virus") || lastError.includes("threat") || lastError.includes("blocked")) {
            str = "可能原因：被杀毒软件拦截\n\n解决方法：\n1. 暂时关闭杀毒软件后重试\n2. 或在杀毒软件中将安装包添加到信任列表\n3. Windows Defender 用户可在\"病毒和威胁防护\"中允许此文件";
            errorType = "ANTIVIRUS_BLOCKED";
          } else {
            str = "可能原因：\n• 杀毒软件拦截了安装程序\n• Windows SmartScreen 阻止了运行\n• 需要管理员权限\n\n解决方法：\n1. 打开下载文件夹，找到安装包\n2. 右键点击安装包，选择\"以管理员身份运行\"\n3. 如果提示\"Windows 已保护你的电脑\"，点击\"更多信息\"→\"仍要运行\"\n4. 如有杀毒软件弹窗，请选择\"允许\"或\"信任\"";
          }
          return {
            success: false,
            error: "无法自动启动安装程序",
            solution: str,
            errorType: errorType,
            installerPath: arg2
          };
        }
        console.log("[运行安装程序] 安装程序已成功启动");
      } else if (osType === "darwin") {
        try {
          const openpathResult = await shell.openPath(arg2);
          if (openpathResult === "") {
            launchSuccess = true;
          } else {
            lastError = openpathResult;
          }
        } catch (err) {
          console.warn("[运行安装程序] macOS shell.openPath 失败:", err.message);
          lastError = err.message;
        }
        if (!launchSuccess) {
          const {
            spawn: childProcess
          } = require("child_process");
          const childprocessResult = childProcess("open", [arg2], {
            detached: true,
            stdio: "ignore"
          });
          childprocessResult.unref();
          launchSuccess = true;
        }
        if (!launchSuccess) {
          return {
            success: false,
            error: "无法启动安装程序",
            solution: "请打开访达(Finder)，在下载文件夹中找到安装包双击运行。如提示\"无法打开\"，请在\"系统偏好设置\"→\"安全性与隐私\"中允许运行。",
            errorType: "MACOS_BLOCKED"
          };
        }
      } else {
        try {
          const openpathResult = await shell.openPath(arg2);
          if (openpathResult === "") {
            launchSuccess = true;
          }
        } catch (err) {
          console.warn("[运行安装程序] Linux shell.openPath 失败:", err.message);
        }
        if (!launchSuccess) {
          const {
            spawn: childProcess
          } = require("child_process");
          const childprocessResult = childProcess("xdg-open", [arg2], {
            detached: true,
            stdio: "ignore"
          });
          childprocessResult.unref();
          launchSuccess = true;
        }
      }
      console.log("[运行安装程序] 安装程序已启动");
      return {
        success: true,
        message: "安装程序已启动，请按照提示完成安装"
      };
    } catch (error) {
      console.error("[运行安装程序] 失败:", error);
      return {
        success: false,
        error: "启动安装程序时发生错误: " + error.message,
        solution: "请手动打开下载文件夹，找到安装包后右键选择\"以管理员身份运行\"",
        errorType: "UNKNOWN_ERROR"
      };
    }
  });
  ipcMain.handle("open-folder-in-explorer", async (arg1, arg2) => {
    try {
      if (!arg2) {
        return {
          success: false,
          error: "文件路径为空"
        };
      }
      shell.showItemInFolder(arg2);
      return {
        success: true
      };
    } catch (error) {
      console.error("[打开文件夹] 失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  const AnnouncementManager = require("./js/announcementManager");
  let announcementManager;
  const ensureAnnouncementManager = () => {
    if (!announcementManager) {
      const getpathResult = app.getPath("userData");
      announcementManager = new AnnouncementManager(getpathResult);
    }
    return announcementManager;
  };
  ipcMain.handle("get-announcements", async (arg1, arg2) => {
    try {
      ensureAnnouncementManager();
      const getannouncementsResult = await announcementManager.getAnnouncements(arg2);
      return getannouncementsResult;
    } catch (error) {
      console.error("获取公告失败:", error);
      return {
        success: false,
        message: error.message
      };
    }
  });
  ipcMain.handle("mark-announcement-read", async (arg1, arg2) => {
    try {
      ensureAnnouncementManager();
      announcementManager.markAsRead(arg2);
      return {
        success: true
      };
    } catch (error) {
      console.error("标记公告已读失败:", error);
      return {
        success: false,
        message: error.message
      };
    }
  });
  ipcMain.handle("mark-announcement-dismissed", async (arg1, arg2) => {
    try {
      ensureAnnouncementManager();
      announcementManager.markAsDismissed(arg2);
      return {
        success: true
      };
    } catch (error) {
      console.error("标记公告已关闭失败:", error);
      return {
        success: false,
        message: error.message
      };
    }
  });
  ipcMain.handle("is-announcement-dismissed", async (arg1, arg2) => {
    try {
      ensureAnnouncementManager();
      const isdismissedResult = announcementManager.isDismissed(arg2);
      return {
        success: true,
        data: isdismissedResult
      };
    } catch (error) {
      console.error("检查公告关闭状态失败:", error);
      return {
        success: false,
        message: error.message
      };
    }
  });
  ipcMain.handle("get-unread-announcements-count", async () => {
    try {
      ensureAnnouncementManager();
      const getunreadcountResult = announcementManager.getUnreadCount();
      return {
        success: true,
        data: getunreadcountResult
      };
    } catch (error) {
      console.error("获取未读公告数量失败:", error);
      return {
        success: false,
        message: error.message
      };
    }
  });
  ipcMain.handle("clear-announcements-cache", async () => {
    try {
      ensureAnnouncementManager();
      const clearallResult = announcementManager.clearAll();
      return {
        success: clearallResult,
        message: clearallResult ? "缓存已清除" : "清除失败"
      };
    } catch (error) {
      console.error("清除公告缓存失败:", error);
      return {
        success: false,
        message: error.message
      };
    }
  });
  const PaymentManager = require("./js/paymentManager");
  let paymentManager;
  const ensurePaymentManager = () => {
    if (!paymentManager) {
      paymentManager = new PaymentManager();
    }
    return paymentManager;
  };
  ipcMain.handle("create-payment-order", async (arg1, type) => {
    try {
      ensurePaymentManager();
      return await paymentManager.createOrder(type);
    } catch (error) {
      console.error("创建订单失败:", error);
      return {
        success: false,
        message: error.message
      };
    }
  });
  ipcMain.handle("check-payment-status", async (arg1, arg2) => {
    try {
      ensurePaymentManager();
      return await paymentManager.checkStatus(arg2);
    } catch (error) {
      console.error("查询订单状态失败:", error);
      return {
        success: false,
        message: error.message
      };
    }
  });
  ipcMain.handle("get-payment-products", async () => {
    try {
      ensurePaymentManager();
      return await paymentManager.getProducts();
    } catch (error) {
      console.error("获取商品列表失败:", error);
      return {
        success: false,
        message: error.message
      };
    }
  });
  ipcMain.handle("get-payment-notice", async () => {
    try {
      ensurePaymentManager();
      return await paymentManager.getNotice();
    } catch (error) {
      console.error("获取购买提示失败:", error);
      return {
        success: false,
        message: error.message
      };
    }
  });
  function registerAccountSwitchShortcut(arg1) {
    console.log("[快捷键] 快捷键功能由插件实现，主软件不注册全局快捷键");
    globalShortcut.unregisterAll();
    if (arg1 && arg1.enabled && arg1.key) {
      console.log("[快捷键] 快捷键配置已同步到插件: " + arg1.key);
    }
  }
  ipcMain.handle("update-shortcut-config", async (arg1, arg2) => {
    console.log("[快捷键] 收到快捷键配置更新（仅同步到插件）:", arg2);
    return {
      success: true,
      message: "快捷键配置已同步到插件"
    };
  });
  app.on("will-quit", () => {
    globalShortcut.unregisterAll();
  });
  let pluginManagerInstance = null;
  function ensurePluginManagerInstance() {
    if (!pluginManagerInstance) {
      try {
        const requireResult = require(path.join(__dirname, "js", "pluginManager"));
        const v1 = requireResult.PluginManagerClass || requireResult;
        if (typeof v1 === "function") {
          pluginManagerInstance = new v1();
        } else {
          console.error("[规则管理] 无法找到 PluginManagerClass:", requireResult);
        }
      } catch (err) {
        console.error("[规则管理] 加载 pluginManager 失败:", err);
      }
    }
    return pluginManagerInstance;
  }
  ipcMain.handle("save-rule-with-level", async (arg1, arg2, arg3, arg4) => {
    try {
      const ensurepluginmanagerinstanceResult = ensurePluginManagerInstance();
      if (!ensurepluginmanagerinstanceResult) {
        throw new Error("PluginManager 未初始化");
      }
      const RuleManager = require(path.join(__dirname, "js", "ruleManager"));
      const rulemanager = new RuleManager(ensurepluginmanagerinstanceResult);
      let str = "projectRule";
      if (arg4 === "system") {
        str = "systemRule";
      } else if (arg4 === "askcontinue") {
        str = "askContinueRule";
      }
      const obj = {
        ...arg3,
        id: arg2,
        level: arg4,
        updatedAt: new Date().toISOString()
      };
      const updateruleResult = await rulemanager.updateRule(str, obj);
      if (updateruleResult.success) {
        console.log("[规则管理] 规则已保存。来源ID: " + arg2 + " -> 目标键: " + str + " (级别: " + arg4 + ")");
        return {
          ...updateruleResult,
          targetKey: str
        };
      }
      return updateruleResult;
    } catch (error) {
      console.error("[规则管理] 保存规则失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("get-rule-config", async arg1 => {
    try {
      const ensurepluginmanagerinstanceResult = ensurePluginManagerInstance();
      if (!ensurepluginmanagerinstanceResult) {
        throw new Error("PluginManager 未初始化");
      }
      const RuleManager = require(path.join(__dirname, "js", "ruleManager"));
      const rulemanager = new RuleManager(ensurepluginmanagerinstanceResult);
      const loadrulesResult = await rulemanager.loadRules();
      return {
        success: true,
        projectRuleId: loadrulesResult.projectRule?.id || null,
        systemRuleId: loadrulesResult.systemRule?.id || null,
        askContinueRuleId: loadrulesResult.askContinueRule?.id || null
      };
    } catch (error) {
      console.error("[规则管理] 获取规则配置失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("remove-rule-level", async (arg1, arg2, arg3) => {
    try {
      const ensurepluginmanagerinstanceResult = ensurePluginManagerInstance();
      if (!ensurepluginmanagerinstanceResult) {
        throw new Error("PluginManager 未初始化");
      }
      const RuleManager = require(path.join(__dirname, "js", "ruleManager"));
      const rulemanager = new RuleManager(ensurepluginmanagerinstanceResult);
      let str = "projectRule";
      if (arg3 === "system") {
        str = "systemRule";
      } else if (arg3 === "askcontinue") {
        str = "askContinueRule";
      }
      const loadrulesResult = await rulemanager.loadRules();
      if (loadrulesResult[str]?.id === arg2) {
        loadrulesResult[str] = null;
        const saverulesResult = await rulemanager.saveRules(loadrulesResult);
        if (saverulesResult.success) {
          console.log("[规则管理] 已取消规则级别。规则ID: " + arg2 + ", 级别: " + arg3);
        }
        return saverulesResult;
      } else {
        return {
          success: false,
          error: "规则与当前级别不匹配"
        };
      }
    } catch (error) {
      console.error("[规则管理] 取消规则级别失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("sync-advanced-conversation-rules", async () => {
    try {
      const ensurepluginmanagerinstanceResult = ensurePluginManagerInstance();
      if (!ensurepluginmanagerinstanceResult) {
        throw new Error("PluginManager 未初始化");
      }
      const syncadvancedconversationrulesResult = await ensurepluginmanagerinstanceResult.syncAdvancedConversationRules();
      console.log("[高级对话规则] 同步结果:", syncadvancedconversationrulesResult);
      return syncadvancedconversationrulesResult;
    } catch (error) {
      console.error("[高级对话规则] 同步失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("remove-advanced-conversation-rules", async () => {
    try {
      const ensurepluginmanagerinstanceResult = ensurePluginManagerInstance();
      if (!ensurepluginmanagerinstanceResult) {
        throw new Error("PluginManager 未初始化");
      }
      const removeadvancedconversationrulesResult = await ensurepluginmanagerinstanceResult.removeAdvancedConversationRules();
      console.log("[高级对话规则] 移除结果:", removeadvancedconversationrulesResult);
      return removeadvancedconversationrulesResult;
    } catch (error) {
      console.error("[高级对话规则] 移除失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  });
  ipcMain.handle("ensure-auth1-token", async (arg1, arg2) => {
    let v3;
    let v4;
    if (typeof arg2 === "string") {
      v3 = arg2;
      v4 = false;
    } else {
      v3 = arg2?.accountId;
      v4 = arg2?.forceRefresh === true;
    }
    if (!v3) {
      return {
        success: false,
        reasonCode: "no-account",
        error: "账号 ID 为空"
      };
    }
    return await accountsFileLock.acquire(async () => {
      try {
        const readaccountssafeResult = await readAccountsSafe();
        if (!readaccountssafeResult.success) {
          return readaccountssafeResult;
        }
        const {
          accounts: v1,
          filePath: v2
        } = readaccountssafeResult;
        const findindexResult = v1.findIndex(arg12 => arg12.id === v3);
        if (findindexResult === -1) {
          return {
            success: false,
            reasonCode: "no-account",
            error: "账号不存在"
          };
        }
        const findindexresult = v1[findindexResult];
        if (!v4) {
          const findResult2 = [findindexresult.devinAuth1Token, findindexresult.auth1Token, findindexresult.devin_auth1_token, findindexresult.refreshToken, findindexresult.idToken].find(arg12 => !!arg12 && typeof arg12 === "string" && arg12.startsWith("auth1_"));
          if (findResult2) {
            return {
              success: true,
              auth1Token: findResult2,
              source: "cached"
            };
          }
        }
        if (!findindexresult.password) {
          return {
            success: false,
            reasonCode: "no-password-session-only",
            error: "账号导入时未保存密码，且仅有短期会话凭证，无法自动续凭"
          };
        }
        console.log("[ensure-auth1-token] " + findindexresult.email + " 尝试密码登录" + (v4 ? "(强刷)" : ""));
        const AccountLogin = require(path.join(__dirname, "js", "accountLogin"));
        const loginBot = new AccountLogin();
        let loginResult;
        try {
          loginResult = await loginBot.loginAndGetTokens({
            email: findindexresult.email,
            password: findindexresult.password
          }, arg12 => console.log("[ensure-auth1-token:" + findindexresult.email + "] " + arg12));
        } catch (err) {
          return {
            success: false,
            reasonCode: "exception",
            error: "登录异常: " + (err.message || String(err))
          };
        }
        if (!loginResult || !loginResult.success || !loginResult.account) {
          return {
            success: false,
            reasonCode: "login-failed",
            error: loginResult?.error || "登录失败"
          };
        }
        const account = loginResult.account;
        const findResult = [account.idToken, account.refreshToken].find(arg12 => !!arg12 && typeof arg12 === "string" && arg12.startsWith("auth1_"));
        if (!findResult) {
          return {
            success: false,
            reasonCode: "no-auth1-from-login",
            error: "登录成功但拿到的是 Firebase 凭证，该账号无法领取套餐"
          };
        }
        v1[findindexResult] = {
          ...v1[findindexResult],
          devinAuth1Token: findResult,
          authProvider: "devin",
          authMethod: account.authMethod || "devin-auth",
          idToken: account.idToken || v1[findindexResult].idToken,
          refreshToken: account.refreshToken || v1[findindexResult].refreshToken,
          idTokenExpiresAt: account.idTokenExpiresAt || v1[findindexResult].idTokenExpiresAt,
          updatedAt: new Date().toISOString()
        };
        await writeAndSyncAccounts(v1, v2);
        console.log("[ensure-auth1-token] " + findindexresult.email + " 已写回新 auth1_ 凭证");
        return {
          success: true,
          auth1Token: findResult,
          source: "login"
        };
      } catch (error) {
        console.error("[ensure-auth1-token] 异常:", error);
        return {
          success: false,
          reasonCode: "exception",
          error: error.message || String(error)
        };
      }
    });
  });
  ipcMain.handle("devin-api-request", async (arg1, {
    method: arg2,
    url: arg3,
    headers: arg4,
    data: arg5,
    timeout: arg6
  }) => {
    const axios = require("axios");
    try {
      const requestResult = await axios.request({
        method: arg2 || "GET",
        url: arg3,
        headers: arg4,
        data: arg5,
        timeout: arg6 || 45000,
        proxy: false,
        validateStatus: arg12 => arg12 < 500
      });
      return {
        ok: requestResult.status >= 200 && requestResult.status < 300,
        status: requestResult.status,
        data: requestResult.data
      };
    } catch (err) {
      if (err.response) {
        return {
          ok: false,
          status: err.response.status,
          data: err.response.data
        };
      }
      return {
        ok: false,
        status: 0,
        data: err.message || String(err)
      };
    }
  });
  ipcMain.handle("proxy-http-request", async (arg1, {
    method: arg2,
    url: arg3,
    headers: arg4,
    data: arg5,
    timeout: arg6,
    responseType: arg7
  }) => {
    const axios = require("axios");
    try {
      const requestResult = await axios.request({
        method: arg2 || "POST",
        url: arg3,
        headers: arg4,
        data: arg7 === "arraybuffer" && arg5 && arg5.type === "Buffer" ? Buffer.from(arg5.data) : arg5,
        timeout: arg6 || 30000,
        proxy: false,
        responseType: arg7 || "json",
        validateStatus: () => true
      });
      let data = requestResult.data;
      if (arg7 === "arraybuffer" && Buffer.isBuffer(data)) {
        data = {
          type: "Buffer",
          data: Array.from(data)
        };
      }
      return {
        ok: requestResult.status >= 200 && requestResult.status < 300,
        status: requestResult.status,
        data: data
      };
    } catch (err) {
      if (err.response) {
        let data = err.response.data;
        if (arg7 === "arraybuffer" && Buffer.isBuffer(data)) {
          data = {
            type: "Buffer",
            data: Array.from(data)
          };
        }
        return {
          ok: false,
          status: err.response.status,
          data: data
        };
      }
      return {
        ok: false,
        status: 0,
        data: err.message || String(err)
      };
    }
  });
}
module.exports = {
  accountsFileLock: accountsFileLock
};