const path = require('path');
const Module = require('module');

// 在打包环境中，从解压目录加载模块
// 解决 ESM 动态导入在 asar 中的问题
const isPackaged = __dirname.includes('app.asar');
let connect;

if (isPackaged) {
  try {
    // 计算解压模块的路径（使用绝对路径）
    // __dirname 在 asar 中是 app.asar/src，需要替换为 app.asar.unpacked
    const asarPath = __dirname.replace('app.asar', 'app.asar.unpacked');
    const unpackedNodeModules = path.join(asarPath, '..', 'node_modules');

    console.log('[调试] __dirname:', __dirname);
    console.log('[调试] unpackedNodeModules:', unpackedNodeModules);

    // 关键修复：将 unpacked node_modules 添加到 Node.js 模块搜索路径
    // 这样所有的 require() 调用都会优先从 unpacked 目录查找
    if (!module.paths.includes(unpackedNodeModules)) {
      module.paths.unshift(unpackedNodeModules);
      console.log('[调试] 已添加 unpacked 路径到模块搜索路径');
    }

    // 修改全局模块解析，确保所有模块都从 unpacked 加载
    const originalResolveFilename = Module._resolveFilename;
    Module._resolveFilename = function (request, parent, isMain) {
      // 对于所有 node_modules 中的模块，优先从 unpacked 目录查找
      if (!request.startsWith('.') && !request.startsWith('/') && !path.isAbsolute(request)) {
        try {
          // 尝试从 unpacked 目录解析
          const unpackedPath = path.join(unpackedNodeModules, request);
          if (require('fs').existsSync(unpackedPath)) {
            return originalResolveFilename.call(this, unpackedPath, parent, isMain);
          }
        } catch (e) {
          // 继续使用原始解析
        }
      }
      return originalResolveFilename.call(this, request, parent, isMain);
    };

    // 直接使用绝对路径加载 puppeteer-real-browser
    const puppeteerRealBrowserPath = path.join(unpackedNodeModules, 'puppeteer-real-browser');

    const prb = require(puppeteerRealBrowserPath);
    connect = prb.connect;
    console.log('从解压目录加载 puppeteer-real-browser 成功');
    console.log('[调试] 加载路径:', puppeteerRealBrowserPath);
  } catch (e) {
    console.error('从解压目录加载失败:', e.message);
    console.error('[调试] 错误堆栈:', e.stack);
    // 回退到默认路径
    connect = require('puppeteer-real-browser').connect;
  }
} else {
  connect = require('puppeteer-real-browser').connect;
}
const { app } = require('electron'); // 导入electron的app模块
const os = require('os'); // 导入os模块
const crypto = require('crypto'); // 用于生成CDN Token
const CONSTANTS = require('../js/constants'); // 导入全局常量配置

// 实例计数器（用于生成唯一的用户数据目录）
let instanceCounter = 0;

class RegistrationBot {
  constructor(config, saveAccountCallback = null) {
    this.config = config;
    // 实例唯一ID（用于并发时区分不同浏览器实例）
    this.instanceId = ++instanceCounter;
    // 自定义域名邮箱列表
    this.emailDomains = config.emailDomains || ['example.com'];
    // 邮箱编号计数器(1-999)
    this.emailCounter = 1;
    // 取消标志
    this.isCancelled = false;
    // Chrome 路径缓存
    this.chromePathCache = null;
    // 保存账号的回调函数（由主进程传入）
    this.saveAccountCallback = saveAccountCallback;
    // 傻瓜式注册模式（使用服务器邮箱服务）
    this.foolishMode = config.foolishMode || false;
    // 用户自定义的浏览器路径
    this.customBrowserPath = config.customBrowserPath || null;
  }

  /**
   * 生成注册URL
   * @returns {string} - 注册URL
   */
  generateRegistrationUrl() {
    return 'https://app.devin.ai/auth/signup';
  }

  /**
   * 生成域名邮箱
   * 格式: 时间戳(后3位) + 随机字母数字(4位) + 计数器(1位) = 8位
   */
  async generateTempEmail() {
    // 使用时间戳后3位（确保短期内唯一）
    const timestamp = Date.now().toString().slice(-3);

    // 生成随机字母数字组合(4位)
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let randomStr = '';
    for (let i = 0; i < 4; i++) {
      randomStr += chars[Math.floor(Math.random() * chars.length)];
    }

    // 添加计数器作为额外保护（1位）
    const counter = (this.emailCounter % 10).toString();

    // 组合用户名: 时间戳 + 随机字符串 + 计数器
    // 例如: 922k3x91@domain.com (8位)
    const username = `${timestamp}${randomStr}${counter}`;

    // 随机选择配置的域名
    const randomIndex = Math.floor(Math.random() * this.emailDomains.length);
    const domain = this.emailDomains[randomIndex];

    // 递增计数器
    this.emailCounter++;
    if (this.emailCounter > 9) {
      this.emailCounter = 1;
    }

    return `${username}@${domain}`;
  }

  /**
   * 获取邮箱验证码（使用本地EmailReceiver）
   * 支持重试机制：最多重试2次，每次间隔20秒
   */
  async getVerificationCode(email, maxWaitTime = 90000) {
    // 检查取消标志
    if (this.isCancelled) {
      throw new Error('注册已取消');
    }

    const emailConfig = this.config.emailConfig;

    if (!emailConfig) {
      throw new Error('未配置邮箱 IMAP 信息，请先在"配置"页面正确填写 QQ 邮箱账号和授权码');
    }

    const EmailReceiver = require('./emailReceiver');
    // 将批量注册的日志回调传入 EmailReceiver，便于在前端实时看到详细 IMAP 日志
    const receiver = new EmailReceiver(emailConfig, this.logCallback);

    const MAX_RETRIES = 2;
    const RETRY_DELAY = 20000; // 20秒

    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      // 每次重试前检查取消标志
      if (this.isCancelled) {
        throw new Error('注册已取消');
      }

      try {
        if (this.logCallback) {
          this.logCallback(`第 ${attempt} 次尝试获取验证码（QQ 邮箱 IMAP）...`);
        }
        console.log(`[尝试 ${attempt}/${MAX_RETRIES}] 等待 ${email} 的验证码邮件...`);

        const code = await receiver.getVerificationCode(email, maxWaitTime);

        if (code) {
          if (this.logCallback) {
            this.logCallback(`成功获取验证码: ${code}`);
          }
          return code;
        }
      } catch (error) {
        console.error(`[尝试 ${attempt}/${MAX_RETRIES}] 获取验证码失败:`, error.message);
        if (this.logCallback) {
          this.logCallback(`获取验证码失败（第 ${attempt}/${MAX_RETRIES} 次）：${error.message}`);
        }

        if (attempt < MAX_RETRIES) {
          if (this.logCallback) {
            this.logCallback(`第 ${attempt} 次获取失败，${RETRY_DELAY / 1000} 秒后将重试...`);
          }
          console.log(`等待 ${RETRY_DELAY / 1000} 秒后重试...`);
          await this.sleep(RETRY_DELAY);
        } else {
          if (this.logCallback) {
            this.logCallback(`已重试 ${MAX_RETRIES} 次，仍未获取到验证码，请检查 QQ 邮箱 IMAP 配置、授权码和邮件是否正常发送`);
          }
          throw new Error(`获取验证码失败，已重试 ${MAX_RETRIES} 次: ${error.message}`);
        }
      }
    }

