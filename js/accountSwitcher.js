// accountSwitcher.js - Windsurf 账号切换模块
// 独立模块，支持跨平台（Windows/Mac/Linux）

// 检测是否在渲染进程环境中运行（通过 <script> 标签加载）
const isRendererProcess = typeof window !== 'undefined' && typeof window.ipcRenderer !== 'undefined';

// 使用 try-catch 保护模块导入，避免在渲染进程中因模块加载失败导致脚本中止
let app, safeStorage, path, fs, fsSync, uuidv4, crypto, execSync, WindsurfPatchService;

// 获取 CONSTANTS：优先使用 window.CONSTANTS（渲染进程），否则使用 require（主进程）
// 避免重复声明：由于 index.html 中已经用 const CONSTANTS 声明了全局变量，
// 这里不能再声明 CONSTANTS，而是创建一个局部变量作为引用
let accountSwitcherConstants;
try {
  // 在渲染进程中，CONSTANTS 已经通过 window.CONSTANTS 加载（由 index.html 声明）
  if (typeof window !== 'undefined' && window.CONSTANTS) {
    accountSwitcherConstants = window.CONSTANTS;
  } else {
    // 在主进程中，使用 require 加载
    accountSwitcherConstants = require('./constants');
  }
} catch (constantsError) {
  // 如果都失败，尝试 require（兼容旧代码）
  try {
    accountSwitcherConstants = require('./constants');
  } catch (e) {
    console.warn('[accountSwitcher] 无法加载 CONSTANTS:', e.message);
    accountSwitcherConstants = {};
  }
}

// 在渲染进程中，CONSTANTS 已经由 index.html 声明，直接使用全局 CONSTANTS
// 在主进程中，CONSTANTS 可能不存在，需要使用 accountSwitcherConstants
// 为了兼容两种情况，我们创建一个辅助函数来获取 CONSTANTS
// 但由于代码中直接使用 CONSTANTS，我们需要确保它在作用域中可用
// 解决方案：如果全局 CONSTANTS 不存在（主进程），则设置 window.CONSTANTS
// 如果已存在（渲染进程），则不修改，直接使用
if (typeof window !== 'undefined' && !window.CONSTANTS && accountSwitcherConstants) {
  window.CONSTANTS = accountSwitcherConstants;
}

// 注意：由于 index.html 中已经声明了 const CONSTANTS，这里不能再声明
// 在渲染进程中，CONSTANTS 已经作为全局变量存在，代码中可以直接使用
// 在主进程中，需要确保 CONSTANTS 可用（通过 window.CONSTANTS 或 accountSwitcherConstants）
// 代码中使用 CONSTANTS 的地方，在渲染进程中会使用全局 CONSTANTS，在主进程中需要检查

try {
  const electron = require('electron');
  app = electron.app;
  safeStorage = electron.safeStorage;
  path = require('path');
  fs = require('fs').promises;
  fsSync = require('fs'); // 同步方法用于检查文件是否存在
  const uuid = require('uuid');
  uuidv4 = uuid.v4;
  crypto = require('crypto');
  const childProcess = require('child_process');
  execSync = childProcess.execSync;
  // 加载补丁服务模块
  WindsurfPatchService = require('./windsurfPatchService');
} catch (moduleError) {
  // 在渲染进程中，某些模块可能不可用，这是正常的
  console.log('[accountSwitcher] 模块加载信息:', moduleError.message);
}

// 操作日志模块（参考 chaogei 项目的 OperationLog 系统）
let OperationLogger, OperationType;
try {
  const loggerModule = require('./operationLogger');
  OperationLogger = loggerModule.OperationLogger;
  OperationType = loggerModule.OperationType;
} catch (e) {
  // 日志模块加载失败不影响核心功能
  console.log('[accountSwitcher] 操作日志模块加载跳过:', e.message);
}

/**
 * HTTP 连接池自愈管理器（参考 chaogei 项目的 GLOBAL_HTTP_CLIENT 机制）
 * 连续失败达到阈值后自动重建 axios 实例，清理可能的 keep-alive 僵死连接
 */
class ResilientHttpClient {
  // 当前 axios 实例
  static _instance = null;
  // 连续失败计数器
  static _consecutiveFailures = 0;
  // 连续失败阈值，达到后自动重建客户端
  static FAILURE_THRESHOLD = 3;

  /**
   * 获取 axios 实例（自动管理生命周期）
   */
  static getClient() {
    if (!this._instance) {
      this._instance = this._createClient();
    }
    return this._instance;
  }

  /**
   * 创建新的 axios 实例（带拦截器）
   */
  static _createClient() {
    let axios;
    try {
      axios = require('axios');
    } catch (e) {
      console.warn('[HttpClient] axios 加载失败:', e.message);
      return null;
    }

    const client = axios.create({
      timeout: 30000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36'
      }
    });

    // 响应拦截器：追踪连续失败次数
    client.interceptors.response.use(
      (response) => {
        // 请求成功，重置计数器
        if (this._consecutiveFailures > 0) {
          console.log(`[HttpClient] 请求成功，重置失败计数器 (之前连续失败 ${this._consecutiveFailures} 次)`);
        }
        this._consecutiveFailures = 0;
        return response;
      },
      (error) => {
        this._consecutiveFailures++;
        console.log(`[HttpClient] 请求失败 (连续 ${this._consecutiveFailures}/${this.FAILURE_THRESHOLD}): ${error.code || error.message}`);

        // 达到阈值，自动重建客户端
        if (this._consecutiveFailures >= this.FAILURE_THRESHOLD) {
          console.log('[HttpClient] 连续失败达到阈值，重建 HTTP 客户端');
          this.rebuild();
        }

        return Promise.reject(error);
      }
    );

    console.log('[HttpClient] HTTP 客户端已创建');
    return client;
  }

  /**
   * 重建客户端（清理旧连接）
   */
  static rebuild() {
    this._instance = null;
    this._consecutiveFailures = 0;
    console.log('[HttpClient] HTTP 客户端已重建，失败计数器已重置');
  }
}

/**
 * Windsurf 路径检测器
 */
class WindsurfPathDetector {
  /**
   * 获取用户主目录（兼容 Electron 和 Node.js）
   */
  static getHomeDir() {
    try {
      // 尝试使用 Electron 的 app.getPath
      if (typeof app !== 'undefined' && app.getPath) {
        return app.getPath('home');
      }
    } catch (error) {
      // Electron 不可用
    }

    // 使用 Node.js 的 os.homedir()
    const os = require('os');
    return os.homedir();
  }

  /**
   * 获取 AppData 路径（兼容 Electron 和 Node.js）
   */
  static getAppDataDir() {
    try {
      // 尝试使用 Electron 的 app.getPath
      if (typeof app !== 'undefined' && app.getPath) {
        return app.getPath('appData');
      }
    } catch (error) {
      // Electron 不可用
    }

    // 使用 Node.js 方式
    const os = require('os');
    const homeDir = os.homedir();

    if (process.platform === 'win32') {
      return path.join(homeDir, 'AppData', 'Roaming');
    } else if (process.platform === 'darwin') {
      return path.join(homeDir, 'Library', 'Application Support');
    } else {
      return path.join(homeDir, '.config');
    }
  }

  /**
   * 解析 Windsurf 用户数据目录（带多级候选）
   * 优先返回第一个存在的目录；若都不存在，返回最合理的默认候选（不抛错）
   * 内部使用懒加载的 envPaths 工具，加载失败会退回到内置逻辑
   * @private
   */
  static _resolveWindsurfUserDataDir() {
    // 尝试使用共用的 envPaths 工具（存在即用，异常走兜底）
    try {
      // 在 renderer/preload 环境也能正常加载
      const envPaths = require('./envPaths');
      if (envPaths && typeof envPaths.resolveProductUserData === 'function') {
        return envPaths.resolveProductUserData('Windsurf').dir;
      }
    } catch (_) { /* 工具不可用则走下方内置兜底 */ }

    // 内置兜底：分平台构造候选列表，第一个存在的优先
    const home = this.getHomeDir();
    const candidates = [];
    const platform = process.platform;
    if (platform === 'win32') {
      candidates.push(path.join(this.getAppDataDir(), 'Windsurf'));
    } else if (platform === 'darwin') {
      candidates.push(path.join(home, 'Library', 'Application Support', 'Windsurf'));
    } else {
      // Linux: XDG_CONFIG_HOME 优先，其次 ~/.config
      const xdg = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
      candidates.push(path.join(xdg, 'Windsurf'));
    }
    try {
      const fsSync = require('fs');
      for (const c of candidates) {
        if (fsSync.existsSync(c)) return c;
      }
    } catch (_) { /* 忽略 */ }
    // 都不存在时返回首选候选
    return candidates[0];
  }

  /**
   * 获取 Windsurf 数据库路径
   */
  static getDBPath() {
    return path.join(this._resolveWindsurfUserDataDir(), 'User', 'globalStorage', 'state.vscdb');
  }

  /**
   * 获取 Windsurf 用户数据目录
   */
  static getUserDataPath() {
    return this._resolveWindsurfUserDataDir();
  }

  /**
   * 获取 Local State 路径
   */
  static getLocalStatePath() {
    return path.join(this._resolveWindsurfUserDataDir(), 'Local State');
  }

  /**
   * 获取 storage.json 路径
   */
  static getStorageJsonPath() {
    return path.join(this._resolveWindsurfUserDataDir(), 'User', 'globalStorage', 'storage.json');
  }

