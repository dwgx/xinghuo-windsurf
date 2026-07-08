/**
 * 账号登录获取 Token 模块
 * 使用 Cloudflare Workers 中转访问 Firebase API，国内可直接使用
 * 用于为已有账号（只有邮箱密码）获取完整的 Token 信息
 */

const axios = require('axios');
const ResilientHttpClient = require('./resilientHttpClient');
// 优先使用自愈客户端，无法创建时回退到裸 axios
const resilientClient = ResilientHttpClient.getClient() || axios;
const CONSTANTS = require('./constants');
const { queuedRequest } = require('./requestQueue');
const { calculateRateLimitWaitTime, RATE_LIMIT_MIN_WAIT, RATE_LIMIT_MAX_WAIT } = require('./rateLimitHelper');
const { sniffLoginMethod } = require('./loginMethodDetector');
const ApiHelper = require('./apiHelper');

class AccountLogin {
  constructor() {
    this.logCallback = null;
  }

  static _appCheckToken = null;
  static _appCheckExpiry = 0;

  async _getAppCheckToken(apiKey) {
    if (AccountLogin._appCheckToken && Date.now() < AccountLogin._appCheckExpiry) {
      return AccountLogin._appCheckToken;
    }
    const proxyUrls = ['https://api.cursor-max.xyz', 'https://api.09178888.xyz'];
    const payload = {
      action: 'getAppCheckToken',
      apiKey: apiKey,
      appId: '1:957777847521:web:390f31e87633dc5cc803a0',
      projectId: 'exa2-fb170'
    };

    for (const url of proxyUrls) {
      try {
        const res = await resilientClient.post(url, payload, { headers: { 'Content-Type': 'application/json' }, timeout: 5000 });
        if (res.data && res.data.token) {
          const ttl = parseInt(res.data.ttl) || 1800;
          AccountLogin._appCheckToken = res.data.token;
          AccountLogin._appCheckExpiry = Date.now() + (ttl - 60) * 1000;
          return AccountLogin._appCheckToken;
        }
      } catch (e) {
        this.log(`[AppCheck] 从 ${url} 获取失败: ${e.message}`);
      }
    }
    return null;
  }

  async _getFirebaseHeaders(apiKey) {
    const dateStr = new Date().toISOString().split('T')[0];
    const clientData = JSON.stringify({
      version: 2,
      heartbeats: [
        {
          agent: "fire-core/0.10.14 fire-core-esm2017/0.10.14 fire-js/ fire-auth/1.8.0 fire-auth-esm2017/1.8.0 fire-js-all-app/11.0.0 fire-app-check/0.8.9",
          dates: [dateStr]
        }
      ]
    });
    
    const headers = {
      'X-Client-Version': 'Chrome/JsCore/11.0.0/FirebaseCore-web',
      'X-Firebase-gmpid': '1:957777847521:web:390f31e87633dc5cc803a0',
      'X-Firebase-Client': Buffer.from(clientData).toString('base64')
    };

    const appCheckToken = await this._getAppCheckToken(apiKey);
    if (appCheckToken) {
      headers['X-Firebase-AppCheck'] = appCheckToken;
    }
    return headers;
  }

  /**
   * 输出日志
   */
  log(message) {
    console.log(message);
    if (this.logCallback) {
      this.logCallback(message);
    }
  }

