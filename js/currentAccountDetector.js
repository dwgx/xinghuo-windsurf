// currentAccountDetector.js - 检测当前 Windsurf 登录账号
// 独立模块，支持 Windows/Mac/Linux
// 增强版：支持通过 apiKey 匹配账号列表获取完整账号信息

(function () {
  'use strict';

  // 在 Node.js 环境中使用
  let app, path, fs, fsSync, decodeProtobufStringByField;
  if (typeof require !== 'undefined') {
    try {
      const electron = require('electron');
      app = electron.app;
      path = require('path');
      fs = require('fs').promises;
      fsSync = require('fs');
      // 用于解码 windsurfAuthStatus.userStatusProtoBinaryBase64 中的 email / name
      try {
        decodeProtobufStringByField = require('./protobufHelper').decodeProtobufStringByField;
      } catch (e) {
        decodeProtobufStringByField = null;
      }
    } catch (e) {
      // 浏览器环境，忽略
    }
  }

  // =====================================================
  // 全局 sql.js 缓存和预加载机制
  // 避免首次运行时 WASM 编译导致崩溃
  // =====================================================
  let cachedSQL = null;          // 缓存初始化后的 sql.js 实例
  let sqlJsInitPromise = null;   // 正在进行的初始化 Promise
  let sqlJsInitAttempts = 0;     // 初始化尝试次数
  const MAX_INIT_ATTEMPTS = 3;   // 最大重试次数

  /**
   * 安全地获取或初始化 sql.js 实例
   * 使用单例模式和延迟初始化，避免并发初始化和崩溃
   */
  async function getSqlJs() {
    // 如果已经缓存，直接返回
    if (cachedSQL) {
      return cachedSQL;
    }

    // 如果正在初始化，等待现有的 Promise
    if (sqlJsInitPromise) {
      console.log('[sql.js] 等待正在进行的初始化...');
      return await sqlJsInitPromise;
    }

    // 开始新的初始化
    sqlJsInitPromise = (async () => {
      for (let attempt = 1; attempt <= MAX_INIT_ATTEMPTS; attempt++) {
        sqlJsInitAttempts = attempt;
        try {
          console.log(`[sql.js] 第${attempt}次尝试初始化...`);

          // 延迟加载，给应用启动时间
          if (attempt === 1) {
            await new Promise(resolve => setTimeout(resolve, 500));
          }

          const initSqlJs = require('sql.js');
          const timeoutMs = 5000 + (attempt * 3000); // 5s, 8s, 11s

          const initPromise = initSqlJs();
          const timeoutPromise = new Promise((_, reject) =>
            setTimeout(() => reject(new Error(`sql.js初始化超时(${timeoutMs}ms)`)), timeoutMs)
          );

          cachedSQL = await Promise.race([initPromise, timeoutPromise]);
          console.log(`[sql.js] 初始化成功 (第${attempt}次尝试)`);
          return cachedSQL;

        } catch (error) {
          console.error(`[sql.js] 第${attempt}次初始化失败:`, error.message);

          if (attempt < MAX_INIT_ATTEMPTS) {
            // 等待后重试，间隔递增
            const waitTime = 1000 * attempt;
            console.log(`[sql.js] 等待${waitTime}ms后重试...`);
            await new Promise(resolve => setTimeout(resolve, waitTime));
          }
        }
      }

      // 所有尝试都失败
      console.error('[sql.js] 所有初始化尝试都失败，可能是首次运行或环境问题');
      return null;
    })();

    try {
      return await sqlJsInitPromise;
    } finally {
      // 重置 Promise，允许下次重试
      if (!cachedSQL) {
        sqlJsInitPromise = null;
      }
    }
  }

  /**
   * 当前账号检测器
   */
  class CurrentAccountDetector {
    /**
     * 获取 Windsurf 数据库路径
     */
    static getDBPath() {
      // 这个方法只在 Node.js 环境（main.js）中调用
      if (!app || !path) {
        throw new Error('此方法只能在 Node.js 环境中使用');
      }

      const platform = process.platform;

      if (platform === 'win32') {
        return path.join(app.getPath('appData'), 'Windsurf/User/globalStorage/state.vscdb');
      } else if (platform === 'darwin') {
        return path.join(app.getPath('home'), 'Library/Application Support/Windsurf/User/globalStorage/state.vscdb');
      } else if (platform === 'linux') {
        return path.join(app.getPath('home'), '.config/Windsurf/User/globalStorage/state.vscdb');
      }

      throw new Error(`不支持的平台: ${platform}`);
    }

    /**
     * 获取账号列表文件路径（多来源）
     */
    static getAccountsFilePaths() {
      if (!app || !path) {
        return [];
      }

      const paths = [];

      // 1. 共享目录账号文件（插件同步）
      const sharedDataPath = path.join(app.getPath('appData'), '.xinghuowindsurf', 'shared-data', 'accounts.json');
      paths.push(sharedDataPath);

      // 2. 主软件账号文件
      const mainAccountsPath = path.join(app.getPath('userData'), 'accounts.json');
      paths.push(mainAccountsPath);

      return paths;
    }

    /**
     * 从所有可能的位置加载账号列表
     */
    static async loadAllAccounts() {
      const accountsPaths = this.getAccountsFilePaths();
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

      // 去重（根据 email 或 apiKey）
      const uniqueAccounts = [];
      const seen = new Set();
      for (const acc of allAccounts) {
        const key = acc.email || acc.apiKey;
        if (key && !seen.has(key)) {
          seen.add(key);
          uniqueAccounts.push(acc);
        }
      }

      console.log(`[账号检测] 总共加载 ${uniqueAccounts.length} 个唯一账号`);
      return uniqueAccounts;
    }

    /**
     * 通过 apiKey 在账号列表中查找匹配的账号
     */
    static async findAccountByApiKey(apiKey) {
      if (!apiKey) {
        return null;
      }

      const accounts = await this.loadAllAccounts();

      // 精确匹配
      const matched = accounts.find(acc => acc.apiKey === apiKey || acc.idToken === apiKey);
      if (matched) {
        console.log(`[账号检测] 通过 API Key / ID Token 匹配到账号: ${matched.email}`);
        return matched;
      }

      // 部分匹配（有些 apiKey 可能被截断或格式不同）
      const partialMatched = accounts.find(acc => {
        if (acc.apiKey && acc.apiKey.substring(0, 40) === apiKey.substring(0, 40)) return true;
        if (acc.idToken && acc.idToken.substring(0, 40) === apiKey.substring(0, 40)) return true;
        return false;
      });

      if (partialMatched) {
        console.log(`[账号检测] 通过 API Key 部分匹配到账号: ${partialMatched.email}`);
        return partialMatched;
      }

      console.log('[账号检测] 未在账号列表中找到匹配的 API Key');
      return null;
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
     * 从数据库读取当前登录的账号
     * 增强版：当数据库中没有 email 时，通过 apiKey 匹配账号列表
     */
    static async getCurrentAccount() {
      try {
        // 检查是否已安装
        const isInstalled = await this.isInstalled();
        if (!isInstalled) {
          console.log('[账号检测] Windsurf 未安装');
          return null;
        }

        const dbPath = this.getDBPath();

        // 读取数据库文件
        let dbBuffer;
        try {
          dbBuffer = await fs.readFile(dbPath);
        } catch (readError) {
          console.error('[账号检测] 无法读取数据库文件:', readError.message);
          return null;
        }

        // 使用全局缓存的 sql.js 实例，避免重复初始化导致崩溃
        const SQL = await getSqlJs();
        if (!SQL) {
          console.log('[账号检测] sql.js 初始化失败，跳过账号检测');
          return null;
        }

        let db;
        try {
          db = new SQL.Database(dbBuffer);
        } catch (dbError) {
          console.error('[账号检测] 创建数据库实例失败:', dbError.message);
          return null;
        }

        try {
          // 查询 windsurfAuthStatus 和 codeium.windsurf
          const result = db.exec("SELECT key, value FROM ItemTable WHERE key IN ('windsurfAuthStatus', 'codeium.windsurf')");

          if (result.length > 0 && result[0].values.length > 0) {
            let accountData = null;
            let codeiumInfo = null;

            for (const row of result[0].values) {
              const key = row[0];
              const value = row[1];
              try {
                if (key === 'windsurfAuthStatus') {
                  accountData = JSON.parse(value);
                } else if (key === 'codeium.windsurf') {
                  codeiumInfo = JSON.parse(value);
                }
              } catch (e) {
                // ignore
              }
            }

            try {
              accountData = accountData || {};
              codeiumInfo = codeiumInfo || {};

              // ===== 来源1.5: 解码 windsurfAuthStatus.userStatusProtoBinaryBase64 =====
              // Windsurf 新版本把真实 email / username 编码在 protobuf 里：
              //   field 3 = display name（不含 @ 后缀的 username）
              //   field 7 = email（带完整地址，如 xxx@gmail.com）
              // 这是当前会话最权威的数据源，优先级最高。
              let protoEmail = null;
              let protoName = null;
              try {
                const protoB64 = accountData.userStatusProtoBinaryBase64;
                if (protoB64 && typeof protoB64 === 'string' && decodeProtobufStringByField) {
                  const buf = Buffer.from(protoB64, 'base64');
                  const e = decodeProtobufStringByField(buf, 7);
                  if (e && e.includes('@')) {
                    protoEmail = e;
                  }
                  const n = decodeProtobufStringByField(buf, 3);
                  if (n) {
                    protoName = n;
                  }
                }
              } catch (protoErr) {
                console.log('[账号检测] 解码 userStatusProto 失败，跳过:', protoErr.message);
              }

              // 尝试多个可能的邮箱字段名（兼容软件写入格式和原生 Windsurf 格式）
              // 优先级：protobuf 解码 > windsurfAuthStatus.email > codeium.windsurf.lastLoginEmail
              let email = protoEmail ||
                accountData.email ||
                accountData.userEmail ||
                accountData.user_email ||
                accountData.Email ||
                codeiumInfo.lastLoginEmail;

              // 尝试多个可能的名称字段名（protobuf 优先）
              let name = protoName ||
                accountData.name ||
                accountData.userName ||
                accountData.user_name ||
                accountData.displayName;

              // apiKey 优先级：windsurfAuthStatus.apiKey（Windsurf 当前真实会话）
              // > codeium.windsurf.codeium.apiKey（兼容兜底，可能滞后）
              const apiKey = accountData.apiKey || codeiumInfo["codeium.apiKey"];
              let planName = accountData.planName || 'Pro';
              let matchedFromList = false;

              // 如果没有邮箱但有 apiKey，尝试通过 apiKey 在账号列表中查找
              if (!email && apiKey) {
                console.log('[账号检测] 未找到邮箱字段，尝试通过 API Key 匹配账号列表...');
                const matchedAccount = await this.findAccountByApiKey(apiKey);

                if (matchedAccount) {
                  email = matchedAccount.email;
                  name = matchedAccount.name || name;
                  planName = matchedAccount.planName || planName;
                  matchedFromList = true;
                  console.log(`[账号检测] 成功匹配！当前登录账号: ${email}`);
                } else {
                  console.log('[账号检测] API Key 不在账号列表中，可能是用户自己登录的账号');
                }
              }

              console.log('[账号检测] 当前登录账号:', email || '(未找到邮箱字段)');

              // 返回结果，标记是否从列表匹配
              return {
                email: email,
                name: name,
                apiKey: apiKey,
                planName: planName,
                matchedFromList: matchedFromList,
                // 如果有 API Key 但没有 email，标记为已登录但未同步
                isLoggedInButNotSynced: !email && !!apiKey
              };
            } catch (parseError) {
              console.error('[账号检测] JSON 解析失败:', parseError.message);
              return null;
            }
          }

          console.log('[账号检测] 未检测到登录账号');
          return null;
        } finally {
          db.close();
        }

      } catch (error) {
        console.error('[账号检测] 检测失败:', error.message);
        if (error.code === 'ENOENT') {
          console.log('[账号检测] 数据库文件不存在，Windsurf 可能未安装或未登录');
        } else if (error.message && error.message.includes('sql.js')) {
          console.error('[账号检测] sql.js 加载失败，请检查依赖');
        }
        return null;
      }
    }

    /**
     * 检查指定邮箱是否是当前登录账号
     */
    static async isCurrentAccount(email) {
      try {
        const currentAccount = await this.getCurrentAccount();

        if (!currentAccount || !currentAccount.email) {
          return false;
        }

        // 邮箱匹配（不区分大小写）
        return currentAccount.email.toLowerCase() === email.toLowerCase();

      } catch (error) {
        console.error('[账号检测] 检查失败:', error);
        return false;
      }
    }
  }

  // 导出模块
  module.exports = CurrentAccountDetector;

  // 全局函数（供 HTML 调用）
  if (typeof window !== 'undefined') {
    window.CurrentAccountDetector = CurrentAccountDetector;
  }

  /**
   * 更新账号列表，标记当前使用的账号
   * 注意：此功能已禁用，仅保留头部账号检测
   */
  async function updateAccountListWithCurrent() {
    // 功能已禁用 - 不再在列表中标记当前账号
    return;
  }

  /**
   * 定时检测当前账号（可选）
   * 注意：此功能已禁用
   */
  function startCurrentAccountMonitor(interval = 10000) {
    // 功能已禁用
    return;
  }

})(); // 闭合 IIFE