  /**
   * 检查 Windsurf 是否已安装
   */
  static async isInstalled() {
    try {
      const dbPath = this.getDBPath();
      await fs.access(dbPath);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * 启动 Windsurf
   */
  static async startWindsurf() {
    const { exec } = require('child_process');
    const { promisify } = require('util');
    const execAsync = promisify(exec);

    try {
      console.log('[启动 Windsurf] 开始启动...');

      if (process.platform === 'win32') {
        await this.startWindsurfWindows(execAsync);
      } else if (process.platform === 'darwin') {
        await this.startWindsurfMacOS(execAsync);
      } else {
        throw new Error('不支持的操作系统');
      }

      // 验证启动是否成功（等待最多 10 秒，Windows启动较慢）
      console.log('[启动 Windsurf] 验证启动状态...');
      const maxAttempts = process.platform === 'win32' ? 10 : 5;

      for (let i = 0; i < maxAttempts; i++) {
        await new Promise(resolve => setTimeout(resolve, 1000));
        if (await this.isRunning()) {
          console.log(`[启动 Windsurf] 启动成功并已验证 (耗时: ${i + 1}秒)`);
          return true;
        }
        console.log(`[启动 Windsurf] 等待启动... (${i + 1}/${maxAttempts})`);
      }

      console.warn('[启动 Windsurf] 无法验证启动状态，但命令已执行');
      console.warn('[启动 Windsurf] Windsurf 可能正在后台启动，请稍候');
      return true;
    } catch (error) {
      console.error('[启动 Windsurf] 错误:', error);
      throw error;
    }
  }

  /**
   * Windows: 启动 Windsurf
   * 智能检测机制：按优先级搜索多种可能的安装位置
   */
  static async startWindsurfWindows(execAsync) {
    const os = require('os');
    const { spawn, execSync } = require('child_process');
    const homeDir = os.homedir();

    // 展开环境变量
    const localAppData = process.env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local');

    // 可能的安装路径（按优先级排序）
    const possiblePaths = [];

    // 0. 最高优先级：使用用户自定义的路径（从配置文件读取）
    try {
      if (typeof app !== 'undefined' && app.getPath) {
        const userDataPath = app.getPath('userData');
        const configFile = path.join(userDataPath, 'windsurf-app-config.json');

        if (fsSync.existsSync(configFile)) {
          const configData = fsSync.readFileSync(configFile, 'utf-8');
          const config = JSON.parse(configData);

          // 修复嵌套配置问题
          let actualConfig = config;
          while (actualConfig && typeof actualConfig === 'object' && actualConfig.success !== undefined && actualConfig.config) {
            actualConfig = actualConfig.config;
          }

          if (actualConfig && actualConfig.customWindsurfPath) {
            const customPath = actualConfig.customWindsurfPath;
            // 验证路径是否存在
            if (fsSync.existsSync(customPath)) {
              possiblePaths.push(customPath);
              console.log(`[启动 Windsurf] Windows: 使用用户自定义路径: ${customPath}`);
            } else {
              console.warn(`[启动 Windsurf] Windows: 用户自定义路径不存在，跳过: ${customPath}`);
            }
          }
        }
      }
    } catch (error) {
      // 读取配置失败不影响其他路径检测
      console.warn(`[启动 Windsurf] Windows: 读取自定义路径配置失败: ${error.message}`);
    }

    // 1. 优先使用缓存的路径（关闭 Windsurf 时保存的）
    if (this.cachedWindsurfPath) {
      possiblePaths.push(this.cachedWindsurfPath);
      console.log(`[启动 Windsurf] Windows: 使用缓存路径: ${this.cachedWindsurfPath}`);
    }

    // 1. 用户本地安装（最常见）
    possiblePaths.push(path.join(localAppData, 'Programs', 'Windsurf', 'Windsurf.exe'));

    // 2. 尝试使用 where 命令在 PATH 中搜索
    try {
      const whereResult = execSync('where windsurf 2>nul', { encoding: 'utf-8', timeout: 3000 });
      const wherePaths = whereResult.split('\n').filter(p => p.trim().endsWith('.exe'));
      wherePaths.forEach(p => {
        const trimmed = p.trim();
        if (trimmed && !possiblePaths.includes(trimmed)) {
          possiblePaths.unshift(trimmed);
          console.log(`[启动 Windsurf] Windows: 从 PATH 获取: ${trimmed}`);
        }
      });
    } catch {
      // where 命令失败，继续
    }

    // 3. 尝试从正在运行的进程获取路径
    try {
      const result = execSync('wmic process where "name=\'Windsurf.exe\'" get ExecutablePath', {
        encoding: 'utf-8',
        timeout: 3000
      });
      const lines = result.split('\n').filter(line => line.trim() && !line.includes('ExecutablePath'));
      if (lines.length > 0) {
        const runningPath = lines[0].trim();
        if (runningPath && runningPath.endsWith('.exe')) {
          if (!possiblePaths.includes(runningPath)) {
            possiblePaths.unshift(runningPath);
            console.log(`[启动 Windsurf] Windows: 从运行进程获取路径: ${runningPath}`);
          }
        }
      }
    } catch {
      // 进程未运行或wmic失败，继续
    }

    // 4a. 从 windsurf:// URI scheme handler 读取（最可靠：Windsurf 安装一定会注册 URI 协议以响应 OAuth 回调）
    // 依次查 HKCU/HKLM/HKCR 三处，任一命中即可拿到 exe 路径
    try {
      const uriRegPaths = [
        'HKEY_CURRENT_USER\\Software\\Classes\\windsurf\\shell\\open\\command',
        'HKEY_LOCAL_MACHINE\\Software\\Classes\\windsurf\\shell\\open\\command',
        'HKEY_CLASSES_ROOT\\windsurf\\shell\\open\\command'
      ];
      for (const regPath of uriRegPaths) {
        try {
          const result = execSync(`reg query "${regPath}" /ve 2>nul`, { encoding: 'utf-8', timeout: 3000 });
          // 默认值常见格式："C:\\path\\Windsurf.exe" "%1"
          const match = result.match(/REG_SZ\s+"?([A-Za-z]:[^"\r\n]+?Windsurf\.exe)"?/i);
          if (match && match[1]) {
            const exePathReg = match[1].trim();
            if (!possiblePaths.includes(exePathReg)) {
              possiblePaths.unshift(exePathReg);
              console.log(`[启动 Windsurf] Windows: 从 URI scheme 注册表获取路径: ${exePathReg}`);
            }
          }
        } catch { /* 项不存在则跳过 */ }
      }
    } catch { /* 整体失败也容错 */ }

    // 4b. 从 MUI Cache 读取（用户仅要跑过 Windsurf 一次，路径就在这里，是“已安装但未运行”场景的大杀器）
    try {
      const muiResult = execSync(
        'reg query "HKCU\\SOFTWARE\\Microsoft\\Windows\\Shell\\MuiCache" 2>nul | findstr /I "Windsurf.exe"',
        { encoding: 'utf-8', shell: 'cmd.exe', timeout: 5000, maxBuffer: 4 * 1024 * 1024 }
      );
      const muiLines = muiResult.split('\n');
      for (const line of muiLines) {
        // 行格式例：HKEY_CURRENT_USER\SOFTWARE\Microsoft\Windows\Shell\MuiCache\C:\Path\Windsurf.exe.FriendlyAppName    REG_SZ    Windsurf
        const m = line.match(/MuiCache\\([A-Za-z]:[^\s]+?Windsurf\.exe)(?:\.[A-Za-z]+)?\s+REG_/i);
        if (m && m[1]) {
          const exePath = m[1].trim();
          if (!possiblePaths.includes(exePath)) {
            possiblePaths.unshift(exePath);
            console.log(`[启动 Windsurf] Windows: 从 MUI Cache 获取路径: ${exePath}`);
          }
        }
      }
    } catch { /* MUI Cache 读不到也容错，可能是项不存在或 findstr 未命中 */ }

    // 4c. 从应用兼容性助手 Store 读取（Windows 跟踪运行过的应用）
    try {
      const compatResult = execSync(
        'reg query "HKCU\\Software\\Microsoft\\Windows NT\\CurrentVersion\\AppCompatFlags\\Compatibility Assistant\\Store" 2>nul | findstr /I "Windsurf.exe"',
        { encoding: 'utf-8', shell: 'cmd.exe', timeout: 5000, maxBuffer: 4 * 1024 * 1024 }
      );
      const compatLines = compatResult.split('\n');
      for (const line of compatLines) {
        const m = line.match(/([A-Za-z]:[^\s]+?Windsurf\.exe)/i);
        if (m && m[1]) {
          const exePath = m[1].trim();
          if (!possiblePaths.includes(exePath)) {
            possiblePaths.unshift(exePath);
            console.log(`[启动 Windsurf] Windows: 从应用兼容性助手获取路径: ${exePath}`);
          }
        }
      }
    } catch { /* 同上，项不存在或未命中 */ }

    // 4d. 从 App Paths / Uninstall / Codeium 项读取安装路径（扩展更多注册表项）
    try {
      const registryPaths = [
        'HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\Windsurf.exe',
        'HKEY_CURRENT_USER\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\Windsurf.exe',
        'HKEY_LOCAL_MACHINE\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Windsurf',
        'HKEY_CURRENT_USER\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Windsurf',
        // 为 Codeium 风格的注册表项添加支持
        'HKEY_CURRENT_USER\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\{windsurf}',
        'HKEY_CURRENT_USER\\SOFTWARE\\Codeium\\Windsurf'
      ];

      for (const regPath of registryPaths) {
        try {
          // 尝试读取默认值
          let result = execSync(`reg query "${regPath}" /ve 2>nul`, { encoding: 'utf-8' });
          let match = result.match(/REG_SZ\s+(.+)/);

          // 如果默认值不存在，尝试读取InstallLocation
          if (!match) {
            result = execSync(`reg query "${regPath}" /v InstallLocation 2>nul`, { encoding: 'utf-8' });
            match = result.match(/InstallLocation\s+REG_SZ\s+(.+)/);
            if (match && match[1]) {
              const installDir = match[1].trim();
              const exePathReg = path.join(installDir, 'Windsurf.exe');
              if (!possiblePaths.includes(exePathReg)) {
                possiblePaths.unshift(exePathReg);
                console.log(`[启动 Windsurf] Windows: 从注册表获取安装目录: ${exePathReg}`);
              }
            }
          } else if (match && match[1]) {
            const exePathReg = match[1].trim();
            if (!possiblePaths.includes(exePathReg)) {
              possiblePaths.unshift(exePathReg);
              console.log(`[启动 Windsurf] Windows: 从注册表获取路径: ${exePathReg}`);
            }
          }
        } catch {
          // 注册表项不存在，继续
        }
      }
    } catch {
      console.log('[启动 Windsurf] Windows: 无法读取注册表，使用其他方式');
    }

    // 5. 系统级安装 - 使用环境变量（支持任意盘符）
    if (process.env.PROGRAMFILES) {
      possiblePaths.push(path.join(process.env.PROGRAMFILES, 'Windsurf', 'Windsurf.exe'));
    }
    if (process.env['PROGRAMFILES(X86)']) {
      possiblePaths.push(path.join(process.env['PROGRAMFILES(X86)'], 'Windsurf', 'Windsurf.exe'));
    }

    // 6. 动态获取所有可用盘符并搜索常见安装位置
    try {
      // 获取系统所有盘符
      const drivesResult = execSync('wmic logicaldisk get DeviceID 2>nul', { encoding: 'utf-8', timeout: 3000 });
      const driveLetters = drivesResult.match(/[A-Z]:/g) || [];
      console.log(`[启动 Windsurf] Windows: 检测到盘符: ${driveLetters.join(', ')}`);

      for (const drive of driveLetters) {
        // 常见安装目录模式
        possiblePaths.push(`${drive}\\Program Files\\Windsurf\\Windsurf.exe`);
        possiblePaths.push(`${drive}\\Program Files (x86)\\Windsurf\\Windsurf.exe`);
        possiblePaths.push(`${drive}\\Windsurf\\Windsurf.exe`);  // 根目录安装
        possiblePaths.push(`${drive}\\Apps\\Windsurf\\Windsurf.exe`);
        possiblePaths.push(`${drive}\\Software\\Windsurf\\Windsurf.exe`);
        possiblePaths.push(`${drive}\\Tools\\Windsurf\\Windsurf.exe`);
        possiblePaths.push(`${drive}\\Dev\\Windsurf\\Windsurf.exe`);

        // 辅助函数：安全读取目录
        const safeReadDir = (dirPath) => {
          try {
            if (!fsSync.existsSync(dirPath)) return [];
            return fsSync.readdirSync(dirPath);
          } catch { return []; }
        };

        // 辅助函数：检查是否为目录
        const isDirectory = (itemPath) => {
          try {
            return fsSync.statSync(itemPath).isDirectory();
          } catch { return false; }
        };

        // 搜索盘符根目录下所有包含 windsurf 关键字的目录
        try {
          const rootItems = safeReadDir(drive + '\\');
          for (const item of rootItems) {
            const itemLower = item.toLowerCase();
            const itemPath = path.join(drive + '\\', item);

            if (!isDirectory(itemPath)) continue;

            // 匹配包含 windsurf 关键字的目录（如 Windsurf, windsurf_program, my-windsurf 等）
            if (itemLower.includes('windsurf')) {
              console.log(`[启动 Windsurf] Windows: 发现可能的安装目录: ${itemPath}`);
              // 直接在该目录下查找
              possiblePaths.push(path.join(itemPath, 'Windsurf.exe'));
              // 扫描子目录
              const subItems = safeReadDir(itemPath);
              for (const subItem of subItems) {
                const subItemPath = path.join(itemPath, subItem);
                if (isDirectory(subItemPath)) {
                  possiblePaths.push(path.join(subItemPath, 'Windsurf.exe'));
                  // 再扫描第三层
                  const thirdItems = safeReadDir(subItemPath);
                  for (const thirdItem of thirdItems) {
                    const thirdItemPath = path.join(subItemPath, thirdItem);
                    if (isDirectory(thirdItemPath)) {
                      possiblePaths.push(path.join(thirdItemPath, 'Windsurf.exe'));
                    }
                  }
                }
              }
            }

            // 扫描通用程序目录（如 Programs, Dev, Tools 等）下的 Windsurf 相关目录
            if (['programs', 'program files', 'apps', 'software', 'tools', 'dev', 'development', 'ide', 'editors'].includes(itemLower)) {
              const programSubItems = safeReadDir(itemPath);
              for (const subItem of programSubItems) {
                if (subItem.toLowerCase().includes('windsurf')) {
                  const subItemPath = path.join(itemPath, subItem);
                  if (isDirectory(subItemPath)) {
                    possiblePaths.push(path.join(subItemPath, 'Windsurf.exe'));
                    // 再扫描子目录
                    const innerItems = safeReadDir(subItemPath);
                    for (const innerItem of innerItems) {
                      const innerItemPath = path.join(subItemPath, innerItem);
                      if (isDirectory(innerItemPath)) {
                        possiblePaths.push(path.join(innerItemPath, 'Windsurf.exe'));
                      }
                    }
                  }
                }
              }
            }
          }
        } catch {
          // 忽略目录读取错误
        }
      }
    } catch {
      // wmic 失败，使用常见盘符
      const commonDrives = ['C', 'D', 'E', 'F', 'G'];
      for (const drive of commonDrives) {
        possiblePaths.push(`${drive}:\\Program Files\\Windsurf\\Windsurf.exe`);
        possiblePaths.push(`${drive}:\\Program Files (x86)\\Windsurf\\Windsurf.exe`);
        possiblePaths.push(`${drive}:\\Windsurf\\Windsurf.exe`);
      }
    }

    // 7. 去重
    const uniquePaths = [...new Set(possiblePaths)];
    console.log(`[启动 Windsurf] Windows: 开始搜索，共 ${uniquePaths.length} 个可能路径`);

    // 查找存在的可执行文件
    let exePath = null;
    for (const testPath of uniquePaths) {
      try {
        await fs.access(testPath);
        exePath = testPath;
        console.log(`[启动 Windsurf] Windows: ✅ 找到可执行文件: ${exePath}`);
        // 缓存找到的路径供后续使用
        this.cachedWindsurfPath = exePath;
        this._persistDetectedExePath(exePath);
        break;
      } catch {
        // 文件不存在，继续
      }
    }

    // 8. 如果还是没找到，尝试用 PowerShell 递归搜索（最后手段，较慢）
    if (!exePath) {
      console.log('[启动 Windsurf] Windows: 静态路径均未找到，尝试递归搜索...');
      try {
        // 在所有盘符根目录下搜索 Windsurf 目录（限制深度避免太慢）
        const psCmd = `powershell -NoProfile -Command "Get-ChildItem -Path (Get-PSDrive -PSProvider FileSystem).Root -Filter 'Windsurf.exe' -Recurse -Depth 4 -ErrorAction SilentlyContinue 2>$null | Select-Object -First 1 -ExpandProperty FullName"`;
        const searchResult = execSync(psCmd, { encoding: 'utf-8', timeout: 30000 });
        const foundPath = searchResult.trim();
        if (foundPath && foundPath.endsWith('.exe')) {
          exePath = foundPath;
          this.cachedWindsurfPath = exePath;
          this._persistDetectedExePath(exePath);
          console.log(`[启动 Windsurf] Windows: ✅ 递归搜索找到: ${exePath}`);
        }
      } catch (searchError) {
        console.log('[启动 Windsurf] Windows: 递归搜索超时或失败');
      }
    }

    if (!exePath) {
      // 抛错前最后兜底：主动重读用户自定义路径配置（避免缓存滞后或首轮读取失败）
      try {
        if (typeof app !== 'undefined' && app.getPath) {
          const userDataPath = app.getPath('userData');
          const configFile = path.join(userDataPath, 'windsurf-app-config.json');
          if (fsSync.existsSync(configFile)) {
            const configData = fsSync.readFileSync(configFile, 'utf-8');
            let config = JSON.parse(configData);
            // 兼容嵌套配置
            while (config && typeof config === 'object' && config.success !== undefined && config.config) {
              config = config.config;
            }
            if (config && config.customWindsurfPath && fsSync.existsSync(config.customWindsurfPath)) {
              exePath = config.customWindsurfPath;
              this.cachedWindsurfPath = exePath;
              console.log(`[启动 Windsurf] Windows: ✅ 抛错前兜底，从配置文件二次读取到自定义路径: ${exePath}`);
            }
          }
        }
      } catch (retryErr) {
        console.warn('[启动 Windsurf] Windows: 抛错前兜底读取自定义路径失败:', retryErr.message);
      }
    }

    if (!exePath) {
      console.error('[启动 Windsurf] Windows: ❌ 未找到 Windsurf.exe');
      console.error('[启动 Windsurf] Windows: 已搜索路径数量:', uniquePaths.length);
      // 打印前几条搜索样例，便于排查
      const samples = uniquePaths.slice(0, 5);
      samples.forEach((p, i) => console.error(`[启动 Windsurf] Windows: 搜索样例 ${i + 1}: ${p}`));

      // 抛出特殊错误，让主进程处理路径选择（同时挂 code 与 userMessage 提供双保险）
      const error = new Error('WINDSURF_PATH_NOT_FOUND');
      error.code = 'WINDSURF_PATH_NOT_FOUND';
      error.userMessage = '未找到 Windsurf 安装路径，请在设置中手动配置';
      error.searchedPaths = uniquePaths.length;
      error.searchedSamples = samples;
      throw error;
    }

    // 使用 spawn 启动 Windsurf（detached模式，不阻塞）
    try {
      const child = spawn(exePath, [], {
        detached: true,
        stdio: 'ignore',
        windowsHide: false
      });

      // 分离子进程，让它独立运行
      child.unref();

      console.log('[启动 Windsurf] Windows: 启动命令已执行');
      console.log(`[启动 Windsurf] Windows: 进程ID: ${child.pid}`);
    } catch {
      console.error('[启动 Windsurf] Windows: spawn失败，尝试使用cmd启动');
      // 降级方案：使用cmd启动
      const command = `start "" "${exePath}"`;
      await execAsync(command, { shell: 'cmd.exe' });
      console.log('[启动 Windsurf] Windows: 使用cmd启动成功');
    }
  }

  /**
   * macOS: 启动 Windsurf
   * 智能检测机制：支持任意自定义安装目录
   */
  static async startWindsurfMacOS(execAsync) {
    const os = require('os');
    const { execSync } = require('child_process');
    const homeDir = os.homedir();

    // 可能的应用路径
    const possiblePaths = [];

    // 0. 最高优先级：使用用户自定义的路径（从配置文件读取，与 Windows 行为对齐）
    try {
      if (typeof app !== 'undefined' && app.getPath) {
        const userDataPath = app.getPath('userData');
        const configFile = path.join(userDataPath, 'windsurf-app-config.json');
        if (fsSync.existsSync(configFile)) {
          const configData = fsSync.readFileSync(configFile, 'utf-8');
          let actualConfig = JSON.parse(configData);
          // 兼容嵌套配置
          while (actualConfig && typeof actualConfig === 'object' && actualConfig.success !== undefined && actualConfig.config) {
            actualConfig = actualConfig.config;
          }
          if (actualConfig && actualConfig.customWindsurfPath) {
            const customPath = actualConfig.customWindsurfPath;
            if (fsSync.existsSync(customPath)) {
              possiblePaths.push(customPath);
              console.log(`[启动 Windsurf] macOS: 使用用户自定义路径: ${customPath}`);
            } else {
              console.warn(`[启动 Windsurf] macOS: 用户自定义路径不存在，跳过: ${customPath}`);
            }
          }
        }
      }
    } catch (error) {
      console.warn(`[启动 Windsurf] macOS: 读取自定义路径配置失败: ${error.message}`);
    }

    // 1. 优先使用缓存的路径
    if (this.cachedWindsurfPath) {
      possiblePaths.push(this.cachedWindsurfPath);
      console.log(`[启动 Windsurf] macOS: 使用缓存路径: ${this.cachedWindsurfPath}`);
    }

    // 1. 尝试从正在运行的进程获取路径
    try {
      const result = execSync('ps aux | grep -i "Windsurf.app/Contents/MacOS" | grep -v grep | head -1', {
        encoding: 'utf-8',
        timeout: 3000
      });
      const match = result.match(/\/[^\s]+Windsurf[^\s]*\.app/i);
      if (match) {
        possiblePaths.unshift(match[0]);
        console.log(`[启动 Windsurf] macOS: 从运行进程获取路径: ${match[0]}`);
      }
    } catch {
      // 进程未运行，继续
    }

    // 2. 尝试使用 mdfind 搜索 (Bundle ID 主路径)
    try {
      const mdfindResult = execSync('mdfind "kMDItemCFBundleIdentifier == \'*windsurf*\'" 2>/dev/null | head -10', {
        encoding: 'utf-8',
        timeout: 5000
      });
      const foundPaths = mdfindResult.split('\n').filter(p => p.trim() && p.endsWith('.app'));
      foundPaths.forEach(p => {
        const trimmed = p.trim();
        // 排除主体软件自身和账号管理器
        const basename = path.basename(trimmed).toLowerCase();
        if (basename.includes('xinghuo') || basename.includes('account-manager')) {
          console.log(`[启动 Windsurf] macOS: mdfind 跳过自身应用: ${trimmed}`);
          return;
        }
        if (!possiblePaths.includes(trimmed)) {
          possiblePaths.push(trimmed);
          console.log(`[启动 Windsurf] macOS: mdfind 发现: ${trimmed}`);
        }
      });
    } catch {
      // mdfind 失败，继续
    }

    // 2b. 用 kMDItemFSName 按文件名搜（不依赖 bundle id，Bundle ID 可能变更但 .app 名一般不变）
    try {
      const fsNameResult = execSync('mdfind "kMDItemFSName == \'Windsurf.app\'" 2>/dev/null | head -10', {
        encoding: 'utf-8',
        timeout: 5000
      });
      const foundPaths = fsNameResult.split('\n').filter(p => p.trim() && p.endsWith('.app'));
      foundPaths.forEach(p => {
        const trimmed = p.trim();
        const basename = path.basename(trimmed).toLowerCase();
        if (basename.includes('xinghuo') || basename.includes('account-manager')) return;
        if (!possiblePaths.includes(trimmed)) {
          possiblePaths.push(trimmed);
          console.log(`[启动 Windsurf] macOS: mdfind FSName 发现: ${trimmed}`);
        }
      });
    } catch {
      // mdfind FSName 失败，继续
    }

    // 2c. 从 LaunchServices 数据库 dump 反查（系统级启动服务表，mdfind 指索引坏了也能拿到）
    try {
      const lsRegisterPath = '/System/Library/Frameworks/CoreServices.framework/Versions/A/Frameworks/LaunchServices.framework/Versions/A/Support/lsregister';
      const lsResult = execSync(`"${lsRegisterPath}" -dump 2>/dev/null | grep -E 'path:.*Windsurf[^/]*\\.app' | head -10`, {
        encoding: 'utf-8',
        timeout: 10000,
        maxBuffer: 16 * 1024 * 1024
      });
      const lsLines = lsResult.split('\n');
      for (const line of lsLines) {
        const m = line.match(/path:\s*(\/[^\s]+Windsurf[^\s]*\.app)/);
        if (m && m[1]) {
          const trimmed = m[1].trim();
          const basename = path.basename(trimmed).toLowerCase();
          if (basename.includes('xinghuo') || basename.includes('account-manager')) continue;
          if (!possiblePaths.includes(trimmed)) {
            possiblePaths.push(trimmed);
            console.log(`[启动 Windsurf] macOS: LaunchServices 发现: ${trimmed}`);
          }
        }
      }
    } catch {
      // LaunchServices dump 失败（lsregister 路径变更或超时），继续
    }

    // 3. 标准安装路径
    possiblePaths.push('/Applications/Windsurf.app');
    possiblePaths.push(path.join(homeDir, 'Applications', 'Windsurf.app'));

    // 4. 常见变体名称
    const appVariants = [
      'Windsurf.app',
      'Windsurf - Next.app',
      'Windsurf Next.app',
      'WindsurfNext.app',
      'Windsurf-Next.app'
    ];

    const searchDirs = [
      '/Applications',
      path.join(homeDir, 'Applications'),
      path.join(homeDir, 'Desktop'),
      path.join(homeDir, 'Downloads'),
      '/opt',
      '/usr/local'
    ];

    for (const dir of searchDirs) {
      for (const variant of appVariants) {
        possiblePaths.push(path.join(dir, variant));
      }

      // 扫描目录下包含 windsurf 关键字的应用
      try {
        if (fsSync.existsSync(dir)) {
          const items = fsSync.readdirSync(dir);
          for (const item of items) {
            if (item.toLowerCase().includes('windsurf') && item.endsWith('.app')) {
              // 排除主体软件自身和账号管理器
              const lowerItem = item.toLowerCase();
              if (lowerItem.includes('xinghuo') || lowerItem.includes('account-manager')) {
                console.log(`[启动 Windsurf] macOS: 跳过自身应用: ${path.join(dir, item)}`);
                continue;
              }
              possiblePaths.push(path.join(dir, item));
              console.log(`[启动 Windsurf] macOS: 发现应用: ${path.join(dir, item)}`);
            }
          }
        }
      } catch {
        // 忽略目录读取错误
      }
    }

    // 5. 去重
    const uniquePaths = [...new Set(possiblePaths)];
    console.log(`[启动 Windsurf] macOS: 开始搜索，共 ${uniquePaths.length} 个可能路径`);

    // 查找存在的应用（优先精确匹配 Windsurf.app）
    let appPath = null;
    // 先找精确名称 Windsurf.app
    for (const testPath of uniquePaths) {
      if (path.basename(testPath) === 'Windsurf.app') {
        try {
          await fs.access(testPath);
          appPath = testPath;
          console.log(`[启动 Windsurf] macOS: ✅ 精确匹配: ${appPath}`);
          this.cachedWindsurfPath = appPath;
          this._persistDetectedExePath(appPath);
          break;
        } catch {
          // 不存在，继续
        }
      }
    }
    // 精确匹配失败，回退到模糊匹配（但排除自身）
    if (!appPath) {
      for (const testPath of uniquePaths) {
        const basename = path.basename(testPath).toLowerCase();
        if (basename.includes('xinghuo') || basename.includes('account-manager')) continue;
        try {
          await fs.access(testPath);
          appPath = testPath;
          console.log(`[启动 Windsurf] macOS: ✅ 找到应用: ${appPath}`);
          this.cachedWindsurfPath = appPath;
          this._persistDetectedExePath(appPath);
          break;
        } catch {
          // 不存在，继续
        }
      }
    }

    // 6. 最后手段：使用 find 命令递归搜索
    if (!appPath) {
      console.log('[启动 Windsurf] macOS: 静态路径未找到，尝试递归搜索...');
      try {
        const findResult = execSync('find /Applications ~/Applications ~ -maxdepth 4 -name "*Windsurf*.app" -type d 2>/dev/null | head -1', {
          encoding: 'utf-8',
          timeout: 30000
        });
        const foundPath = findResult.trim();
        if (foundPath && foundPath.endsWith('.app')) {
          appPath = foundPath;
          this.cachedWindsurfPath = appPath;
          this._persistDetectedExePath(appPath);
          console.log(`[启动 Windsurf] macOS: ✅ 递归搜索找到: ${appPath}`);
        }
      } catch {
        console.log('[启动 Windsurf] macOS: 递归搜索失败');
      }
    }

    // 抛错前最后兜底：主动重读用户自定义路径配置（避免缓存滞后或首轮读取失败）
    if (!appPath) {
      try {
        if (typeof app !== 'undefined' && app.getPath) {
          const userDataPath = app.getPath('userData');
          const configFile = path.join(userDataPath, 'windsurf-app-config.json');
          if (fsSync.existsSync(configFile)) {
            const configData = fsSync.readFileSync(configFile, 'utf-8');
            let config = JSON.parse(configData);
            while (config && typeof config === 'object' && config.success !== undefined && config.config) {
              config = config.config;
            }
            if (config && config.customWindsurfPath && fsSync.existsSync(config.customWindsurfPath)) {
              appPath = config.customWindsurfPath;
              this.cachedWindsurfPath = appPath;
              console.log(`[启动 Windsurf] macOS: ✅ 抛错前兜底，从配置文件二次读取到自定义路径: ${appPath}`);
            }
          }
        }
      } catch (retryErr) {
        console.warn('[启动 Windsurf] macOS: 抛错前兜底读取自定义路径失败:', retryErr.message);
      }
    }

    if (!appPath) {
      // 与 Windows 分支统一：抛出 WINDSURF_PATH_NOT_FOUND 错误码，让上层触发路径选择对话框
      const samples = uniquePaths.slice(0, 5);
      samples.forEach((p, i) => console.error(`[启动 Windsurf] macOS: 搜索样例 ${i + 1}: ${p}`));
      const error = new Error('WINDSURF_PATH_NOT_FOUND');
      error.code = 'WINDSURF_PATH_NOT_FOUND';
      error.userMessage = '未找到 Windsurf 安装路径，请在设置中手动配置（可能是 Windsurf 未安装、安装在非标准位置或应用名称变更）';
      error.searchedPaths = uniquePaths.length;
      error.searchedSamples = samples;
      throw error;
    }

    // 启动 Windsurf
    await execAsync(`open "${appPath}"`);
    console.log('[启动 Windsurf] macOS: 启动命令已执行');
  }

  /**
   * 检查 Windsurf 是否正在运行
   */
  static async isRunning() {
    const { exec } = require('child_process');
    const { promisify } = require('util');
    const execAsync = promisify(exec);

    try {
      if (process.platform === 'win32') {
        const result = await this.isRunningWindows(execAsync);
        // 如果是幽灵进程被清理，isRunningWindows 会返回 false
        return result;
      } else if (process.platform === 'darwin') {
        return await this.isRunningMacOS(execAsync);
      } else {
        return false;
      }
    } catch (error) {
      console.error('[检测进程] 意外错误:', error.message);
      return false;
    }
  }

  /**
   * 检测 Windsurf 是否以管理员权限运行（仅 Windows）
   * 用于判断一键换号方案是否可用
   * 使用多种策略进行可靠检测：
   * 1. WMI 查询进程 ExecutablePath（如果失败可能是管理员权限）
   * 2. 检查当前软件是否有管理员权限
   * 3. PowerShell Handle 检测
   */
  static async isWindsurfRunningAsAdmin() {
    if (process.platform !== 'win32') {
      // macOS 和 Linux 不存在此问题
      return false;
    }

    const { exec } = require('child_process');
    const { promisify } = require('util');
    const execAsync = promisify(exec);

    // 用于记录检测结果
    const detectionResults = {
      isRunning: false,
      wmiAccessDenied: false,
      handleAccessDenied: false,
      ourProcessElevated: false
    };

    try {
      // 第一步：通过 tasklist 确认 Windsurf 是否在运行
      try {
        const { stdout: tasklistResult } = await execAsync(
          'tasklist /FI "IMAGENAME eq Windsurf.exe" /NH',
          { shell: 'cmd.exe', timeout: 5000 }
        );
        detectionResults.isRunning = tasklistResult.toLowerCase().includes('windsurf.exe');
      } catch (e) {
        console.log('[权限检测] tasklist 命令失败:', e.message);
      }

      if (!detectionResults.isRunning) {
        console.log('[权限检测] Windsurf 未运行');
        return false;
      }

      console.log('[权限检测] Windsurf 正在运行，检测权限...');

      // 第二步：使用 WMI 查询进程路径（最可靠的方法）
      // 如果我们是普通权限，而 Windsurf 是管理员权限，WMI 查询会返回空或失败
      try {
        const { stdout: wmiResult } = await execAsync(
          'wmic process where "name=\'Windsurf.exe\'" get ExecutablePath /format:list',
          { shell: 'cmd.exe', timeout: 8000 }
        );

        // 分析 WMI 返回结果
        const hasPath = wmiResult.includes('ExecutablePath=') &&
          wmiResult.match(/ExecutablePath=(.+\.exe)/i);

        if (!hasPath) {
          // WMI 无法获取路径，可能是权限问题
          console.log('[权限检测] WMI 无法获取进程路径，可能是管理员权限');
          detectionResults.wmiAccessDenied = true;
        } else {
          console.log('[权限检测] WMI 成功获取进程路径，Windsurf 是普通权限');
          // 可以获取路径，说明不是管理员权限
          return false;
        }
      } catch (wmiError) {
        console.log('[权限检测] WMI 查询失败:', wmiError.message);
        // WMI 查询失败也可能是权限问题
        if (wmiError.message.includes('Access') || wmiError.message.includes('denied')) {
          detectionResults.wmiAccessDenied = true;
        }
      }

      // 第三步：检查当前软件是否有管理员权限（通过 net session）
      try {
        await execAsync('net session', { timeout: 3000 });
        // 如果成功，说明当前软件有管理员权限
        detectionResults.ourProcessElevated = true;
        console.log('[权限检测] 当前软件有管理员权限');
        // 如果我们也有管理员权限，即使 Windsurf 是管理员权限，也应该能操作
        return false;
      } catch (e) {
        // net session 失败说明当前软件没有管理员权限
        console.log('[权限检测] 当前软件是普通权限');
      }

      // 第四步：PowerShell Handle 检测（备用方案）
      try {
        const psCommand = `
$proc = Get-Process -Name "Windsurf" -ErrorAction SilentlyContinue | Select-Object -First 1
if ($proc) {
  try {
    $handle = $proc.Handle
    Write-Output "normal"
  } catch {
    Write-Output "elevated"
  }
} else {
  Write-Output "notrunning"
}
`;

        const { stdout } = await execAsync(
          `powershell -NoProfile -Command "${psCommand.replace(/\n/g, ' ').replace(/"/g, '\\"')}"`,
          { timeout: 8000 }
        );

        const result = stdout.trim().toLowerCase();
        console.log('[权限检测] PowerShell Handle 检测结果:', result);

        if (result === 'elevated') {
          detectionResults.handleAccessDenied = true;
        }
      } catch (psError) {
        console.warn('[权限检测] PowerShell 检测失败:', psError.message);
        if (psError.message.includes('Access') || psError.message.includes('denied')) {
          detectionResults.handleAccessDenied = true;
        }
      }

      // 综合判断：任何一种方法检测到权限问题，就认为是管理员权限
      // 增加逻辑：如果进程内存占用极其异常（幽灵进程），则不判定为管理员限制，而是引导清理
      const isAdmin = (detectionResults.wmiAccessDenied || detectionResults.handleAccessDenied);

      console.log('[权限检测] 最终结果:', {
        ...detectionResults,
        isWindsurfAdmin: isAdmin
      });

      return isAdmin;

    } catch (error) {
      console.warn('[权限检测] 检测过程发生错误:', error.message);
      // 如果检测过程本身出错（可能是因为权限问题），假设是管理员权限
      if (error.message.includes('Access') || error.message.includes('denied')) {
        return true;
      }
      return false;
    }
  }

  /**
   * 永久禁止 Windsurf 以管理员权限启动（仅 Windows）
   * 通过设置注册表 RUNASINVOKER 兼容性标志实现
   */
  static async disableWindsurfAdminMode() {
    if (process.platform !== 'win32') {
      return { success: true, message: '非 Windows 系统，无需处理' };
    }

    const { exec } = require('child_process');
    const { promisify } = require('util');
    const execAsync = promisify(exec);

    try {
      // 获取 Windsurf 的安装路径
      const { stdout: windsurfPath } = await execAsync(
        'powershell -NoProfile -Command "Get-Process -Name Windsurf -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Path"',
        { timeout: 5000 }
      );

      let exePath = windsurfPath.trim();

      // 如果无法从进程获取路径，尝试从常见位置查找
      if (!exePath) {
        const os = require('os');
        const homeDir = os.homedir();
        const possiblePaths = [
          `${process.env.LOCALAPPDATA}\\Programs\\Windsurf\\Windsurf.exe`,
          `${homeDir}\\AppData\\Local\\Programs\\Windsurf\\Windsurf.exe`
        ];

        for (const p of possiblePaths) {
          try {
            await execAsync(`powershell -NoProfile -Command "Test-Path '${p}'"`, { timeout: 3000 });
            exePath = p;
            break;
          } catch (e) {
            continue;
          }
        }
      }

      if (!exePath) {
        console.warn('[禁用管理员模式] 未找到 Windsurf 路径');
        return { success: false, message: '未找到 Windsurf 路径' };
      }

      // 设置注册表兼容性标志 RUNASINVOKER
      // 这会强制程序以调用者权限（普通权限）运行，而不是请求管理员权限
      const regPath = 'HKCU\\Software\\Microsoft\\Windows NT\\CurrentVersion\\AppCompatFlags\\Layers';
      const regCommand = `reg add "${regPath}" /v "${exePath}" /t REG_SZ /d "~ RUNASINVOKER" /f`;

      await execAsync(regCommand, { timeout: 5000 });

      console.log('[禁用管理员模式] 已设置 RUNASINVOKER 兼容性标志');
      console.log(`[禁用管理员模式] 路径: ${exePath}`);

      return { success: true, message: '已永久禁止管理员权限启动' };

    } catch (error) {
      console.warn('[禁用管理员模式] 设置失败:', error.message);
      return { success: false, message: error.message };
    }
  }

  /**
   * Windows: 检测 Windsurf 是否运行
   * 包含幽灵进程识别机制
   */
  static async isRunningWindows(execAsync) {
    try {
      // 简单直接：检测官方 Windsurf 核心进程
      const processNames = ['Windsurf.exe', 'Windsurf Helper.exe'];

      for (const processName of processNames) {
        try {
          const { stdout } = await execAsync(
            `tasklist /FI "IMAGENAME eq ${processName}" /NH`,
            { shell: 'cmd.exe' }
          );

          if (stdout.toLowerCase().includes(processName.toLowerCase())) {
            console.log(`[检测进程] Windows: 发现活跃进程 ${processName}`);
            return true;
          }
        } catch (error) {
          continue;
        }
      }
      return false;

    } catch (error) {
      console.error('[检测进程] Windows 检测失败:', error.message);
      return false;
    }
  }

  /**
   * macOS: 检测 Windsurf 是否运行
   */
  static async isRunningMacOS(execAsync) {
    try {
      // 方法1: 使用 pgrep 精确匹配主进程（最快，能命中就直接返回）
      // 注意：app.setName('Windsurf') 可能导致自身被 pgrep -x 匹配，必须排除自身 PID
      try {
        const { stdout } = await execAsync('pgrep -x "Windsurf"');
        const matchedPids = stdout.split('\n').map(s => s.trim()).filter(Boolean).filter(p => parseInt(p) !== process.pid);
        if (matchedPids.length > 0) {
          console.log('[检测进程] macOS: 发现 Windsurf 主进程 (pgrep -x)');
          return true;
        }
        // pgrep 成功但返回空 → 继续走兜底（macOS 进程名可能被截断/带后缀）
      } catch (error) {
        if (error.code !== 1) {
          // pgrep 本身执行失败（非"未找到"），记录后继续走兜底
          console.warn('[检测进程] macOS: pgrep -x 执行失败，使用兜底检测:', error.message);
        }
        // exit code 1 = 没找到精确匹配，继续走 -f 兜底，不再直接判 false
      }

      // 方法2: pgrep -f 按完整命令行兜底匹配 Windsurf.app 主进程
      // 排除自身（xinghuo-windsurf / windsurf-account-manager），避免误命中本软件
      try {
        const { stdout } = await execAsync('pgrep -f "Windsurf.app/Contents/MacOS/Windsurf"');
        const pids = stdout
          .split('\n')
          .map(s => s.trim())
          .filter(Boolean);
        if (pids.length > 0) {
          // 二次校验：取一条 ps 命令行确认不是本软件
          try {
            const { stdout: psOut } = await execAsync(
              `ps -p ${pids.join(',')} -o command=`
            );
            const lines = psOut
              .split('\n')
              .map(s => s.trim())
              .filter(Boolean)
              .filter(line => !/xinghuo|account-manager/i.test(line));
            if (lines.length > 0) {
              console.log('[检测进程] macOS: 发现 Windsurf 主进程 (pgrep -f 兜底)');
              return true;
            }
          } catch (psError) {
            // ps 失败时保守认为命中（pgrep -f 已经过滤了完整路径）
            console.log('[检测进程] macOS: 发现 Windsurf 主进程 (pgrep -f，ps 校验失败)');
            return true;
          }
        }
      } catch (error) {
        if (error.code !== 1) {
          console.warn('[检测进程] macOS: pgrep -f 执行失败:', error.message);
        }
      }

      // 方法3: 最终兜底，使用 ps + grep
      try {
        const { stdout } = await execAsync('ps aux | grep -i "Windsurf.app/Contents/MacOS/Windsurf" | grep -v grep | grep -v xinghuo | grep -v account-manager');
        if (stdout.trim().length > 0) {
          console.log('[检测进程] macOS: 发现 Windsurf 进程 (ps 兜底)');
          return true;
        }
      } catch (error) {
        if (error.code !== 1) {
          console.warn('[检测进程] macOS: ps 执行失败:', error.message);
        }
      }

      // 所有方法都未检测到进程
      console.log('[检测进程] macOS: Windsurf 主进程未运行 (pgrep -x / -f / ps 均未命中)');
      return false;

    } catch (error) {
      console.error('[检测进程] macOS 检测失败:', error.message);
      // 检测失败时返回 false（保守策略）
      return false;
    }
  }

  /**
   * 关闭 Windsurf（优雅关闭 + 强制关闭）- 改进版
   */
  static async closeWindsurf() {
    const { exec } = require('child_process');
    const { promisify } = require('util');
    const execAsync = promisify(exec);

    try {
      console.log('[关闭 Windsurf] 开始关闭流程...');

      if (process.platform === 'win32') {
        return await this.closeWindsurfWindows(execAsync);
      } else if (process.platform === 'darwin') {
        return await this.closeWindsurfMacOS(execAsync);
      }

      throw new Error('不支持的操作系统');
    } catch (error) {
      console.error('[关闭 Windsurf] 错误:', error);
      throw error;
    }
  }

  // 静态变量：缓存 Windows 上 Windsurf 的可执行文件路径
  static cachedWindsurfPath = null;

  /**
   * 持久化已发现的 Windsurf 可执行文件路径到 windsurf-app-config.json 的 customWindsurfPath
   * 用途：保证下次切号哪怕 Windsurf 未运行也能直接定位 exe
   * 策略：仅当用户尚未手动设置有效路径时才写入，避免覆盖用户偏好；失败静默不阻断主流程
   */
  static _persistDetectedExePath(detectedPath) {
    try {
      if (!detectedPath || typeof detectedPath !== 'string') return;
      // app 仅在主进程可用；renderer 模式直接跳过
      if (typeof app === 'undefined' || !app || typeof app.getPath !== 'function') return;

      const userDataPath = app.getPath('userData');
      const configFile = path.join(userDataPath, 'windsurf-app-config.json');
      let config = {};
      if (fsSync.existsSync(configFile)) {
        try {
          const raw = fsSync.readFileSync(configFile, 'utf-8');
          config = JSON.parse(raw) || {};
          // 兼容历史嵌套结构 { success, config: {...} }
          while (config && typeof config === 'object' && config.success !== undefined && config.config) {
            config = config.config;
          }
        } catch (parseErr) {
          // 配置损坏时重置为空对象，避免阻断写入
          config = {};
        }
      }

      const oldPath = config.customWindsurfPath;
      // 已有有效自定义路径：不覆盖（尊重用户手动设置）
      if (oldPath && typeof oldPath === 'string' && fsSync.existsSync(oldPath)) {
        return;
      }
      config.customWindsurfPath = detectedPath;
      try { fsSync.mkdirSync(path.dirname(configFile), { recursive: true }); } catch (_) { /* 目录已存在等情况静默 */ }
      fsSync.writeFileSync(configFile, JSON.stringify(config, null, 2));
      console.log(`[启动 Windsurf] ✓ 已自动持久化 Windsurf 路径到配置: ${detectedPath}`);
    } catch (e) {
      // 失败仅记录日志，绝不影响切号主流程
      console.warn('[启动 Windsurf] 自动持久化路径失败（不影响切号）:', e && e.message);
    }
  }

  /**
   * Windows: 获取正在运行的 Windsurf 可执行文件路径
   */
  static async getRunningWindsurfPath(execAsync) {
    try {
      const { stdout } = await execAsync(
        'wmic process where "name=\'Windsurf.exe\'" get ExecutablePath /format:list',
        { shell: 'cmd.exe', timeout: 5000 }
      );
      const match = stdout.match(/ExecutablePath=(.+\.exe)/i);
      if (match && match[1]) {
        return match[1].trim();
      }
    } catch (error) {
      // 获取失败，忽略
    }
    return null;
  }

  /**
   * Windows: 关闭 Windsurf
   */
  static async closeWindsurfWindows(execAsync) {
    console.log('[关闭 Windsurf] Windows: 开始关闭...');

    // 步骤 0: 在关闭前缓存运行中的 Windsurf 路径（用于后续启动）
    try {
      const runningPath = await this.getRunningWindsurfPath(execAsync);
      if (runningPath) {
        this.cachedWindsurfPath = runningPath;
        console.log(`[关闭 Windsurf] Windows: 已缓存路径: ${runningPath}`);
        // 顺手持久化，下次切号即使 Windsurf 没运行也能直接定位 exe
        this._persistDetectedExePath(runningPath);
      }
    } catch (error) {
      console.log('[关闭 Windsurf] Windows: 获取运行路径失败，继续关闭');
    }

    // 步骤 1: 优雅关闭（带子进程树）
    console.log('[关闭 Windsurf] Windows: 尝试优雅关闭...');
    try {
      await execAsync('taskkill /IM Windsurf.exe /T 2>nul', { shell: 'cmd.exe' });
      console.log('[关闭 Windsurf] Windows: 已发送关闭信号');
    } catch (error) {
      console.log('[关闭 Windsurf] Windows: 优雅关闭命令执行失败（进程可能不存在）');
    }

    // 等待进程关闭（最多 5 秒）
    for (let i = 0; i < 5; i++) {
      await new Promise(resolve => setTimeout(resolve, 1000));
      if (!await this.isRunning()) {
        console.log('[关闭 Windsurf] Windows: 优雅关闭成功');
        return { success: true, method: 'graceful' };
      }
      console.log(`[关闭 Windsurf] Windows: 等待关闭... (${i + 1}/5)`);
    }

    // 步骤 2: 强制关闭所有相关进程
    console.log('[关闭 Windsurf] Windows: 优雅关闭超时，使用强制关闭...');
    const processNames = ['Windsurf.exe', 'Windsurf Helper.exe', 'Windsurf GPU.exe'];

    for (const processName of processNames) {
      try {
        await execAsync(`taskkill /F /T /IM "${processName}" 2>nul`, { shell: 'cmd.exe' });
        console.log(`[关闭 Windsurf] Windows: 已强制关闭 ${processName}`);
      } catch (error) {
        // 进程可能不存在，忽略
      }
    }

    // 最终验证（增加重试次数和等待时间）
    console.log('[关闭 Windsurf] Windows: 验证进程是否已关闭...');
    let stillRunning = false;

    // 多次检测，避免误判（最多检测 3 次，每次间隔 1.5 秒）
    for (let i = 0; i < 3; i++) {
      await new Promise(resolve => setTimeout(resolve, 1500));
      stillRunning = await this.isRunning();

      if (!stillRunning) {
        console.log('[关闭 Windsurf] Windows: 所有进程已关闭');
        return { success: true, method: 'force' };
      }

      console.log(`[关闭 Windsurf] Windows: 进程仍在运行，重试检测... (${i + 1}/3)`);
    }

    // 如果仍在运行，返回警告而不是抛出错误
    if (stillRunning) {
      console.warn('[关闭 Windsurf] Windows: 部分进程可能仍在运行');
      return {
        success: false,
        warning: true,
        message: '部分 Windsurf 进程可能仍在运行，自动关闭未确认'
      };
    }

    console.log('[关闭 Windsurf] Windows: 所有进程已关闭');
    return { success: true, method: 'force' };
  }

  /**
   * macOS: 关闭 Windsurf
   */
  static async closeWindsurfMacOS(execAsync) {
    console.log('[关闭 Windsurf] macOS: 开始关闭...');

    // 步骤 1: 使用 osascript 优雅退出
    console.log('[关闭 Windsurf] macOS: 尝试使用 AppleScript 退出...');
    try {
      await execAsync('osascript -e \'tell application id "com.exafunction.windsurf" to quit\' 2>/dev/null');
      console.log('[关闭 Windsurf] macOS: 已发送退出信号');
    } catch (error) {
      console.log('[关闭 Windsurf] macOS: AppleScript 失败，尝试其他方法');
    }

    // 等待进程关闭（最多 5 秒）
    for (let i = 0; i < 5; i++) {
      await new Promise(resolve => setTimeout(resolve, 1000));
      if (!await this.isRunning()) {
        console.log('[关闭 Windsurf] macOS: 优雅关闭成功');
        return { success: true, method: 'graceful' };
      }
      console.log(`[关闭 Windsurf] macOS: 等待关闭... (${i + 1}/5)`);
    }

    // 步骤 2: 使用 SIGTERM (15) 信号
    // 注意: macOS 上 pgrep/pkill 有时看不到 Windsurf 主进程，必须用 ps+grep 兜底
    console.log('[关闭 Windsurf] macOS: 优雅关闭超时，发送 SIGTERM...');
    try {
      const currentPid = process.pid;
      const { stdout: termPids } = await execAsync('ps aux | grep "Windsurf.app/Contents" | grep -v grep | grep -v xinghuo | awk \'{print $2}\' 2>/dev/null || true');
      const termTargets = termPids.split('\n').map(s => s.trim()).filter(Boolean).filter(p => parseInt(p) !== currentPid);
      for (const pid of termTargets) {
        await execAsync(`kill -15 ${pid} 2>/dev/null || true`);
      }
      if (termTargets.length > 0) console.log(`[关闭 Windsurf] macOS: 已发送 SIGTERM 给 ${termTargets.length} 个进程`);
    } catch (error) {
      console.log('[关闭 Windsurf] macOS: SIGTERM 发送失败');
    }

    // 等待 SIGTERM 生效（最多 3 秒）
    for (let i = 0; i < 3; i++) {
      await new Promise(resolve => setTimeout(resolve, 1000));
      if (!await this.isRunning()) {
        console.log('[关闭 Windsurf] macOS: SIGTERM 关闭成功');
        return { success: true, method: 'sigterm' };
      }
      console.log(`[关闭 Windsurf] macOS: 等待 SIGTERM 生效... (${i + 1}/3)`);
    }

    // 步骤 3: 最后使用 SIGKILL (9) 强制关闭 - 增强版
    console.log('[关闭 Windsurf] macOS: SIGTERM 超时，使用 SIGKILL 强制关闭...');
    try {
      const currentPid = process.pid;
      // 用 ps+grep 获取 Windsurf.app 所有进程 PID（pgrep 在 macOS 上不可靠）
      const { stdout: killPids } = await execAsync('ps aux | grep "Windsurf.app/Contents" | grep -v grep | grep -v xinghuo | awk \'{print $2}\' 2>/dev/null || true');
      const killTargets = killPids.split('\n').map(s => s.trim()).filter(Boolean).filter(p => parseInt(p) !== currentPid);
      for (const pid of killTargets) {
        await execAsync(`kill -9 ${pid} 2>/dev/null || true`);
      }
      if (killTargets.length > 0) console.log(`[关闭 Windsurf] macOS: 已发送 SIGKILL 给 ${killTargets.length} 个进程`);
      else console.log('[关闭 Windsurf] macOS: 未找到 Windsurf 进程');
    } catch (error) {
      console.log('[关闭 Windsurf] macOS: SIGKILL 发送失败');
    }

    // 最终验证（增加重试次数和等待时间）
    console.log('[关闭 Windsurf] macOS: 验证进程是否已关闭...');
    let stillRunning = false;

    // 多次检测，避免误判（最多检测 3 次，每次间隔 1.5 秒）
    for (let i = 0; i < 3; i++) {
      await new Promise(resolve => setTimeout(resolve, 1500));
      stillRunning = await this.isRunning();

      if (!stillRunning) {
        console.log('[关闭 Windsurf] macOS: 所有进程已关闭');
        return { success: true, method: 'sigkill' };
      }

      console.log(`[关闭 Windsurf] macOS: 进程仍在运行，重试检测... (${i + 1}/3)`);
    }

    // 如果仍在运行，返回警告而不是抛出错误
    if (stillRunning) {
      console.warn('[关闭 Windsurf] macOS: 部分进程可能仍在运行');
      return {
        success: false,
        warning: true,
        message: '部分 Windsurf 进程可能仍在运行，自动关闭未确认'
      };
    }

    console.log('[关闭 Windsurf] macOS: 所有进程已关闭');
    return { success: true, method: 'sigkill' };
  }
}

/**
 * 账号切换器
 */
class AccountSwitcher {
  /**
   * 智能等待 Windsurf 进程就绪（替代硬编码 setTimeout）
   * 通过轮询进程状态来检测就绪，而不是盲目等待固定时间
   * @param {Function} log - 日志函数
   * @param {number} maxWaitMs - 最大等待时间（毫秒），默认15秒
   * @param {number} intervalMs - 轮询间隔（毫秒），默认1秒
   * @returns {boolean} - 是否在超时前检测到 Windsurf 运行
   */
  static async waitForWindsurfReady(log = () => { }, maxWaitMs = 15000, intervalMs = 1000) {
    const startTime = Date.now();
    // 先等一小段时间让进程有机会启动
    await new Promise(resolve => setTimeout(resolve, 2000));

    while (Date.now() - startTime < maxWaitMs) {
      try {
        const isRunning = await WindsurfPathDetector.isRunning();
        if (isRunning) {
          // 进程已检测到，再等1秒让UI完成初始化
          await new Promise(resolve => setTimeout(resolve, 1000));
          return true;
        }
      } catch (e) {
        // 检测失败，继续重试
      }
      const elapsed = Math.round((Date.now() - startTime) / 1000);
      if (elapsed > 0 && elapsed % 3 === 0) {
        log(`[切号] 等待软件就绪中... (${elapsed}秒)`);
      }
      await new Promise(resolve => setTimeout(resolve, intervalMs));
    }
    return false;
  }