  /**
   * 直接使用邮箱密码登录获取 Firebase Token（无需浏览器）
   * 使用 Cloudflare Workers 中转，国内可访问
   * @param {string} email - 邮箱
   * @param {string} password - 密码
   * @param {number} retryCount - 当前重试次数（内部使用）
   * @returns {Promise<Object>} - 返回 { idToken, refreshToken, email, expiresIn }
   */
  async loginWithEmailPassword(email, password, retryCount = 0) {
    // 重试配置
    const MAX_RETRY_ATTEMPTS = 3;

    try {
      let FIREBASE_API_KEY = CONSTANTS.FIREBASE_API_KEY;
      try {
        const fetcher = typeof window !== 'undefined' && window.FirebaseKeyFetcher ? window.FirebaseKeyFetcher : require('./firebaseKeyFetcher');
        FIREBASE_API_KEY = await fetcher.getDynamicApiKey();
      } catch (e) {
        console.warn('[登录] 获取动态 API Key 出错，使用备用 Key:', e.message);
      }

      const WORKER_URL_PRIMARY = `${CONSTANTS.WORKER_URL}/login`;
      const WORKER_URL_BACKUP = CONSTANTS.WORKER_URL_BACKUP ? `${CONSTANTS.WORKER_URL_BACKUP}/login` : null;

      const firebaseHeaders = await this._getFirebaseHeaders(FIREBASE_API_KEY);
      const appCheckToken = await this._getAppCheckToken(FIREBASE_API_KEY);

      // Worker 中转请求体
      const workerRequestBody = {
        email: email,
        password: password,
        api_key: FIREBASE_API_KEY,
        app_check_token: appCheckToken || '',
        firebase_headers: firebaseHeaders
      };
      const workerHeaders = {
        'Content-Type': 'application/json',
        'X-Auth-Key': CONSTANTS.WORKER_AUTH_KEY,
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
        'Referer': 'https://windsurf.com/',
        'Origin': 'https://windsurf.com'
      };

      // 完整浏览器指纹请求头（参考 chaogei 项目，模拟真实 Chrome 请求）
      // 这些头让 Firebase App Check 认为请求来自合法的 Windsurf Web 应用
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

      // Firebase 官方直连 signInWithPassword 请求体
      const firebaseDirectUrl = `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${FIREBASE_API_KEY}`;
      const firebaseDirectBody = {
        email: email,
        password: password,
        returnSecureToken: true,
        clientType: 'CLIENT_TYPE_WEB'
      };

      // ===== 登录流派预探测（参考 chaogei sniff_login_method）=====
      // 先判断该走 Firebase 还是 Devin，避免盲目尝试所有通道
      let preferredMethod = 'both'; // 'firebase' | 'devin' | 'both'
      try {
        const sniff = await sniffLoginMethod(email);
        if (sniff.recommended === 'firebase') {
          preferredMethod = 'firebase';
          this.log(`[登录] 预探测: 走 Firebase 通道 (${sniff.reason})`);
        } else if (sniff.recommended === 'devin') {
          preferredMethod = 'devin';
          this.log(`[登录] 预探测: 走 Devin 通道 (${sniff.reason})`);
        } else {
          this.log(`[登录] 预探测: ${sniff.recommended} (${sniff.reason})，尝试所有通道`);
        }
      } catch (sniffErr) {
        this.log(`[登录] 预探测失败: ${sniffErr.message}，回退到全通道尝试`);
      }

      // ===== 构建通道（Firebase 直连优先，Worker 中转兜底）=====
      // 策略参考 chaogei：直连 Firebase 带完整浏览器指纹头，避免被 App Check 拦截
      // 注意：新注册的账号可能不在 Firebase 中（Windsurf 已迁移认证系统），
      // 所以 Firebase 通道的凭据错误不能立即终止，必须继续尝试 _devin-auth 通道
      const firebaseChannels = [
        // 第一优先级：Firebase 直连（带完整浏览器指纹头，绕过 App Check）
        {
          name: 'Firebase直连(优先)',
          request: () => resilientClient.post(
            firebaseDirectUrl,
            firebaseDirectBody,
            {
              headers: firebaseBrowserHeaders,
              timeout: CONSTANTS.REQUEST_TIMEOUT
            }
          )
        },
        // 第二优先级：ZHC 反代（透传 Firebase 登录协议，带完整指纹头）
        {
          name: 'ZHC反代(Firebase登录)',
          request: () => resilientClient.post(
            `${CONSTANTS.ZHC_PROXY_AUTH_URL}?key=${FIREBASE_API_KEY}`,
            { email, password, returnSecureToken: true, clientType: 'CLIENT_TYPE_WEB' },
            {
              headers: firebaseBrowserHeaders,
              timeout: CONSTANTS.REQUEST_TIMEOUT
            }
          )
        },
        // 第三优先级：A8L反代1（额外兜底）
        {
          name: 'A8L反代1(Firebase)',
          request: () => resilientClient.post(
            'https://api.cursor-max.xyz',
            { action: 'signIn', email, password, apiKey: FIREBASE_API_KEY },
            { timeout: CONSTANTS.REQUEST_TIMEOUT }
          ).then(res => {
            res.data = {
              idToken: res.data.idToken || res.data.id_token,
              refreshToken: res.data.refreshToken || res.data.refresh_token,
              email: res.data.email,
              expiresIn: res.data.expiresIn || res.data.expires_in,
              localId: res.data.localId || res.data.local_id
            };
            return res;
          })
        },
        // 第四优先级：A8L反代2（额外兜底）
        {
          name: 'A8L反代2(Firebase)',
          request: () => resilientClient.post(
            'https://api.09178888.xyz',
            { action: 'signIn', email, password, apiKey: FIREBASE_API_KEY },
            { timeout: CONSTANTS.REQUEST_TIMEOUT }
          ).then(res => {
            res.data = {
              idToken: res.data.idToken || res.data.id_token,
              refreshToken: res.data.refreshToken || res.data.refresh_token,
              email: res.data.email,
              expiresIn: res.data.expiresIn || res.data.expires_in,
              localId: res.data.localId || res.data.local_id
            };
            return res;
          })
        },
        // 第五优先级：Worker 中转（作为兜底方案）
        {
          name: 'Worker主域名(兜底)',
          request: () => queuedRequest(
            () => resilientClient.post(WORKER_URL_PRIMARY, workerRequestBody, {
              headers: workerHeaders,
              timeout: CONSTANTS.REQUEST_TIMEOUT,
              proxy: false
            }),
            `登录(中转)-${email}${retryCount > 0 ? `-重试${retryCount}` : ''}`
          )
        },
        ...(WORKER_URL_BACKUP ? [{
          name: 'Worker备用域名1(兜底)',
          request: () => queuedRequest(
            () => resilientClient.post(`${WORKER_URL_BACKUP}/login`, workerRequestBody, {
              headers: workerHeaders,
              timeout: CONSTANTS.REQUEST_TIMEOUT
            }),
            `登录(备用中转1)-${email}`
          )
        }] : []),
        ...(CONSTANTS.WORKER_URL_BACKUP_2 ? [{
          name: 'Worker备用域名2(兜底)',
          request: () => queuedRequest(
            () => resilientClient.post(`${CONSTANTS.WORKER_URL_BACKUP_2}/login`, workerRequestBody, {
              headers: workerHeaders,
              timeout: CONSTANTS.REQUEST_TIMEOUT
            }),
            `登录(备用中转2)-${email}`
          )
        }] : [])
      ];

      // Devin 通道
      const devinAuthBody = {
        email: email,
        password: password
      };

      // Windsurf 桥接侧 Devin 请求头（参考 chaogei apply_common_headers）
      const devinBridgeHeaders = {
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

      // Devin 原生侧请求头（参考 chaogei apply_devin_app_headers）
      // 关键差异：Origin/Referer 指向 app.devin.ai
      const devinNativeHeaders = {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'Accept-Language': 'zh-CN,zh;q=0.9',
        'Origin': 'https://app.devin.ai',
        'Referer': 'https://app.devin.ai/auth/signup',
        'Sec-Fetch-Dest': 'empty',
        'Sec-Fetch-Mode': 'cors',
        'Sec-Fetch-Site': 'same-origin',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36'
      };

      // Windsurf 桥接侧 Devin 通道
      const devinBridgeChannels = [
        {
          name: 'Windsurf桥接(直连)',
          isDevinAuth: true,
          request: () => resilientClient.post(
            'https://windsurf.com/_devin-auth/password/login',
            devinAuthBody,
            { headers: devinBridgeHeaders, timeout: CONSTANTS.REQUEST_TIMEOUT }
          )
        },
        {
          name: '_devin-auth(Worker主)',
          isDevinAuth: true,
          request: () => resilientClient.post(
            `${CONSTANTS.WORKER_URL}/_devin-auth/password/login`,
            devinAuthBody,
            { headers: workerHeaders, timeout: CONSTANTS.REQUEST_TIMEOUT }
          )
        },
        {
          name: '_devin-auth(Worker备用1)',
          isDevinAuth: true,
          request: () => resilientClient.post(
            `${CONSTANTS.WORKER_URL_BACKUP}/_devin-auth/password/login`,
            devinAuthBody,
            { headers: workerHeaders, timeout: CONSTANTS.REQUEST_TIMEOUT }
          )
        },
        {
          name: '_devin-auth(Worker备用2)',
          isDevinAuth: true,
          request: () => resilientClient.post(
            `${CONSTANTS.WORKER_URL_BACKUP_2}/_devin-auth/password/login`,
            devinAuthBody,
            { headers: workerHeaders, timeout: CONSTANTS.REQUEST_TIMEOUT }
          )
        }
      ];

      // Devin 原生侧通道（chaogei 独有：app.devin.ai/api/auth1/password/login）
      // 用于纯 Devin 原生账号（Firebase + 桥接两侧都不存在的账号）
      const devinNativeChannels = [
        {
          name: 'Devin原生(直连)',
          isDevinAuth: true,
          request: () => resilientClient.post(
            'https://app.devin.ai/api/auth1/password/login',
            devinAuthBody,
            { headers: devinNativeHeaders, timeout: CONSTANTS.REQUEST_TIMEOUT }
          )
        }
      ];

      // 根据预探测结果排序通道
      let channels;
      if (preferredMethod === 'firebase') {
        this.log('[登录] 预探测为 Firebase，优先走 Firebase 通道，Devin 兜底');
        channels = [...firebaseChannels, ...devinBridgeChannels, ...devinNativeChannels];
      } else if (preferredMethod === 'devin_native') {
        // chaogei 新增：纯 Devin 原生账号，走 app.devin.ai 原生侧优先
        this.log('[登录] 预探测为 Devin 原生，优先走 app.devin.ai 通道');
        channels = [...devinNativeChannels, ...devinBridgeChannels, ...firebaseChannels];
      } else if (preferredMethod === 'devin') {
        this.log('[登录] 预探测为 Devin，优先走 Devin 桥接通道，Firebase 兜底');
        channels = [...devinBridgeChannels, ...devinNativeChannels, ...firebaseChannels];
      } else {
        // 未确定或探测失败，默认 Devin 优先（新账号居多），原生侧也加上
        this.log('[登录] 未确定通道，默认 Devin 优先');
        channels = [...devinBridgeChannels, ...devinNativeChannels, ...firebaseChannels];
      }

      // 顺序尝试每个通道，成功即返回
      let lastError = null;
      let lastNonTransientError = null;  // 记录最后一个非瞬态错误，用于最终报告
      let firebaseCredentialError = false;
      for (const ch of channels) {
        try {
          const response = await ch.request();
          console.log(`[登录] 通道 ${ch.name} 成功 [接口: ${response.config?.url}]`);

          // _devin-auth 通道返回的 Token 格式不同，需要映射
          if (ch.isDevinAuth) {
            const devinData = response.data;
            return {
              idToken: devinData.token,         // auth1_xxx 格式的 Token
              refreshToken: devinData.token,    // _devin-auth 没有单独的 refreshToken，用同一个
              email: devinData.email || email,
              expiresIn: 86400,                 // _devin-auth Token 有效期默认 24 小时
              localId: devinData.user_id || '',
              authMethod: 'devin-auth'          // 标记认证方式，便于后续区分
            };
          }

          return {
            idToken: response.data.idToken,
            refreshToken: response.data.refreshToken,
            email: response.data.email,
            expiresIn: parseInt(response.data.expiresIn || 3600),
            localId: response.data.localId
          };
        } catch (err) {
          lastError = err;
          const errMsg = err.response?.data?.error?.message || err.response?.data?.message || err.response?.data?.error || err.message || '';
          console.log(`[登录] 通道 ${ch.name} 失败: ${errMsg} [接口: ${err.config?.url || '未知'}]`);

          // 识别 App Check / 基础设施类瞬态错误 → 跳过该通道，继续尝试下一个
          const isAppCheckError = errMsg.includes('App Check') || errMsg.includes('appcheck') || errMsg.includes('AppCheck');
          if (isAppCheckError) {
            console.log(`[登录] 通道 ${ch.name} 遭遇 App Check 拦截（基础设施错误），跳过继续...`);
            continue;
          }

          // 记录非瞬态错误（用于最终报告，避免把 App Check 错误暴露给用户）
          lastNonTransientError = err;

          // 检查是否为 Firebase 凭据类业务错误
          if (errMsg.includes('EMAIL_NOT_FOUND') || errMsg.includes('INVALID_PASSWORD') ||
            errMsg.includes('INVALID_LOGIN_CREDENTIALS') || errMsg.includes('USER_DISABLED')) {
            // 不立即终止！新注册的账号可能不在 Firebase 中，需要继续尝试 _devin-auth 通道
            firebaseCredentialError = true;
            console.log(`[登录] Firebase 凭据错误，但不立即终止（可能是新账号不在 Firebase 中），继续尝试其他通道...`);
          }

          // Devin 通道也返回凭据错误 → 说明邮箱密码确实不对，不再浪费 Worker 额度
          if (errMsg.includes('Invalid email or password') || errMsg.includes('Invalid credentials')) {
            if (firebaseCredentialError) {
              console.log(`[登录] Firebase + Devin 双侧都凭据错误，终止尝试`);
              throw new Error('邮箱或密码错误（Firebase + Devin 双侧验证均失败）');
            }
          }
        }
      }
      // 所有通道均失败：优先抛出非瞬态错误（避免把 App Check 错误暴露给用户）
      throw lastNonTransientError || lastError;
    } catch (error) {
      // 处理429错误（请求过于频繁）
      const statusCode = error.response?.status;
      if (statusCode === 429) {
        if (retryCount < MAX_RETRY_ATTEMPTS) {
          const waitTime = calculateRateLimitWaitTime(error);
          this.log(`   遇到429错误（请求过于频繁），将在${Math.ceil(waitTime / 1000)}秒后重试 (${retryCount + 1}/${MAX_RETRY_ATTEMPTS})`);
          await new Promise(resolve => setTimeout(resolve, waitTime));
          return this.loginWithEmailPassword(email, password, retryCount + 1);
        } else {
          const errorMsg = `请求过于频繁（429），已重试${MAX_RETRY_ATTEMPTS}次仍失败，请稍后再试`;
          this.log(`Firebase 登录失败: ${errorMsg}`);
          throw new Error(errorMsg);
        }
      }

      // 处理Cloudflare 1027错误（IP被限制）
      if (statusCode === 1027 || error.response?.data?.error?.code === 1027) {
        const errorMsg = 'Cloudflare 1027错误：IP地址可能被限制访问。建议：\n' +
          '1. 更换IP地址（重启路由器或使用VPN）\n' +
          '2. 使用代理服务器\n' +
          '3. 等待一段时间后重试';
        this.log(`Firebase 登录失败: ${errorMsg}`);
        throw new Error(errorMsg);
      }

      // 判断是否为网络连接问题
      if (error.code === 'ENOTFOUND' || error.code === 'ETIMEDOUT' || error.code === 'ECONNREFUSED') {
        this.log('无法连接到服务器（所有通道均失败）');
        this.log('   建议: 请检查网络连接，或开启 VPN/全局代理');
        throw new Error('无法连接到服务器，请检查网络连接或开启代理');
      }

      // 详细打印401错误信息
      if (statusCode === 401) {
        const responseData = error.response?.data;
        this.log(`[登录401] HTTP状态: 401 Unauthorized`);
        this.log(`[登录401] 响应数据: ${JSON.stringify(responseData, null, 2)}`);

        const errorDesc = responseData?.error?.message || responseData?.message || responseData?.error || '';
        this.log(`[登录401] 错误描述: ${errorDesc}`);

        let reason = '认证失败';
        if (errorDesc.includes('INVALID_LOGIN_CREDENTIALS') || errorDesc.includes('INVALID_PASSWORD')) {
          reason = '邮箱或密码错误';
        } else if (errorDesc.includes('EMAIL_NOT_FOUND')) {
          reason = '邮箱不存在';
        } else if (errorDesc.includes('USER_DISABLED')) {
          reason = '账号已被禁用';
        } else if (errorDesc.includes('TOO_MANY_ATTEMPTS')) {
          reason = '登录尝试次数过多，请稍后再试';
        } else if (errorDesc.includes('App Check') || errorDesc.includes('appcheck') || errorDesc.includes('AppCheck')) {
          // App Check 是 Firebase 基础设施问题，不是用户的错
          reason = 'Firebase 通道暂不可用（App Check 拦截），请稍后重试或使用其他方式登录';
        } else if (errorDesc.includes('Invalid email or password') || errorDesc.includes('Invalid credentials')) {
          reason = '邮箱或密码错误';
        } else if (errorDesc.includes('Invalid auth1 token')) {
          reason = '登录凭证已过期，请重新获取 Token';
        } else if (errorDesc) {
          reason = errorDesc;
        }

        throw new Error(`登录失败(401): ${reason}`);
      }

      // 其他错误（如密码错误、账号不存在等）
      const errorMessage = error.response?.data?.error?.message || error.message;

      // 友好的错误提示
      let friendlyMessage = errorMessage;
      if (errorMessage.includes('EMAIL_NOT_FOUND')) {
        friendlyMessage = '邮箱不存在，请检查邮箱地址是否正确';
      } else if (errorMessage.includes('INVALID_PASSWORD')) {
        friendlyMessage = '密码错误，请检查密码是否正确';
      } else if (errorMessage.includes('INVALID_LOGIN_CREDENTIALS')) {
        friendlyMessage = '邮箱或密码错误，请检查登录凭据是否正确';
      } else if (errorMessage.includes('USER_DISABLED')) {
        friendlyMessage = '账号已被禁用';
      } else if (errorMessage.includes('TOO_MANY_ATTEMPTS_TRY_LATER')) {
        friendlyMessage = '尝试次数过多，请稍后再试';
      } else if (errorMessage.includes('INVALID_EMAIL')) {
        friendlyMessage = '邮箱格式不正确';
      }

      this.log(`Firebase 登录失败: ${friendlyMessage}`);
      throw new Error(friendlyMessage);
    }
  }

  /**
   * 使用 refresh_token 刷新 Firebase ID Token
   * 使用 Cloudflare Workers 中转，国内可访问
   * @param {string} refreshToken - 刷新令牌
   * @param {number} retryCount - 当前重试次数
   * @returns {Promise<Object>} - 返回 { idToken, refreshToken, expiresIn }
   */
  async refreshFirebaseToken(refreshToken, retryCount = 0) {
    // 防御：Devin auth1_token 不能被当作 Firebase refresh_token（参考 account_commands.rs）
    if (refreshToken && refreshToken.trim().startsWith('auth1_')) {
      throw new Error('检测到 Devin 一级认证令牌 (auth1_ 前缀)，不能用于 Firebase Token 刷新。请使用 Devin 通道。');
    }

    // 重试配置
    const MAX_RETRY_ATTEMPTS = 3;

    try {
      let FIREBASE_API_KEY = CONSTANTS.FIREBASE_API_KEY;
      try {
        const fetcher = typeof window !== 'undefined' && window.FirebaseKeyFetcher ? window.FirebaseKeyFetcher : require('./firebaseKeyFetcher');
        FIREBASE_API_KEY = await fetcher.getDynamicApiKey();
      } catch (e) {
        console.warn('[刷新] 获取动态 API Key 出错，使用备用 Key:', e.message);
      }

      const WORKER_URL_PRIMARY = `${CONSTANTS.WORKER_URL}/refresh`;
      const WORKER_URL_BACKUP = CONSTANTS.WORKER_URL_BACKUP ? `${CONSTANTS.WORKER_URL_BACKUP}/refresh` : null;

      const firebaseHeaders = await this._getFirebaseHeaders(FIREBASE_API_KEY);
      const appCheckToken = await this._getAppCheckToken(FIREBASE_API_KEY);

      // Worker 中转请求体
      const workerRequestBody = {
        refresh_token: refreshToken,
        api_key: FIREBASE_API_KEY,
        app_check_token: appCheckToken || '',
        firebase_headers: firebaseHeaders
      };
      const workerHeaders = {
        'Content-Type': 'application/json',
        'X-Auth-Key': CONSTANTS.WORKER_AUTH_KEY,
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
        'Referer': 'https://windsurf.com/',
        'Origin': 'https://windsurf.com'
      };

      // 完整浏览器指纹请求头（改为 JSON 格式）
      const firebaseRefreshHeaders = {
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
        'X-Browser-Channel': 'stable',
        'X-Browser-Copyright': 'Copyright 2025 Google LLC. All Rights reserved.',
        'X-Browser-Validation': 'Aj9fzfu+SaGLBY9Oqr3S7RokOtM=',
        'X-Browser-Year': '2025',
        'X-Client-Data': 'CIu2yQEIo7bJAQipncoBCIiSywEIlqHLAQiFoM0BCPOYzwEI1prPAQ==',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
        'Origin': 'https://windsurf.com',
        'Referer': 'https://windsurf.com/',
        ...firebaseHeaders
      };

      // Firebase 官方直连 token 刷新请求（转为 JSON 格式以匹配新要求）
      const firebaseDirectUrl = `https://securetoken.googleapis.com/v1/token?key=${FIREBASE_API_KEY}`;
      const firebaseBody = { grant_type: 'refresh_token', refresh_token: refreshToken };

      // ===== 顺序降级：Firebase 直连优先 → ZHC 反代 → A8L反代 → Worker 兜底 =====
      const channels = [
        // 第一优先级：Firebase 直连（带完整浏览器指纹头，绕过 App Check）
        {
          name: 'Firebase直连(优先)',
          request: () => resilientClient.post(
            firebaseDirectUrl,
            firebaseBody,
            {
              headers: firebaseRefreshHeaders,
              timeout: CONSTANTS.REQUEST_TIMEOUT
            }
          )
        },
        // 第二优先级：ZHC 反代（透传 Firebase Token 刷新协议，带完整指纹头）
        {
          name: 'ZHC反代(Token刷新)',
          request: () => resilientClient.post(
            `${CONSTANTS.ZHC_PROXY_TOKEN_URL}?key=${FIREBASE_API_KEY}`,
            firebaseBody,
            {
              headers: firebaseRefreshHeaders,
              timeout: CONSTANTS.REQUEST_TIMEOUT
            }
          )
        },
        // 第三优先级：A8L反代1（额外兜底）
        {
          name: 'A8L反代1(Token刷新)',
          request: () => resilientClient.post(
            'https://api.cursor-max.xyz',
            { action: 'refreshToken', refreshToken, apiKey: FIREBASE_API_KEY },
            { timeout: CONSTANTS.REQUEST_TIMEOUT }
          ).then(res => {
            res.data = {
              id_token: res.data.idToken || res.data.id_token,
              refresh_token: res.data.refreshToken || res.data.refresh_token,
              expires_in: res.data.expiresIn || res.data.expires_in
            };
            return res;
          })
        },
        // 第四优先级：A8L反代2（额外兜底）
        {
          name: 'A8L反代2(Token刷新)',
          request: () => resilientClient.post(
            'https://api.09178888.xyz',
            { action: 'refreshToken', refreshToken, apiKey: FIREBASE_API_KEY },
            { timeout: CONSTANTS.REQUEST_TIMEOUT }
          ).then(res => {
            res.data = {
              id_token: res.data.idToken || res.data.id_token,
              refresh_token: res.data.refreshToken || res.data.refresh_token,
              expires_in: res.data.expiresIn || res.data.expires_in
            };
            return res;
          })
        },
        // 第五优先级：Worker 中转（兜底方案）
        {
          name: 'Worker主域名(兜底)',
          request: () => queuedRequest(
            () => resilientClient.post(`${CONSTANTS.WORKER_URL}/refresh`, workerRequestBody, {
              headers: workerHeaders,
              timeout: CONSTANTS.REQUEST_TIMEOUT,
              proxy: false
            }),
            `刷新Token(中转)-${retryCount > 0 ? `重试${retryCount}` : ''}`
          )
        },
        ...(WORKER_URL_BACKUP ? [{
          name: 'Worker备用域名1(兜底)',
          request: () => queuedRequest(
            () => resilientClient.post(`${WORKER_URL_BACKUP}/refresh`, workerRequestBody, {
              headers: workerHeaders,
              timeout: CONSTANTS.REQUEST_TIMEOUT
            }),
            `刷新Token(备用中转1)`
          )
        }] : []),
        ...(CONSTANTS.WORKER_URL_BACKUP_2 ? [{
          name: 'Worker备用域名2(兜底)',
          request: () => queuedRequest(
            () => resilientClient.post(`${CONSTANTS.WORKER_URL_BACKUP_2}/refresh`, workerRequestBody, {
              headers: workerHeaders,
              timeout: CONSTANTS.REQUEST_TIMEOUT
            }),
            `刷新Token(备用中转2)`
          )
        }] : [])
      ];

      // 顺序尝试每个通道，成功即返回
      let lastError = null;
      for (const ch of channels) {
        try {
          const response = await ch.request();
          console.log(`[Token刷新] 通道 ${ch.name} 成功 [接口: ${response.config?.url}]`);
          return {
            idToken: response.data.id_token || response.data.idToken,
            refreshToken: response.data.refresh_token || response.data.refreshToken,
            expiresIn: parseInt(response.data.expires_in || response.data.expiresIn || 3600)
          };
        } catch (err) {
          lastError = err;
          console.log(`[Token刷新] 通道 ${ch.name} 失败: ${err.message} [接口: ${err.config?.url || '未知'}]`);

          const errMsg = err.response?.data?.error?.message || err.message || '';
          if (errMsg.includes('INVALID_REFRESH_TOKEN') || errMsg.includes('TOKEN_EXPIRED') || errMsg.includes('USER_DISABLED') || errMsg.includes('USER_NOT_FOUND')) {
            throw err; // Token或账号自身失效，立刻抛出，终止后续通道无意义尝试
          }
          // 网络连接等错误，继续尝试下一个通道
        }
      }
      // 所有通道均失败，抛出最后一个错误
      throw lastError;
    } catch (error) {
      // 处理 429 错误
      const statusCode = error.response?.status;
      if (statusCode === 429 && retryCount < MAX_RETRY_ATTEMPTS) {
        const waitTime = calculateRateLimitWaitTime(error);
        this.log(`   刷新Token遇到429错误，将在${Math.ceil(waitTime / 1000)}秒后重试 (${retryCount + 1}/${MAX_RETRY_ATTEMPTS})`);
        await new Promise(resolve => setTimeout(resolve, waitTime));
        return this.refreshFirebaseToken(refreshToken, retryCount + 1);
      }

      this.log(`Firebase Token 刷新失败: ${error.message}`);
      throw error;
    }
  }

  /**
   * 使用邮箱密码直接获取完整的账号信息（无需浏览器）
   * 注意：此方法会调用 getApiKey，如果 RegisterUser 接口不可用会失败
   * 如果只需要 Token 用于查询积分，请使用 getTokenOnlyByPassword
   * @param {string} email - 邮箱
   * @param {string} password - 密码
   * @returns {Promise<Object>} - 返回完整的账号信息
   */
  async getAccountInfoByPassword(email, password) {
    try {
      const firebaseTokens = await this.loginWithEmailPassword(email, password);

      // 尝试获取 API Key，双路兜底（Firebase RegisterUser / Devin session JWT）
      let apiKeyInfo = { apiKey: '', name: '', apiServerUrl: '' };
      const isDevinAcc = firebaseTokens.authMethod === 'devin-auth' || (firebaseTokens.idToken && firebaseTokens.idToken.startsWith('auth1_'));
      try {
        if (isDevinAcc) {
          // Devin 账号：通过 ApiKeyFiller 走 WindsurfPostAuth → session JWT 补齐 apiKey
          this.log(`   [获取 API Key] Devin 账号，走 WindsurfPostAuth 换取 Session Token 作为 apiKey`);
          const ApiKeyFiller = require('./apiKeyFiller');
          const fillResult = await ApiKeyFiller.fillApiKey(
            { email, password, authMethod: firebaseTokens.authMethod, idToken: firebaseTokens.idToken },
            { idToken: firebaseTokens.idToken, refreshToken: firebaseTokens.refreshToken, authMethod: firebaseTokens.authMethod }
          );
          if (fillResult.success) {
            apiKeyInfo = {
              apiKey: fillResult.apiKey,
              name: fillResult.name,
              apiServerUrl: fillResult.apiServerUrl
            };
            this.log(`   [获取 API Key] ✅ Devin 路径成功 (pathUsed=${fillResult.pathUsed}, apiKey 长度=${fillResult.apiKey.length})`);
          } else {
            this.log(`   [获取 API Key] ⚠️ Devin 路径失败: ${fillResult.reason}`);
            apiKeyInfo = { apiKey: '', name: email.split('@')[0], apiServerUrl: 'https://server.self-serve.windsurf.com' };
          }
        } else {
          // 旧 Firebase 账号：先走 RegisterUser；失败则兜底尝试 Devin 路径
          try {
            apiKeyInfo = await this.getApiKey(firebaseTokens.idToken);
          } catch (firebaseErr) {
            this.log(`   [获取 API Key] ⚠️ Firebase RegisterUser 失败（${firebaseErr.message}），兜底尝试 Devin 路径`);
            const ApiKeyFiller = require('./apiKeyFiller');
            const fallback = await ApiKeyFiller.fillApiKey(
              { email, password, authMethod: 'firebase', idToken: firebaseTokens.idToken },
              null // 强制 Devin 重新登录
            );
            if (fallback.success) {
              apiKeyInfo = {
                apiKey: fallback.apiKey,
                name: fallback.name,
                apiServerUrl: fallback.apiServerUrl
              };
              this.log(`   [获取 API Key] ✅ 兜底路径成功 (pathUsed=${fallback.pathUsed})`);
            } else {
              throw firebaseErr;
            }
          }
        }
      } catch (apiKeyError) {
        this.log(`   注意: 获取 API Key 失败（${apiKeyError.message}），但 Token 获取成功`);
        this.log(`   账号仍可用于查询积分和切换，但可能无法用于某些高级功能`);
      }

      const accountInfo = {
        email: email,
        password: password,
        refreshToken: firebaseTokens.refreshToken,
        idToken: firebaseTokens.idToken,
        idTokenExpiresAt: Date.now() + (firebaseTokens.expiresIn * 1000),
        apiKey: apiKeyInfo.apiKey || '',
        name: apiKeyInfo.name || email.split('@')[0],
        apiServerUrl: apiKeyInfo.apiServerUrl || 'https://server.self-serve.windsurf.com',
        authMethod: firebaseTokens.authMethod || '',  // 透传认证方式（devin-auth / 空=firebase）
        devinUserId: firebaseTokens.localId || '',    // Devin user_id（格式：user-xxx）
        createdAt: new Date().toISOString()
      };

      return accountInfo;
    } catch (error) {
      this.log(`获取账号信息失败`);
      this.log(`   错误: ${error.message}`);
      throw error;
    }
  }

  /**
   * 只获取 Firebase Token，不获取 API Key（用于刷新积分等场景）
   * 当 RegisterUser 接口不可用时，使用此方法可以绑刷新积分流程
   * @param {string} email - 邮箱
   * @param {string} password - 密码
   * @returns {Promise<Object>} - 返回 Token 信息
   */
  async getTokenOnlyByPassword(email, password) {
    try {
      const firebaseTokens = await this.loginWithEmailPassword(email, password);

      return {
        email: email,
        password: password,
        refreshToken: firebaseTokens.refreshToken,
        idToken: firebaseTokens.idToken,
        idTokenExpiresAt: Date.now() + (firebaseTokens.expiresIn * 1000),
        createdAt: new Date().toISOString()
      };
    } catch (error) {
      this.log(`获取 Token 失败`);
      this.log(`   错误: ${error.message}`);
      throw error;
    }
  }

  /**
   * 使用 access_token 获取 API Key（带重试机制）
   * @param {string} accessToken - 访问令牌
   * @param {number} retryCount - 当前重试次数（内部使用）
   */
  async getApiKey(accessToken, retryCount = 0) {
    // 重试配置
    const MAX_RETRY_ATTEMPTS = 3;
    const RETRY_BASE_DELAY = 2000; // 基础延迟2秒

    try {
      // 通过请求队列执行，确保同一时间只有一个请求
      const response = await queuedRequest(
        () => ApiHelper.registerUser(accessToken),
        `获取API Key${retryCount > 0 ? `-重试${retryCount}` : ''}`
      );

      return {
        apiKey: response.data.api_key,
        name: response.data.name,
        apiServerUrl: response.data.api_server_url
      };
    } catch (error) {
      // 处理429错误（请求过于频繁）
      const statusCode = error.response?.status;
      if (statusCode === 429) {
        // 如果还有重试次数，使用智能等待策略
        if (retryCount < MAX_RETRY_ATTEMPTS) {
          const waitTime = calculateRateLimitWaitTime(error);
          this.log(`   遇到429错误（请求过于频繁），将在${Math.ceil(waitTime / 1000)}秒后重试 (${retryCount + 1}/${MAX_RETRY_ATTEMPTS})`);
          await new Promise(resolve => setTimeout(resolve, waitTime));
          return this.getApiKey(accessToken, retryCount + 1);
        } else {
          // 重试次数用尽，返回错误
          const errorMsg = `获取 API Key 失败: 请求过于频繁（429），已重试${MAX_RETRY_ATTEMPTS}次仍失败，请稍后再试`;
          this.log(errorMsg);
          throw new Error(errorMsg);
        }
      }

      // 方案5：处理Cloudflare 1027错误（IP被限制）
      if (statusCode === 1027 || error.response?.data?.error?.code === 1027) {
        const errorMsg = 'Cloudflare 1027错误：IP地址可能被限制访问。建议：\n' +
          '1. 更换IP地址（重启路由器或使用VPN）\n' +
          '2. 使用代理服务器\n' +
          '3. 等待一段时间后重试';
        this.log(`获取 API Key 失败: ${errorMsg}`);
        throw new Error(`获取 API Key 失败: ${errorMsg}`);
      }

      // 尝试打印代理环境变量
      const proxyEnv = process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.https_proxy || process.env.http_proxy;
      if (proxyEnv) {
        this.log(`   当前环境变量代理: ${proxyEnv}`);
      } else {
        this.log(`   提示: 未检测到 Node.js 代理环境变量 (HTTPS_PROXY/HTTP_PROXY)`);
      }

      // 判断是否为网络连接问题
      if (error.code === 'ENOTFOUND' || error.code === 'ETIMEDOUT' || error.code === 'ECONNREFUSED') {
        this.log('无法连接到服务器');
        this.log('   错误: 网络连接失败');
        this.log('   建议: 请检查网络连接');
        throw new Error('无法连接到 Windsurf 服务器，请检查网络连接');
      }

      // 详细打印401错误信息（API Key接口）
      if (statusCode === 401) {
        const responseData = error.response?.data;
        const responseHeaders = error.response?.headers;

        this.log(`[获取APIKey-401] HTTP状态: 401 Unauthorized`);
        this.log(`[获取APIKey-401] 响应数据: ${JSON.stringify(responseData, null, 2)}`);
        this.log(`[获取APIKey-401] 响应头: ${JSON.stringify(responseHeaders, null, 2)}`);

        // 解析详细错误信息
        const errorDesc = responseData?.error?.message || responseData?.message || responseData?.error || '';
        this.log(`[获取APIKey-401] 错误描述: ${errorDesc}`);

        // 检查是否是人机验证问题
        let reason = '认证失败';
        if (responseData?.error?.code === 'CAPTCHA_REQUIRED' ||
          errorDesc.includes('captcha') ||
          errorDesc.includes('verification') ||
          errorDesc.includes('challenge')) {
          reason = 'Windsurf 接口需要人机验证（Captcha），无法自动获取API Key';
        } else if (errorDesc.includes('TOKEN') || errorDesc.includes('token')) {
          reason = 'Firebase Token 验证失败，可能已过期';
        } else if (errorDesc) {
          reason = errorDesc;
        } else {
          reason = 'Windsurf RegisterUser 接口返回401，可能需要人机验证或接口变更';
        }

        throw new Error(`获取API Key失败(401): ${reason}`);
      }

      const errorMessage = error.response?.data?.error?.message || error.message;
      this.log(`获取 API Key 失败: ${errorMessage}`);
      throw new Error(errorMessage);
    }
  }

  /**
   * 登录账号并获取完整 Token（兼容旧接口）
   * @param {Object} account - 账号信息 { email, password }
   * @param {Function} logCallback - 日志回调函数
   * @returns {Object} - 包含完整 Token 信息的账号对象
   */
  async loginAndGetTokens(account, logCallback) {
    this.logCallback = logCallback;

    try {
      this.log('========== 开始登录获取 Token ==========');
      this.log(`账号: ${account.email}`);
      this.log('');

      // 使用中转服务登录
      const accountInfo = await this.getAccountInfoByPassword(account.email, account.password);

      this.log('');
      this.log('========== 登录完成 ==========');
      this.log('');

      // 返回更新后的账号信息
      // 注意：如果新获取的 apiKey 是空的，保留原账号已有的 apiKey（避免覆盖）
      return {
        success: true,
        account: {
          ...account,
          name: accountInfo.name || account.name,
          // 如果新获取的 apiKey 为空，保留原有的 apiKey
          apiKey: accountInfo.apiKey || account.apiKey || '',
          apiServerUrl: accountInfo.apiServerUrl || account.apiServerUrl || 'https://server.self-serve.windsurf.com',
          refreshToken: accountInfo.refreshToken,
          idToken: accountInfo.idToken,
          idTokenExpiresAt: accountInfo.idTokenExpiresAt,
          authMethod: accountInfo.authMethod || '',  // 透传认证方式
          devinUserId: accountInfo.devinUserId || account.devinUserId || '',  // 透传 Devin user_id（Devin 前端登录必需）
          updatedAt: new Date().toISOString()
        }
      };
    } catch (error) {
      this.log('');
      this.log('========== 登录失败 ==========');
      this.log(`错误: ${error.message}`);
      this.log('');

      return {
        success: false,
        error: error.message,
        account: account
      };
    }
  }
}

module.exports = AccountLogin;