    throw new Error('获取验证码失败，已达到最大重试次数');
  }


  /**
   * 生成随机密码
   * 包含大小写字母、数字和符号，长度12-16位
   */
  generateRandomPassword() {
    const length = Math.floor(Math.random() * 5) + 12; // 12-16位
    const uppercase = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const lowercase = 'abcdefghijklmnopqrstuvwxyz';
    const numbers = '0123456789';
    const symbols = '!@#$%^&*()_+-=[]{}|;:,.<>?';
    const allChars = uppercase + lowercase + numbers + symbols;

    let password = '';

    // 确保至少包含一个大写字母
    password += uppercase[Math.floor(Math.random() * uppercase.length)];
    // 确保至少包含一个小写字母
    password += lowercase[Math.floor(Math.random() * lowercase.length)];
    // 确保至少包含一个数字
    password += numbers[Math.floor(Math.random() * numbers.length)];
    // 确保至少包含一个符号
    password += symbols[Math.floor(Math.random() * symbols.length)];

    // 填充剩余长度
    for (let i = password.length; i < length; i++) {
      password += allChars[Math.floor(Math.random() * allChars.length)];
    }

    // 打乱密码字符顺序
    return password.split('').sort(() => Math.random() - 0.5).join('');
  }

  /**
   * 生成随机英文名
   */
  generateRandomName() {
    const firstNames = [
      'James', 'John', 'Robert', 'Michael', 'William', 'David', 'Richard', 'Joseph', 'Thomas', 'Charles',
      'Mary', 'Patricia', 'Jennifer', 'Linda', 'Elizabeth', 'Barbara', 'Susan', 'Jessica', 'Sarah', 'Karen',
      'Daniel', 'Matthew', 'Anthony', 'Mark', 'Donald', 'Steven', 'Paul', 'Andrew', 'Joshua', 'Kenneth',
      'Emily', 'Ashley', 'Kimberly', 'Melissa', 'Donna', 'Michelle', 'Dorothy', 'Carol', 'Amanda', 'Betty'
    ];

    const lastNames = [
      'Smith', 'Johnson', 'Williams', 'Brown', 'Jones', 'Garcia', 'Miller', 'Davis', 'Rodriguez', 'Martinez',
      'Wilson', 'Anderson', 'Taylor', 'Thomas', 'Moore', 'Jackson', 'Martin', 'Lee', 'Thompson', 'White',
      'Harris', 'Clark', 'Lewis', 'Robinson', 'Walker', 'Young', 'Allen', 'King', 'Wright', 'Scott',
      'Green', 'Baker', 'Adams', 'Nelson', 'Hill', 'Carter', 'Mitchell', 'Roberts', 'Turner', 'Phillips'
    ];

    const firstName = firstNames[Math.floor(Math.random() * firstNames.length)];
    const lastName = lastNames[Math.floor(Math.random() * lastNames.length)];

    return { firstName, lastName };
  }

  /**
   * 输出日志(同时发送到前端)
   */
  log(message) {
    console.log(message);
    if (this.logCallback) {
      this.logCallback(message);
    }
  }

  /**
   * 检测Chrome浏览器路径（跨平台，带缓存）
   * 优先级：1. 用户自定义路径 > 2. 自动检测
   */
  detectChromePath() {
    // 使用缓存，避免重复检测
    if (this.chromePathCache !== null) {
      return this.chromePathCache;
    }

    const fs = require('fs');
    const path = require('path');
    const { execSync } = require('child_process');
    const platform = os.platform();

    // 优先使用用户自定义的浏览器路径
    if (this.customBrowserPath) {
      try {
        if (fs.existsSync(this.customBrowserPath)) {
          const stats = fs.statSync(this.customBrowserPath);
          if (stats.isFile() && stats.size > 0) {
            this.log(`使用用户配置的浏览器路径: ${this.customBrowserPath}`);
            this.chromePathCache = this.customBrowserPath;
            return this.customBrowserPath;
          }
        }
        // 用户配置的路径无效，给出警告
        this.log(`警告: 用户配置的浏览器路径无效: ${this.customBrowserPath}，将尝试自动检测`);
      } catch (e) {
        this.log(`警告: 检查用户配置的浏览器路径时出错: ${e.message}，将尝试自动检测`);
      }
    }

    let detectedPath = null;

    if (platform === 'win32') {
      detectedPath = this.detectChromePathWindows(fs, path, execSync);
    } else if (platform === 'darwin') {
      detectedPath = this.detectChromePathMac(fs, path);
    }

    // 缓存结果
    this.chromePathCache = detectedPath;

    if (!detectedPath) {
      this.log('⚠️ 未找到 Chrome 浏览器！');
      this.log('💡 解决方法: 请在主界面点击「账号管理」→ 右键菜单 →「浏览器路径」手动配置 Chrome 路径');
      this.log('💡 常见 Chrome 路径:');
      this.log('   - C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe');
      this.log('   - C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe');
    }

    return detectedPath;
  }

  /**
   * Windows Chrome 检测（优化版：快速 + 全面）
   */
  detectChromePathWindows(fs, path, execSync) {
    const checkedPaths = new Set(); // 全局去重，避免重复检测

    // 辅助函数：验证 Chrome 路径
    const validateChrome = (chromePath) => {
      try {
        if (!chromePath || checkedPaths.has(chromePath)) {
          return false;
        }
        checkedPaths.add(chromePath);

        if (fs.existsSync(chromePath)) {
          const stats = fs.statSync(chromePath);
          if (stats.isFile() && stats.size > 0) {
            this.log(`找到 Chrome: ${chromePath}`);
            return true;
          }
        }
      } catch (e) {
        // 忽略错误
      }
      return false;
    };

    // ========== 方法1: WHERE 命令（最快） ==========
    try {
      const whereResult = execSync('where chrome', {
        encoding: 'utf8',
        timeout: 2000,
        stdio: ['pipe', 'pipe', 'ignore']
      });

      // 遍历所有返回的路径
      const chromePaths = whereResult.split('\n').map(p => p.trim()).filter(p => p);
      for (const chromePath of chromePaths) {
        if (validateChrome(chromePath)) {
          return chromePath;
        }
      }
    } catch (e) {
      // WHERE 命令失败，继续其他方法
    }

    // ========== 方法2: 注册表检测（最可靠） ==========
    const registryPaths = [
      'HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe',
      'HKEY_CURRENT_USER\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe'
    ];

    for (const regPath of registryPaths) {
      try {
        const result = execSync(`reg query "${regPath}" /ve`, {
          encoding: 'utf8',
          timeout: 2000,
          stdio: ['pipe', 'pipe', 'ignore']
        });

        const match = result.match(/REG_SZ\s+(.+)/);
        if (match && match[1]) {
          const chromePath = match[1].trim();
          if (validateChrome(chromePath)) {
            return chromePath;
          }
        }
      } catch (e) {
        // 继续下一个注册表路径
      }
    }

    // ========== 方法3: 常见路径快速检测 ==========
    const quickPaths = [];

    // 用户级安装（最常见）
    if (process.env.LOCALAPPDATA) {
      quickPaths.push(path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'));
    }

    // 系统级安装
    if (process.env.PROGRAMFILES) {
      quickPaths.push(path.join(process.env.PROGRAMFILES, 'Google', 'Chrome', 'Application', 'chrome.exe'));
    }
    if (process.env['PROGRAMFILES(X86)']) {
      quickPaths.push(path.join(process.env['PROGRAMFILES(X86)'], 'Google', 'Chrome', 'Application', 'chrome.exe'));
    }

    // 快速检测常见路径
    for (const chromePath of quickPaths) {
      if (validateChrome(chromePath)) {
        return chromePath;
      }
    }

    // ========== 方法4: 多盘符扫描（兜底） ==========
    // 只扫描 C-H 盘（跳过 A/B 软盘）
    const driveLetters = ['C', 'D', 'E', 'F', 'G', 'H'];
    let needsScan = false;

    for (const drive of driveLetters) {
      const drivePath = `${drive}:\\`;

      // 快速检查盘符是否存在
      try {
        if (!fs.existsSync(drivePath)) continue;
      } catch (e) {
        continue;
      }

      if (!needsScan) {
        this.log('常见路径未找到，开始扫描其他磁盘...');
        needsScan = true;
      }

      // 常见自定义安装位置（包含 Program Files）
      const customPaths = [
        // 标准位置
        path.join(drivePath, 'Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(drivePath, 'Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
        // 自定义位置
        path.join(drivePath, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(drivePath, 'Programs', 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(drivePath, 'Program', 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(drivePath, 'Software', 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(drivePath, 'Apps', 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(drivePath, 'Chrome', 'Application', 'chrome.exe'),
        path.join(drivePath, 'Tools', 'Chrome', 'Application', 'chrome.exe'),
        // Chromium 变体
        path.join(drivePath, 'Chromium', 'Application', 'chrome.exe')
      ];

      // 检测自定义路径
      for (const chromePath of customPaths) {
        if (validateChrome(chromePath)) {
          return chromePath;
        }
      }
    }

    this.log(' 未找到 Chrome，将使用系统默认路径');
    return null;
  }

  /**
   * Mac Chrome 检测（优化版）
   */
  detectChromePathMac(fs, path) {
    const { execSync } = require('child_process');
    const checkedPaths = new Set();

    // 辅助函数：验证 Chrome 路径
    const validateChrome = (chromePath) => {
      try {
        if (!chromePath || checkedPaths.has(chromePath)) {
          return false;
        }
        checkedPaths.add(chromePath);

        if (fs.existsSync(chromePath)) {
          const stats = fs.statSync(chromePath);
          if (stats.isFile() && stats.size > 0) {
            this.log(`找到 Chrome: ${chromePath}`);
            return true;
          }
        }
      } catch (e) {
        // 忽略错误
      }
      return false;
    };

    // ========== 方法1: which 命令（最快） ==========
    try {
      const whichResult = execSync('which chrome', {
        encoding: 'utf8',
        timeout: 2000,
        stdio: ['pipe', 'pipe', 'ignore']
      });

      const chromePath = whichResult.trim();
      if (validateChrome(chromePath)) {
        return chromePath;
      }
    } catch (e) {
      // which 命令失败，继续其他方法
    }

    // ========== 方法2: mdfind 命令（Spotlight 搜索） ==========
    try {
      const mdfindResult = execSync(
        'mdfind "kMDItemKind == Application && kMDItemDisplayName == \'Google Chrome\'"',
        {
          encoding: 'utf8',
          timeout: 3000,
          stdio: ['pipe', 'pipe', 'ignore']
        }
      );

      const appPaths = mdfindResult.split('\n').map(p => p.trim()).filter(p => p.endsWith('.app'));
      for (const appPath of appPaths) {
        const chromePath = path.join(appPath, 'Contents', 'MacOS', 'Google Chrome');
        if (validateChrome(chromePath)) {
          return chromePath;
        }
      }
    } catch (e) {
      // mdfind 失败，继续其他方法
    }

    // ========== 方法3: 常见路径检测 ==========
    const possiblePaths = [
      // 系统级安装（最常见）
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      // 用户级安装
      path.join(process.env.HOME || '', 'Applications', 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome'),
      // 企业安装/代管路径
      '/Library/Application Support/Google/Chrome/Application/chrome',
      // Chromium 变体
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      path.join(process.env.HOME || '', 'Applications', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
      // Microsoft Edge (备选，很多时候能兼容)
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      // Chrome Canary
      '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
      // Chrome Beta
      '/Applications/Google Chrome Beta.app/Contents/MacOS/Google Chrome Beta',
      // Chrome Dev
      '/Applications/Google Chrome Dev.app/Contents/MacOS/Google Chrome Dev'
    ];

    for (const chromePath of possiblePaths) {
      if (validateChrome(chromePath)) {
        return chromePath;
      }
    }

    // ========== 方法4: 扫描常见安装目录 ==========
    const searchDirs = [
      '/Applications',
      path.join(process.env.HOME || '', 'Applications'),
      '/opt/homebrew-cask/Caskroom',
      '/usr/local/Caskroom'
    ];

    for (const dir of searchDirs) {
      try {
        if (!fs.existsSync(dir)) continue;

        const items = fs.readdirSync(dir);
        for (const item of items) {
          if (item.toLowerCase().includes('chrome') && item.endsWith('.app')) {
            const chromePath = path.join(dir, item, 'Contents', 'MacOS', 'Google Chrome');
            if (validateChrome(chromePath)) {
              return chromePath;
            }

            // 尝试其他可能的可执行文件名
            const altPath = path.join(dir, item, 'Contents', 'MacOS', item.replace('.app', ''));
            if (validateChrome(altPath)) {
              return altPath;
            }
          }
        }
      } catch (e) {
        // 继续下一个目录
      }
    }

    this.log(' 未找到 Chrome，将使用系统默认路径');
    return null;
  }

  /**
   * 选择一个保证 ASCII 安全的用户数据根目录
   * 用于规避 Windows 中文用户名导致 chrome-launcher 在含中文路径下 spawn 失败的问题
   * 优先级：%PROGRAMDATA% → 系统盘根目录 → os.tmpdir()（兜底）
   */
  _pickAsciiSafeUserDataRoot() {
    const fs = require('fs');
    const isNonAscii = (s) => /[^\x00-\x7F]/.test(s || '');
    const folderName = 'xinghuowindsurf-chrome';

    const candidates = [];
    // 候选 1: %PROGRAMDATA%（一般是 C:\ProgramData，纯英文）
    if (process.env.PROGRAMDATA) {
      candidates.push(path.join(process.env.PROGRAMDATA, folderName));
    }
    // 候选 2: 系统盘根目录（一般是 C:\，纯英文，但可能权限受限）
    if (process.env.SystemDrive) {
      candidates.push(path.join(process.env.SystemDrive + path.sep, folderName));
    }
    // 候选 3: 系统临时目录（用户名是中文时会含中文）
    candidates.push(path.join(os.tmpdir(), folderName));

    // 优先选第一个不含非 ASCII 字符且可写入的目录
    for (const candidate of candidates) {
      if (isNonAscii(candidate)) continue;
      try {
        if (!fs.existsSync(candidate)) {
          fs.mkdirSync(candidate, { recursive: true });
        }
        const testFile = path.join(candidate, `.write_test_${Date.now()}`);
        fs.writeFileSync(testFile, '');
        fs.unlinkSync(testFile);
        return candidate;
      } catch (_) {
        // 不可访问，尝试下一个
      }
    }

    // 兜底：使用 os.tmpdir()（即使含中文，至少不会因为路径不存在而失败）
    const fallback = path.join(os.tmpdir(), folderName);
    try {
      if (!fs.existsSync(fallback)) {
        fs.mkdirSync(fallback, { recursive: true });
      }
    } catch (_) { }
    return fallback;
  }

  /**
   * 注册单个账号
   */
  async registerAccount(logCallback) {
    this.logCallback = logCallback;
    let browser, page;
    let userDataDir = null; // 每次调用独立的用户数据目录
    let tempEmailService = null; // 服务器邮箱服务实例（傻瓜式注册使用）
    let currentTempEmailId = null; // 服务器邮箱ID

    try {
      // 检查取消标志
      if (this.isCancelled) {
        throw new Error('注册已取消');
      }

      this.log('开始连接浏览器...');

      // 检测操作系统
      const platform = os.platform();
      const isWindows = platform === 'win32';
      const isMac = platform === 'darwin';

      if (!isWindows && !isMac) {
        throw new Error('不支持的操作系统，仅支持 Windows 和 Mac 系统');
      }

      // 检测 Chrome 浏览器路径
      this.log(`检测到 ${isWindows ? 'Windows' : 'macOS'} 系统，正在查找 Chrome 浏览器...`);
      const chromePath = this.detectChromePath();

      // 为每个任务创建独立的用户数据目录（解决多并发冲突问题）
      // 优先选择保证英文的根目录，避免 Windows 中文用户名导致 spawn UNKNOWN
      const userDataRoot = this._pickAsciiSafeUserDataRoot();
      const uniqueId = `${Date.now()}_${this.instanceId}_${Math.random().toString(36).slice(2, 8)}`;
      userDataDir = path.join(userDataRoot, `instance_${uniqueId}`);
      // 必须提前创建 userDataDir，否则 chrome-launcher 在 prepare 阶段
      // 直接 fs.openSync(`${userDataDir}/chrome-out.log`, 'a') 会因父目录不存在而抛 ENOENT
      const fs_pre = require('fs');
      let userDataDirCreated = false;
      try {
        fs_pre.mkdirSync(userDataDir, { recursive: true });
        userDataDirCreated = fs_pre.existsSync(userDataDir);
      } catch (mkdirErr) {
        this.log(`⚠️ 创建用户数据目录失败: ${mkdirErr.message}`);
      }
      // 如果主目录创建失败，fallback 到其他候选目录
      if (!userDataDirCreated) {
        this.log('正在尝试备用目录...');
        const fallbackCandidates = [
          path.join(os.tmpdir(), 'xinghuowindsurf-chrome', `instance_${uniqueId}`),
          path.join(process.env.SystemDrive || 'C:', 'xinghuowindsurf-chrome', `instance_${uniqueId}`)
        ];
        for (const fallbackDir of fallbackCandidates) {
          try {
            fs_pre.mkdirSync(fallbackDir, { recursive: true });
            if (fs_pre.existsSync(fallbackDir)) {
              userDataDir = fallbackDir;
              userDataDirCreated = true;
              this.log(`已切换到备用目录: ${userDataDir}`);
              break;
            }
          } catch (_) { /* 继续尝试下一个 */ }
        }
        if (!userDataDirCreated) {
          this.log('');
          this.log('❌ 无法创建浏览器临时数据目录');
          this.log('   所有候选目录均不可写，Chrome 将无法启动。');
          this.log('');
          this.log('✅ 解决方法：');
          this.log('  1. 以「管理员身份」运行本软件（右键 → 以管理员身份运行）');
          this.log('  2. 检查磁盘是否有足够可用空间');
          this.log('  3. 关闭杀毒软件后重试（某些杀毒软件会拦截目录创建）');
          throw new Error('无法创建浏览器临时数据目录，请以管理员身份运行本软件');
        }
      }
      this.log(`使用独立用户数据目录: ${userDataDir}`);
      if (/[^\x00-\x7F]/.test(userDataDir)) {
        this.log('⚠️ 警告: 用户数据目录路径包含非 ASCII 字符（如中文）');
        this.log('⚠️ 这极有可能导致 Chrome 启动失败（spawn UNKNOWN）');
        this.log('⚠️ 建议: 把 Windows 用户名改为纯英文，或使用纯英文用户名的新账户');
      }

      // 配置浏览器连接参数
      // 傻瓜式模式：不使用 headless，而是把窗口移到屏幕外，避免 Cloudflare 验证失败
      // 用户看不到浏览器窗口，但不影响 Cloudflare 验证通过
      const windowOffscreenArgs = this.foolishMode ? [
        '--window-position=-32000,-32000', // 窗口位置移到屏幕外
        '--window-size=800,600' // 较小窗口
      ] : [];

      // 注意: puppeteer-real-browser.connect 只识别 args/headless/turnstile/customConfig/proxy/connectOption/plugins/ignoreAllFlags
      // chrome-launcher 接受的字段名是 chromePath（不是 executablePath），且 userDataDir 也必须放在 customConfig 下才会真正生效
      // 之前传的 fingerprint/tf/timeout/顶层 userDataDir/顶层 executablePath 都会被静默丢弃
      const connectOptions = {
        headless: false, // 必须为 false，headless 模式无法通过 Cloudflare 验证
        turnstile: true,
        args: [
          '--disable-blink-features=AutomationControlled',
          '--disable-features=IsolateOrigins,site-per-process',
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-gpu', // Windows 上禁用 GPU 加速
          '--disable-software-rasterizer',
          '--disable-extensions',
          '--disable-background-networking',
          '--disable-sync',
          '--metrics-recording-only',
          '--disable-default-apps',
          '--mute-audio',
          '--no-first-run',
          '--disable-backgrounding-occluded-windows',
          '--disable-renderer-backgrounding',
          '--disable-background-timer-throttling',
          '--disable-ipc-flooding-protection',
          '--password-store=basic',
          '--use-mock-keychain',
          '--no-default-browser-check',
          '--no-pings',
          '--disable-breakpad',
          '--disable-component-update',
          '--disable-domain-reliability',
          '--disable-print-preview',
          ...windowOffscreenArgs // 傻瓜模式添加窗口隐藏参数
        ],
        customConfig: {
          userDataDir: userDataDir // 必须放在 customConfig 下才会真正传给 chrome-launcher
        }
      };

      // 如果找到了 Chrome 路径，使用指定路径（chrome-launcher 接受的字段名是 chromePath）
      if (chromePath) {
        connectOptions.customConfig.chromePath = chromePath;
        this.log(`使用检测到的 Chrome 路径: ${chromePath}`);
      } else {
        this.log('未检测到自定义 Chrome 路径，将由 chrome-launcher 自动查找');
      }

      this.log('正在启动 Chrome 浏览器...');
      this.log('提示: 如果长时间无响应，请检查:');
      this.log('  1. Chrome 浏览器是否正常安装');
      this.log('  2. 防火墙/杀毒软件是否拦截');
      this.log('  3. 是否有其他 Chrome 进程占用');

      let response;
      try {
        response = await connect(connectOptions);
      } catch (error) {
        this.log(`浏览器连接失败: ${error.message}`);

        // spawn UNKNOWN：Windows 拒绝启动 Chrome 进程，通常是杀毒软件拦截或路径含中文
        if (error.message.includes('spawn UNKNOWN') || (error.message.includes('spawn') && error.message.includes('UNKNOWN'))) {
          // 自动诊断环境信息
          const userProfile = process.env.USERPROFILE || '(未设置)';
          const tempEnv = process.env.TEMP || process.env.TMP || '(未设置)';
          const profileHasNonAscii = /[^\x00-\x7F]/.test(userProfile);
          const tempHasNonAscii = /[^\x00-\x7F]/.test(tempEnv);
          const userDataHasNonAscii = /[^\x00-\x7F]/.test(userDataDir || '');
          const chromePathHasNonAscii = chromePath ? /[^\x00-\x7F]/.test(chromePath) : false;
          const anyNonAscii = profileHasNonAscii || tempHasNonAscii || userDataHasNonAscii || chromePathHasNonAscii;

          this.log('');
          this.log('⚠️ Chrome 启动失败：spawn UNKNOWN');
          this.log('   含义：Windows 系统拒绝启动 Chrome 进程，但拒绝原因未知。');
          this.log('');
          this.log('━━━━━━━━━━ 环境诊断 ━━━━━━━━━━');
          this.log(`  Windows 用户目录: ${userProfile}${profileHasNonAscii ? '   ← 含中文/非 ASCII 字符' : ''}`);
          this.log(`  系统临时目录:     ${tempEnv}${tempHasNonAscii ? '   ← 含中文/非 ASCII 字符' : ''}`);
          this.log(`  Chrome 路径:      ${chromePath || '(未指定，由 chrome-launcher 自动查找)'}${chromePathHasNonAscii ? '   ← 含中文/非 ASCII 字符' : ''}`);
          this.log(`  用户数据目录:     ${userDataDir || '(未指定)'}${userDataHasNonAscii ? '   ← 含中文/非 ASCII 字符' : ''}`);
          this.log('');
          this.log('━━━━━━━━━━ 最可能的原因（按概率排序）━━━━━━━━━━');
          this.log('');
          this.log('🔴 【原因 1，最常见】杀毒软件实时拦截 Chrome 启动');
          this.log('   说明：360、火绒、腾讯电脑管家、Windows Defender 等会拦截通过命令行参数');
          this.log('         (--remote-debugging-port) 启动的 Chrome，因为这是自动化工具的特征。');
          this.log('   ✅ 解决方法（任选其一）：');
          this.log('     ① 临时关闭杀毒软件后重新点「傻瓜式注册」测试（最快验证）：');
          this.log('        - Windows Defender: Windows 安全中心 → 病毒和威胁防护 → 管理设置 → 关闭实时保护');
          this.log('        - 360 / 火绒 / 腾讯管家：在主界面找到「实时防护」开关，临时关闭');
          this.log('     ② 把本软件加入杀毒软件白名单（推荐，长期有效）：');
          this.log('        - 在杀毒软件的「白名单」/「信任区」/「排除项」/「例外」设置中');
          this.log('        - 添加：本软件的安装目录 + Chrome 安装目录');
          this.log('     ③ 不会操作可以直接问 AI（豆包 / DeepSeek / Kimi / ChatGPT）：');
          this.log('        例如：「Windows Defender 怎么把某个软件加白名单？」');
          this.log('              「360 安全卫士怎么把软件加入信任区？」');
          this.log('');
          if (anyNonAscii) {
            this.log('🔴 【原因 2，已检测到！】Windows 用户名 / 路径包含中文');
            this.log('   说明：你的 Windows 用户名或临时路径包含中文（已在上面的环境诊断中标出）。');
            this.log('         Chrome 在解析含中文的命令行参数时会失败，被 Windows 直接拒绝启动。');
            this.log('   ✅ 解决方法（任选其一）：');
            this.log('     ① 推荐：在 Windows 创建一个纯英文用户名的新账户，把软件移到新账户下使用');
            this.log('        操作：设置 → 账户 → 家庭和其他用户 → 添加其他用户 → 用英文用户名');
            this.log('     ② 备选：本软件已自动尝试把临时目录放到 C:\\ProgramData 下；如果你看到上面的');
            this.log('        「用户数据目录」仍然是中文路径，说明 ProgramData 不可写，请联系作者反馈。');
            this.log('     ③ 不会操作可以问 AI：「Windows 怎么新建一个英文用户名的账户？」');
          } else {
            this.log('🟢 【原因 2】Windows 用户名 / 路径包含中文');
            this.log('   你的环境检测正常（路径都是纯英文），可以排除这个原因。');
          }
          this.log('');
          this.log('🟡 【原因 3】Chrome 浏览器损坏 / 版本过旧 / 安装不完整');
          this.log('   ✅ 解决方法：去 Chrome 官网 https://www.google.cn/chrome/ 重新下载安装最新版本');
          this.log('');
          this.log('🟡 【原因 4】Chrome 进程残留 / Profile 锁定');
          this.log('   ✅ 解决方法：');
          this.log('     ① 任务管理器（Ctrl+Shift+Esc）→ 找到所有 chrome.exe 进程，全部结束');
          this.log('     ② 重启电脑后再试');
          this.log('');
          this.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
          this.log('💡 推荐操作顺序：');
          this.log('   ① 先临时关闭杀毒软件再点一次「傻瓜式注册」（90% 都是这个问题）');
          this.log('   ② 还失败 → 任务管理器结束所有 chrome.exe 后重试');
          this.log('   ③ 还失败 → 把上面整段「环境诊断」截图反馈给作者，或粘贴给 AI 帮忙分析');
          this.log('');
          this.log('🤖 实在不会就把上面的日志全部复制给 AI（豆包/DeepSeek/Kimi/ChatGPT），让 AI 分步教你');
        } else if (error.message.includes('ECONNREFUSED')) {
          this.log('提示: Chrome 进程启动失败，可能原因:');
          this.log('  1. 端口被占用，请关闭其他 Chrome 实例');
          this.log('  2. Windows 防火墙拦截，请添加程序到白名单');
          this.log('  3. 杀毒软件拦截，请暂时关闭或添加信任');
          this.log('  4. Chrome 版本过旧，请更新到最新版本');
        } else if (error.message.includes('ENOENT')) {
          // 区分是 chrome-out.log / 用户数据目录的 ENOENT，还是 Chrome 路径的 ENOENT
          const isUserDataDirIssue = error.message.includes('chrome-out.log') || error.message.includes('chrome-err.log') || (userDataDir && error.message.includes(userDataDir));
          if (isUserDataDirIssue) {
            this.log('');
            this.log('❌ Chrome 启动失败：浏览器临时数据目录无法访问');
            this.log(`   目录路径: ${userDataDir}`);
            this.log(`   错误详情: ${error.message}`);
            this.log('');
            this.log('📋 原因分析：');
            this.log('   Chrome 启动时需要在临时目录下创建日志文件（chrome-out.log），');
            this.log('   但该目录不存在或当前用户没有写入权限。');
            this.log('');
            this.log('✅ 解决方法（任选其一）：');
            this.log('  1. 以「管理员身份」运行本软件（右键 → 以管理员身份运行）');
            this.log('  2. 临时关闭杀毒软件后重试（某些杀毒软件会拦截文件创建操作）');
            this.log('  3. 确保 C 盘有足够的可用空间（至少 500MB）');
            this.log('  4. 手动创建该目录后重试');
          } else {
            this.log('');
            this.log('⚠️ 未找到 Chrome 可执行文件');
            this.log(`   尝试的路径: ${chromePath || '(由 chrome-launcher 自动查找)'}`);
            this.log('💡 请确保已安装 Chrome 浏览器，或在主界面点击「账号管理」→ 右键菜单 →「浏览器路径」手动配置');
          }
        }
        throw error;
      }

      this.log('Chrome 浏览器连接成功');

      browser = response.browser;
      page = response.page;

      if (!browser || !page) {
        throw new Error('浏览器或页面对象未创建');
      }

      this.log('浏览器已启动');

      // 检查取消标志
      if (this.isCancelled) {
        throw new Error('注册已取消');
      }

      // ========== 傻瓜式模式：使用服务器邮箱服务（后台新标签页获取）==========
      let email;
      if (this.foolishMode) {
        // 使用 Puppeteer 新标签页获取服务器邮箱，在后台获取后立即切回主页面
        const TempEmailServicePuppeteer = require('./tempEmailServicePuppeteer');
        tempEmailService = new TempEmailServicePuppeteer(page, (msg) => this.log(msg));
        try {
          const tempEmailResult = await tempEmailService.getNewEmail();
          email = tempEmailResult.email;
          currentTempEmailId = tempEmailResult.emailId;
          this.log(`服务器邮箱: ${email}`);
        } catch (tempError) {
          try { await tempEmailService.close(); } catch (e) { }
          throw new Error(`获取服务器邮箱失败: ${tempError.message}`);
        }
      } else {
        // 普通模式：生成域名邮箱
        email = await this.generateTempEmail();
      }

      // 根据配置选择密码生成方式
      const passwordMode = this.config.passwordMode || 'random'; // 默认生成高强度随机密码
      let password;

      if (passwordMode === 'random') {
        // 使用随机密码
        password = this.generateRandomPassword();
        this.log(`密码模式: 随机密码`);
      } else {
        // 使用邮箱作为密码（默认）
        password = email;
        this.log(`密码模式: 邮箱作为密码`);
      }

      const { firstName, lastName } = this.generateRandomName();

      this.log(`邮箱: ${email}`);
      this.log(`密码: ${password}`);
      this.log(`姓名: ${firstName} ${lastName}`);

      // 访问注册页面（带重试机制）
      this.log('正在访问注册页面...');
      let navigationSuccess = false;
      let retryCount = 0;
      const maxRetries = 3;

      while (!navigationSuccess && retryCount < maxRetries) {
        try {
          retryCount++;
          this.log(`尝试访问注册页面 (${retryCount}/${maxRetries})`);

          // 生成带鉴权的注册URL
          const registrationUrl = this.generateRegistrationUrl();

          await page.goto(registrationUrl, {
            waitUntil: 'domcontentloaded', // 改为更宽松的等待条件
            timeout: 120000 // 增加到120秒
          });

          // 等待页面基本元素加载
          await page.waitForSelector('body', { timeout: 120000 });
          navigationSuccess = true;
          this.log('注册页面访问成功');

        } catch (error) {
          this.log(`第${retryCount}次访问失败: ${error.message}`);

          if (retryCount < maxRetries) {
            this.log(`等待5秒后重试...`);
            await this.sleep(5000);
          } else {
            throw new Error(`导航失败，已重试${maxRetries}次: ${error.message}`);
          }
        }
      }

      await this.sleep(1000);

      // 检查取消标志
      if (this.isCancelled) {
        throw new Error('注册已取消');
      }

      // ========== 第一步: 填写邮箱 ==========
      this.log('步骤1: 填写邮箱');

      await page.waitForSelector('input', { timeout: 60000 });
      await this.sleep(1500);

      this.log('开始填写邮箱...');
      const allInputs = await page.$$('input');
      this.log(`找到 ${allInputs.length} 个输入框`);

      let emailFilled = false;
      for (let i = 0; i < allInputs.length; i++) {
        const input = allInputs[i];
        try {
          const type = await page.evaluate(el => el.type, input);
          const name = await page.evaluate(el => el.name, input);
          const placeholder = await page.evaluate(el => el.placeholder || '', input);
          const id = await page.evaluate(el => el.id || '', input);
          if (!emailFilled && (type === 'email' || name === 'email' || placeholder.toLowerCase().includes('email') || id.toLowerCase().includes('email') || allInputs.length === 1)) {
            await this.sleep(200);
            await input.click({ clickCount: 3 });
            await this.sleep(100);
            await input.type(email, { delay: 50 });
            await this.sleep(100);
            this.log(`已填写邮箱: ${email}`);
            emailFilled = true;
            break;
          }
        } catch (err) {
          this.log(`填写输入框 ${i + 1} 时出错: ${err.message}`);
        }
      }

      if (!emailFilled) throw new Error('未能填写邮箱字段，请检查页面结构');

      // 点击 Sign up 按钮
      this.log('查找并点击 Sign up 按钮...');
      const clicked1 = await this.clickButton(page, ['Sign up', 'Continue', '注册', '继续'], 3);
      if (!clicked1) {
        const submitBtn = await page.$('button[type="submit"]');
        if (submitBtn) {
          await submitBtn.click();
          this.log('兜底: Puppeteer 原生点击 submit 按钮');
        } else {
          throw new Error('未找到 Sign up / Continue 按钮');
        }
      }

      await this.sleep(2000);
      if (this.isCancelled) throw new Error('注册已取消');

      // ========== 第二步: 等待验证码页面 ==========
      this.log('步骤2: 等待 Cloudflare 验证及跳转至验证码页面...');
      this.log('提示: 如果出现人机验证，请在浏览器中完成验证');

      let step2Attempts = 0;
      const maxStep2Attempts = 60;
      while (step2Attempts < maxStep2Attempts) {
        step2Attempts++;
        const currentUrl = page.url();
        const pageState = await page.evaluate(() => {
          const allInp = document.querySelectorAll('input:not([type="email"]):not([type="hidden"]):not([type="password"]):not([type="checkbox"]):not([type="radio"]):not([type="submit"])');
          const codeInp = Array.from(allInp);
          const emailInp = document.querySelector('input[type="email"]');
          const hasEmail = emailInp !== null && emailInp.offsetWidth > 0;
          const bodyText = document.body ? document.body.innerText.toLowerCase() : '';
          const hasVerifyText = bodyText.includes('verification') || bodyText.includes('verify') || bodyText.includes('验证码');
          const errorEl = document.querySelector('.error, .alert-error, [class*="error"], [role="alert"]');
          const errorText = errorEl ? errorEl.textContent.trim() : '';
          return { hasCodeInput: codeInp.length > 0 || (hasVerifyText && !hasEmail), codeInputCount: codeInp.length, hasEmail, errorText };
        });

        if (pageState.hasCodeInput) {
          this.log(`检测到验证码输入框 (${pageState.codeInputCount} 个)，页面已就绪`);
          break;
        }
        if (pageState.errorText && pageState.errorText.length > 0) {
          throw new Error(`注册页面报错: ${pageState.errorText}`);
        }
        if (pageState.hasEmail && step2Attempts > 5 && step2Attempts % 10 === 0) {
          this.log('⚠️ 页面仍停留在邮箱页面，重新点击 Sign up...');
          await this.clickButton(page, ['Sign up', 'Continue'], 1);
        }
        if (step2Attempts % 5 === 0) {
          this.log(`等待页面跳转... (${step2Attempts}/${maxStep2Attempts}) URL: ${currentUrl.substring(0, 80)}`);
        }
        await this.sleep(2000);
      }
      if (step2Attempts >= maxStep2Attempts) {
        throw new Error(`等待验证码页面超时 (当前URL: ${page.url()})`);
      }
      if (this.isCancelled) throw new Error('注册已取消');

      // ========== 第三步: 获取并填写验证码 ==========
      this.log('步骤3: 等待邮箱验证码...');
      this.log('正在接收验证码...');
      let verificationCode;
      if (this.foolishMode) {
        if (tempEmailService && currentTempEmailId) {
          verificationCode = await tempEmailService.waitForVerificationCode(currentTempEmailId, 180000, 3000);
        } else {
          throw new Error('傻瓜模式初始化失败：未找到有效的服务器邮箱服务');
        }
      } else {
        verificationCode = await this.getVerificationCode(email);
      }
      this.log(`验证码: ${verificationCode}`);
      this.log(`获取到验证码: ${verificationCode}`);

      let codeInputs = await page.$$('input:not([type="email"]):not([type="hidden"]):not([type="password"]):not([type="checkbox"]):not([type="radio"]):not([type="submit"])');
      this.log(`找到 ${codeInputs.length} 个验证码输入框`);

      if (codeInputs.length === 6) {
        this.log('检测到6个独立验证码输入框，逐个填写...');
        for (let i = 0; i < 6; i++) {
          await this.sleep(100);
          await codeInputs[i].click();
          await this.sleep(80);
          await codeInputs[i].type(verificationCode[i], { delay: 80 });
        }
      } else if (codeInputs.length > 0) {
        this.log('检测到单个验证码输入框，一次性填写...');
        await this.sleep(300);
        await codeInputs[0].click();
        await this.sleep(150);
        await codeInputs[0].type(verificationCode, { delay: 80 });
        const inputValue = await page.evaluate(el => el.value, codeInputs[0]);
        this.log(`验证码输入验证: ${inputValue === verificationCode ? '成功' : '失败'} (输入值: ${inputValue})`);
      } else {
        throw new Error('无法找到验证码输入框');
      }

      await this.sleep(1000);

      // 点击 Create account / Continue
      this.log('查找并点击Create account按钮...');
      const createClicked = await this.clickButton(page, ['Create account', 'Continue', '注册', '提交'], 2);
      if (!createClicked) {
        this.log('未找到Create account按钮，尝试 Enter 提交...');
        await page.keyboard.press('Enter');
      }

      // Devin 新版不要求密码
      password = '[无密码_仅Token]';
      this.log('⚠️ Devin已更新界面：无需密码即可注册。自动将密码置为 [无密码_仅Token]');

      // ========== 检查注册是否成功 ==========
      // 等待页面响应，使用更精确的成功判断逻辑
      let currentUrl = '';
      let isSuccess = false;
      let failureReason = '';

      try {
        await this.sleep(4000);
        this.log('检查注册状态...');
        await this.sleep(2000);
        currentUrl = page.url();
        this.log(`当前URL: ${currentUrl}`);

        // 【优化】更精确的成功/失败判断逻辑
        const urlLower = currentUrl.toLowerCase();

        // 成功的URL关键词
        const successIndicators = [
          '/dashboard',
          '/home',
          '/welcome',
          '/account',
          '/pricing',
          '/download',
          '/install',
          '/editor',
          '/workspace'
        ];

        // 失败/仍在流程中的URL关键词
        const failureIndicators = [
          '/register',
          '/signup',
          '/login',
          '/verify',
          '/verification',
          '/confirm'
        ];

        // 检查是否匹配成功URL
        const matchedSuccess = successIndicators.some(indicator => urlLower.includes(indicator));

        // 检查是否匹配失败URL
        const matchedFailure = failureIndicators.some(indicator => urlLower.includes(indicator));

        // 额外检查页面内容来确认成功/失败
        const pageContent = await page.evaluate(() => {
          const bodyText = document.body.innerText.toLowerCase();

          // 成功提示文本
          const successTexts = [
            'welcome',
            'successfully',
            'account created',
            'registration complete',
            'get started',
            'download',
            'install windsurf'
          ];

          // 失败/错误提示文本
          const failureTexts = [
            'error',
            'failed',
            'invalid',
            'already exists',
            'already registered',
            'try again',
            'verification code',
            'enter the code'
          ];

          const hasSuccessText = successTexts.some(t => bodyText.includes(t));
          const hasFailureText = failureTexts.some(t => bodyText.includes(t));

          // 检查是否还有验证码输入框（说明还在验证码页面）
          const codeInputs = document.querySelectorAll('input[type="text"], input[name="code"]');
          const hasCodeInput = codeInputs.length > 0;

          return {
            hasSuccessText,
            hasFailureText,
            hasCodeInput,
            titleText: document.title
          };
        });

        // 综合判断
        if (matchedSuccess && !matchedFailure) {
          // URL 明确指向成功页面
          isSuccess = true;
          this.log('✅ URL 显示已跳转到成功页面');
        } else if (pageContent.hasSuccessText && !pageContent.hasCodeInput) {
          // 页面包含成功提示且不在验证码页面
          isSuccess = true;
          this.log('✅ 页面内容包含成功提示');
        } else if (matchedFailure || pageContent.hasCodeInput) {
          // 仍在注册/验证流程中
          isSuccess = false;
          failureReason = pageContent.hasCodeInput ? '仍在验证码页面' : '仍在注册流程中';
          this.log(`❌ ${failureReason}`);
        } else if (!matchedFailure && !pageContent.hasFailureText) {
          // 既不匹配失败也没有错误提示，谨慎判断为成功
          isSuccess = true;
          this.log('✅ 页面无明显失败迹象，判断为成功');
        } else {
          // 有错误提示
          isSuccess = false;
          failureReason = '页面包含错误提示';
          this.log(`❌ ${failureReason}`);
        }

      } catch (navError) {
        // 页面导航可能导致的异常，通常意味着注册成功页面跳转了
        this.log(`页面检查异常（可能已成功跳转）: ${navError.message}`);
        // 尝试重新获取页面URL
        try {
          const pages = await browser.pages();
          if (pages.length > 0) {
            currentUrl = pages[0].url();
            this.log(`重新获取URL: ${currentUrl}`);
            // 简化判断：不在登录/注册页面就算成功
            isSuccess = !currentUrl.includes('/login') && !currentUrl.includes('/signup') && !currentUrl.includes('/register');
          } else {
            // 没有页面了，假设成功
            this.log('浏览器页面已关闭，假设注册成功');
            isSuccess = true;
          }
        } catch (e) {
          // 浏览器可能已关闭，假设成功
          this.log('无法获取页面状态，假设注册成功');
          isSuccess = true;
        }
      }

      if (isSuccess) {
        console.log('注册成功!');
        this.log('注册成功!');

        // ========== 注册后处理：提取 Token ==========
        let verifiedPassword = password;
        let verifiedTokens = {};

        if (password === '[无密码_仅Token]') {
          // Devin 新版无密码，跳过密码验证，直接从浏览器提取 Session Token
          this.log('正在从浏览器提取账号认证 Token...');
          try {
            const pages = await browser.pages();
            const activePage = pages.length > 0 ? pages[pages.length - 1] : null;
            if (activePage) {
              const tokenData = await activePage.evaluate(() => {
                const cookies = document.cookie;
                const sessionMatch = cookies.match(/session[_-]?token=([^;]+)/i) || cookies.match(/auth[_-]?token=([^;]+)/i);
                let lsToken = null;
                try {
                  for (let i = 0; i < localStorage.length; i++) {
                    const key = localStorage.key(i);
                    if (key && (key.toLowerCase().includes('token') || key.toLowerCase().includes('session') || key.toLowerCase().includes('auth'))) {
                      const val = localStorage.getItem(key);
                      if (val && val.length > 20) { lsToken = { key, value: val }; break; }
                    }
                  }
                } catch (e) {}
                return { cookieToken: sessionMatch ? sessionMatch[1] : null, lsToken };
              });
              if (tokenData.cookieToken) {
                this.log('✅ 成功从浏览器 Cookie 提取到 Session Token');
                verifiedTokens = { idToken: tokenData.cookieToken, authMethod: 'devin-auth' };
              } else if (tokenData.lsToken) {
                this.log(`✅ 成功从 localStorage 提取到 Token (key: ${tokenData.lsToken.key})`);
                verifiedTokens = { idToken: tokenData.lsToken.value, authMethod: 'devin-auth' };
              } else {
                this.log('⚠️ 未能从浏览器提取 Token，但注册已成功');
              }
            }
          } catch (tokenError) {
            this.log(`⚠️ 提取 Token 时出错: ${tokenError.message}，但注册已成功`);
          }
        } else {
          // 有密码的模式，尝试密码验证
          this.log('正在验证账号密码是否有效...');
          try {
            const AccountLogin = require('../js/accountLogin');
            const loginVerifier = new AccountLogin();
            const loginResult = await loginVerifier.loginWithEmailPassword(email, password);
            if (loginResult && loginResult.idToken) {
              this.log('✅ 密码验证通过');
              verifiedTokens = { idToken: loginResult.idToken, refreshToken: loginResult.refreshToken, authMethod: loginResult.authMethod || 'firebase' };
            }
          } catch (verifyError) {
            this.log(`⚠️ 密码验证失败: ${verifyError.message}`);
            verifiedPassword = null;
          }
        }

        // 保存账号到本地
        const account = {
          email,
          password: verifiedPassword || password,
          firstName,
          lastName,
          name: `${firstName} ${lastName}`,
          ...verifiedTokens,
          // 如果密码验证失败，标记状态
          ...(verifiedPassword === null ? { passwordVerified: false, note: '密码可能不正确，注册时特殊字符输入异常' } : { passwordVerified: true })
        };

        // 使用回调函数保存账号，自动使用文件锁
        let saveSuccess = false;
        let saveError = null;

        try {
          if (this.saveAccountCallback) {
            const addResult = await this.saveAccountCallback(account);
            if (addResult.success) {
              console.log('账号已保存到本地');
              this.log('账号已保存到本地');
              saveSuccess = true;
            } else {
              console.warn('保存账号失败:', addResult.error);
              this.log(`保存账号失败: ${addResult.error}`);
              saveError = addResult.error;
            }
          } else {
            console.warn('未提供保存账号回调函数');
            this.log('未提供保存账号回调函数');
            saveError = '未提供保存账号回调函数';
          }
        } catch (error) {
          console.error('保存账号异常:', error);
          this.log(`保存账号异常: ${error.message}`);
          saveError = error.message;
        }

        // 如果保存失败，返回失败状态
        if (!saveSuccess) {
          return {
            success: false,
            error: `注册成功但保存失败: ${saveError}`,
            email,
            password,
            partialSuccess: true  // 标记为部分成功（注册成功但保存失败）
          };
        }

        return {
          success: true,
          email,
          password: verifiedPassword || password,
          firstName,
          lastName,
          name: account.name,
          passwordVerified: verifiedPassword !== null
        };
      } else {
        throw new Error('注册失败，请检查页面');
      }

    } catch (error) {
      console.error('注册过程出错:', error);
      console.error('错误堆栈:', error.stack);
      this.log(`❌ 注册过程出错: ${error.message}`);

      // 如果是取消操作，返回特殊标记
      if (error.message === '注册已取消' || this.isCancelled) {
        return {
          success: false,
          cancelled: true,
          error: '注册已取消'
        };
      }

      // 【增强】根据错误类型提供详细的解决方案
      const errorMsg = error.message || '';
      let errorType = 'unknown';
      let solutions = [];
      let feedbackHint = '';

      // 分类错误并提供解决方案
      if (errorMsg.includes('Cloudflare') || errorMsg.includes('Continue按钮')) {
        errorType = 'cloudflare';
        solutions = [
          '1. 更换代理/VPN到其他地区',
          '2. 更换 IP 地址',
          '3. 等待几分钟后重试',
          '4. 尝试手动在浏览器中完成验证'
        ];
      } else if (errorMsg.includes('浏览器') || errorMsg.includes('Chrome') || errorMsg.includes('connect')) {
        errorType = 'browser';
        solutions = [
          '1. 确保 Chrome 浏览器已正确安装',
          '2. 关闭其他正在运行的 Chrome 窗口',
          '3. 在「账号管理」中手动配置 Chrome 路径',
          '4. 暂时关闭杀毒软件或防火墙'
        ];
      } else if (errorMsg.includes('邮箱') || errorMsg.includes('验证码') || errorMsg.includes('code')) {
        errorType = 'email';
        solutions = [
          '1. 检查网络连接是否正常',
          '2. 临时邮箱服务可能暂时不可用，稍后重试',
          '3. 尝试切换不同的邮箱服务'
        ];
      } else if (errorMsg.includes('timeout') || errorMsg.includes('超时')) {
        errorType = 'timeout';
        solutions = [
          '1. 检查网络连接速度',
          '2. 尝试使用更稳定的代理/VPN',
          '3. 减少同时注册的账号数量'
        ];
      } else if (errorMsg.includes('Protocol error') || errorMsg.includes('Target closed')) {
        errorType = 'browser_crash';
        solutions = [
          '1. 浏览器可能被意外关闭，请勿手动关闭浏览器窗口',
          '2. 检查系统资源是否充足（内存、CPU）',
          '3. 尝试减少同时注册的账号数量'
        ];
      } else if (errorMsg.includes('密码') || errorMsg.includes('password')) {
        errorType = 'password';
        solutions = [
          '1. 密码格式可能不符合要求',
          '2. 尝试使用「随机密码」模式',
          '3. 检查页面是否正常加载'
        ];
      } else {
        errorType = 'unknown';
        solutions = [
          '1. 检查网络连接',
          '2. 稍后重试',
          '3. 如问题持续，请反馈问题'
        ];
      }

      // 输出详细的错误信息和解决方案
      this.log('');
      this.log('━━━━━━━━━━ 错误诊断 ━━━━━━━━━━');
      this.log(`错误类型: ${errorType}`);
      this.log('可能的解决方案:');
      solutions.forEach(s => this.log(`  ${s}`));
      this.log('');
      this.log('📋 如果问题持续，请进行问题反馈:');
      this.log('  1. 复制上方的日志信息');
      this.log('  2. 描述您的操作系统 (Windows 10/11 或 Mac)');
      this.log('  3. 描述您使用的网络环境 (直连/代理/VPN)');
      this.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
      this.log('');

      return {
        success: false,
        error: error.message || '未知错误',
        errorType: errorType,
        solutions: solutions,
        errorStack: error.stack
      };
    } finally {
      // 关闭浏览器 - 优化的关闭逻辑
      if (browser) {
        try {
          // 检查浏览器是否还在运行
          const isConnected = browser.isConnected();
          if (isConnected) {
            // 给用户一些时间查看最终状态（仅在非取消情况下）
            if (!this.isCancelled) {
              this.log('注册流程完成，1秒后关闭浏览器...');
              await this.sleep(1000);
            }

            await browser.close();
            console.log('浏览器已关闭');
            this.log('浏览器已关闭');
          } else {
            console.log('浏览器已被外部关闭');
            this.log('浏览器已被外部关闭');
          }
        } catch (e) {
          console.error('关闭浏览器失败:', e.message);
          this.log(`关闭浏览器时出错: ${e.message}`);
        }

        // 清理临时用户数据目录
        if (userDataDir) {
          try {
            const fs = require('fs');
            if (fs.existsSync(userDataDir)) {
              fs.rmSync(userDataDir, { recursive: true, force: true });
              console.log('临时目录已清理:', userDataDir);
            }
          } catch (cleanupError) {
            console.warn('清理临时目录失败:', cleanupError.message);
          }
        }
      }

      // 关闭傻瓜式注册的服务器邮箱服务
      if (tempEmailService) {
        try {
          await tempEmailService.close();

        } catch (e) {
          console.warn('关闭服务器邮箱服务失败:', e.message);
        }
      }
    }
  }

  /**
   * 批量注册(控制并发数量)
   * 支持自定义并发数量，支持平台特定优化
   */
  async batchRegister(count, maxConcurrent = 4, progressCallback, logCallback) {
    // 重置取消标志
    this.isCancelled = false;

    // 尊重用户设置的并发数，不做硬性限制
    const userConcurrent = maxConcurrent || 4;
    const MAX_CONCURRENT = Math.min(userConcurrent, count); // 不超过总数量即可

    // 如果用户设置超过建议值，给出警告
    if (userConcurrent > 3 && logCallback) {
      logCallback(`提示: 并发数 ${userConcurrent} 超过建议值(3)，建议降低以提高成功率`);
    }

    // 平台特定的延迟参数（优化：减少等待时间）
    const platform = os.platform();
    const isWindows = platform === 'win32';
    const windowStartDelay = isWindows ? 3000 : 2000; // 窗口启动间隔：Windows 3秒，macOS 2秒
    const batchInterval = isWindows ? 5000 : 3000; // 批次间隔：Windows 5秒，macOS 3秒

    if (logCallback) {
      logCallback(`开始批量注册 ${count} 个账号`);
      logCallback(`最大并发数: ${MAX_CONCURRENT} 个窗口（已优化）`);
      logCallback(`窗口启动间隔: ${windowStartDelay / 1000} 秒`);
      logCallback(`验证码延迟: 3-6 秒随机`);
      logCallback(`批次间隔: ${batchInterval / 1000} 秒`);
      logCallback(`平台: ${platform === 'win32' ? 'Windows' : platform === 'darwin' ? 'macOS' : 'Linux'}`);
    }

    const results = [];
    let completed = 0;
    let successCount = 0;
    let failedCount = 0;

    // 分批执行，每批最多 MAX_CONCURRENT 个
    for (let i = 0; i < count; i += MAX_CONCURRENT) {
      // 检查取消标志
      if (this.isCancelled) {
        if (logCallback) {
          logCallback('\n批量注册已取消');
        }
        break;
      }
      const batchSize = Math.min(MAX_CONCURRENT, count - i);
      const batchTasks = [];

      if (logCallback) {
        logCallback(`\n========== 第 ${Math.floor(i / MAX_CONCURRENT) + 1} 批次，注册 ${batchSize} 个账号 ==========`);
      }

      // 创建当前批次的任务
      for (let j = 0; j < batchSize; j++) {
        const taskIndex = i + j + 1;

        // 为每个任务创建独立的日志回调
        const taskLogCallback = (log) => {
          if (logCallback) {
            logCallback(`[窗口${taskIndex}] ${log}`);
          }
        };

        // 每个窗口间隔启动，避免验证码混淆（优化后）
        const startDelay = j * windowStartDelay; // 使用平台特定的启动延迟

        const task = (async () => {
          await this.sleep(startDelay);

          // 检查取消标志
          if (this.isCancelled) {
            return {
              success: false,
              cancelled: true,
              error: '注册已取消'
            };
          }

          if (logCallback) {
            logCallback(`\n[窗口${taskIndex}] 开始注册...`);
          }

          // 添加失败重试机制（最多重试1次）
          let result = await this.registerAccount(taskLogCallback);

          if (!result.success && !result.cancelled && !result.partialSuccess) {
            if (logCallback) {
              logCallback(`[窗口${taskIndex}] 首次失败，等待10秒后重试...`);
            }
            await this.sleep(10000);

            if (!this.isCancelled) {
              if (logCallback) {
                logCallback(`[窗口${taskIndex}] 开始重试...`);
              }
              result = await this.registerAccount(taskLogCallback);

              if (result.success) {
                if (logCallback) {
                  logCallback(`[窗口${taskIndex}] 重试成功！`);
                }
              }
            }
          }

          completed++;

          // 更新成功/失败计数
          if (result.success) {
            successCount++;
          } else if (!result.cancelled) {
            failedCount++;
          }

          // 发送实时进度更新
          if (progressCallback) {
            progressCallback({
              current: completed,
              total: count,
              success: successCount,
              failed: failedCount
            });
          }

          if (logCallback) {
            if (result.success) {
              logCallback(`[窗口${taskIndex}] 注册成功! 邮箱: ${result.email}`);
            } else if (result.cancelled) {
              logCallback(`[窗口${taskIndex}] 已取消`);
            } else {
              logCallback(`[窗口${taskIndex}] 注册失败: ${result.error}`);
            }
          }

          return result;
        })();

        batchTasks.push(task);
      }

      // 等待当前批次完成
      const batchResults = await Promise.all(batchTasks);
      results.push(...batchResults);

      // 检查取消标志
      if (this.isCancelled) {
        if (logCallback) {
          logCallback('\n批量注册已取消，停止后续批次');
        }
        break;
      }

      // 如果还有下一批，等待一段时间再开始（优化后）
      if (i + MAX_CONCURRENT < count) {
        if (logCallback) {
          logCallback(`\n等待 ${batchInterval / 1000} 秒后开始下一批次...`);
        }

        // 分段等待，以便快速响应取消操作
        for (let wait = 0; wait < batchInterval; wait += 500) {
          if (this.isCancelled) break;
          await this.sleep(500);
        }
      }
    }

    if (logCallback) {
      const successCount = results.filter(r => r.success).length;
      const cancelledCount = results.filter(r => r.cancelled).length;
      const failedCount = results.filter(r => !r.success && !r.cancelled).length;

      if (this.isCancelled) {
        logCallback(`\n========== 批量注册已取消 ==========`);
      } else {
        logCallback(`\n========== 批量注册完成 ==========`);
      }

      logCallback(`成功: ${successCount} 个`);
      logCallback(`失败: ${failedCount} 个`);
      if (cancelledCount > 0) {
        logCallback(`取消: ${cancelledCount} 个`);
      }
    }

    return results;
  }

  /**
   * 取消批量注册（跨平台支持）
   */
  async cancel(logCallback = null) {
    const BrowserKiller = require('./registrationBotCancel');
    await BrowserKiller.cancelBatchRegistration(this, logCallback);
  }


  /**
   * 点击按钮的辅助方法（优化版 - 解决 Node detached 问题）
   * 核心原理：使用 page.evaluate 在浏览器上下文中直接执行点击
   * 避免 ElementHandle 在 React/Vue 动态 DOM 更新后失效
   * @param {Page} page - Puppeteer页面对象
   * @param {Array} textList - 按钮文本列表
   * @param {Number} retries - 重试次数
   */
  async clickButton(page, textList = ['Continue'], retries = 3) {
    for (let attempt = 0; attempt < retries; attempt++) {
      // 等待页面稳定（增加等待时间，确保 DOM 渲染完成）
      await this.sleep(800);

      const isRetry = attempt > 0;

      try {
        // 【核心方法】使用 page.evaluate 在浏览器上下文中直接查找并点击
        // 这样可以避免 Node detached 问题，因为操作的是当前生效的 DOM 节点
        const clickResult = await page.evaluate((searchTexts, forceClick) => {
          // 辅助函数：检查元素是否可见且可交互
          const checkClickable = (el) => {
            if (!el) return { clickable: false, reason: '元素不存在' };

            // 强制模式下，直接返回可点击（不做任何检查）
            if (forceClick) return { clickable: true };

            const rect = el.getBoundingClientRect();
            const style = window.getComputedStyle(el);

            // 基本尺寸检查（非常宽松）
            if (rect.width <= 0 && rect.height <= 0) return { clickable: false, reason: '尺寸为0' };

            // 只检查最关键的不可见情况
            if (style.display === 'none') return { clickable: false, reason: 'display: none' };
            if (style.visibility === 'hidden') return { clickable: false, reason: 'visibility: hidden' };

            return { clickable: true };
          };

          // 辅助函数：滚动元素到可视区域并尝试点击
          const scrollAndClick = (el, method, needsCheck = true) => {
            if (needsCheck) {
              const status = checkClickable(el);
              if (!status.clickable) return { success: false, reason: status.reason };
            }

            try {
              // 触发辅助事件，确保 UI 框架捕获交互
              el.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
              el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
              el.focus();

              // 滚动到元素可见
              el.scrollIntoView({ behavior: 'instant', block: 'center' });

              // 尝试点击
              el.click();

              return { success: true, method, text: el.textContent?.trim().substring(0, 30) };
            } catch (e) {
              return { success: false, method, error: e.message };
            }
          };

          const matchedButtons = [];

          // 方式1: 优先查找 type="submit" 的按钮（最可靠）
          const submitBtns = document.querySelectorAll('button[type="submit"], input[type="submit"]');
          for (const btn of submitBtns) {
            const result = scrollAndClick(btn, 'submit', !forceClick);
            if (result.success) return result;
            if (btn.textContent?.trim()) matchedButtons.push({ text: btn.textContent.trim(), reason: result.reason });
          }

          // 方式2: 通过按钮文本匹配（扩展选择器）
          const allButtons = document.querySelectorAll('button, input[type="submit"], input[type="button"], [role="button"], [class*="btn"], [class*="button"], [class*="Button"]');
          for (const btn of allButtons) {
            const text = (btn.textContent || btn.value || '').trim();
            for (const searchText of searchTexts) {
              if (text.toLowerCase().includes(searchText.toLowerCase())) {
                const result = scrollAndClick(btn, 'text-match', !forceClick);
                if (result.success) return result;
                matchedButtons.push({ text, reason: result.reason });
              }
            }
          }

          // 方式3: 通过 aria-label / title 匹配
          for (const searchText of searchTexts) {
            const ariaEls = document.querySelectorAll(`[aria-label*="${searchText}" i], [title*="${searchText}" i]`);
            for (const el of ariaEls) {
              const result = scrollAndClick(el, 'aria-match', !forceClick);
              if (result.success) return result;
            }
          }

          // 方式4: 查找任何包含目标文本的可点击元素
          const clickableElements = document.querySelectorAll('a, [onclick], [role="button"], div[class*="btn"], span[class*="btn"]');
          for (const el of clickableElements) {
            const text = (el.textContent || '').trim();
            for (const searchText of searchTexts) {
              if (text.toLowerCase().includes(searchText.toLowerCase())) {
                const result = scrollAndClick(el, 'clickable-element', !forceClick);
                if (result.success) return result;
                matchedButtons.push({ text, reason: result.reason });
              }
            }
          }

          // 返回调试信息
          return {
            success: false,
            totalElements: allButtons.length + clickableElements.length,
            matchedButtons: matchedButtons.slice(0, 10)
          };
        }, textList, isRetry);

        // 处理点击结果
        if (clickResult.success) {
          this.log(`按钮点击成功 (${clickResult.method}): "${clickResult.text}"`);
          await this.sleep(300);
          return true;
        }

        // 点击失败，输出详细匹配失败原因
        this.log(`[尝试${attempt + 1}] 未找到可点击按钮。页面共有 ${clickResult.totalElements} 个潜在按钮。`);
        if (clickResult.matchedButtons && clickResult.matchedButtons.length > 0) {
          this.log(`  找到 ${clickResult.matchedButtons.length} 个匹配文本的按钮，但都无法点击:`);
          clickResult.matchedButtons.forEach((m, idx) => {
            this.log(`    ${idx + 1}. "${m.text}" => 原因: ${m.reason || 'unknown'}`);
          });
        } else {
          this.log(`  没有找到包含 [${textList.join(', ')}] 文本的按钮`);
        }

      } catch (e) {
        this.log(`evaluate 点击失败: ${e.message}`);
      }

      // 最后一次尝试使用 Puppeteer 原生方法兜底
      if (attempt === retries - 1) {
        this.log(`尝试 Puppeteer 原生点击兜底...`);
        try {
          // 尝试点击 submit 按钮
          const submitBtn = await page.$('button[type="submit"]');
          if (submitBtn) {
            await submitBtn.click();
            this.log(`Puppeteer 点击 submit 按钮成功`);
            return true;
          }
          // XPath 查找
          for (const searchText of textList) {
            const xpathBtn = await page.$x(`//button[contains(translate(text(), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz'), '${searchText.toLowerCase()}')]`);
            if (xpathBtn.length > 0) {
              await xpathBtn[0].click();
              this.log(`Puppeteer XPath 点击 "${searchText}" 成功`);
              return true;
            }
          }
          // 最后按 Enter 键
          this.log(`尝试按 Enter 键提交...`);
          await page.keyboard.press('Enter');
          await this.sleep(500);
          return true;
        } catch (fallbackErr) {
          this.log(`兜底方案失败: ${fallbackErr.message}`);
        }
      }

      if (attempt < retries - 1) {
        this.log(`第${attempt + 1}次找按钮失败，准备进入强制点击模式并重试...`);
        await this.sleep(2000);
      }
    }

    this.log(`所有${retries}次尝试均失败`);
    return false;
  }

  /**
   * 通用重试执行函数
   * 用于包装关键操作，自动重试失败的操作
   * @param {Function} operation - 要执行的异步操作
   * @param {Object} options - 配置选项
   * @param {number} options.maxRetries - 最大重试次数，默认3
   * @param {number} options.retryDelay - 重试延迟（毫秒），默认1000
   * @param {string} options.operationName - 操作名称，用于日志
   * @param {boolean} options.silent - 是否静默（不输出重试日志），默认false
   * @returns {*} 操作的返回值
   */
  async retryOperation(operation, options = {}) {
    const {
      maxRetries = 3,
      retryDelay = 1000,
      operationName = '操作',
      silent = false
    } = options;

    let lastError = null;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        return await operation();
      } catch (error) {
        lastError = error;

        if (!silent) {
          this.log(`${operationName} 失败 (${attempt}/${maxRetries}): ${error.message}`);
        }

        if (attempt < maxRetries) {
          if (!silent) {
            this.log(`${retryDelay / 1000} 秒后重试...`);
          }
          await this.sleep(retryDelay);
        }
      }
    }

    throw new Error(`${operationName} 失败，已重试 ${maxRetries} 次: ${lastError?.message || '未知错误'}`);
  }

  /**
   * 延迟函数
   */
  sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

module.exports = RegistrationBot;