  static async restartWindsurfAndWait(log = () => { }, maxWaitMs = 15000) {
    log('[切号] 正在自动重启 Windsurf...');
    const closeResult = await WindsurfPathDetector.closeWindsurf();

    if (closeResult.success) {
      log(`[切号] Windsurf 已关闭 (方式: ${closeResult.method})`);
    } else {
      log(`[切号] 自动关闭 Windsurf 未确认成功: ${closeResult.message || '未知原因'}`);
      await new Promise(resolve => setTimeout(resolve, 2000));
      if (await WindsurfPathDetector.isRunning()) {
        throw new Error('自动关闭 Windsurf 失败，无法继续切换');
      }
      log('[切号] 二次检测确认 Windsurf 已关闭');
    }

    await new Promise(resolve => setTimeout(resolve, 2000));
    await WindsurfPathDetector.startWindsurf();
    const ready = await this.waitForWindsurfReady(log, maxWaitMs);
    if (!ready) {
      log('[切号] Windsurf 已启动，仍在加载中，继续完成切换流程');
    } else {
      log('[切号] Windsurf 已自动重启并就绪');
    }
    return true;
  }

  /**
   * 自动重新登录获取 Token（当 CONSTANTS 未定义或其他错误时使用）
   * @param {Object} account - 账号信息（必须包含 email 和 password）
   * @param {Function} log - 日志函数
   * @returns {Object} - 包含新 token 信息的对象
   */
  static async autoRelogin(account, log) {
    if (!account.email || !account.password) {
      throw new Error('账号缺少邮箱或密码，无法自动重新登录');
    }

    log(`[切号] 检测到 CONSTANTS 未定义错误，自动重新登录: ${account.email}`);
    log(`[切号] 正在通过账号密码重新获取 Token...`);

    try {
      // 在主进程中直接使用 AccountLogin 模块
      // accountSwitcher.js 在 js 目录下，所以直接 require 同目录下的 accountLogin
      const AccountLogin = require('./accountLogin');
      const loginBot = new AccountLogin();

      // 日志回调
      const logCallback = (message) => {
        log(`[切号] ${message}`);
      };

      // 执行登录并获取 Token
      const result = await loginBot.loginAndGetTokens({ email: account.email, password: account.password }, logCallback);

      if (!result.success || !result.account) {
        throw new Error(result.error || '重新登录失败：返回结果异常');
      }

      if (!result.account.idToken) {
        throw new Error('重新登录失败：返回的 Token 为空');
      }

      log(`[切号] 重新登录成功，已获取新的 Token`);

      // 返回更新后的账号信息
      return {
        idToken: result.account.idToken,
        accessToken: result.account.idToken,
        refreshToken: result.account.refreshToken,
        apiKey: result.account.apiKey,
        name: result.account.name,
        apiServerUrl: result.account.apiServerUrl,
        idTokenExpiresAt: result.account.idTokenExpiresAt,
        expiresIn: result.account.idTokenExpiresAt ? Math.floor((result.account.idTokenExpiresAt - Date.now()) / 1000) : 3600
      };
    } catch (error) {
      log(`[切号] 自动重新登录失败: ${error.message}`);
      throw error;
    }
  }

  /**
   * 使用 refresh_token 获取 Firebase tokens（通过 Cloudflare Workers 中转）
   */
  static async getFirebaseTokens(refreshToken) {
    const axios = ResilientHttpClient.getClient();

    // 获取 CONSTANTS：优先尝试重新加载 constants 模块（最可靠）
    // 其次使用 accountSwitcherConstants，最后尝试全局 CONSTANTS
    let CONSTANTS_REF = null;

    // 优先尝试重新加载 constants 模块（最可靠的方式）
    try {
      CONSTANTS_REF = require('./constants');
      if (CONSTANTS_REF && CONSTANTS_REF.FIREBASE_API_KEY && CONSTANTS_REF.WORKER_URL) {
        // 加载成功，使用它
      } else {
        CONSTANTS_REF = null;
      }
    } catch (requireError) {
      console.warn('[getFirebaseTokens] 重新加载 constants 模块失败:', requireError.message);
    }

    // 如果重新加载失败，尝试使用 accountSwitcherConstants
    if (!CONSTANTS_REF && accountSwitcherConstants && accountSwitcherConstants.FIREBASE_API_KEY && accountSwitcherConstants.WORKER_URL) {
      CONSTANTS_REF = accountSwitcherConstants;
    }

    // 最后尝试全局 CONSTANTS
    if (!CONSTANTS_REF && typeof CONSTANTS !== 'undefined' && CONSTANTS && CONSTANTS.FIREBASE_API_KEY && CONSTANTS.WORKER_URL) {
      CONSTANTS_REF = CONSTANTS;
    }

    // 最后尝试 window.CONSTANTS
    if (!CONSTANTS_REF && typeof window !== 'undefined' && window.CONSTANTS && window.CONSTANTS.FIREBASE_API_KEY && window.CONSTANTS.WORKER_URL) {
      CONSTANTS_REF = window.CONSTANTS;
    }

    if (!CONSTANTS_REF || !CONSTANTS_REF.FIREBASE_API_KEY || !CONSTANTS_REF.WORKER_URL) {
      // 抛出包含完整错误信息的错误，便于调试和自动重新登录
      const errorMsg = 'CONSTANTS is not defined';
      console.error('[getFirebaseTokens] 无法获取 CONSTANTS');
      console.error('[getFirebaseTokens] accountSwitcherConstants:', accountSwitcherConstants);
      throw new Error(errorMsg);
    }

    const FIREBASE_API_KEY = CONSTANTS_REF.FIREBASE_API_KEY;
    const WORKER_URL = CONSTANTS_REF.WORKER_URL;
    const WORKER_URL_BACKUP = CONSTANTS_REF.WORKER_URL_BACKUP;
    const WORKER_URL_BACKUP_2 = CONSTANTS_REF.WORKER_URL_BACKUP_2;

    const headersJSON = {
      'Content-Type': 'application/json',
      'X-Auth-Key': CONSTANTS_REF.WORKER_AUTH_KEY,
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36'
    };

    const payloadJSON = {
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      api_key: FIREBASE_API_KEY
    };

    const channels = [
      { name: 'Worker主节点', url: `${WORKER_URL}/refresh`, body: payloadJSON, headers: headersJSON },
      ...(WORKER_URL_BACKUP ? [{ name: 'Worker备用节点1', url: `${WORKER_URL_BACKUP}/refresh`, body: payloadJSON, headers: headersJSON }] : []),
      ...(WORKER_URL_BACKUP_2 ? [{ name: 'Worker备用节点2', url: `${WORKER_URL_BACKUP_2}/refresh`, body: payloadJSON, headers: headersJSON }] : [])
    ];

    let lastError = null;
    let lastErrorData = null;

    for (const channel of channels) {
      try {
        console.log(`[getFirebaseTokens] 尝试节点: ${channel.name} (${channel.url})`);
        const response = await axios.post(channel.url, channel.body, {
          headers: channel.headers,
          timeout: CONSTANTS_REF.REQUEST_TIMEOUT
        });

        console.log(`[getFirebaseTokens] 节点 ${channel.name} 成功获取 Token`);
        return {
          idToken: response.data.id_token || response.data.idToken,
          accessToken: response.data.access_token || response.data.id_token || response.data.idToken,
          refreshToken: response.data.refresh_token || response.data.refreshToken || refreshToken,
          expiresIn: parseInt(response.data.expires_in || response.data.expiresIn || 3600)
        };
      } catch (error) {
        lastError = error;
        if (error.response) {
          lastErrorData = error.response.data;
          console.warn(`[getFirebaseTokens] 节点 ${channel.name} 返回错误:`, error.response.data);
          
          // 如果是明确的凭据错误，直接抛出，不再重试后续通道
          const errMsg = JSON.stringify(error.response.data);
          if (errMsg.includes('INVALID_REFRESH_TOKEN') || errMsg.includes('TOKEN_EXPIRED') || errMsg.includes('USER_DISABLED') || errMsg.includes('USER_NOT_FOUND')) {
            throw new Error(`Token 已失效: ${errMsg}`);
          }
        } else {
          console.warn(`[getFirebaseTokens] 节点 ${channel.name} 请求失败: ${error.message}`);
        }
      }
    }

    // 所有节点都失败
    if (lastErrorData) {
      console.error('所有节点尝试均失败。最后返回错误:', lastErrorData);
      throw new Error(`Workers 错误: ${JSON.stringify(lastErrorData)}`);
    }
    if (lastError && (lastError.code === 'ENOTFOUND' || lastError.code === 'ETIMEDOUT' || lastError.code === 'ECONNREFUSED')) {
      throw new Error('所有服务器节点均无法连接，请检查网络连接或开启全局代理');
    }
    throw lastError || new Error('Token 刷新请求失败');
  }

  /**
   * 使用 access_token 获取 api_key
   */
  static async getApiKey(accessToken) {
    const axios = ResilientHttpClient.getClient();

    // 获取 CONSTANTS：优先尝试重新加载 constants 模块（最可靠）
    // 其次使用 accountSwitcherConstants，最后尝试全局 CONSTANTS
    let CONSTANTS_REF = null;

    // 优先尝试重新加载 constants 模块（最可靠的方式）
    try {
      CONSTANTS_REF = require('./constants');
      if (CONSTANTS_REF && CONSTANTS_REF.WINDSURF_REGISTER_API) {
        // 加载成功，使用它
      } else {
        CONSTANTS_REF = null;
      }
    } catch (requireError) {
      console.warn('[getApiKey] 重新加载 constants 模块失败:', requireError.message);
    }

    // 如果重新加载失败，尝试使用 accountSwitcherConstants
    if (!CONSTANTS_REF && accountSwitcherConstants && accountSwitcherConstants.WINDSURF_REGISTER_API) {
      CONSTANTS_REF = accountSwitcherConstants;
    }

    // 最后尝试全局 CONSTANTS
    if (!CONSTANTS_REF && typeof CONSTANTS !== 'undefined' && CONSTANTS && CONSTANTS.WINDSURF_REGISTER_API) {
      CONSTANTS_REF = CONSTANTS;
    }

    // 最后尝试 window.CONSTANTS
    if (!CONSTANTS_REF && typeof window !== 'undefined' && window.CONSTANTS && window.CONSTANTS.WINDSURF_REGISTER_API) {
      CONSTANTS_REF = window.CONSTANTS;
    }

    if (!CONSTANTS_REF || !CONSTANTS_REF.WINDSURF_REGISTER_API) {
      // 抛出包含完整错误信息的错误，便于调试和自动重新登录
      const errorMsg = 'CONSTANTS is not defined';
      console.error('[getApiKey] 无法获取 CONSTANTS');
      throw new Error(errorMsg);
    }

    try {
      const response = await axios.post(
        CONSTANTS_REF.WINDSURF_REGISTER_API,
        {
          firebase_id_token: accessToken
        },
        {
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36'
          },
          timeout: CONSTANTS_REF.REQUEST_TIMEOUT
        }
      );

      return {
        apiKey: response.data.api_key,
        name: response.data.name,
        apiServerUrl: response.data.api_server_url
      };
    } catch (error) {
      if (error.code === 'ENOTFOUND' || error.code === 'ETIMEDOUT' || error.code === 'ECONNREFUSED') {
        throw new Error('无法连接到 Windsurf 服务器，请检查网络连接或开启代理');
      }
      throw error;
    }
  }

  /**
   * 统一获取有效的账号凭证
   * 按优先级依次尝试：缓存Token → refreshToken刷新 → 邮箱密码登录
   * 成功后自动保存到账号文件
   * @param {Object} account - 账号信息
   * @param {Function} log - 日志回调
   * @returns {Object} - { apiKey, name, apiServerUrl, firebaseToken }
   */
  static async ensureValidCredentials(account, log) {
    let apiKey = account.apiKey;
    let name = account.name;
    let apiServerUrl = account.apiServerUrl;
    let firebaseToken = null;
    const hasCompleteCredentials = !!(apiKey && name && apiServerUrl);

    // 阶段0：检测 Devin 账号（auth1_ 或 devin-session-token$ 前缀的 Token）
    // Devin 账号的 refreshToken 不是 Firebase 格式，不能走 Firebase 刷新流程
    const isDevinAccount = this.isDevinToken(account.refreshToken || '') ||
      this.isDevinToken(account.idToken || '') ||
      account.authProvider === 'devin';

    // 阶段1：如果已有完整凭证且 idToken 未过期，直接使用缓存
    // 对于 Devin 账号，只要 idToken 存在且未过期即可；对于 Firebase 账号，需要完整凭证
    const isValidDevin = isDevinAccount && account.idToken;
    if (hasCompleteCredentials || isValidDevin) {
      apiKey = account.apiKey || '';
      name = account.name || (account.email ? account.email.split('@')[0] : '');
      apiServerUrl = account.apiServerUrl || 'https://server.self-serve.windsurf.com';

      const now = Date.now();
      const tokenExpired = account.idTokenExpiresAt && now >= account.idTokenExpiresAt;
      if (account.idToken && !tokenExpired) {
        log('[切号] 使用缓存的 Token');
        return { apiKey, name, apiServerUrl, firebaseToken: account.idToken };
      }
    }

    // 阶段2：Devin 账号跳过 Firebase 刷新，直接走密码登录
    if (isDevinAccount) {
      log('[切号] 检测到 Devin 账号，跳过 Firebase Token 刷新...');
      // Devin 账号没有 Firebase refreshToken，直接降级到密码登录
    } else if (account.refreshToken) {
      // 阶段2-Firebase：尝试用 refreshToken 刷新
      try {
        log('[切号] 正在刷新 Token...');
        const tokens = await this.getFirebaseTokens(account.refreshToken);
        firebaseToken = tokens.idToken;

        // 如果凭证不完整，还需要通过 API 获取 apiKey
        if (!hasCompleteCredentials) {
          log('[切号] 正在获取 API Key...');
          const apiKeyInfo = await this.getApiKey(tokens.accessToken);
          apiKey = apiKeyInfo.apiKey;
          name = apiKeyInfo.name;
          apiServerUrl = apiKeyInfo.apiServerUrl;
        }

        // 保存到账号文件
        await this._saveTokensToAccount(account, {
          idToken: firebaseToken,
          refreshToken: tokens.refreshToken,
          expiresIn: tokens.expiresIn,
          apiKey, name, apiServerUrl
        }, log);

        return { apiKey, name, apiServerUrl, firebaseToken };
      } catch (e) {
        // 可恢复错误：CONSTANTS 未定义 / TOKEN 过期 / 401 → 降级到密码登录
        const isRecoverable = e.message && (
          e.message.includes('CONSTANTS is not defined') ||
          e.message.toLowerCase().includes('constants') ||
          e.message.includes('TOKEN_EXPIRED') ||
          e.message.includes('INVALID_REFRESH_TOKEN') ||
          e.message.includes('401') ||
          e.message.includes('400')
        );

        if (isRecoverable && account.email && account.password) {
          log(`[切号] Token 刷新失败 (${e.message})，降级到密码登录...`);
        } else if (isRecoverable) {
          throw new Error(`获取 Token 失败: ${e.message}\n账号缺少邮箱或密码，无法自动恢复`);
        } else {
          throw new Error(`获取 Token 失败: ${e.message}\n请检查网络连接和账号状态`);
        }
      }
    }

    // 阶段3：使用邮箱密码重新登录
    if (account.email && account.password) {
      log('[切号] 正在使用邮箱密码获取凭证...');
      const reloginResult = await this.autoRelogin(account, log);
      firebaseToken = reloginResult.idToken;
      apiKey = reloginResult.apiKey || apiKey;
      name = reloginResult.name || name;
      apiServerUrl = reloginResult.apiServerUrl || apiServerUrl;

      // 保存到账号文件
      await this._saveTokensToAccount(account, {
        idToken: firebaseToken,
        refreshToken: reloginResult.refreshToken,
        idTokenExpiresAt: reloginResult.idTokenExpiresAt,
        apiKey, name, apiServerUrl
      }, log);

      return { apiKey, name, apiServerUrl, firebaseToken };
    }

    // 所有方式都无法获取凭证
    throw new Error('账号凭证不完整，且无法自动获取\n请重新登录获取完整账号信息');
  }

  /**
   * 保存 Token 信息到账号文件（内部辅助方法）
   * @param {Object} account - 原始账号对象
   * @param {Object} tokenData - 要保存的 token 数据
   * @param {Function} log - 日志回调
   */
  static async _saveTokensToAccount(account, tokenData, log) {
    try {
      const { app: electronApp } = require('electron');
      const accountsFilePath = path.join(electronApp.getPath('userData'), 'accounts.json');
      let accounts = [];
      try {
        const data = await fs.readFile(accountsFilePath, 'utf-8');
        accounts = JSON.parse(data);
      } catch (e) {
        log('[切号] 读取账号文件失败，跳过保存');
        return;
      }

      const accountIndex = accounts.findIndex(acc => acc.id === account.id || acc.email === account.email);
      if (accountIndex !== -1) {
        const now = Date.now();
        if (tokenData.idToken) accounts[accountIndex].idToken = tokenData.idToken;
        if (tokenData.refreshToken) accounts[accountIndex].refreshToken = tokenData.refreshToken;
        if (tokenData.apiKey) accounts[accountIndex].apiKey = tokenData.apiKey;
        if (tokenData.name) accounts[accountIndex].name = tokenData.name;
        if (tokenData.apiServerUrl) accounts[accountIndex].apiServerUrl = tokenData.apiServerUrl;
        // 保存 Devin 账号扩展字段
        if (tokenData.authProvider) accounts[accountIndex].authProvider = tokenData.authProvider;
        if (tokenData.devinAuth1Token) accounts[accountIndex].devinAuth1Token = tokenData.devinAuth1Token;
        if (tokenData.authMethod) accounts[accountIndex].authMethod = tokenData.authMethod;
        accounts[accountIndex].idTokenExpiresAt = tokenData.idTokenExpiresAt || (now + (tokenData.expiresIn || 3600) * 1000);
        accounts[accountIndex].updatedAt = new Date().toISOString();

        await fs.writeFile(accountsFilePath, JSON.stringify(accounts, null, 2), { encoding: 'utf-8' });
        
        // 反向同步到插件：把最新刷新的 Token 同步到共享文件
        try {
          const { sharedDataManager } = require('./sharedDataManager');
          if (sharedDataManager) {
            await sharedDataManager.syncAccounts(accounts);
          }
        } catch (syncErr) {
          log(`[切号] 同步凭证到插件失败: ${syncErr.message}`);
        }

        log('[切号] 已保存凭证到账号文件并同步到插件');
      }
    } catch (e) {
      log(`[切号] 保存凭证数据失败: ${e.message}`);
    }
  }

  /**
   * 跨平台加密 sessions 数据 - 使用 Electron safeStorage API
   */
  static async encryptSessions(sessionsData) {
    const jsonString = JSON.stringify(sessionsData);

    try {
      // 检查 safeStorage 是否可用
      if (typeof safeStorage === 'undefined' || !safeStorage || typeof safeStorage.isEncryptionAvailable !== 'function' || !safeStorage.isEncryptionAvailable()) {
        throw new Error('Electron safeStorage 不可用');
      }

      console.log('[加密] 使用 Electron safeStorage API 加密...');
      const encryptedBuffer = safeStorage.encryptString(jsonString);

      console.log('[加密] ✅ 加密成功，Buffer 长度:', encryptedBuffer.length);
      console.log('[加密] 格式: Electron safeStorage 原生格式');

      return encryptedBuffer;
    } catch (error) {
      console.error('[加密] ❌ 加密失败:', error);
      throw error;
    }
  }

  /**
   * 验证加密是否可用
   */
  static isEncryptionAvailable() {
    try {
      return typeof safeStorage !== 'undefined' && safeStorage && typeof safeStorage.isEncryptionAvailable === 'function' && safeStorage.isEncryptionAvailable();
    } catch (error) {
      console.error('[加密] 检查加密可用性失败:', error);
      return false;
    }
  }

  /**
   * Windows: 验证 Local State 文件是否存在
   */
  static checkLocalStateForWindows() {
    if (process.platform !== 'win32') {
      return { success: true, message: '非Windows平台，无需检查' };
    }

    try {
      const { app } = require('electron');
      const toolUserData = app.getPath('userData');
      const toolLocalState = path.join(toolUserData, 'Local State');

      const fs = require('fs');
      if (!fs.existsSync(toolLocalState)) {
        return {
          success: false,
          message: 'Local State 文件不存在',
          suggestion: '请确保 Windsurf 已安装并至少运行过一次'
        };
      }

      // 检查文件内容
      const localState = JSON.parse(fs.readFileSync(toolLocalState, 'utf-8'));
      if (!localState.os_crypt || !localState.os_crypt.encrypted_key) {
        return {
          success: false,
          message: 'Local State 文件格式不正确',
          suggestion: '请重新安装 Windsurf 或联系技术支持'
        };
      }

      return {
        success: true,
        message: 'Local State 文件正常',
        encryptedKeyLength: localState.os_crypt.encrypted_key.length
      };
    } catch (error) {
      return {
        success: false,
        message: `检查失败: ${error.message}`,
        suggestion: '请确保有足够的文件访问权限'
      };
    }
  }

  /**
   * 解密 sessions 数据 - 使用 Electron safeStorage API（用于测试）
   */
  static async decryptSessions(encryptedBuffer) {
    try {
      if (typeof safeStorage === 'undefined' || !safeStorage || typeof safeStorage.isEncryptionAvailable !== 'function' || !safeStorage.isEncryptionAvailable()) {
        throw new Error('Electron safeStorage 不可用');
      }

      console.log('[解密] 使用 Electron safeStorage API 解密...');
      const decryptedString = safeStorage.decryptString(encryptedBuffer);

      console.log('[解密] ✅ 解密成功');
      return JSON.parse(decryptedString);
    } catch (error) {
      console.error('[解密] ❌ 解密失败:', error);
      throw error;
    }
  }

  /**
   * 测试加密解密是否正常工作
   */
  static async testEncryption() {
    try {
      console.log('[测试] 开始加密解密测试...');

      const testData = [{
        id: 'test-session',
        accessToken: 'test-token',
        account: { id: 'test-id', label: 'test@example.com' }
      }];

      // 加密
      const encrypted = await this.encryptSessions(testData);
      console.log('[测试] 加密成功，长度:', encrypted.length);

      // 解密
      const decrypted = await this.decryptSessions(encrypted);
      console.log('[测试] 解密成功');

      // 验证
      const match = JSON.stringify(testData) === JSON.stringify(decrypted);
      console.log('[测试] 数据匹配:', match ? '' : '');

      return match;
    } catch (error) {
      console.error('[测试] 测试失败:', error);
      return false;
    }
  }

  /**
   * 写入数据库（使用 sql.js - 唯一可靠的方案）
   */
  static async writeToDB(key, value) {
    const dbPath = WindsurfPathDetector.getDBPath();

    try {
      // 检查值是否为 null 或 undefined
      if (value === null || value === undefined) {
        console.error(`尝试写入 null/undefined 值到 key: ${key}`);
        throw new Error(`Cannot write null/undefined value to key: ${key}`);
      }

      // 读取数据库文件
      const dbBuffer = await fs.readFile(dbPath);

      // 安全初始化 sql.js
      let SQL;
      let db;
      try {
        const initSqlJs = require('sql.js');
        const initPromise = new Promise(resolve => {
          // Add a small delay to allow other tasks to run, if needed
          setTimeout(() => resolve(initSqlJs()), 0);
        });
        const timeoutPromise = new Promise((_, reject) =>
          setTimeout(() => reject(new Error('sql.js初始化超时')), 10000)
        );

        SQL = await Promise.race([initPromise, timeoutPromise]);
        db = new SQL.Database(dbBuffer);
      } catch (sqlError) {
        console.error('[账号切换] sql.js初始化失败:', sqlError.message);
        throw new Error(`数据库写入失败: ${sqlError.message}`);
      }

      try {
        let finalValue;

        // 处理不同类型的值
        if (Buffer.isBuffer(value)) {
          // Buffer 需要转为 JSON 格式的字符串（Windsurf 的存储格式）
          finalValue = JSON.stringify({
            type: 'Buffer',
            data: Array.from(value)
          });
        } else if (typeof value === 'object') {
          // 普通对象转为 JSON 字符串
          finalValue = JSON.stringify(value);
          // 验证 JSON 字符串不是 "null"
          if (finalValue === 'null') {
            console.error(`JSON.stringify 返回 "null" for key: ${key}`, value);
            throw new Error(`JSON.stringify returned "null" for key: ${key}`);
          }
        } else {
          // 字符串直接使用
          finalValue = value;
        }

        // 执行插入或更新
        db.run('INSERT OR REPLACE INTO ItemTable (key, value) VALUES (?, ?)', [key, finalValue]);

        // 导出数据库
        const data = db.export();

        // 写回文件
        await fs.writeFile(dbPath, data);

        console.log(`已写入数据库 (sql.js): ${key}`);
        return true;
      } finally {
        db.close();
      }
    } catch (error) {
      console.error(`sql.js 写入失败:`, error);
      throw error;
    }
  }

  /**
   * 备份数据库
   */
  static async backupDB() {
    const dbPath = WindsurfPathDetector.getDBPath();
    const backupPath = dbPath + '.backup.' + Date.now();

    try {
      await fs.copyFile(dbPath, backupPath);
      console.log('数据库已备份:', backupPath);
    } catch (error) {
      console.warn('备份数据库失败:', error.message);
    }
  }

  /**
   * 生成标准的机器 ID
   */
  static generateMachineIds() {
    return {
      machineId: crypto.createHash('sha256').update(crypto.randomBytes(32)).digest('hex'),
      macMachineId: crypto.createHash('sha512').update(crypto.randomBytes(64)).digest('hex'),
      sqmId: `{${uuidv4().toUpperCase()}}`,
      devDeviceId: uuidv4(),
      serviceMachineId: uuidv4()
    };
  }

  /**
   * 重置机器 ID (跨平台)
   */
  static async resetMachineId() {
    const platform = process.platform;
    const storageJsonPath = WindsurfPathDetector.getStorageJsonPath();
    const fsSync = require('fs');

    try {
      // 生成新的机器 ID
      const ids = this.generateMachineIds();

      // 检查并移除文件只读属性（解决 EPERM 问题）
      try {
        if (fsSync.existsSync(storageJsonPath)) {
          const stats = fsSync.statSync(storageJsonPath);
          // 检查文件是否为只读（Windows: 无写权限；Unix: 无用户写权限）
          if (platform === 'win32') {
            // Windows 下，尝试移除只读属性
            try {
              fsSync.chmodSync(storageJsonPath, 0o666);
              console.log('[机器码] 已移除 storage.json 只读属性');
            } catch (chmodError) {
              console.warn('[机器码] 无法修改文件属性:', chmodError.message);
            }
          }
        }
      } catch (attrError) {
        console.warn('[机器码] 检查文件属性失败:', attrError.message);
      }

      // 读取 storage.json，如果不存在则创建
      let storageData = {};
      try {
        const content = await fs.readFile(storageJsonPath, 'utf-8');
        storageData = JSON.parse(content);
      } catch (error) {
        console.warn('[机器码] storage.json 不存在或格式错误，创建新文件');
        storageData = {};
      }

      // 更新机器 ID 字段
      storageData['telemetry.machineId'] = ids.machineId;
      storageData['telemetry.sqmId'] = ids.sqmId;
      storageData['telemetry.devDeviceId'] = ids.devDeviceId;

      // macOS 特有字段
      if (platform === 'darwin') {
        storageData['telemetry.macMachineId'] = ids.macMachineId;
      }

      // 写回 storage.json（带重试逻辑，增加重试次数和等待时间）
      const maxRetries = 8;
      let lastError = null;
      for (let i = 0; i < maxRetries; i++) {
        try {
          // 等待文件句柄释放
          if (i > 0) {
            console.log(`[机器码] 等待文件释放，重试 ${i + 1}/${maxRetries}...`);
            // 递增等待时间：1.5s, 3s, 4.5s, 6s, 7.5s, 9s, 10.5s
            await new Promise(resolve => setTimeout(resolve, 1500 * (i + 1)));
          }
          await fs.writeFile(storageJsonPath, JSON.stringify(storageData, null, 2));
          console.log('[机器码] storage.json 已更新');
          lastError = null;
          break;
        } catch (writeError) {
          lastError = writeError;
          console.warn(`[机器码] 写入失败 (${i + 1}/${maxRetries}): ${writeError.message}`);

          // EPERM 错误时，自动尝试强制杀死所有 Windsurf 相关进程（前3次重试时）
          if (writeError.code === 'EPERM' && platform === 'win32' && i < 3) {
            console.warn('[机器码] EPERM 错误，尝试强制杀死所有 Windsurf 相关进程...');
            try {
              execSync('taskkill /F /IM Windsurf.exe /T 2>nul', { encoding: 'utf-8' });
            } catch (e) { /* 忽略进程不存在的错误 */ }
            try {
              execSync('taskkill /F /IM "Code - Insiders.exe" /T 2>nul', { encoding: 'utf-8' });
            } catch (e) { /* 忽略 */ }
            try {
              execSync('taskkill /F /IM "extensionHost.exe" /T 2>nul', { encoding: 'utf-8' });
            } catch (e) { /* 忽略 */ }
            console.warn('[机器码] 已尝试杀死残留进程，等待后重试...');
          }
        }
      }

      if (lastError) {
        // EPERM 错误时提供详细的操作指导
        if (lastError.code === 'EPERM') {
          const filePath = storageJsonPath.replace(/\//g, '\\');
          const folderPath = path.dirname(filePath);
          const errorGuide = `文件被占用，无法写入。软件已尝试自动关闭进程但仍然失败。

请按以下步骤手动操作后重试：

【步骤1】彻底关闭 Windsurf 进程
  1. 按 Ctrl+Shift+Esc 打开任务管理器
  2. 在搜索框输入 "Windsurf"
  3. 右键点击找到的所有进程 → 结束任务
  4. 同样搜索 "Code" 并结束相关进程

【步骤2】检查文件只读属性
  1. 打开文件夹: ${folderPath}
  2. 右键点击 storage.json → 属性
  3. 取消勾选"只读"→ 点击确定

【步骤3】如有杀毒/同步软件
  - 暂时关闭杀毒软件，或将 Windsurf 目录添加到白名单
  - 如使用 OneDrive/坚果云，暂停同步后重试

完成以上步骤后，请重新点击切换账号。`;
          throw new Error(errorGuide);
        }
        throw lastError;
      }

      // Windows: 重置注册表
      if (platform === 'win32') {
        const registryResult = await this.resetWindowsRegistry();
        if (!registryResult) {
          console.warn('[机器码] Windows 注册表未重置（需要管理员权限）');
          console.warn('[机器码] 这不影响切号，storage.json 的机器ID已成功重置');
          ids.registryResetFailed = true;
        } else {
          ids.registryGuid = registryResult;
          ids.registryResetFailed = false;
        }
      }

      return ids;
    } catch (error) {
      throw new Error(`重置机器 ID 失败: ${error.message}`);
    }
  }

  /**
   * Windows: 重置注册表 MachineGuid
   */
  static async resetWindowsRegistry() {
    try {
      const newGuid = uuidv4();
      const registryPath = 'HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Cryptography';

      // 尝试修改注册表
      const command = `reg add "${registryPath}" /v MachineGuid /t REG_SZ /d "${newGuid}" /f`;
      execSync(command, { encoding: 'utf-8' });

      // 验证是否修改成功
      try {
        const verifyCommand = `reg query "${registryPath}" /v MachineGuid`;
        const output = execSync(verifyCommand, { encoding: 'utf-8' });

        if (output.includes(newGuid)) {
          console.log('[注册表] Windows 注册表 MachineGuid 已重置并验证');
          return newGuid;
        } else {
          console.warn('[注册表] 注册表修改后验证失败');
          return null;
        }
      } catch (verifyError) {
        console.warn('[注册表] 无法验证注册表修改');
        return newGuid; // 假设成功
      }

    } catch (error) {
      // 检查是否是权限问题
      if (error.message.includes('Access is denied') || error.message.includes('拒绝访问')) {
        console.warn('[注册表] 重置注册表失败: 需要管理员权限');
        console.warn('[注册表] 这不影响切号，storage.json 的机器ID已成功重置');
      } else {
        console.warn('[注册表] 重置注册表失败:', error.message);
      }
      return null;
    }
  }

  /**
   * 切换账号（主函数）
   * @param {Object} account - 账号信息
   * @param {Function} logCallback - 日志回调函数
   */
  static async switchAccount(account, logCallback = null) {
    const log = (msg) => {
      console.log(msg);
      if (logCallback) logCallback(msg);
    };

    try {
      log('[切号] 正在初始化神经连接矩阵，准备覆盖目标拓扑结构...');
      log(`[切号] 锁定目标量子签名 (识别码: ${account.email})`);

      // 记录操作日志（参考 chaogei 项目的 OperationLog）
      if (OperationLogger) {
        OperationLogger.log(OperationType.SWITCH_ACCOUNT, 'success', `开始切换账号: ${account.email}`, { email: account.email, accountId: account.id });
      }

      // ========== 优先尝试独家换号方案（无需重启 Windsurf） ==========
      // 只要账号有任何一种有效凭证（密码/apiKey/未过期idToken/refreshToken）就尝试无感路径
      const hasAnyCredential = account.password || account.apiKey ||
        (account.idToken && account.idTokenExpiresAt && (Date.now() + 60000) < account.idTokenExpiresAt) ||
        account.refreshToken;
      if (account.email && hasAnyCredential) {
        try {
          const seamlessResult = await this.seamlessSwitchAccount(account, log);
          // seamlessSwitchAccount 内部已包含完整的 fallback 逻辑（关闭→写入→重启），
          // 无论成败都直接返回结果，避免下方兜底方案重复执行关闭流程
          return seamlessResult;
        } catch (seamlessError) {
          // WINDSURF_CRASHED 错误已在 seamlessSwitchAccount 中输出详细提示
          if (seamlessError.message !== 'WINDSURF_CRASHED') {
            log(`[切号] 独家换号通道异常: ${seamlessError.message}`);
          }
          log('[切号] 正在切换备用通道...');
        }
      } else {
        log('[切号] 正在连接通用换号通道...');
        log(`[切号] 💡 该账号缺少所有凭证（无密码/apiKey/Token），无法走无感路径`);
      }

      // ========== 兜底方案：数据库写入方案 ==========

      // Windows: 检查加密环境
      if (process.platform === 'win32') {
        const localStateCheck = this.checkLocalStateForWindows();
        if (!localStateCheck.success) {
          log('[切号] Local State 检查失败');
          log(`[切号]    错误: ${localStateCheck.message}`);
          log(`[切号]    建议: ${localStateCheck.suggestion}`);
          throw new Error(`Windows 加密环境异常: ${localStateCheck.message}\n${localStateCheck.suggestion}`);
        }
      }

      // ========== 数据库写入方案（兜底方案，需重启 Windsurf） ==========
      // 当一键换号失败或账号没有密码时，使用此方案
      log('[切号] 使用数据库写入方案切换账号（需重启 Windsurf）');

      // ========== 步骤 1: 检查并关闭 Windsurf ==========
      log('[切号] ========== 步骤 1: 检查并关闭 Windsurf ==========');

      const isInstalled = await WindsurfPathDetector.isInstalled();
      if (!isInstalled) {
        throw new Error('未检测到 Windsurf，请确保已安装');
      }
      log('[切号] Windsurf 已安装');

      const isRunning = await WindsurfPathDetector.isRunning();
      if (isRunning) {
        log('[切号] 检测到 Windsurf 正在运行');
        log('[切号]  必须关闭 Windsurf 才能安全切换账号');
        log('[切号] 正在关闭 Windsurf...');

        const closeResult = await WindsurfPathDetector.closeWindsurf();

        // 检查关闭结果
        if (closeResult.success) {
          log(`[切号] Windsurf 已关闭 (方式: ${closeResult.method})`);
          // 等待进程完全退出，释放文件句柄
          log('[切号] 等待进程完全退出...');
          await new Promise(resolve => setTimeout(resolve, 3000));
        } else if (closeResult.warning) {
          // 关闭可能失败，但允许用户选择继续
          log(`[切号] ${closeResult.message}`);
          log('[切号] 正在执行二次检测，确认是否可以继续');

          // 再次检测，给用户一个确认的机会
          await new Promise(resolve => setTimeout(resolve, 2000));
          const stillRunning = await WindsurfPathDetector.isRunning();

          if (stillRunning) {
            throw new Error('自动关闭 Windsurf 失败，无法继续切换');
          } else {
            log('[切号] 二次检测：Windsurf 已关闭');
          }
        }
      } else {
        log('[切号] Windsurf 未运行，无需关闭');
      }

      // ========== 步骤 2: 重置机器 ID ==========
      log('[切号] ========== 步骤 2: 重置机器 ID ==========');

      const ids = await this.resetMachineId();
      log(`[切号] 机器 ID 已重置`);
      log(`[切号]    machineId: ${ids.machineId.substring(0, 16)}...`);
      log(`[切号]    sqmId: ${ids.sqmId}`);
      log(`[切号]    devDeviceId: ${ids.devDeviceId}`);
      if (ids.macMachineId) {
        log(`[切号]    macMachineId: ${ids.macMachineId.substring(0, 16)}...`);
      }

      // Windows 注册表状态
      if (process.platform === 'win32') {
        if (ids.registryResetFailed) {
          log('[切号]  Windows 注册表未能重置（需要管理员权限）');
          log('[切号] 这不影响切号，storage.json 的机器ID已成功重置');
        } else if (ids.registryGuid) {
          log(`[切号]    注册表 GUID: ${ids.registryGuid}`);
        }
      }

      // ========== 步骤 3: 获取账号凭证（已重构到 ensureValidCredentials） ==========
      log('[切号] ========== 步骤 3: 获取账号凭证 ==========');
      let apiKey, name, apiServerUrl, firebaseToken;
      {
        const credentials = await this.ensureValidCredentials(account, log);
        apiKey = credentials.apiKey;
        name = credentials.name;
        apiServerUrl = credentials.apiServerUrl;
        firebaseToken = credentials.firebaseToken;
      }
      log(`[切号] 凭证获取完成: ${name}`);

      /* [已重构] 旧凭证获取逻辑已迁移到 ensureValidCredentials 方法
      // 优先使用账号文件中已有的数据
      if (account.apiKey && account.name && account.apiServerUrl) {
        apiKey = account.apiKey;
        name = account.name;
        apiServerUrl = account.apiServerUrl;

        // 检查 idToken 是否存在且未过期
        const now = Date.now();
        const tokenExpired = account.idTokenExpiresAt && now >= account.idTokenExpiresAt;

        if (account.idToken && !tokenExpired) {
          firebaseToken = account.idToken;
        } else if (account.refreshToken) {
          try {
            const tokens = await this.getFirebaseTokens(account.refreshToken);
            firebaseToken = tokens.idToken;

            // 更新账号文件中的 idToken 和过期时间
            try {
              const { app } = require('electron');
              const accountsFilePath = path.join(app.getPath('userData'), 'accounts.json');
              const accountsData = await fs.readFile(accountsFilePath, 'utf-8');
              const accounts = JSON.parse(accountsData);

              const accountIndex = accounts.findIndex(acc => acc.id === account.id || acc.email === account.email);
              if (accountIndex !== -1) {
                accounts[accountIndex].idToken = tokens.idToken;
                accounts[accountIndex].idTokenExpiresAt = now + (tokens.expiresIn * 1000);
                accounts[accountIndex].refreshToken = tokens.refreshToken;
                accounts[accountIndex].updatedAt = new Date().toISOString();

                await fs.writeFile(accountsFilePath, JSON.stringify(accounts, null, 2), { encoding: 'utf-8' });
              }
            } catch (updateError) {
              log(`[切号] 更新账号文件失败: ${updateError.message}`);
            }
          } catch (e) {
            // 如果错误是 CONSTANTS is not defined，尝试自动重新登录
            const isConstantsError = e.message && (
              e.message.includes('CONSTANTS is not defined') ||
              e.message.includes('CONSTANTS is not defined or incomplete') ||
              e.message.toLowerCase().includes('constants')
            );

            if (isConstantsError) {
              log(`[切号] 检测到 CONSTANTS 未定义错误: ${e.message}`);
              log(`[切号] 尝试自动重新登录获取 Token`);
              try {
                const reloginResult = await this.autoRelogin(account, log);
                firebaseToken = reloginResult.idToken;
                apiKey = reloginResult.apiKey;
                name = reloginResult.name;
                apiServerUrl = reloginResult.apiServerUrl;

                // 更新账号文件中的 token 信息
                try {
                  const { app } = require('electron');
                  const accountsFilePath = path.join(app.getPath('userData'), 'accounts.json');
                  const accountsData = await fs.readFile(accountsFilePath, 'utf-8');
                  const accounts = JSON.parse(accountsData);

                  const accountIndex = accounts.findIndex(acc => acc.id === account.id || acc.email === account.email);
                  if (accountIndex !== -1) {
                    accounts[accountIndex].idToken = reloginResult.idToken;
                    accounts[accountIndex].idTokenExpiresAt = reloginResult.idTokenExpiresAt;
                    accounts[accountIndex].refreshToken = reloginResult.refreshToken;
                    accounts[accountIndex].apiKey = reloginResult.apiKey;
                    accounts[accountIndex].name = reloginResult.name;
                    accounts[accountIndex].apiServerUrl = reloginResult.apiServerUrl;
                    accounts[accountIndex].updatedAt = new Date().toISOString();

                    await fs.writeFile(accountsFilePath, JSON.stringify(accounts, null, 2), { encoding: 'utf-8' });
                    log(`[切号] 已更新账号文件中的 Token 信息`);
                  }
                } catch (updateError) {
                  log(`[切号] 更新账号文件失败: ${updateError.message}`);
                }
                log(`[切号] 自动重新登录成功，继续切换流程`);
              } catch (reloginError) {
                log(`[切号] 自动重新登录失败: ${reloginError.message}`);
                throw new Error(`获取 Firebase token 失败: ${e.message}，自动重新登录也失败: ${reloginError.message}`);
              }
            } else if (e.message && (e.message.includes('TOKEN_EXPIRED') || e.message.includes('INVALID_REFRESH_TOKEN'))) {
              // TOKEN_EXPIRED 或 INVALID_REFRESH_TOKEN 错误，尝试使用邮箱密码重新登录获取新 Token
              log(`[切号] 检测到 refreshToken 已过期（TOKEN_EXPIRED），尝试自动重新登录获取新 Token`);
              if (!account.email || !account.password) {
                log(`[切号] 账号缺少邮箱或密码，无法自动重新获取 Token`);
                throw new Error(`获取 Firebase token 失败: ${e.message}\n请检查 refreshToken 是否有效，或手工删除账号后重新添加`);
              }

              try {
                const reloginResult = await this.autoRelogin(account, log);
                firebaseToken = reloginResult.idToken;
                apiKey = reloginResult.apiKey;
                name = reloginResult.name;
                apiServerUrl = reloginResult.apiServerUrl;

                // 更新账号文件中的 token 信息
                try {
                  const { app } = require('electron');
                  const accountsFilePath = path.join(app.getPath('userData'), 'accounts.json');
                  const accountsData = await fs.readFile(accountsFilePath, 'utf-8');
                  const accounts = JSON.parse(accountsData);

                  const accountIndex = accounts.findIndex(acc => acc.id === account.id || acc.email === account.email);
                  if (accountIndex !== -1) {
                    accounts[accountIndex].idToken = reloginResult.idToken;
                    accounts[accountIndex].idTokenExpiresAt = reloginResult.idTokenExpiresAt;
                    accounts[accountIndex].refreshToken = reloginResult.refreshToken;
                    accounts[accountIndex].apiKey = reloginResult.apiKey;
                    accounts[accountIndex].name = reloginResult.name;
                    accounts[accountIndex].apiServerUrl = reloginResult.apiServerUrl;
                    accounts[accountIndex].updatedAt = new Date().toISOString();

                    await fs.writeFile(accountsFilePath, JSON.stringify(accounts, null, 2), { encoding: 'utf-8' });
                    log(`[切号] 已更新账号文件中的 Token 信息`);
                  }
                } catch (updateError) {
                  log(`[切号] 更新账号文件失败: ${updateError.message}`);
                }
                log(`[切号] 自动重新登录成功，继续切换流程`);
              } catch (reloginError) {
                log(`[切号] 自动重新登录失败: ${reloginError.message}`);
                throw new Error(`获取 Firebase token 失败: ${e.message}，自动重新登录也失败: ${reloginError.message}`);
              }
            } else {
              log(`[切号] 获取 Firebase token 失败`);
              log(`[切号]    错误: ${e.message}`);
              log(`[切号]    建议: 请检查 refreshToken 是否有效`);
              throw new Error(`获取 Firebase token 失败: ${e.message}\n请检查 refreshToken 是否有效`);
            }
          }
        } else {
          log(`[切号] 账号凭证不完整`);
          log(`[切号]    错误: 缺少 idToken 和 refreshToken`);
          log(`[切号]    建议: 请重新登录获取 Token`);
          throw new Error('账号缺少 idToken 和 refreshToken，无法切换\n请重新登录获取 Token');
        }
      } else {
        // 如果账号文件中没有完整凭证，则尝试获取
        if (!account.refreshToken) {
          log(`[切号] 账号凭证不完整，尝试自动获取...`);

          // 检查是否有邮箱和密码可以自动登录获取凭证
          if (account.email && account.password) {
            log(`[切号] 检测到账号有邮箱和密码，尝试自动登录获取凭证`);
            try {
              const reloginResult = await this.autoRelogin(account, log);
              firebaseToken = reloginResult.idToken;
              apiKey = reloginResult.apiKey;
              name = reloginResult.name;
              apiServerUrl = reloginResult.apiServerUrl;

              // 保存到账号文件，以便下次直接使用
              try {
                const { app } = require('electron');
                const accountsFilePath = path.join(app.getPath('userData'), 'accounts.json');
                let accounts = [];
                try {
                  const data = await fs.readFile(accountsFilePath, 'utf-8');
                  accounts = JSON.parse(data);
                } catch (readError) {
                  log('[切号] 读取账号文件失败，跳过保存');
                }

                const accountIndex = accounts.findIndex(acc => acc.id === account.id || acc.email === account.email);
                if (accountIndex !== -1) {
                  const now = Date.now();
                  accounts[accountIndex] = {
                    ...accounts[accountIndex],
                    apiKey,
                    name,
                    apiServerUrl,
                    idToken: firebaseToken,
                    idTokenExpiresAt: reloginResult.idTokenExpiresAt || (now + (firebaseToken && firebaseToken.startsWith('auth1_') ? 86400 : 3600) * 1000),
                    refreshToken: reloginResult.refreshToken,
                    updatedAt: new Date().toISOString()
                  };
                  await fs.writeFile(accountsFilePath, JSON.stringify(accounts, null, 2), { encoding: 'utf-8' });
                  log(`[切号] 已保存新获取的凭证到账号文件`);
                }
              } catch (saveError) {
                log(`[切号] 保存凭证数据失败: ${saveError.message}`);
              }
              log(`[切号] 自动获取凭证成功，继续切换流程`);
            } catch (reloginError) {
              log(`[切号] 自动获取凭证失败: ${reloginError.message}`);
              throw new Error(`账号缺少凭证，自动获取失败: ${reloginError.message}\n请检查账号邮箱和密码是否正确`);
            }
          } else {
            log(`[切号] 账号凭证不完整`);
            log(`[切号]    错误: 缺少 refreshToken 和 apiKey，且无邮箱密码可自动获取`);
            log(`[切号]    建议: 请重新登录获取完整账号信息`);
            throw new Error('账号缺少 refreshToken 和 apiKey，且无邮箱密码可自动获取\n请重新登录获取完整账号信息');
          }
        } else {

          try {
            const tokens = await this.getFirebaseTokens(account.refreshToken);
            firebaseToken = tokens.idToken;

            const apiKeyInfo = await this.getApiKey(tokens.accessToken);
            apiKey = apiKeyInfo.apiKey;
            name = apiKeyInfo.name;
            apiServerUrl = apiKeyInfo.apiServerUrl;

            // 保存到账号文件，以便下次直接使用
            try {
              const { app } = require('electron');
              const accountsFilePath = path.join(app.getPath('userData'), 'accounts.json');
              let accounts = [];
              try {
                const data = await fs.readFile(accountsFilePath, 'utf-8');
                accounts = JSON.parse(data);
              } catch (e) {
                log('[切号] 读取账号文件失败，跳过保存');
              }

              const accountIndex = accounts.findIndex(acc => acc.id === account.id || acc.email === account.email);
              if (accountIndex !== -1) {
                const now = Date.now();
                accounts[accountIndex] = {
                  ...accounts[accountIndex],
                  apiKey,
                  name,
                  apiServerUrl,
                  idToken: firebaseToken,
                  idTokenExpiresAt: now + ((firebaseToken && firebaseToken.startsWith('auth1_') ? 86400 : 3600) * 1000),
                  updatedAt: new Date().toISOString()
                };
                await fs.writeFile(accountsFilePath, JSON.stringify(accounts, null, 2), { encoding: 'utf-8' });
              }
            } catch (e) {
              log(`[切号] 保存凭证数据失败: ${e.message}`);
            }
          } catch (e) {
            // 如果错误是 CONSTANTS is not defined，尝试自动重新登录
            const isConstantsError = e.message && (
              e.message.includes('CONSTANTS is not defined') ||
              e.message.includes('CONSTANTS is not defined or incomplete') ||
              e.message.toLowerCase().includes('constants')
            );

            if (isConstantsError) {
              log(`[切号] 检测到 CONSTANTS 未定义错误: ${e.message}`);
              log(`[切号] 尝试自动重新登录获取 Token`);
              try {
                const reloginResult = await this.autoRelogin(account, log);
                firebaseToken = reloginResult.idToken;
                apiKey = reloginResult.apiKey;
                name = reloginResult.name;
                apiServerUrl = reloginResult.apiServerUrl;

                // 保存到账号文件，以便下次直接使用
                try {
                  const { app } = require('electron');
                  const accountsFilePath = path.join(app.getPath('userData'), 'accounts.json');
                  let accounts = [];
                  try {
                    const data = await fs.readFile(accountsFilePath, 'utf-8');
                    accounts = JSON.parse(data);
                  } catch (readError) {
                    log('[切号] 读取账号文件失败，跳过保存');
                  }

                  const accountIndex = accounts.findIndex(acc => acc.id === account.id || acc.email === account.email);
                  if (accountIndex !== -1) {
                    const now = Date.now();
                    accounts[accountIndex] = {
                      ...accounts[accountIndex],
                      apiKey,
                      name,
                      apiServerUrl,
                      idToken: firebaseToken,
                      idTokenExpiresAt: reloginResult.idTokenExpiresAt || (now + (firebaseToken && firebaseToken.startsWith('auth1_') ? 86400 : 3600) * 1000),
                      refreshToken: reloginResult.refreshToken,
                      updatedAt: new Date().toISOString()
                    };
                    await fs.writeFile(accountsFilePath, JSON.stringify(accounts, null, 2), { encoding: 'utf-8' });
                    log(`[切号] 已保存新获取的凭证到账号文件`);
                  }
                } catch (saveError) {
                  log(`[切号] 保存凭证数据失败: ${saveError.message}`);
                }
                log(`[切号] 自动重新登录成功，继续切换流程`);
              } catch (reloginError) {
                log(`[切号] 自动重新登录失败: ${reloginError.message}`);
                throw new Error(`获取账号凭证失败: ${e.message}，自动重新登录也失败: ${reloginError.message}`);
              }
            } else if (e.message && (e.message.includes('TOKEN_EXPIRED') || e.message.includes('INVALID_REFRESH_TOKEN'))) {
              // TOKEN_EXPIRED 或 INVALID_REFRESH_TOKEN 错误，尝试使用邮箱密码重新登录获取新 Token
              log(`[切号] 检测到 refreshToken 已过期（TOKEN_EXPIRED），尝试自动重新登录获取新 Token`);
              if (!account.email || !account.password) {
                log(`[切号] 账号缺少邮箱或密码，无法自动重新获取 Token`);
                throw new Error(`获取账号凭证失败: ${e.message}\n请检查 refreshToken 是否有效，或手工删除账号后重新添加`);
              }

              try {
                const reloginResult = await this.autoRelogin(account, log);
                firebaseToken = reloginResult.idToken;
                apiKey = reloginResult.apiKey;
                name = reloginResult.name;
                apiServerUrl = reloginResult.apiServerUrl;

                // 保存到账号文件，以便下次直接使用
                try {
                  const { app } = require('electron');
                  const accountsFilePath = path.join(app.getPath('userData'), 'accounts.json');
                  let accounts = [];
                  try {
                    const data = await fs.readFile(accountsFilePath, 'utf-8');
                    accounts = JSON.parse(data);
                  } catch (readError) {
                    log('[切号] 读取账号文件失败，跳过保存');
                  }

                  const accountIndex = accounts.findIndex(acc => acc.id === account.id || acc.email === account.email);
                  if (accountIndex !== -1) {
                    const now = Date.now();
                    accounts[accountIndex] = {
                      ...accounts[accountIndex],
                      apiKey,
                      name,
                      apiServerUrl,
                      idToken: firebaseToken,
                      idTokenExpiresAt: reloginResult.idTokenExpiresAt || (now + (firebaseToken && firebaseToken.startsWith('auth1_') ? 86400 : 3600) * 1000),
                      refreshToken: reloginResult.refreshToken,
                      updatedAt: new Date().toISOString()
                    };
                    await fs.writeFile(accountsFilePath, JSON.stringify(accounts, null, 2), { encoding: 'utf-8' });
                    log(`[切号] 已保存新获取的凭证到账号文件`);
                  }
                } catch (saveError) {
                  log(`[切号] 保存凭证数据失败: ${saveError.message}`);
                }
                log(`[切号] 自动重新登录成功，继续切换流程`);
              } catch (reloginError) {
                log(`[切号] 自动重新登录失败: ${reloginError.message}`);
                throw new Error(`获取账号凭证失败: ${e.message}，自动重新登录也失败: ${reloginError.message}`);
              }
            } else {
              log(`[切号] 获取账号凭证失败`);
              log(`[切号]    错误: ${e.message}`);
              log(`[切号]    建议: 请检查网络连接和账号状态`);
              throw e;
            }
          }
        }
      }
      已重构结束 */

      // 步骤 4: 写入数据库
      const initSqlJs = require('sql.js');
      const dbPath = WindsurfPathDetector.getDBPath();
      let dbBuffer = await fs.readFile(dbPath);
      let SQL = await initSqlJs();
      let db = new SQL.Database(dbBuffer);

      let deletedCount = 0;

      // 删除所有旧登录数据
      const oldKeysResult = db.exec(`SELECT key FROM ItemTable WHERE key LIKE 'windsurf_auth-%'`);
      if (oldKeysResult.length > 0 && oldKeysResult[0].values.length > 0) {
        for (const row of oldKeysResult[0].values) {
          db.run('DELETE FROM ItemTable WHERE key = ?', [row[0]]);
          deletedCount++;
        }
      }

      const secretKeysResult = db.exec(`SELECT key FROM ItemTable WHERE key LIKE 'secret://%'`);
      if (secretKeysResult.length > 0 && secretKeysResult[0].values.length > 0) {
        for (const row of secretKeysResult[0].values) {
          db.run('DELETE FROM ItemTable WHERE key = ?', [row[0]]);
          deletedCount++;
        }
      }

      db.run('DELETE FROM ItemTable WHERE key = ?', ['windsurfAuthStatus']);
      deletedCount++;

      const data = db.export();
      await fs.writeFile(dbPath, data);
      db.close();

      // 构建并加密 sessions 数据
      const sessionsKey = 'secret://{"extensionId":"codeium.windsurf","key":"windsurf_auth.sessions"}';
      const sessionId = uuidv4();
      const sessionsData = [{
        id: sessionId,
        accessToken: apiKey,
        account: { label: name, id: name },
        scopes: []
      }];

      const encrypted = await this.encryptSessions(sessionsData);

      // 验证加密结果
      if (!encrypted || !Buffer.isBuffer(encrypted)) {
        log('[切号] Sessions 数据加密失败');
        log('[切号]    错误: 返回的不是 Buffer');
        throw new Error('Sessions 数据加密失败：返回的不是 Buffer');
      }
      if (encrypted.length === 0) {
        log('[切号] Sessions 数据加密失败');
        log('[切号]    错误: Buffer 长度为 0');
        throw new Error('Sessions 数据加密失败：Buffer 长度为 0');
      }

      // 验证加密数据可以被解密
      try {
        const testDecrypt = await this.decryptSessions(encrypted);
      } catch (e) {
        log('[切号] 加密数据验证失败');
        log(`[切号]    错误: ${e.message}`);
        log('[切号]    建议: 这可能导致 Windsurf 无法识别登录状态');
        throw new Error(`加密数据验证失败：${e.message}\n这可能导致 Windsurf 无法识别登录状态`);
      }

      // 写入所有必需数据
      await this.writeToDB(sessionsKey, encrypted);

      const teamId = uuidv4();
      const authStatus = {
        name, apiKey, email: account.email,
        teamId, planName: "Pro"
      };
      await this.writeToDB('windsurfAuthStatus', authStatus);

      const installationId = uuidv4();
      const codeiumConfig = {
        "codeium.installationId": installationId,
        "codeium.apiKey": apiKey,
        "apiServerUrl": apiServerUrl || "https://server.self-serve.windsurf.com",
        "codeium.hasOneTimeUpdatedUnspecifiedMode": true
      };
      await this.writeToDB('codeium.windsurf', codeiumConfig);
      await this.writeToDB('codeium.windsurf-windsurf_auth', name);

      // 步骤 5: 启动 Windsurf
      await WindsurfPathDetector.startWindsurf();

      log('[切号] 切换成功');
      log(`[切号] 账号: ${account.email} (${name})`);

      return {
        success: true,
        email: account.email,
        name: name,
        apiKey: apiKey
      };

    } catch (error) {
      log(`[切号] 切换失败: ${error.message}`);
      console.error('[切号] 错误详情:', error);

      // 容错判断：code 优先，message 包含兼容，避免被中间层包装导致严格相等失效
      if (error.code === 'WINDSURF_PATH_NOT_FOUND' ||
          (error.message && error.message.includes('WINDSURF_PATH_NOT_FOUND'))) {
        return {
          success: false,
          error: error.userMessage || '未找到 Windsurf 安装路径，请手动选择',
          needsPathSelection: true
        };
      }

      // 检查是否是 API key 缺失/获取失败导致的错误
      const errorMsg = error.message || '';
      const isApiKeyError = errorMsg.includes('API Key') ||
        errorMsg.includes('api_key') ||
        errorMsg.includes('apiKey') ||
        errorMsg.includes('401') ||
        errorMsg.includes('获取API Key失败') ||
        errorMsg.includes('RegisterUser') ||
        (errorMsg.includes('账号凭证不完整') && !errorMsg.includes('idToken'));

      if (isApiKeyError) {
        // API key 相关错误，显示特定提示
        const apiKeyErrorMessage = '换号功能暂时不可用，从服务器获取的账号不受此影响！本地添加的账号暂时无法使用无感换号，请等待修复。';
        log(`[切号] ⚠️ ${apiKeyErrorMessage}`);

        return {
          success: false,
          error: apiKeyErrorMessage
        };
      }

      return {
        success: false,
        error: error.message
      };
    }
  }

  /**
   * 获取当前登录的账号信息（使用 sql.js）
   * 增强版：优先读 windsurfAuthStatus，回退读 Windsurf 原生 key
   * 支持检测 URI 回调后 Windsurf 原生写入的登录数据
   */
  static async getCurrentAccount() {
    const initSqlJs = require('sql.js');
    const dbPath = WindsurfPathDetector.getDBPath();

    // 检查文件是否存在
    if (!fsSync.existsSync(dbPath)) {
      const appDataDir = WindsurfPathDetector.getAppDataDir();
      const userDataPath = WindsurfPathDetector.getUserDataPath();
      console.log(`[账号检测] 数据库文件不存在: ${dbPath}`);
      console.log(`[账号检测] AppData目录: ${appDataDir}`);
      console.log(`[账号检测] Windsurf用户数据目录: ${userDataPath}`);

      const parentDir = path.dirname(dbPath);
      if (fsSync.existsSync(parentDir)) {
        console.log(`[账号检测] 父目录存在，但文件不存在。目录内容:`, fsSync.readdirSync(parentDir).join(', '));
      } else {
        console.log(`[账号检测] 父目录也不存在: ${parentDir}`);
        const grandParentDir = path.dirname(parentDir);
        if (fsSync.existsSync(grandParentDir)) {
          console.log(`[账号检测] 上一级目录存在: ${grandParentDir}`);
          console.log(`[账号检测] 上一级目录内容:`, fsSync.readdirSync(grandParentDir).join(', '));
        }
      }

      return null;
    }

    try {
      // 检查文件是否可读
      try {
        await fs.access(dbPath, fs.constants.R_OK);
      } catch (accessError) {
        console.error(`[账号检测] 文件存在但无法读取: ${dbPath}`);
        console.error(`[账号检测] 错误: ${accessError.message}`);
        return null;
      }

      const dbBuffer = await fs.readFile(dbPath);

      if (!dbBuffer || dbBuffer.length === 0) {
        console.error(`[账号检测] 数据库文件为空: ${dbPath}`);
        return null;
      }

      const SQL = await initSqlJs();
      const db = new SQL.Database(dbBuffer);

      try {
        // ===== 来源1: 读取自定义 windsurfAuthStatus key（我们的工具写入的） =====
        let email = null;
        let name = null;
        let apiKey = null;
        let planName = 'Pro';
        // Windsurf 新版本把真实 email/username 编码在 windsurfAuthStatus.userStatusProtoBinaryBase64 里：
        //   field 3 = display name（不含 @ 后缀的 username）
        //   field 7 = email（如 xxx@gmail.com）
        // 这是当前会话最权威的数据源，下游 nativeApiKey 替换分支也要尊重它。
        let protoEmail = null;
        let protoName = null;

        const result = db.exec('SELECT value FROM ItemTable WHERE key = ?', ['windsurfAuthStatus']);
        if (result.length > 0 && result[0].values.length > 0) {
          const value = result[0].values[0][0];
          const accountData = JSON.parse(value);

          // 防御性检查：windsurfAuthStatus 可能为 null 或非对象
          if (accountData && typeof accountData === 'object') {
            console.log('[账号检测] windsurfAuthStatus 数据:', Object.keys(accountData));

            email = accountData.email || accountData.userEmail || accountData.user_email || accountData.Email;
            name = accountData.name || accountData.userName || accountData.user_name || accountData.displayName;
            apiKey = accountData.apiKey;
            planName = accountData.planName || 'Pro';

            // 解码 userStatusProtoBinaryBase64 取真实 email / display name（最高优先级）
            try {
              const protoB64 = accountData.userStatusProtoBinaryBase64;
              if (protoB64 && typeof protoB64 === 'string') {
                const { decodeProtobufStringByField } = require('./protobufHelper');
                const buf = Buffer.from(protoB64, 'base64');
                const e = decodeProtobufStringByField(buf, 7);
                if (e && e.includes('@')) {
                  protoEmail = e;
                  email = e;
                }
                const n = decodeProtobufStringByField(buf, 3);
                if (n) {
                  protoName = n;
                  if (!name) name = n;
                }
              }
            } catch (protoErr) {
              console.log('[账号检测] 解码 userStatusProto 失败，跳过:', protoErr.message);
            }
          } else {
            console.log('[账号检测] windsurfAuthStatus 为空或非对象，跳过');
          }
        }

        // ===== 来源2: 读取 Windsurf 原生 key（URI 回调后 Windsurf 自己写入的） =====
        // codeium.windsurf 包含 apiKey 等信息
        let nativeApiKey = null;
        try {
          const nativeResult = db.exec('SELECT value FROM ItemTable WHERE key = ?', ['codeium.windsurf']);
          if (nativeResult.length > 0 && nativeResult[0].values.length > 0) {
            const nativeValue = nativeResult[0].values[0][0];
            const nativeData = JSON.parse(nativeValue);
            nativeApiKey = nativeData['codeium.apiKey'] || nativeData.apiKey;
            console.log('[账号检测] codeium.windsurf 原生 apiKey:', nativeApiKey ? nativeApiKey.substring(0, 20) + '...' : 'null');

            // 如果原生 apiKey 与 windsurfAuthStatus 中的不同，说明 URI 回调成功更新了
            if (nativeApiKey && nativeApiKey !== apiKey) {
              console.log('[账号检测] 检测到原生 apiKey 与 windsurfAuthStatus 不一致，使用原生值');
              apiKey = nativeApiKey;
              // 原生登录后 windsurfAuthStatus 可能还未更新 email，需触发 apiKey 匹配。
              // 但若 protobuf 已解出真实 email，就直接信任 protobuf，不再清空。
              if (!protoEmail) {
                email = null;
              }
            }
          }
        } catch (nativeError) {
          console.log('[账号检测] 读取原生 codeium.windsurf 失败:', nativeError.message);
        }

        // codeium.windsurf-windsurf_auth 包含用户名
        try {
          const authNameResult = db.exec('SELECT value FROM ItemTable WHERE key = ?', ['codeium.windsurf-windsurf_auth']);
          if (authNameResult.length > 0 && authNameResult[0].values.length > 0) {
            const authName = authNameResult[0].values[0][0];
            // 可能是字符串（带引号）或纯文本
            let parsedName = authName;
            try { parsedName = JSON.parse(authName); } catch (e) { /* 纯文本 */ }
            if (parsedName && parsedName !== name) {
              console.log(`[账号检测] 原生认证用户名: ${parsedName}`);
              // 仅当原生 apiKey 也变了、且 protobuf 没解出 name 时才用原生 display name 替换
              // （新版 Windsurf 这里存的是历史 display name 如 "Joshua Anderson"，可能与当前账号无关）
              if (nativeApiKey && nativeApiKey !== apiKey && !protoName) {
                name = parsedName;
              }
            }
          }
        } catch (authNameError) {
          console.log('[账号检测] 读取原生 windsurf_auth 失败:', authNameError.message);
        }

        // 如果没拿到任何 apiKey，返回 null
        if (!apiKey && !email) {
          console.log('[账号检测] 未检测到登录信息');
          return null;
        }

        // 如果没有邮箱但有 apiKey，尝试通过 apiKey 在账号列表中查找
        if (!email && apiKey) {
          console.log('[账号检测] 未找到邮箱字段，尝试通过 API Key 匹配账号列表...');

          try {
            const { app } = require('electron');
            const accountsPaths = [
              path.join(app.getPath('appData'), '.xinghuowindsurf', 'shared-data', 'accounts.json'),
              path.join(app.getPath('userData'), 'accounts.json')
            ];

            let allAccounts = [];
            for (const accountsPath of accountsPaths) {
              try {
                if (fsSync.existsSync(accountsPath)) {
                  const data = await fs.readFile(accountsPath, 'utf-8');
                  const accounts = JSON.parse(data);
                  if (Array.isArray(accounts)) {
                    console.log(`[账号检测] 从 ${path.basename(accountsPath)} 加载了 ${accounts.length} 个账号`);
                    allAccounts = allAccounts.concat(accounts);
                  }
                }
              } catch (e) {
                console.log(`[账号检测] 读取账号文件失败: ${accountsPath}`, e.message);
              }
            }

            // 精确匹配 apiKey
            const matchedAccount = allAccounts.find(acc => acc.apiKey === apiKey);
            if (matchedAccount) {
              email = matchedAccount.email;
              name = matchedAccount.name || name;
              planName = matchedAccount.planName || planName;
              console.log(`[账号检测] 通过 API Key 精确匹配到账号: ${email}`);
            } else {
              // 部分匹配（比较前40个字符）
              const partialMatched = allAccounts.find(acc => {
                if (!acc.apiKey) return false;
                return acc.apiKey.substring(0, 40) === apiKey.substring(0, 40);
              });

              if (partialMatched) {
                email = partialMatched.email;
                name = partialMatched.name || name;
                planName = partialMatched.planName || planName;
                console.log(`[账号检测] 通过 API Key 部分匹配到账号: ${email}`);
              } else {
                console.log('[账号检测] 未在账号列表中找到匹配的 API Key');
              }
            }
          } catch (matchError) {
            console.log('[账号检测] 匹配账号列表时出错:', matchError.message);
          }
        }

        console.log('[账号检测] 当前登录账号:', email || '(未找到邮箱字段)');

        return {
          email: email,
          name: name,
          apiKey: apiKey,
          planName: planName,
          // 如果有 API Key 但没有 email，标记为已登录但未同步
          isLoggedInButNotSynced: !email && !!apiKey
        };
      } finally {
        db.close();
      }
    } catch (error) {
      if (error.code === 'ENOENT') {
        return null;
      } else if (error.code === 'EACCES' || error.code === 'EPERM') {
        console.error(`[账号检测] 文件权限不足: ${dbPath}`);
        console.error(`[账号检测] 错误: ${error.message}`);
      } else if (error.code === 'EBUSY' || error.message.includes('being used by another process')) {
        console.error(`[账号检测] 文件被占用: ${dbPath}`);
        console.error(`[账号检测] 错误: ${error.message}`);
      } else {
        console.error(`[账号检测] sql.js 获取账号失败:`, error.message);
        console.error(`[账号检测] 文件路径: ${dbPath}`);
      }
      return null;
    }
  }

  // ==================== 一键换号功能（URI 回调方案） ====================

  /**
   * 通过邮箱密码登录 Firebase，获取 idToken
   * 使用 Cloudflare Worker 代理避免直连 Firebase API 被墙
   */
  static async loginWithEmailPassword(email, password) {
    const FIREBASE_API_KEY = "AIzaSyDsOl-1XpT5err0Tcnx8FFod1H8gVGIycY";

    const AccountLogin = require('./accountLogin');
    const loginInstance = new AccountLogin();
    const appCheckToken = await loginInstance._getAppCheckToken(FIREBASE_API_KEY);
    const firebaseHeaders = await loginInstance._getFirebaseHeaders(FIREBASE_API_KEY);

    // Worker 中转请求体和请求头
    const workerRequestBody = JSON.stringify({
      email: email,
      password: password,
      api_key: FIREBASE_API_KEY,
      app_check_token: appCheckToken || '',
      firebase_headers: firebaseHeaders
    });
    const workerHeaders = {
      'Content-Type': 'application/json',
      'X-Auth-Key': 'v0uBhLtu8-XQP38bdb0t0ortsNmOHEe_ozY3ob8SxRU',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
      'Referer': 'https://windsurf.com/',
      'Origin': 'https://windsurf.com'
    };

    // 完整浏览器指纹请求头（参考 chaogei，模拟真实 Chrome 请求绕过 App Check）
    const firebaseBrowserHeaders = {
      'Content-Type': 'application/json',
      'Accept': '*/*',
      'Accept-Language': 'zh-CN,zh;q=0.9',
      'Cache-Control': 'no-cache',
      'Pragma': 'no-cache',
      'Sec-Ch-Ua': '"Chromium";v="142", "Google Chrome";v="142", "Not_A Brand";v="99"',
      'Sec-Ch-Ua-Mobile': '?0',
      'Sec-Ch-Ua-Platform': '"Windows"',
      'Sec-Fetch-Dest': 'empty',
      'Sec-Fetch-Mode': 'cors',
      'Sec-Fetch-Site': 'cross-site',
      'Sec-Fetch-Site': 'cross-site',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
      'Origin': 'https://windsurf.com',
      'Referer': 'https://windsurf.com/',
      ...firebaseHeaders
    };

    // Devin 通道请求头（参考 chaogei apply_common_headers，模拟浏览器同源请求）
    const devinBrowserHeaders = {
      'Content-Type': 'application/json',
      'Accept': '*/*',
      'Accept-Language': 'zh-CN,zh;q=0.9',
      'Origin': 'https://windsurf.com',
      'Referer': 'https://windsurf.com/account/login',
      'Sec-Fetch-Dest': 'empty',
      'Sec-Fetch-Mode': 'cors',
      'Sec-Fetch-Site': 'same-origin',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36'
    };

    let lastError;
    let firebaseCredentialError = false;

    const WORKER_URL = 'https://windsurf.api888.eu.cc';
    const WORKER_URL_BACKUP = 'https://windsurf.aiapi.indevs.in';
    const WORKER_URL_BACKUP_2 = 'https://api.willxin666.xyz';

    // === Windsurf 原生 _devin-auth 通道（优先）===
    // 由于大量账号已被迁移到 _devin-auth 系统，必须优先走此通道
    const devinAuthUrls = [
      { url: 'https://windsurf.com/_devin-auth/password/login', headers: devinBrowserHeaders },
      { url: `${WORKER_URL}/_devin-auth/password/login`, headers: { ...devinBrowserHeaders, 'X-Auth-Key': 'v0uBhLtu8-XQP38bdb0t0ortsNmOHEe_ozY3ob8SxRU' } },
      { url: `${WORKER_URL_BACKUP}/_devin-auth/password/login`, headers: { ...devinBrowserHeaders, 'X-Auth-Key': 'v0uBhLtu8-XQP38bdb0t0ortsNmOHEe_ozY3ob8SxRU' } },
      { url: `${WORKER_URL_BACKUP_2}/_devin-auth/password/login`, headers: { ...devinBrowserHeaders, 'X-Auth-Key': 'v0uBhLtu8-XQP38bdb0t0ortsNmOHEe_ozY3ob8SxRU' } }
    ];

    for (const ch of devinAuthUrls) {
      try {
        const devinBody = JSON.stringify({ email: email, password: password });
        const response = await fetch(ch.url, {
          method: 'POST',
          headers: ch.headers,
          body: devinBody
        });

        const data = await response.json();

        if (!response.ok) {
          throw new Error(`Windsurf 原生登录失败: ${data.detail || data.error || data.message || response.status}`);
        }

        console.log(`[loginWithEmailPassword] Windsurf原生(_devin-auth)成功: ${ch.url}`);
        return {
          idToken: data.token,           // auth1_xxx 格式
          refreshToken: data.token,      // 复用同一个 Token
          localId: data.user_id || '',
          email: data.email || email,
          expiresIn: '86400',
          authMethod: 'devin-auth',
          authProvider: 'devin',
          devinAuth1Token: data.token    // 保留原始 auth1_ token 用于后续刷新
        };
      } catch (err) {
        console.warn(`[loginWithEmailPassword] _devin-auth ${ch.url} 失败: ${err.message}`);
        lastError = err;
      }
    }

    // === Firebase 通道（兜底，直连优先 → Worker 兜底）===
    // 策略参考 chaogei：直连 Firebase 带完整浏览器指纹头，绕过 App Check
    console.log(`[loginWithEmailPassword] _devin-auth 均失败，尝试 Firebase 兜底...`);

    const firebaseDirectBody = JSON.stringify({
      email: email,
      password: password,
      returnSecureToken: true,
      clientType: 'CLIENT_TYPE_WEB'
    });

    const firebaseChannels = [
      // 第一优先级：Firebase 直连（带完整浏览器指纹头）
      {
        url: `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${FIREBASE_API_KEY}`,
        body: firebaseDirectBody,
        headers: firebaseBrowserHeaders,
        name: 'Firebase直连(优先)'
      },
      // 第二优先级：Worker 中转（兜底）
      { url: `${WORKER_URL}/login`, body: workerRequestBody, headers: workerHeaders, name: 'Worker主节点(兜底)' },
      { url: `${WORKER_URL_BACKUP}/login`, body: workerRequestBody, headers: workerHeaders, name: 'Worker备用节点1(兜底)' },
      { url: `${WORKER_URL_BACKUP_2}/login`, body: workerRequestBody, headers: workerHeaders, name: 'Worker备用节点2(兜底)' }
    ];

    for (const channel of firebaseChannels) {
      try {
        const response = await fetch(channel.url, {
          method: 'POST',
          headers: channel.headers,
          body: channel.body
        });

        const data = await response.json();

        if (!response.ok) {
          const errorCode = data.error?.message || 'Unknown error';
          throw new Error(`Firebase 登录失败: ${errorCode}`);
        }

        console.log(`[loginWithEmailPassword] ${channel.name} 成功: ${channel.url}`);
        return {
          idToken: data.idToken,
          refreshToken: data.refreshToken,
          localId: data.localId,
          email: data.email,
          expiresIn: data.expiresIn
        };
      } catch (err) {
        console.warn(`[loginWithEmailPassword] ${channel.name} ${channel.url} 失败: ${err.message}`);
        lastError = err;
        // Firebase 凭据错误立即终止，不需要再试另一个 Firebase 域名
        if (err.message.includes('EMAIL_NOT_FOUND') ||
          err.message.includes('INVALID_PASSWORD') ||
          err.message.includes('INVALID_LOGIN_CREDENTIALS') ||
          err.message.includes('USER_DISABLED') ||
          err.message.includes('TOO_MANY_ATTEMPTS')) {
          firebaseCredentialError = true;
          console.log(`[loginWithEmailPassword] Firebase 凭据错误，停止尝试。`);
          break;
        }
      }
    }

    throw lastError;
  }

  /**
   * 构建 Protobuf 请求体（用于传递 access_token）
   */
  static buildTokenBody(token) {
    const tb = Buffer.from(token, 'utf8');
    const body = [0x0a]; // field 1, wire type 2 (length-delimited)
    if (tb.length < 128) {
      body.push(tb.length);
    } else {
      body.push((tb.length & 0x7F) | 0x80);
      body.push(tb.length >> 7);
    }
    for (const b of tb) body.push(b);
    return Buffer.from(body);
  }

  /**
   * 解析 Protobuf 响应，提取 auth_token
   */
  static parseAuthToken(data) {
    if (data.length < 2) return null;

    let pos = 0;
    // 兼容 Connect-Web 5-byte envelope (flags + 4-byte length)
    if (data.length >= 5 && data[0] === 0x00) {
      pos = 5;
    }

    while (pos < data.length) {
      const tag = data[pos++];
      const wireType = tag & 0x07;
      const fieldNumber = tag >> 3;

      if (wireType === 2) { // length-delimited
        let length = 0, shift = 0;
        while (pos < data.length) {
          const byte = data[pos++];
          length |= ((byte & 0x7F) << shift);
          if ((byte & 0x80) === 0) break;
          shift += 7;
        }

        if (pos + length <= data.length) {
          const value = data.slice(pos, pos + length).toString('utf8');
          if (fieldNumber === 1 && value) {
            return value;
          }
          pos += length;
        }
      } else if (wireType === 0) { // varint
        while (pos < data.length && (data[pos++] & 0x80));
      } else {
        break;
      }
    }
    return null;
  }

  /**
   * 判断 Token 是否属于 Devin 认证体系（auth1_ 或 devin-session-token$ 前缀）
   */
  static isDevinToken(token) {
    return token && (token.startsWith('auth1_') || token.startsWith('devin-session-token$'));
  }

  /**
   * 将 auth1_ Token 通过 WindsurfPostAuth 交换为 session JWT
   * auth1_ 是 _devin-auth 格式的 Token，Windsurf 的 gRPC API 不直接接受，
   * 需要先通过 WindsurfPostAuth 交换为标准 session token (JWT)
   *
   * 实现委托给 windsurfPostAuth.exchangeSessionToken：先 Worker /postauth（已补 X-Devin-Auth1-Token header），
   * 失败再直连 windsurf.com/_backend/web-backend 上游兜底。统一一份代码，避免两边维护。
   */
  static async exchangeDevinAuthToken(auth1Token, accountInfo = null) {
    console.log('[exchangeDevinAuthToken] 正在将 auth1_ Token 交换为 session JWT...');

    // 双环境获取 windsurfPostAuth 模块：渲染进程优先 window 对象，主进程 require 兜底
    const WindsurfPostAuth =
      (typeof window !== 'undefined' && window.WindsurfPostAuth)
        ? window.WindsurfPostAuth
        : require('./windsurfPostAuth');

    let sessionToken = await WindsurfPostAuth.exchangeSessionToken(auth1Token, {
      timeout: (accountSwitcherConstants && accountSwitcherConstants.REQUEST_TIMEOUT) || 30000
    });

    // PostAuth 失败 → 可能是 auth1_token 过期（24h 有效期），尝试自动重新登录获取新 token
    if (!sessionToken || sessionToken === auth1Token) {
      if (accountInfo && accountInfo.email && accountInfo.password) {
        console.log('[exchangeDevinAuthToken] PostAuth 失败，auth1_token 可能已过期，尝试重新登录...');
        try {
          const AccountLogin = require('./accountLogin');
          const loginService = new AccountLogin.AccountLoginService();
          const newTokens = await loginService.loginWithEmailPassword(accountInfo.email, accountInfo.password);
          const newAuth1Token = newTokens.idToken;

          if (newAuth1Token && newAuth1Token !== auth1Token) {
            console.log('[exchangeDevinAuthToken] 重新登录成功，用新 token 重试 PostAuth...');
            // 清除旧 token 的缓存
            const channelCooldown = typeof require !== 'undefined' ? (() => { try { return require('./channelCooldown'); } catch (_) { return null; } })() : null;
            if (channelCooldown) channelCooldown.clearSessionTokenCache(auth1Token);

            sessionToken = await WindsurfPostAuth.exchangeSessionToken(newAuth1Token, {
              timeout: (accountSwitcherConstants && accountSwitcherConstants.REQUEST_TIMEOUT) || 30000
            });

            if (sessionToken && sessionToken !== newAuth1Token) {
              console.log(`[exchangeDevinAuthToken] ✅ 重登+重试成功！session token: ${sessionToken.substring(0, 30)}...`);
              // 更新账号中保存的 idToken，避免下次再过期
              if (accountInfo._updateCallback) accountInfo._updateCallback(newAuth1Token);
              return sessionToken;
            }
          }
        } catch (reloginErr) {
          console.warn(`[exchangeDevinAuthToken] 重新登录失败: ${reloginErr.message}`);
        }
      }

      // 最终失败：抛错，由 seamlessSwitchAccount 的外层 try/catch 捕获后走 fallback
      throw new Error('WindsurfPostAuth 交换失败：未能从响应中提取 session token（auth1_token 可能已过期，请重新获取 Token）');
    }

    console.log(`[exchangeDevinAuthToken] ✅ 获得 session token: ${sessionToken.substring(0, 30)}... (${sessionToken.length} chars)`);
    return sessionToken;
  }

  /**
   * 智能解析 Token 并返回可直接用于 API 调用的 Token
   * 统一处理 auth1_ Token 的自动交换逻辑
   * @param {string} token - 原始 Token（可能是 Firebase idToken 或 auth1_ Token）
   * @returns {string} 可直接用于 gRPC API 的 Token
   */
  static async resolveTokenForApi(token) {
    if (token && token.startsWith('auth1_')) {
      console.log('[resolveTokenForApi] 检测到 auth1_ Token，自动交换...');
      return this.exchangeDevinAuthToken(token);
    }
    return token;
  }

  /**
   * 获取一次性 auth_token（用于 URI 回调）
   * 增强版：自动识别 auth1_ Token 并先交换为 session JWT
   */
  static async getOneTimeAuthToken(idToken) {
    // 如果是 auth1_ Token，先交换为 session JWT
    const tokenForApi = await this.resolveTokenForApi(idToken);

    const url = 'https://web-backend.windsurf.com/exa.seat_management_pb.SeatManagementService/GetOneTimeAuthToken';
    const requestBody = this.buildTokenBody(tokenForApi);

    // 构建请求头（Devin 账号需要额外的 header）
    // 对齐 chaogei get_one_time_auth_token 请求头
    const headers = {
      'Content-Type': 'application/proto',
      'Accept': '*/*',
      'Accept-Language': 'zh-CN,zh;q=0.9',
      'connect-protocol-version': '1',
      'Origin': 'https://windsurf.com',
      'Referer': 'https://windsurf.com/',
      'Sec-Fetch-Dest': 'empty',
      'Sec-Fetch-Mode': 'cors',
      'Sec-Fetch-Site': 'same-site',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36'
    };

    // Devin 账号（devin-session-token$ 前缀）需要额外的认证 header
    if (this.isDevinToken(tokenForApi)) {
      headers['x-auth-token'] = tokenForApi;
      headers['x-devin-session-token'] = tokenForApi;
    }

    const response = await fetch(url, {
      method: 'POST',
      headers: headers,
      body: requestBody
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`获取 auth_token 失败: ${errorText}`);
    }

    const responseBytes = Buffer.from(await response.arrayBuffer());
    const authToken = this.parseAuthToken(responseBytes);

    if (!authToken) {
      throw new Error('解析 auth_token 失败');
    }

    return authToken;
  }

  /**
   * 触发 Windsurf 回调 URL 完成登录
   * 增强版：添加详细日志，使用多种方式尝试触发 URI
   */
  static async triggerWindsurfCallback(authToken, logCallback = null) {
    const { exec, spawn } = require('child_process');
    const state = uuidv4();

    const log = (msg) => {
      console.log(msg);
      if (logCallback) logCallback(msg);
    };

    // 构建回调 URL
    let callbackUrl = authToken;
    if (typeof callbackUrl !== 'string' || !callbackUrl.startsWith('windsurf://')) {
      callbackUrl = `windsurf://codeium.windsurf#access_token=${encodeURIComponent(authToken)}&state=${state}&token_type=Bearer`;
    }

    // 调试日志（生产环境可隐藏）
    console.log(`[Debug] 凭证长度: ${callbackUrl.length}`);
    // log(`[切号] 正在准备授权凭证...`);

    return new Promise(async (resolve, reject) => {
      if (process.platform === 'win32') {
        // Windows: 尝试多种方式触发 URI

        // 方式1: 使用 cmd.exe 的 start 命令（更稳定）
        const cmdCommand = `start "" "${callbackUrl}"`;
        // log(`[切号] 正在同步授权状态...`);

        exec(cmdCommand, { shell: 'cmd.exe', windowsHide: true }, (error1, stdout1, stderr1) => {
          if (error1) {
            log(`[切号] cmd.exe 触发失败: ${error1.message}`);

            // 方式2: 回退到 PowerShell
            log(`[切号] 尝试 PowerShell 方式...`);
            const psCommand = `Start-Process '${callbackUrl}'`;
            exec(`powershell -NoProfile -Command "${psCommand}"`, { windowsHide: true }, (error2) => {
              if (error2) {
                log(`[切号] PowerShell 触发也失败: ${error2.message}`);
                reject(new Error(`触发回调 URL 失败: cmd=${error1.message}, ps=${error2.message}`));
              } else {
                log(`[切号] PowerShell 触发成功`);
                resolve();
              }
            });
          } else {
            // log(`[切号] ✓ 授权状态同步成功`);
            resolve();
          }
        });
      } else if (process.platform === 'darwin') {
        let appPath = '/Applications/Windsurf.app';
        try {
          const WindsurfPathDetector = require('./windsurfPathDetector');
          if (WindsurfPathDetector.cachedWindsurfPath) {
            appPath = WindsurfPathDetector.cachedWindsurfPath;
          }
        } catch (_) {}
        const command = `open -a "${appPath}" "${callbackUrl}"`;
        exec(command, (error) => {
          if (error) {
            reject(new Error(`触发回调 URL 失败: ${error.message}`));
          } else {
            resolve();
          }
        });
      } else {
        const command = `xdg-open "${callbackUrl}"`;
        exec(command, (error) => {
          if (error) {
            reject(new Error(`触发回调 URL 失败: ${error.message}`));
          } else {
            resolve();
          }
        });
      }
    });
  }

  /**
   * 判断当前 Windsurf 登录态是否已经落到目标账号。
   * 只用于结果确认，不触发任何补丁安装或反向改写。
   */
  static isCurrentAccountMatched(currentInfo, targetAccount) {
    if (!currentInfo || !targetAccount) return false;

    const currentEmail = String(currentInfo.email || '').trim().toLowerCase();
    const targetEmail = String(targetAccount.email || '').trim().toLowerCase();
    if (currentEmail && targetEmail && currentEmail === targetEmail) {
      return true;
    }

    const currentApiKey = String(currentInfo.apiKey || '').trim();
    const targetApiKey = String(targetAccount.apiKey || '').trim();
    if (currentApiKey && targetApiKey) {
      return currentApiKey === targetApiKey ||
        currentApiKey.substring(0, 40) === targetApiKey.substring(0, 40);
    }

    return false;
  }

  /**
   * 等待 Windsurf 原生 OAuth URI 异步落库。
   * Windsurf 有时会先写 apiKey，稍后才刷新 email，所以这里做短轮询。
   */
  static async waitForAccountSwitchResult(targetAccount, log, delays = [1500, 2500, 3500]) {
    let lastInfo = null;

    for (const delay of delays) {
      await new Promise(resolve => setTimeout(resolve, delay));
      try {
        const dbInfo = await this.getCurrentAccount();
        lastInfo = dbInfo;
        if (this.isCurrentAccountMatched(dbInfo, targetAccount)) {
          return { verified: true, dbInfo };
        }
      } catch (checkErr) {
        if (log) log(`[切号] ⚠️ 校验读取异常: ${checkErr.message}`);
      }
    }

    return { verified: false, dbInfo: lastInfo };
  }

  /**
   * 一键换号（URI 回调方案）- 无需重启 Windsurf
   * 优化版：已运行时跳过补丁和启动步骤，智能轮询替代硬编码等待
   * 当 Windsurf 以管理员权限运行时，自动降级到数据库方案
   * @param {Object} account - 账号信息（必须包含 email 和 password）
   * @param {Function} logCallback - 日志回调函数
   */
  static async seamlessSwitchAccount(account, logCallback = null) {
    // 直接使用传入的 logCallback（它内部已包含 console.log），
    // 避免再次 console.log 导致日志重复输出
    const log = logCallback || ((msg) => console.log(msg));

    log('[切号] 正在构建多维空间相位平移场...');
    log(`[切号] 锁定目标量子签名 (识别码: ${account.email})`);

    // 步骤 1: 优先尝试从本地缓存读取有效 Token，如果没有或已过期则刷新或重新获取
    log('[切号] 正在进行全息凭证扫描与溯源验证...');
    let loginResult = null;
    const now = Date.now();
    // 添加少量冗余时间 (60秒) 避免在临界点过期
    const isTokenValid = account.idToken && account.idTokenExpiresAt && (now + 60000) < account.idTokenExpiresAt;
    
    if (isTokenValid) {
      log('[切号] ✓ 节点验证通过，已捕获可复用的高维暗物质密钥...');
      loginResult = {
        idToken: account.idToken,
        authProvider: account.authProvider || (this.isDevinToken(account.idToken) ? 'devin' : 'firebase'),
        refreshToken: account.refreshToken
      };
    } else {
      if (account.idTokenExpiresAt && now >= account.idTokenExpiresAt) {
        log('[切号] 侦测到本地量子纠缠态发生衰减，启动重新收敛序列...');
      } else {
        log('[切号] 未检测到残留引力波，正在向深空重新寻址...');
      }
      
      const isDevinAccountType = account.authProvider === 'devin' || this.isDevinToken(account.idToken || '') || this.isDevinToken(account.refreshToken || '');

      // ========== 学习 WF-Swap 双策略自动 fallback ==========
      // 根据账号类型确定尝试顺序（类似 WF-Swap 的 authStrategy）
      // devin 优先 → [devin, firebase]；firebase 优先 → [firebase, devin]
      const strategies = isDevinAccountType ? ['devin', 'firebase'] : ['firebase', 'devin'];
      const strategyErrors = [];

      for (const strategy of strategies) {
        if (loginResult) break; // 已成功，跳出

        if (strategy === 'devin') {
          // ---- Devin 策略：auth1Token → runAuthChain，或密码登录获取 auth1 ----
          // 有 devinAuth1Token：用 auth1Token 交换 session
          if (account.devinAuth1Token || account.auth1Token) {
            try {
              log('[切号] 使用 Devin auth1Token 交换 Session...');
              const auth1 = account.devinAuth1Token || account.auth1Token;
              const sessionToken = await this.resolveTokenForApi(auth1);
              loginResult = {
                idToken: sessionToken,
                authProvider: 'devin',
                refreshToken: sessionToken
              };
              account.authStrategy = 'devin';
              log('[切号] ✓ Devin auth1Token 交换成功');
              break;
            } catch (devinErr) {
              log(`[切号] Devin auth1Token 交换失败: ${devinErr.message}`);
              strategyErrors.push(`[devin-auth1] ${devinErr.message}`);
            }
          }
          // 有密码：尝试走密码登录（可能获得 devin auth1 token）
          if (!loginResult && account.email && account.password) {
            try {
              log('[切号] 尝试 Devin 密码登录路径...');
              const pwdResult = await this.loginWithEmailPassword(account.email, account.password);
              if (pwdResult && this.isDevinToken(pwdResult.idToken)) {
                loginResult = pwdResult;
                account.authStrategy = 'devin';
                log('[切号] ✓ Devin 密码登录成功');
                break;
              }
              // 密码登录成功但返回的不是 devin token，留给 firebase 策略用
              if (pwdResult && pwdResult.idToken) {
                loginResult = pwdResult;
                account.authStrategy = 'firebase';
                log('[切号] ✓ 密码登录成功（Firebase 凭证）');
                break;
              }
            } catch (devinPwdErr) {
              log(`[切号] Devin 密码登录失败: ${devinPwdErr.message}`);
              strategyErrors.push(`[devin-password] ${devinPwdErr.message}`);
            }
          }
        } else if (strategy === 'firebase') {
          // ---- Firebase 策略：refreshToken 刷新，或密码登录 ----
          // 有 refreshToken：尝试刷新
          if (account.refreshToken && !this.isDevinToken(account.refreshToken)) {
            try {
              log('[切号] 尝试基于高维投影执行无感自适应相位重载...');
              const tokens = await this.getFirebaseTokens(account.refreshToken);
              loginResult = {
                idToken: tokens.idToken,
                refreshToken: tokens.refreshToken,
                expiresIn: tokens.expiresIn,
                authProvider: 'firebase'
              };
              account.authStrategy = 'firebase';
              log('[切号] ✓ 亚空间信道重建成功');
              break;
            } catch (refreshErr) {
              log(`[切号] Firebase refreshToken 刷新失败: ${refreshErr.message}`);
              strategyErrors.push(`[firebase-refresh] ${refreshErr.message}`);
            }
          }
          // refreshToken 刷新失败或无 refreshToken，尝试密码登录
          if (!loginResult && account.email && account.password) {
            try {
              log('[切号] 正在建立最高加密级别虫洞连接并执行算力反演...');
              loginResult = await this.loginWithEmailPassword(account.email, account.password);
              account.authStrategy = 'firebase';
              log('[切号] ✓ 密码登录成功');
              break;
            } catch (fbPwdErr) {
              log(`[切号] Firebase 密码登录失败: ${fbPwdErr.message}`);
              strategyErrors.push(`[firebase-password] ${fbPwdErr.message}`);
            }
          }
        }
      }

      // 双策略都失败后，最后兜底：直接用已有 apiKey 构造凭证
      if (!loginResult && account.apiKey) {
        log('[切号] 双策略均未成功，使用已有 API Key 构建凭证...');
        loginResult = {
          idToken: account.idToken || account.apiKey,
          authProvider: account.authProvider || (this.isDevinToken(account.apiKey) ? 'devin' : 'firebase'),
          refreshToken: account.refreshToken
        };
      }

      // 所有方式都失败
      if (!loginResult) {
        const errSummary = strategyErrors.length > 0 ? strategyErrors.join('; ') : '无可用凭证';
        throw new Error(`双策略凭证获取全部失败: ${errSummary}`);
      }
      
      // 将新获取的凭证保存到本地（后台静默保存，不阻塞主流程）
      this._saveTokensToAccount(account, {
        idToken: loginResult.idToken,
        refreshToken: loginResult.refreshToken,
        expiresIn: loginResult.expiresIn,
        authProvider: loginResult.authProvider || (this.isDevinToken(loginResult.idToken) ? 'devin' : 'firebase'),
        devinAuth1Token: loginResult.devinAuth1Token,
        authMethod: loginResult.authMethod
      }, log).catch(e => log(`[Debug] 凭证保存失败: ${e.message}`));
      
      // 动态更新传入的 account 对象，以免后续用到旧数据
      account.idToken = loginResult.idToken;
      account.idTokenExpiresAt = now + (parseInt(loginResult.expiresIn) || (this.isDevinToken(loginResult.idToken) ? 86400 : 3600)) * 1000;
      if (loginResult.refreshToken) account.refreshToken = loginResult.refreshToken;
    }

    const isDevinAccount = loginResult.authProvider === 'devin' || this.isDevinToken(loginResult.idToken);

    // 步骤 2: 检测 Windsurf 当前运行状态（后续步骤根据此状态决定行为）
    let isRunning = await WindsurfPathDetector.isRunning();

    // 步骤 2.1: 如果正在运行，检测权限环境（仅 Windows）
    if (isRunning && process.platform === 'win32') {
      log('[切号] 正在探测宿主操作系统的权限晶格分布...');
      const isAdminMode = await WindsurfPathDetector.isWindsurfRunningAsAdmin();

      if (isAdminMode) {
        log('[切号] ⚠️ 警告：检测到晶格阻抗异常（权限受限）');
        if (isDevinAccount) {
          log('[切号] ❌ 时空连续性受损，Devin 量子签名无法在异常态下切换，请手动初始化本节点');
          return { success: false, error: 'Devin 账号不支持管理员模式切换，请手动彻底关闭 Windsurf 后重试' };
        }
        log('[切号] 启动降级算力反演流程...');
        return await this.fallbackToDatabaseSwitch(account, loginResult, log);
      }
      log('[切号] 晶格阻抗检测合格，正在释放高维越权流...');
    }

    // 步骤 2.5: Windsurf 未运行时
    if (!isRunning) {
      if (isDevinAccount) {
        log('[切号] 识别到 Devin 高阶签名，必须执行实体唤醒仪式...');
        log('[切号] Windsurf 未运行，将先准备无感补丁，再通过 URI 唤醒宿主');
      } else {
        log('[切号] 宿主处于休眠态，将先准备无感补丁，再通过 URI 唤醒宿主');
      }
    }

    // 步骤 2.6: 模仿参考项目，自动启用无感补丁。
    // 关键点：没有补丁时原生 access_token URI 会弹出 Windsurf 自带账号确认框。
    let noModalUriReady = false;
    let installedPatchNow = false;
    try {
      const WindsurfPatchService = require('./windsurfPatchService');
      if (WindsurfPathDetector.cachedWindsurfPath) {
        WindsurfPatchService._cachedExePath = WindsurfPathDetector.cachedWindsurfPath;
      }
      const healRes = WindsurfPatchService.healBrokenExtension();
      if (healRes && healRes.repaired) {
        log(`[切号] ⚠️ 检测到 Windsurf 认证文件异常，已恢复原版: ${healRes.message || ''}`);
      } else if (healRes && !healRes.success) {
        log(`[切号] ⚠️ Windsurf 认证文件自愈检查失败: ${healRes.error || '未知错误'}`);
      }

      noModalUriReady = await WindsurfPatchService.isPatchApplied();
      if (!noModalUriReady) {
        log('[切号] 正在按参考项目方案安装无感切号补丁...');
        const patchResult = await WindsurfPatchService.applyPatch();
        if (patchResult.success || patchResult.alreadyPatched) {
          installedPatchNow = !!patchResult.success && !patchResult.alreadyPatched;
          noModalUriReady = true;
          log(`[切号] ✓ 无感切号补丁已安装${patchResult.modifications ? `: ${patchResult.modifications.join('、')}` : ''}`);
        } else {
          log(`[切号] ⚠️ 无感切号补丁安装失败: ${patchResult.error || '未知错误'}`);
        }
      }
    } catch (patchError) {
      log(`[切号] ⚠️ 无感补丁准备异常: ${patchError.message}`);
      log(`[切号] 📋 诊断信息: 平台=${process.platform}, 错误=${patchError.code || patchError.constructor.name}: ${patchError.message}`);
    }

    if (!noModalUriReady) {
      log('[切号] 无感 URI 通道未就绪，为避免弹窗，改用兼容方案（关闭→写入→重启）');
      return await this.fallbackToDatabaseSwitch(account, loginResult, log);
    }

    if (isRunning && installedPatchNow) {
      log('[切号] 补丁刚安装，需要重启 Windsurf 让无弹窗通道进入内存...');
      try {
        await this.restartWindsurfAndWait(log, 20000);
        isRunning = true;
      } catch (restartError) {
        log(`[切号] ⚠️ Windsurf 重启失败: ${restartError.message}`);
        return await this.fallbackToDatabaseSwitch(account, loginResult, log);
      }
    } else if (isRunning) {
      log('[切号] 无感补丁已存在，跳过自动重启，避免切号时关闭正在使用的 Windsurf');
    }

    log('[切号] ✓ 无弹窗 URI 通道可用，准备快速切换');

    log('[切号] 正在向宿主内核映射超态耦合因子...');

    // 步骤 3: 获取一次性 auth_token，使用 Windsurf 原生 OAuth URI。
    // 不再使用 api_key URI patch 格式，避免默认依赖 extension.js 改写。
    log('[切号] 正在获取 one-time auth_token，准备触发原生 OAuth URI...');
    const triggerParam = await this.getOneTimeAuthToken(loginResult.idToken);

    // 步骤 4: 触发 URI 回调
    log('[切号] 正在重写底层汇编指令集并接管执行体核心控制权...');
    await this.triggerWindsurfCallback(triggerParam, log);

    log('[切号] 正在等待宿主记忆融合（验证写入状态）...');
    let verifyResult = await this.waitForAccountSwitchResult(account, log);
    let verified = verifyResult.verified;

    if (!verified) {
      log('[切号] 首次 URI 回调未确认落地，重新获取一次性 auth_token 后再试一次（避免 ott 过期/已消费）...');
      try {
        const retryParam = await this.getOneTimeAuthToken(loginResult.idToken);
        await this.triggerWindsurfCallback(retryParam, log);
        verifyResult = await this.waitForAccountSwitchResult(account, log, [1200, 2200, 3200]);
        verified = verifyResult.verified;
      } catch (retryError) {
        log(`[切号] ⚠️ 重试获取/触发 one-time auth_token 失败: ${retryError.message}`);
      }
    }
    if (!verified) {
      const currentLabel = verifyResult.dbInfo
        ? (verifyResult.dbInfo.email || (verifyResult.dbInfo.apiKey ? '已登录但邮箱未同步' : '未登录'))
        : '未登录';
      log(`[切号] ⚠️ 记忆融合校验失败：当前数据库中仍为 ${currentLabel}，而非目标账号 ${account.email}`);
    }

    if (verified) {
      log('[切号] ✓ 神经元节点时空重定向完成！');
      log('[切号] 已通过无极态覆写宿主记忆，终端状态即刻生效');
      this.silentResetMachineId(log).catch(() => {});
      return {
        success: true,
        message: '神经元重定向完成（无极态切换）',
        needsRestart: false
      };
    } else {
      log('[切号] ⚠️ URI 切号未确认成功，已停止自动关闭 Windsurf，避免切号失败时把正在使用的软件关掉');
      return {
        success: false,
        error: 'URI 切号未确认成功，请重新切换一次或检查账号 token 是否过期',
        needsRestart: false
      };
    }
  }

  /**
   * 应用兼容方案（当环境受限时使用）
   * 优化版：修正执行顺序为 先关闭→再写数据库→再启动
   * 避免在 Windsurf 运行时写数据库导致文件锁定或数据被覆盖
   */
  static async fallbackToDatabaseSwitch(account, loginResult, log) {
    try {
      log('[切号] 正在下发降级协程参数...');
      // 如果是 auth1_ Token（Devin 账号），需要先交换为 session JWT 才能调用 RegisterUser API
      const tokenForApi = await this.resolveTokenForApi(loginResult.idToken);
      let apiKeyInfo = { apiKey: '', name: '', apiServerUrl: '' };
      
      try {
        apiKeyInfo = await this.getApiKey(tokenForApi);
      } catch (e) {
        log(`[切号] ⚠️ 获取 API Key 异常: ${e.message}，将尝试直接使用 Session Token`);
      }

      let apiKey = apiKeyInfo.apiKey;
      let name = apiKeyInfo.name;
      const apiServerUrl = apiKeyInfo.apiServerUrl || 'https://server.self-serve.windsurf.com';

      // 如果 API Key 为空且是 Devin 账号，直接使用 session JWT (devin-session-token$...)
      if (!apiKey && this.isDevinToken(tokenForApi)) {
        apiKey = tokenForApi;
        log('[切号] 💡 未获取到传统 API Key，已将高阶 Session Token 锚定为主密钥');
      }
      
      if (!name) {
        name = account.email ? account.email.split('@')[0] : 'DevinUser';
      }

      // ========== 第1步：先关闭 Windsurf（释放数据库文件句柄） ==========
      log('[切号] 正在强制切断宿主生命维持系统（释放物理锁）...');
      let closeSuccess = false;
      const { exec } = require('child_process');
      const { promisify } = require('util');
      const execAsync = promisify(exec);

      // 先检查是否在运行
      const isCurrentlyRunning = await WindsurfPathDetector.isRunning();
      if (isCurrentlyRunning) {
        // ★ 核心修复：关闭前先从运行进程抓取 Windsurf.exe 真实路径并持久化
        // 否则杀掉进程后 wmic/Get-Process/注册表都拿不到，导致后续启动时 startWindsurf 找不到 exe
        if (process.platform === 'win32') {
          try {
            const runningPath = await WindsurfPathDetector.getRunningWindsurfPath(execAsync);
            if (runningPath) {
              WindsurfPathDetector.cachedWindsurfPath = runningPath;
              WindsurfPathDetector._persistDetectedExePath(runningPath);
              try {
                if (WindsurfPatchService) WindsurfPatchService._cachedExePath = runningPath;
              } catch (_) { /* 静默 */ }
              log(`[切号] 已锁定本机 Windsurf 路径: ${runningPath}`);
            }
          } catch (e) {
            // 抓取失败不阻断关闭流程，仅记录
            log(`[切号] 关闭前抓取 Windsurf 路径失败（不影响关闭）: ${e && e.message}`);
          }
        }
        for (let attempt = 1; attempt <= 3; attempt++) {
          log(`[切号] 正在关闭 Windsurf (${attempt}/3)...`);
          try {
            if (process.platform === 'win32') {
              // 精确打击官方进程名，绝对不使用通配符以保护 xinghuo-windsurf
              await execAsync('taskkill /F /T /IM Windsurf.exe 2>nul', { shell: 'cmd.exe' });
              await execAsync('taskkill /F /T /IM "Windsurf Helper.exe" 2>nul', { shell: 'cmd.exe' });
              await execAsync('taskkill /F /T /IM "Windsurf GPU.exe" 2>nul', { shell: 'cmd.exe' });
            } else {
              // macOS: pgrep 有时看不到 Windsurf 主进程，必须用 ps+grep 兜底
              const myPid = process.pid;
              // 第一次尝试用 osascript 优雅退出
              if (attempt === 1) {
                try { await execAsync('osascript -e \'tell application id "com.exafunction.windsurf" to quit\' 2>/dev/null'); } catch (_) {}
              }
              // 用 ps+grep 找到 Windsurf.app 下所有进程 PID，排除自身后逐个 kill -9
              try {
                const { stdout: psOut } = await execAsync('ps aux | grep "Windsurf.app/Contents" | grep -v grep | grep -v xinghuo | awk \'{print $2}\' 2>/dev/null || true');
                const pidsToKill = psOut.split('\n').map(s => s.trim()).filter(Boolean).filter(p => parseInt(p) !== myPid);
                for (const pid of pidsToKill) {
                  await execAsync(`kill -9 ${pid} 2>/dev/null || true`);
                }
              } catch (_) { /* 静默 */ }
            }
          } catch (e) { }

          // 等待句柄释放
          await new Promise(resolve => setTimeout(resolve, 2000));
          let isStillRunning = await WindsurfPathDetector.isRunning();

          // 如果前两次普通尝试失败，在 Windows 下可能是权限问题，尝试使用管理员权限强杀
          if (isStillRunning && process.platform === 'win32' && attempt === 2) {
            log('[切号] ⚠️ 普通权限关闭失败，尝试申请管理员权限强杀(请在弹窗中点"是")...');
            try {
              // 会弹出 UAC 提权窗口
              const psCmd = `Start-Process cmd.exe -ArgumentList '/c taskkill /F /T /IM Windsurf.exe & taskkill /F /T /IM ""Windsurf Helper.exe"" & taskkill /F /T /IM ""Windsurf GPU.exe""' -Verb RunAs -WindowStyle Hidden -Wait`;
              await execAsync(`powershell -NoProfile -Command "${psCmd}"`);
              await new Promise(resolve => setTimeout(resolve, 3000));
              isStillRunning = await WindsurfPathDetector.isRunning();
            } catch (elevateErr) {
               log('[切号] ⚠️ 提权强杀失败或被取消: ' + elevateErr.message);
            }
          }

          if (!isStillRunning) {
            closeSuccess = true;
            log('[切号] ✓ Windsurf 已关闭');
            break;
          }
          log(`[切号] 进程仍在运行，准备重试...`);
        }

        if (!closeSuccess) {
          log('[切号] ⚠️ 无法自动关闭 Windsurf（可能权限不足或拒绝了管理员授权）');
          log('[切号] 自动重启流程已中止，未写入账号数据');
          return {
            success: false,
            error: '自动关闭 Windsurf 失败，无法继续切换',
            usedFallback: true,
            targetEmail: account.email
          };
        }
      } else {
        closeSuccess = true;
        log('[切号] Windsurf 未运行，无需关闭');
      }

      // ========== 第2步：随机化环境指纹 ==========
      log('[切号] 正在向宇宙深处广播虚假时空印记（指纹重置）...');
      try {
        await this.resetEnvironmentFingerprint();
      } catch (e) {
        log(`[切号] 环境随机化跳过: ${e.message}`);
      }

      // ========== 第3步：写入数据库（此时 Windsurf 已关闭，文件不会被锁定） ==========
      log('[切号] 正在向深层记忆结晶注入新的量子灵魂...');

      const initSqlJs = require('sql.js');
      const dbPath = WindsurfPathDetector.getDBPath();
      let dbBuffer = await fs.readFile(dbPath);
      let SQL = await initSqlJs();
      let db = new SQL.Database(dbBuffer);

      // 清理旧状态
      db.run("DELETE FROM ItemTable WHERE key LIKE 'windsurf_auth-%'");
      db.run("DELETE FROM ItemTable WHERE key LIKE 'secret://%'");
      db.run("DELETE FROM ItemTable WHERE key = 'windsurfAuthStatus'");

      const data = db.export();
      await fs.writeFile(dbPath, data);
      db.close();

      // 注入新状态
      const sessionsKey = 'secret://{"extensionId":"codeium.windsurf","key":"windsurf_auth.sessions"}';
      const sessionId = uuidv4();
      const sessionsData = [{
        id: sessionId,
        accessToken: apiKey,
        account: { label: name, id: name },
        scopes: []
      }];

      const encrypted = await this.encryptSessions(sessionsData);
      await this.writeToDB(sessionsKey, encrypted);

      const teamId = uuidv4();
      const authStatus = {
        name, apiKey, email: account.email,
        teamId, planName: "Pro"
      };
      await this.writeToDB('windsurfAuthStatus', authStatus);

      const installationId = uuidv4();
      const codeiumConfig = {
        "codeium.installationId": installationId,
        "codeium.apiKey": apiKey,
        "apiServerUrl": apiServerUrl || "https://server.self-serve.windsurf.com",
        "codeium.hasOneTimeUpdatedUnspecifiedMode": true
      };
      await this.writeToDB('codeium.windsurf', codeiumConfig);
      await this.writeToDB('codeium.windsurf-windsurf_auth', name);

      log('[切号] ✓ 账号数据写入完成');

      // ========== 第3.5步：安全检查 Windsurf 原生认证文件 ==========
      // 主体软件不再为下次切号自动植入无感补丁；这里只做自愈检查，发现坏文件才恢复。
      try {
        const WindsurfPatchService = require('./windsurfPatchService');
        // 共享缓存路径给补丁服务，避免重复路径检测
        if (WindsurfPathDetector.cachedWindsurfPath) {
          WindsurfPatchService._cachedExePath = WindsurfPathDetector.cachedWindsurfPath;
        }
        const healRes = WindsurfPatchService.healBrokenExtension();
        if (healRes && healRes.repaired) {
          log(`[切号] ✓ 已恢复 Windsurf 原生认证文件: ${healRes.message || ''}`);
        } else {
          log('[切号] Windsurf 原生认证文件检查通过，未自动安装补丁');
        }
      } catch (patchActivateError) {
        // 任何异常都不阻断切号本身
        log(`[切号] Windsurf 原生认证文件检查异常: ${patchActivateError.message}`);
      }

      // ========== 第4步：启动 Windsurf ==========
      log('[切号] 记忆注入完毕，正在尝试重新唤醒宿主...');
      try {
        await WindsurfPathDetector.startWindsurf();
        // 智能等待 Windsurf 就绪
        const ready = await this.waitForWindsurfReady(log, 10000);
        if (ready) {
          log('[切号] ✓ 切换完成！');
        } else {
          log('[切号] ✓ 切换完成！（Windsurf 正在启动中）');
        }
        return {
          success: true,
          message: '切换完成',
          needsRestart: false,
          usedFallback: true,
          targetEmail: account.email
        };
      } catch (startError) {
        // 容错判断：code 优先，message 包含兼容
        if (startError.code === 'WINDSURF_PATH_NOT_FOUND' ||
            (startError.message && startError.message.includes('WINDSURF_PATH_NOT_FOUND'))) {
          log('[切号] 未找到 Windsurf 安装路径，需要手动选择');
          return {
            success: false,
            error: '未找到 Windsurf 安装路径，请手动选择',
            needsPathSelection: true
          };
        }
        log(`[切号] 自动启动 Windsurf 失败: ${startError.message}`);
        return {
          success: false,
          error: `自动启动 Windsurf 失败: ${startError.message}`,
          usedFallback: true,
          targetEmail: account.email
        };
      }
    } catch (dbError) {
      log(`[切号] 方案执行异常: ${dbError.message}`);
      throw new Error(`环境同步失败: ${dbError.message}`);
    }
  }

  /**
   * 静默重置机器码（学习 WF-Swap 的 silentResetMachineId）
   * 每次无感切号成功后异步调用，防止多账号共用同一机器码导致封号
   * 不阻塞切号主流程，失败也仅记录日志
   */
  static async silentResetMachineId(log = null) {
    const _log = log || ((msg) => console.log(msg));
    try {
      const ids = await this.resetMachineId();
      if (ids && ids.machineId) {
        _log(`[切号] ✓ 机器码已静默重置 (${ids.machineId.substring(0, 8)}...)`);
      }
    } catch (e) {
      // 静默失败：Windsurf 运行时 storage.json 可能被锁定，不影响切号结果
      console.log(`[silentResetMachineId] 静默重置跳过: ${e.message}`);
    }
  }

  /**
   * 随机化环境指纹（storage.json + 注册表）
   */
  static async resetEnvironmentFingerprint() {
    const platform = process.platform;
    if (platform !== 'win32') return;

    try {
      const storagePath = path.join(WindsurfPathDetector.getAppDataDir(), 'Windsurf/User/storage.json');
      let storageData = {};
      try {
        const content = await fs.readFile(storagePath, 'utf8');
        storageData = JSON.parse(content);
      } catch (e) { storageData = {}; }

      // 刷新 ID
      storageData['telemetry.machineId'] = uuidv4();
      storageData['telemetry.sqmId'] = `{${uuidv4().toUpperCase()}}`;
      storageData['telemetry.devDeviceId'] = uuidv4();

      await fs.writeFile(storagePath, JSON.stringify(storageData, null, 2));

      // 尝试重置注册表 MachineGuid (由于通常需要管理员权限，这里仅尝试)
      const { exec } = require('child_process');
      const newGuid = uuidv4();
      exec(`reg add "HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Cryptography" /v MachineGuid /t REG_SZ /d "${newGuid}" /f`, (err) => {
        // 静默处理权限失败
      });
    } catch (e) {
      throw e;
    }
  }
}

// 导出模块
module.exports = {
  WindsurfPathDetector,
  AccountSwitcher
};

// 全局函数（供 HTML 调用）
if (typeof window !== 'undefined') {
  window.WindsurfPathDetector = WindsurfPathDetector;
  window.AccountSwitcher = AccountSwitcher;
}

/**
 * 切换到指定账号（全局函数）- 带实时日志显示
 */
async function switchToAccount(accountId) {
  try {
    // 获取所有账号
    const accountsResult = await window.ipcRenderer.invoke('get-accounts');
    if (!accountsResult.success || !accountsResult.accounts) {
      showCustomAlert('获取账号列表失败', 'error');
      return;
    }

    const account = accountsResult.accounts.find(acc => acc.id === accountId);

    if (!account) {
      showCustomAlert('账号不存在', 'error');
      return;
    }

    // 创建日志显示模态框
    const modal = document.createElement('div');
    modal.className = 'modal-overlay active';
    modal.style.zIndex = '10000';
    modal.innerHTML = `
      <div class="modal-dialog modern-modal" style="max-width: 550px;" onclick="event.stopPropagation()">
        <div class="modern-modal-header">
          <div class="modal-title-row">
            <i data-lucide="refresh-cw" style="width: 24px; height: 24px; color: #007aff;"></i>
            <h3 class="modal-title">切换账号</h3>
          </div>
          <button class="modal-close-btn" id="closeSwitchModal" title="关闭">
            <i data-lucide="x" style="width: 20px; height: 20px;"></i>
          </button>
        </div>
        
        <div class="modern-modal-body">
          <div style="background: #f5f5f7; padding: 12px; border-radius: 8px; margin-bottom: 16px;">
            <div style="font-size: 13px; color: #86868b; margin-bottom: 4px;">目标拓扑节点</div>
            <div style="font-size: 15px; font-weight: 600; color: #1d1d1f;">${account.email}</div>
          </div>
          
          <div style="background: #1d1d1f; border-radius: 8px; padding: 12px; height: 240px; overflow-y: auto; font-family: 'Monaco', 'Menlo', monospace; font-size: 11px; line-height: 1.5;" id="switchLogContainer">
            <div style="color: #34c759;">正在初始化神经连接矩阵...</div>
          </div>
        </div>
        
        <div class="modern-modal-footer" id="switchFooter">
          <div style="flex: 1; text-align: left; color: #86868b; font-size: 13px;" id="switchStatus">
            正在处理...
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(modal);

    // 初始化图标
    if (typeof lucide !== 'undefined') {
      lucide.createIcons();
    }

    const logContainer = document.getElementById('switchLogContainer');
    const statusEl = document.getElementById('switchStatus');
    const closeBtn = document.getElementById('closeSwitchModal');

    // 切号状态标记
    let isSwitching = true;
    let switchAborted = false;

    // 关闭按钮处理
    closeBtn.onclick = async () => {
      if (isSwitching && !switchAborted) {
        // 切号进行中，询问是否中断
        const confirmAbort = await showCustomConfirm({
          title: '中断切号',
          message: '切号正在进行中，强制关闭可能导致数据不完整',
          subMessage: '确定要强制关闭吗？',
          confirmText: '强制关闭',
          type: 'warning'
        });

        if (!confirmAbort) {
          return;
        }

        switchAborted = true;
        addLog('用户中断切号操作');
        statusEl.textContent = '已中断';
        statusEl.style.color = '#ff9500';
      }

      // 清理资源
      window.ipcRenderer.removeListener('switch-log', logListener);
      modal.remove();
    };

    // 添加日志函数
    function addLog(message) {
      // 解析日志类型
      let color = '#ffffff';
      if (message.includes('') || message.includes('成功')) {
        color = '#34c759';
      } else if (message.includes('') || message.includes('失败') || message.includes('错误')) {
        color = '#ff3b30';
      } else if (message.includes('') || message.includes('警告')) {
        color = '#ff9500';
      } else if (message.includes('==========')) {
        color = '#007aff';
      }

      const log = document.createElement('div');
      log.style.color = color;
      log.textContent = message;
      logContainer.appendChild(log);
      logContainer.scrollTop = logContainer.scrollHeight;

      // 更新状态
      const lowerMsg = message.toLowerCase();
      if (message.includes('切换完成') || message.includes('独家换号成功') || message.includes('环境刷新成功') || message.includes('切换成功') || message.includes('神经元节点时空重定向完成')) {
        isSwitching = false;
        statusEl.textContent = '切换完成';
        statusEl.style.color = '#34c759';
      } else if (
        message.includes('自动重启') ||
        message.includes('高权限锁定') ||
        message.includes('环境已配置')
      ) {
        statusEl.textContent = '自动处理中';
        statusEl.style.color = '#ff9500';
      } else if (message.includes('切换失败') || message.includes('同步失败') || message.includes('处理失败')) {
        isSwitching = false;
        statusEl.textContent = '处理失败';
        statusEl.style.color = '#ff3b30';
      }
    }

    // 监听实时日志
    const logListener = (event, log) => {
      addLog(log);
    };
    window.ipcRenderer.on('switch-log', logListener);

    try {
      // 执行切换（通过 IPC 调用）
      // 注意：切换过程会自动检测并关闭 Windsurf
      const result = await window.ipcRenderer.invoke('switch-account', account);

      // 如果 IPC 返回了但 UI 还没更新（比如日志匹配漏掉了）
      if (isSwitching) {
        if (result.success) {
          if (result.needsRestart) {
            statusEl.textContent = '自动重启中';
            statusEl.style.color = '#ff9500';
          } else {
            statusEl.textContent = '切换完成';
            statusEl.style.color = '#34c759';
          }
        } else {
          statusEl.textContent = '切换失败';
          statusEl.style.color = '#ff3b30';
        }
        isSwitching = false;
      }

      if (!result.success) {
        addLog(`切换失败: ${result.error || '未知原因'}`);
      }

    } catch (error) {
      console.error('切换账号失败:', error);
      addLog(`发生错误: ${error.message}`);
      isSwitching = false;
      statusEl.textContent = '发生错误';
      statusEl.style.color = '#ff3b30';
    } finally {
      // 标记切号结束
      isSwitching = false;
      // 等待一小段时间确保所有日志都被接收
      await new Promise(resolve => setTimeout(resolve, 500));
      // 移除日志监听器
      window.ipcRenderer.removeListener('switch-log', logListener);
    }

    // 点击背景关闭
    modal.onclick = (e) => {
      if (e.target === modal) {
        modal.remove();
      }
    };

  } catch (error) {
    console.error('切换账号失败:', error);
    showCustomAlert(`切换失败: ${error.message}`, 'error');
  }
}

/**
 * 获取当前 Windsurf 登录的账号
 */
async function getCurrentWindsurfAccount() {
  try {
    const account = await window.ipcRenderer.invoke('get-current-windsurf-account');

    if (account) {
      console.log('当前 Windsurf 账号:', account);
      return account;
    } else {
      console.log('Windsurf 未登录');
      return null;
    }
  } catch (error) {
    console.error('获取当前账号失败:', error);
    return null;
  }
}

// 确保 switchToAccount 函数在全局作用域可用
if (typeof window !== 'undefined') {
  window.switchToAccount = switchToAccount;
  window.getCurrentWindsurfAccount = getCurrentWindsurfAccount;
  console.log('accountSwitcher.js: switchToAccount 函数已注册到全局作用域');
}
