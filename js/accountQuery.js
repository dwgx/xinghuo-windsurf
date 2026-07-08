// accountQuery.js - 账号查询模块（订阅类型和积分）
// 独立模块，不依赖注册流程

// 获取依赖（兼容浏览器和 Node.js 环境）
function getAxios() {
  // 优先使用window.axios（渲染进程环境）
  if (typeof window !== 'undefined' && window.axios) {
    return window.axios;
  }

  // 检查是否在Electron渲染进程中
  if (typeof window !== 'undefined' && typeof require !== 'undefined') {
    // 在渲染进程中，axios必须通过renderer.js预加载到window对象
    if (!window.axios) {
      throw new Error('axios未在渲染进程中初始化。请确保renderer.js已正确加载axios到window.axios');
    }
    return window.axios;
  }

  // 只有在纯Node.js环境（主进程）中才使用require
  try {
    return require('axios');
  } catch (error) {
    throw new Error('无法加载axios模块: ' + error.message);
  }
}

function getConstants() {
  if (typeof window !== 'undefined' && window.CONSTANTS) {
    return window.CONSTANTS;
  }
  return require('./constants');
}

// 获取请求队列函数（兼容浏览器和 Node.js 环境）
function getQueuedRequest() {
  // 优先使用window.queuedRequest（渲染进程环境）
  if (typeof window !== 'undefined' && window.queuedRequest) {
    return window.queuedRequest;
  }

  // 检查是否在Electron渲染进程中
  if (typeof window !== 'undefined' && typeof require !== 'undefined') {
    // 在渲染进程中，请求队列必须通过renderer.js预加载到window对象
    if (!window.queuedRequest) {
      throw new Error('请求队列未在渲染进程中初始化。请确保renderer.js已正确加载请求队列到window.queuedRequest');
    }
    return window.queuedRequest;
  }

  // 只有在纯Node.js环境（主进程）中才使用require
  try {
    const { queuedRequest } = require('./requestQueue');
    return queuedRequest;
  } catch (error) {
    throw new Error('无法加载请求队列模块: ' + error.message);
  }
}

// 获取智能等待策略函数（兼容浏览器和 Node.js 环境）
function getRateLimitHelper() {
  if (typeof window !== 'undefined' && window.calculateRateLimitWaitTime) {
    return {
      calculateRateLimitWaitTime: window.calculateRateLimitWaitTime,
      RATE_LIMIT_MIN_WAIT: window.RATE_LIMIT_MIN_WAIT,
      RATE_LIMIT_MAX_WAIT: window.RATE_LIMIT_MAX_WAIT
    };
  }
  return require('./rateLimitHelper');
}

// 常量配置
const CONFIG = {
  get REQUEST_TIMEOUT() {
    return getConstants().REQUEST_TIMEOUT;
  },
  QUERY_DELAY: 4000,             // 查询延迟4秒（3-5秒范围）
  AUTO_QUERY_INTERVAL: 5 * 60 * 1000,  // 默认5分钟
  MIN_INTERVAL: 5,               // 最小间隔5分钟
  MAX_INTERVAL: 1440,            // 最大间隔1440分钟(24小时)
  MAX_RETRY_ATTEMPTS: 3,         // 最大重试次数
  RETRY_BASE_DELAY: 2000,        // 重试基础延迟2秒
  RATE_LIMIT_DELAY: 45000,       // 429错误时的延迟45秒（30-60秒范围）
  get RATE_LIMIT_MIN_WAIT() {    // 从共享模块获取
    return getRateLimitHelper().RATE_LIMIT_MIN_WAIT;
  },
  get RATE_LIMIT_MAX_WAIT() {    // 从共享模块获取
    return getRateLimitHelper().RATE_LIMIT_MAX_WAIT;
  },
  TOKEN_REFRESH_BUFFER: 10 * 60 * 1000  // Token刷新缓冲时间10分钟（在过期前10分钟才刷新）
};

// 使用共享模块的智能等待策略（避免代码重复）
function calculateRateLimitWaitTime(error) {
  return getRateLimitHelper().calculateRateLimitWaitTime(error);
}

/**
 * 账号查询管理器
 */
const AccountQuery = {
  /**
   * 使用 refresh_token 获取 access_token（带重试机制）
   * @param {string} refreshToken - 刷新令牌
   * @param {string} email - 可选
   * @param {string} password - 可选
   * @param {number} retryCount - 当前重试次数（内部使用）
   */
  async getAccessToken(refreshToken, email = null, password = null, retryCount = 0) {
    // P1-6: auth1_ Token（Devin 账号）不走 Firebase 刷新，直接使用
    // 避免 Devin 账号每次查询都白跑 4 个 Firebase 通道全部失败
    if (refreshToken && refreshToken.startsWith('auth1_')) {
      console.log('[Token刷新] auth1_ Token 不走 Firebase 刷新，直接使用');
      return { accessToken: refreshToken, refreshToken: refreshToken, expiresIn: 86400 };
    }

    const axios = getAxios();
    const CONSTANTS = getConstants();
    let FIREBASE_API_KEY = CONSTANTS.FIREBASE_API_KEY;
    const WORKER_URL = CONSTANTS.WORKER_URL;

    try {
      try {
        const fetcher = typeof window !== 'undefined' && window.FirebaseKeyFetcher ? window.FirebaseKeyFetcher : require('./firebaseKeyFetcher');
        FIREBASE_API_KEY = await fetcher.getDynamicApiKey();
      } catch (e) {
        console.warn('[查询] 获取动态 API Key 出错，使用备用 Key:', e.message);
      }

      let appCheckToken = '';
      let firebaseHeaders = {};
      try {
        const AccountLogin = require('./accountLogin');
        const loginInstance = new AccountLogin();
        appCheckToken = await loginInstance._getAppCheckToken(FIREBASE_API_KEY);
        firebaseHeaders = await loginInstance._getFirebaseHeaders(FIREBASE_API_KEY);
      } catch (e) {
        console.warn('[Token刷新] 获取 Firebase headers 失败:', e.message);
      }

      // 构建中转请求体
      const workerRequestBody = {
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        api_key: FIREBASE_API_KEY,
        app_check_token: appCheckToken || '',
        firebase_headers: firebaseHeaders
      };

      if (email && password) {
        workerRequestBody.email = email;
        workerRequestBody.password = password;
      }

      // 构建直连 Firebase 官方请求体（form-urlencoded 格式）
      const firebaseDirectUrl = `https://securetoken.googleapis.com/v1/token?key=${FIREBASE_API_KEY}`;
      const firebaseFormBody = `grant_type=refresh_token&refresh_token=${encodeURIComponent(refreshToken)}`;

      // 通过请求队列执行，确保同一时间只有一个请求
      const queuedRequest = getQueuedRequest();

      // ===== 顺序降级：Worker 主域名 → 备用域名1 → 备用域名2 =====
      const WORKER_URL_BACKUP = CONSTANTS.WORKER_URL_BACKUP;
      const WORKER_URL_BACKUP_2 = CONSTANTS.WORKER_URL_BACKUP_2;
      const workerHeaders = {
        'Content-Type': 'application/json',
        'X-Auth-Key': CONSTANTS.WORKER_AUTH_KEY,
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36'
      };

      const channels = [
        {
          name: 'Worker主域名',
          baseUrl: WORKER_URL,
          request: () => queuedRequest(
            () => axios.post(
              `${WORKER_URL}/refresh`,
              workerRequestBody,
              { headers: workerHeaders, timeout: CONFIG.REQUEST_TIMEOUT, proxy: false }
            ),
            `Token刷新(中转)-${email || 'unknown'}`
          )
        },
        ...(WORKER_URL_BACKUP ? [{
          name: 'Worker备用域名1',
          baseUrl: WORKER_URL_BACKUP,
          request: () => queuedRequest(
            () => axios.post(
              `${WORKER_URL_BACKUP}/refresh`,
              workerRequestBody,
              { headers: workerHeaders, timeout: CONFIG.REQUEST_TIMEOUT, proxy: false }
            ),
            `Token刷新(备用1)-${email || 'unknown'}`
          )
        }] : []),
        ...(WORKER_URL_BACKUP_2 ? [{
          name: 'Worker备用域名2',
          baseUrl: WORKER_URL_BACKUP_2,
          request: () => queuedRequest(
            () => axios.post(
              `${WORKER_URL_BACKUP_2}/refresh`,
              workerRequestBody,
              { headers: workerHeaders, timeout: CONFIG.REQUEST_TIMEOUT, proxy: false }
            ),
            `Token刷新(备用2)-${email || 'unknown'}`
          )
        }] : [])
      ];

      // 获取通道冷却管理器（主进程环境）
      let channelCooldown = null;
      try {
        if (typeof window === 'undefined') {
          channelCooldown = require('./channelCooldown');
        }
      } catch (_) { /* 渲染进程或模块不存在，降级为无冷却 */ }

      // 顺序尝试每个通道，成功即返回
      let lastError = null;
      for (const ch of channels) {
        // 429 冷却跳过：该通道近期被限流，直接跳过节省 Worker 调用额度
        if (channelCooldown && ch.baseUrl && channelCooldown.isChannelInCooldown(ch.baseUrl)) {
          console.log(`[Token刷新] ⏭️ 通道 ${ch.name} 在 429 冷却中，跳过`);
          continue;
        }
        try {
          const response = await ch.request();
          console.log(`[Token刷新] 通道 ${ch.name} 成功 [接口: ${response.config?.url}]`);
          return {
            accessToken: response.data.id_token,
            refreshToken: response.data.refresh_token,
            expiresIn: parseInt(response.data.expires_in)
          };
        } catch (err) {
          lastError = err;
          console.log(`[Token刷新] 通道 ${ch.name} 失败: ${err.message} [接口: ${err.config?.url || '未知'}]`);

          // 检测 429 → 标记冷却
          const statusCode = err.response?.status;
          if (channelCooldown && ch.baseUrl && (statusCode === 429 || (err.message && err.message.includes('429')))) {
            channelCooldown.markChannelCooldown(ch.baseUrl);
          }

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
      // 处理网络错误
      if (error.code === 'ENOTFOUND' || error.code === 'ETIMEDOUT' || error.code === 'ECONNREFUSED') {
        throw new Error('无法连接到中转服务器，请检查网络连接或开启代理');
      }

      // 处理429错误（请求过于频繁）
      const statusCode = error.response?.status;
      if (statusCode === 429) {
        // 如果还有重试次数，使用智能等待策略
        if (retryCount < CONFIG.MAX_RETRY_ATTEMPTS) {
          const waitTime = calculateRateLimitWaitTime(error);
          console.warn(`[Token刷新] 遇到429错误（请求过于频繁），将在${Math.ceil(waitTime / 1000)}秒后重试 (${retryCount + 1}/${CONFIG.MAX_RETRY_ATTEMPTS})`);
          await new Promise(resolve => setTimeout(resolve, waitTime));
          return this.getAccessToken(refreshToken, email, password, retryCount + 1);
        } else {
          // 重试次数用尽，返回错误
          throw new Error(`获取 access_token 失败: 请求过于频繁（429），已重试${CONFIG.MAX_RETRY_ATTEMPTS}次仍失败，请稍后再试`);
        }
      }

      // 方案5：处理Cloudflare 1027错误（IP被限制）
      if (statusCode === 1027 || error.response?.data?.error?.code === 1027) {
        const errorMsg = 'Cloudflare 1027错误：IP地址可能被限制访问。建议：\n' +
          '1. 更换IP地址（重启路由器或使用VPN）\n' +
          '2. 使用代理服务器\n' +
          '3. 等待一段时间后重试';
        console.error(`[Token刷新] ${errorMsg}`);
        throw new Error(`获取 access_token 失败: ${errorMsg}`);
      }

      // 其他错误直接抛出
      throw new Error(`获取 access_token 失败: ${error.response?.data?.error?.message || error.message}`);
    }
  },

  /**
   * 查询账号使用情况（订阅类型和积分）
   * 使用简化方式：直接用 JSON 格式请求
   * @param {string} accessToken - 访问令牌
   * @param {number} retryCount - 当前重试次数（内部使用）
   * @param {Object} [devinExtra] - 可选的 Devin 账号扩展信息（学 wf-swap 1.2.8）
   * @param {string} [devinExtra.auth1Token] - x-devin-auth1-token
   * @param {string} [devinExtra.accountId] - x-devin-account-id
   * @param {string} [devinExtra.primaryOrgId] - x-devin-primary-org-id
   */
  async getUsageInfo(accessToken, retryCount = 0, devinExtra) {
    const axios = getAxios();
    const queuedRequest = getQueuedRequest();
    try {
      const isDevinAuthToken = accessToken && accessToken.startsWith('auth1_');
      console.log(`[诊断] 正在发送 GetPlanStatus 请求. Token 长度: ${accessToken ? accessToken.length : 0}, 截取: ${accessToken ? accessToken.substring(0, 15) : 'null'}..., 类型: ${isDevinAuthToken ? '_devin-auth' : 'Firebase'}`);

      // ===== auth1_ Token（_devin-auth）需要先交换为 session token =====
      // Windsurf 的 web-backend gRPC/Connect API 不直接接受 auth1_ Token，
      // 需要先调用 WindsurfPostAuth（protobuf 格式）将 auth1_ Token 交换为 devin-session-token（JWT），
      // 然后用该 session token 查询 GetPlanStatus。
      let queryToken = accessToken; // 最终用于查询的 Token
      if (isDevinAuthToken) {
        console.log(`[查询使用情况] auth1_ Token 需要先交换为 session token...`);
        try {
          // 使用统一的 WindsurfPostAuth 工具模块进行交换（双环境兼容）
          const WindsurfPostAuth =
            (typeof window !== 'undefined' && window.WindsurfPostAuth)
              ? window.WindsurfPostAuth
              : require('./windsurfPostAuth');

          const sessionToken = await WindsurfPostAuth.exchangeSessionToken(accessToken, {
            timeout: CONFIG.REQUEST_TIMEOUT
          });

          if (sessionToken) {
            queryToken = sessionToken;
            console.log(`[查询使用情况] ✅ 获得 session token: ${queryToken.substring(0, 30)}... (${queryToken.length} chars)`);
          }

          if (queryToken === accessToken) {
            console.warn(`[查询使用情况] ⚠️ 未能从 WindsurfPostAuth 响应中提取 session token`);
          }
        } catch (exchangeErr) {
          console.warn(`[查询使用情况] ⚠️ WindsurfPostAuth 交换失败: ${exchangeErr.message}`);
          // 交换失败则返回默认状态
          return {
            planName: 'Unknown',
            dailyQuotaRemainingPercent: null,
            weeklyQuotaRemainingPercent: null,
            dailyQuotaResetAtUnix: null,
            weeklyQuotaResetAtUnix: null,
            billingStrategy: null,
            availablePromptCredits: 0,
            availableFlowCredits: 0,
            monthlyPromptCredits: 0,
            monthlyFlowCredits: 0,
            totalCredits: 0,
            usedCredits: 0,
            usagePercentage: 0,
            expiresAt: null,
            planStart: null,
            planInfo: null,
            authMethod: 'devin-auth',
            querySkipped: true,
            querySkipReason: `WindsurfPostAuth 交换失败: ${exchangeErr.message}`
          };
        }
      }

      // ===== 用 queryToken 查询（Firebase Token 或交换后的 session token）=====
      // 双环境兼容：如果是渲染进程（存在 window），则通过 IPC 代理请求；如果是主进程，则直接使用 axios 发送
      let response;
      if (typeof window !== 'undefined') {
        response = await queuedRequest(
          async () => {
            const ipcResult = await window.ipcRenderer.invoke('proxy-http-request', {
              method: 'POST',
              url: 'https://web-backend.windsurf.com/exa.seat_management_pb.SeatManagementService/GetPlanStatus',
              headers: {
                'Content-Type': 'application/json',
                'Accept': '*/*',
                'connect-protocol-version': '1',
                'Authorization': `Bearer ${queryToken}`,
                'X-Auth-Token': queryToken,
                'x-devin-session-token': queryToken,
                'Origin': 'https://windsurf.com',
                'Referer': 'https://windsurf.com/',
                'User-Agent': 'Windsurf/1.4.2',
                // Devin 账号扩展头：调用方传 devinExtra 时一并下发，提升 Devin 鉴权成功率
                ...(devinExtra && devinExtra.auth1Token ? { 'x-devin-auth1-token': devinExtra.auth1Token } : {}),
                ...(devinExtra && devinExtra.accountId ? { 'x-devin-account-id': devinExtra.accountId } : {}),
                ...(devinExtra && devinExtra.primaryOrgId ? { 'x-devin-primary-org-id': devinExtra.primaryOrgId } : {})
              },
              data: { auth_token: queryToken },
              timeout: CONFIG.REQUEST_TIMEOUT
            });
            if (!ipcResult.ok) {
              const err = new Error(`GetPlanStatus HTTP ${ipcResult.status}`);
              err.response = { status: ipcResult.status, data: ipcResult.data };
              throw err;
            }
            return ipcResult;
          },
          `查询使用情况-${retryCount > 0 ? '重试' : ''}`
        );
      } else {
        response = await queuedRequest(
          async () => {
            const axios = getAxios();
            return await axios.post(
              'https://web-backend.windsurf.com/exa.seat_management_pb.SeatManagementService/GetPlanStatus',
              { auth_token: queryToken },
              {
                headers: {
                  'Content-Type': 'application/json',
                  'Accept': '*/*',
                  'connect-protocol-version': '1',
                  'Authorization': `Bearer ${queryToken}`,
                  'X-Auth-Token': queryToken,
                  'x-devin-session-token': queryToken,
                  'Origin': 'https://windsurf.com',
                  'Referer': 'https://windsurf.com/',
                  'User-Agent': 'Windsurf/1.4.2',
                  ...(devinExtra && devinExtra.auth1Token ? { 'x-devin-auth1-token': devinExtra.auth1Token } : {}),
                  ...(devinExtra && devinExtra.accountId ? { 'x-devin-account-id': devinExtra.accountId } : {}),
                  ...(devinExtra && devinExtra.primaryOrgId ? { 'x-devin-primary-org-id': devinExtra.primaryOrgId } : {})
                },
                timeout: CONFIG.REQUEST_TIMEOUT
              }
            );
          },
          `查询使用情况-${retryCount > 0 ? '重试' : ''}`
        );
      }

      // 解析响应
      const planStatus = response.data.planStatus || response.data;

      // 提取到期时间（Pro账号有planEnd，Free账号没有）
      const expiresAt = planStatus.planEnd || planStatus.expiresAt || null;

      // ===== 新版配额制字段 =====
      // 日配额剩余百分比（0~100）- API 不返回时表示为0（已用完）
      const dailyQuotaRemainingPercent = planStatus.dailyQuotaRemainingPercent ?? (planStatus.weeklyQuotaRemainingPercent !== undefined ? 0 : null);
      // 周配额剩余百分比（0~100）- API 不返回时表示为0（已用完）
      const weeklyQuotaRemainingPercent = planStatus.weeklyQuotaRemainingPercent ?? (planStatus.dailyQuotaRemainingPercent !== undefined ? 0 : null);
      // 日配额下次刷新时间（Unix时间戳，秒）
      const dailyQuotaResetAtUnix = planStatus.dailyQuotaResetAtUnix || null;
      // 周配额下次刷新时间（Unix时间戳，秒）
      const weeklyQuotaResetAtUnix = planStatus.weeklyQuotaResetAtUnix || null;
      // 计费策略（如 BILLING_STRATEGY_QUOTA）
      const billingStrategy = planStatus.planInfo?.billingStrategy || null;

      // ===== 配额上限信息（旧字段，含义已变为月度配额上限） =====
      const availablePromptCredits = planStatus.availablePromptCredits || 0;
      const availableFlowCredits = planStatus.availableFlowCredits || 0;
      const monthlyPromptCredits = planStatus.planInfo?.monthlyPromptCredits || 0;
      const monthlyFlowCredits = planStatus.planInfo?.monthlyFlowCredits || 0;
      // 超额余额（微美元）
      const overageBalanceMicros = planStatus.overageBalanceMicros !== undefined ? Number(planStatus.overageBalanceMicros) : undefined;

      // 兼容旧版：计算总积分（现在实际是配额上限）
      const totalCredits = Math.round(availablePromptCredits / 100) + Math.round(availableFlowCredits / 100);

      return {
        planName: planStatus.planInfo?.planName || 'Free',
        // 配额百分比（新版核心字段）
        dailyQuotaRemainingPercent: dailyQuotaRemainingPercent,
        weeklyQuotaRemainingPercent: weeklyQuotaRemainingPercent,
        dailyQuotaResetAtUnix: dailyQuotaResetAtUnix,
        weeklyQuotaResetAtUnix: weeklyQuotaResetAtUnix,
        billingStrategy: billingStrategy,
        // 配额上限
        availablePromptCredits: availablePromptCredits,
        availableFlowCredits: availableFlowCredits,
        monthlyPromptCredits: monthlyPromptCredits,
        monthlyFlowCredits: monthlyFlowCredits,
        // 超额余额
        overageBalanceMicros: overageBalanceMicros,
        // 兼容旧版
        totalCredits: totalCredits,
        usedCredits: 0,
        usagePercentage: 0,
        // 套餐时间
        expiresAt: expiresAt,
        planStart: planStatus.planStart || null,
        planInfo: planStatus.planInfo || null
      };
    } catch (error) {
      // 处理429错误（请求过于频繁）
      const statusCode = error.response?.status;
      if (statusCode === 429) {
        // 如果还有重试次数，使用智能等待策略
        if (retryCount < CONFIG.MAX_RETRY_ATTEMPTS) {
          const waitTime = calculateRateLimitWaitTime(error);
          console.warn(`[查询使用情况] 遇到429错误（请求过于频繁），将在${Math.ceil(waitTime / 1000)}秒后重试 (${retryCount + 1}/${CONFIG.MAX_RETRY_ATTEMPTS})`);
          await new Promise(resolve => setTimeout(resolve, waitTime));
          return this.getUsageInfo(accessToken, retryCount + 1, devinExtra);
        } else {
          // 重试次数用尽，返回错误
          throw new Error(`查询使用情况失败: 请求过于频繁（429），已重试${CONFIG.MAX_RETRY_ATTEMPTS}次仍失败，请稍后再试`);
        }
      }

      // 方案5：处理Cloudflare 1027错误（IP被限制）
      if (statusCode === 1027 || error.response?.data?.error?.code === 1027) {
        const errorMsg = 'Cloudflare 1027错误：IP地址可能被限制访问。建议：\n' +
          '1. 更换IP地址（重启路由器或使用VPN）\n' +
          '2. 使用代理服务器\n' +
          '3. 等待一段时间后重试';
        console.error(`[查询使用情况] ${errorMsg}`);
        throw new Error(`查询使用情况失败: ${errorMsg}`);
      }

      // 查询失败，返回错误状态而不是假数据
      let detailedMsg = error.message;
      if (error.response && error.response.data) {
        detailedMsg += ` | Payload: ${JSON.stringify(error.response.data)}`;
      }
      console.warn('查询使用情况失败:', detailedMsg);
      throw new Error(`查询使用情况失败: ${detailedMsg}`);
    }
  },

  /**
   * 查询单个账号的完整信息
   */
  async queryAccount(account, options = {}) {
    try {
      // ===== 积分查询缓存机制（节省 API 额度） =====
      // 积分/配额数据短期内不会变化，1小时内的数据可以直接复用
      const CREDITS_CACHE_TTL = 60 * 60 * 1000; // 1小时缓存有效期
      const forceRefresh = options && options.force === true;

      if (!forceRefresh && account.queryUpdatedAt && account.type) {
        const lastQueryTime = new Date(account.queryUpdatedAt).getTime();
        const cacheAge = Date.now() - lastQueryTime;

        if (cacheAge < CREDITS_CACHE_TTL) {
          const cacheAgeMinutes = Math.round(cacheAge / 1000 / 60);
          console.log(`[queryAccount] 账号 ${account.email} 积分缓存有效 (${cacheAgeMinutes}分钟前更新)，跳过 API 请求`);
          return {
            success: true,
            cached: true,
            planName: account.type || '-',
            dailyQuotaRemainingPercent: account.dailyQuotaRemainingPercent,
            weeklyQuotaRemainingPercent: account.weeklyQuotaRemainingPercent,
            dailyQuotaResetAtUnix: account.dailyQuotaResetAtUnix,
            weeklyQuotaResetAtUnix: account.weeklyQuotaResetAtUnix,
            billingStrategy: account.billingStrategy,
            availablePromptCredits: account.availablePromptCredits || 0,
            availableFlowCredits: account.availableFlowCredits || 0,
            monthlyPromptCredits: account.monthlyPromptCredits || 0,
            monthlyFlowCredits: account.monthlyFlowCredits || 0,
            overageBalanceMicros: account.overageBalanceMicros,
            totalCredits: account.credits || 0,
            usedCredits: account.usedCredits || 0,
            usagePercentage: account.usage || 0,
            expiresAt: account.expiresAt || null,
            planStart: account.planStart || null,
            planInfo: account.planInfo || null
          };
        }
      }

      // 检查是否有 refreshToken（没有的话看是否能用邮箱密码登录）
      let forceReLogin = false;
      if (!account.refreshToken) {
        if (account.email && account.password) {
          // 没有 refreshToken 但有邮箱密码，标记强制重新登录
          console.log(`[queryAccount] 账号 ${account.email} 无 refreshToken，将使用邮箱密码登录`);
          forceReLogin = true;
        } else {
          return {
            success: false,
            error: '账号缺少 refreshToken 且无邮箱密码',
            planName: 'Unknown',
            usedCredits: 0,
            totalCredits: 0
          };
        }
      }

      let accessToken;
      let newTokenData = null;
      let needReLogin = false; // 标记是否需要重新登录

      // 优化: 如果本地有 idToken 且未过期,直接使用,避免每次都刷新
      // 方案4：仅在Token接近过期时（过期前10分钟）才刷新，减少刷新频率
      const now = Date.now();
      const hasToken = account.idToken && account.idTokenExpiresAt;
      const tokenExpired = !hasToken || now >= account.idTokenExpiresAt;

      // 计算Token剩余有效时间
      const timeUntilExpiry = hasToken ? (account.idTokenExpiresAt - now) : 0;
      // 仅在Token接近过期（剩余时间少于缓冲时间）时才刷新
      const shouldRefresh = tokenExpired || (hasToken && timeUntilExpiry < CONFIG.TOKEN_REFRESH_BUFFER);

      // 如果强制重新登录（无 refreshToken），直接走登录流程
      if (forceReLogin) {
        console.log(`[queryAccount] 账号 ${account.email} 无 refreshToken，强制使用邮箱密码登录`);
        needReLogin = true;
      } else if (shouldRefresh) {
        // Token 不存在、已过期或接近过期,需要刷新
        try {
          if (tokenExpired) {
            console.log(`[Token刷新] 账号 ${account.email} 的Token已过期，正在刷新...`);
          } else {
            const remainingMinutes = Math.round(timeUntilExpiry / 1000 / 60);
            console.log(`[Token刷新] 账号 ${account.email} 的Token将在${remainingMinutes}分钟后过期，提前刷新...`);
          }
          const tokenData = await this.getAccessToken(account.refreshToken, account.email, account.password);

          if (!tokenData || !tokenData.accessToken) {
            throw new Error('刷新Token失败：返回的Token为空');
          }

          accessToken = tokenData.accessToken;
          // 保存新 Token 信息,用于后续更新到本地
          newTokenData = {
            idToken: tokenData.accessToken,
            idTokenExpiresAt: now + (tokenData.expiresIn * 1000),
            refreshToken: tokenData.refreshToken
          };
          console.log(`[Token刷新] 账号 ${account.email} Token刷新成功`);
        } catch (error) {
          console.error(`[Token刷新] 账号 ${account.email} Token刷新失败:`, error);

          // 如果是429错误且重试失败，使用智能等待策略
          if (error.message.includes('请求过于频繁（429）')) {
            // 尝试从错误对象中获取响应头信息
            const waitTime = error.response ? calculateRateLimitWaitTime(error) : CONFIG.RATE_LIMIT_MIN_WAIT;
            console.warn(`[Token刷新] 账号 ${account.email} 遇到429错误，将在${Math.ceil(waitTime / 1000)}秒后继续处理下一个账号`);
            // 等待一段时间，避免继续触发429错误
            await new Promise(resolve => setTimeout(resolve, waitTime));
            throw new Error(`刷新Token失败: ${error.message}`);
          }

          // refreshToken 过期或失效，标记需要重新登录
          if (error.message.includes('TOKEN_EXPIRED') ||
            error.message.includes('INVALID_REFRESH_TOKEN') ||
            error.message.includes('获取 access_token 失败')) {
            console.log(`[Token刷新] RefreshToken已过期，尝试使用邮箱密码重新获取...`);
            needReLogin = true;
          } else {
            // 其他错误（网络错误、超时等）
            throw new Error(`刷新Token失败: ${error.message}`);
          }
        }
      } else {
        // Token 未过期,直接使用本地的
        accessToken = account.idToken;
        console.log(`[Token使用] 账号 ${account.email} 使用本地Token（${Math.round((account.idTokenExpiresAt - now) / 1000 / 60)}分钟后过期）`);
      }

      // 如果需要重新登录（RefreshToken过期）
      if (needReLogin) {
        if (!account.email || !account.password) {
          const errorMsg = 'RefreshToken已过期，但账号缺少邮箱或密码，无法自动重新获取Token';
          console.error(`[重新登录] ${errorMsg}`);
          throw new Error(errorMsg);
        }

        try {
          console.log(`[重新登录] 使用邮箱密码重新获取Token: ${account.email}`);
          console.log(`[重新登录] 邮箱: ${account.email}, 密码长度: ${account.password?.length || 0}`);

          // 使用IPC调用主进程获取Token（渲染进程不能直接require主进程模块）
          console.log(`[重新登录] 尝试获取Token...`);
          let loginResult;
          if (typeof window !== 'undefined') {
            loginResult = await window.ipcRenderer.invoke('get-account-token', {
              email: account.email,
              password: account.password
            });
          } else {
            const AccountLogin = require('./accountLogin');
            const loginBot = new AccountLogin();
            const res = await loginBot.loginAndGetTokens({ email: account.email, password: account.password }, (msg) => console.log(`[Token获取] ${msg}`));
            if (res.success && res.account) {
              loginResult = {
                success: true,
                account: JSON.parse(JSON.stringify(res.account))
              };
            } else {
              loginResult = { success: false, error: res.error || '登录失败' };
            }
          }

          console.log(`[重新登录] IPC返回结果:`, loginResult?.success ? '成功' : '失败');

          if (!loginResult || !loginResult.success) {
            const errorDetail = loginResult?.error || '重新登录失败：IPC调用失败';
            console.error(`[重新登录] IPC返回错误:`, errorDetail);
            console.error(`[重新登录] 完整响应:`, loginResult);
            throw new Error(errorDetail);
          }

          if (!loginResult.account || !loginResult.account.idToken) {
            throw new Error('重新登录失败：返回的Token为空');
          }

          accessToken = loginResult.account.idToken;
          newTokenData = {
            idToken: loginResult.account.idToken,
            idTokenExpiresAt: loginResult.account.idTokenExpiresAt,
            refreshToken: loginResult.account.refreshToken,
            apiKey: loginResult.account.apiKey,
            name: loginResult.account.name,
            apiServerUrl: loginResult.account.apiServerUrl
          };

          console.log(`[重新登录] 账号 ${account.email} 重新获取Token成功`);
          console.log(`[重新登录] 新Token信息:`, {
            hasIdToken: !!newTokenData.idToken,
            hasRefreshToken: !!newTokenData.refreshToken,
            hasApiKey: !!newTokenData.apiKey
          });
        } catch (error) {
          console.error(`[重新登录] 账号 ${account.email} 重新获取Token失败:`, error);
          console.error(`[重新登录] 错误详情:`, {
            message: error.message,
            stack: error.stack
          });
          throw new Error(`重新获取Token失败: ${error.message}`);
        }
      }

      // 验证Token是否有效
      if (!accessToken) {
        throw new Error('Token无效：accessToken为空');
      }

      // 2. 查询使用情况
      try {
        // 携带 Devin 账号扩展头（学 wf-swap 1.2.8）：仅当账号有相关字段时才下发
        const devinExtra = (account && (account.devinAuth1Token || account.devinAccountId || account.devinPrimaryOrgId))
          ? { auth1Token: account.devinAuth1Token, accountId: account.devinAccountId, primaryOrgId: account.devinPrimaryOrgId }
          : undefined;
        const usageInfo = await this.getUsageInfo(accessToken, 0, devinExtra);

        // ===== Devin Extra 余额查询（学 wf-dialog-mcp 5.9.58） =====
        // 标准 GetPlanStatus JSON 响应中 overageBalanceMicros 可能缺失或为 0，
        // 需要额外调 app.devin.ai 的 billing 接口拿到真实 Extra 余额并覆盖
        const auth1Token = (account && (account.devinAuth1Token || account.devin_auth1_token || account.refreshToken || ''));
        const hasAuth1 = auth1Token && typeof auth1Token === 'string' && auth1Token.startsWith('auth1_');
        if (hasAuth1) {
          try {
            // DevinAutomation 由 <script> 标签加载为全局 const，在 Node.js 中使用 require
            let DevinAuto;
            if (typeof DevinAutomation !== 'undefined') {
              DevinAuto = DevinAutomation;
            } else {
              DevinAuto = require('./devinAutomation');
            }
            const orgId = account.devinPrimaryOrgId || account.devin_primary_org_id || account.cachedDevinPrimaryOrgId;
            let resolvedOrgId = orgId;
            if (!resolvedOrgId || !resolvedOrgId.startsWith('org-')) {
              try {
                const orgInfo = await DevinAuto.resolveOrg(auth1Token, orgId);
                resolvedOrgId = orgInfo.orgId;
              } catch (_orgErr) {
                console.warn(`[Devin Extra] 解析 orgId 失败: ${_orgErr.message}`);
              }
            }
            if (resolvedOrgId) {
              const credit = await DevinAuto.checkCreditStatus(auth1Token, resolvedOrgId);
              if (credit && typeof credit.overageBalanceMicros === 'number') {
                // Devin Extra 有值就优先使用（负值=超额消费，正值=有余额）
                const currentMicros = Number(usageInfo.overageBalanceMicros) || 0;
                const devinMicros = Number(credit.overageBalanceMicros) || 0;
                usageInfo.overageBalanceMicros = (devinMicros !== 0) ? devinMicros : currentMicros;
                console.log(`[Devin Extra] ${account.email} 余额: $${(usageInfo.overageBalanceMicros / 1000000).toFixed(2)} (API=$${(currentMicros / 1000000).toFixed(2)}, Devin=$${(devinMicros / 1000000).toFixed(2)})`);
              }
            }
          } catch (devinErr) {
            console.warn(`[Devin Extra] ${account.email} 查询失败（不影响主流程）: ${devinErr.message}`);
          }
        }

        // 计算使用百分比
        if (usageInfo.totalCredits > 0) {
          usageInfo.usagePercentage = Math.round((usageInfo.usedCredits / usageInfo.totalCredits) * 100);
        }

        // 异步触发 Analytics 深度数据采集（fire-and-forget，不阻塞主流程）
        try {
          const analyticsService = typeof window !== 'undefined' && window.AnalyticsService
            ? window.AnalyticsService
            : require('./analyticsService');
          analyticsService.collectForAccount(accessToken, account.email).catch(() => {});
        } catch (_) { /* 模块不存在时静默跳过 */ }

        return {
          success: true,
          ...usageInfo,
          // 如果刷新了 Token,返回新的 Token 信息
          ...(newTokenData && { newTokenData })
        };
      } catch (error) {
        // 如果是401错误，可能是Token刷新后仍然无效，尝试重新登录
        // 但如果当前 Token 就是 auth1_ 格式（_devin-auth），重新登录也只能拿到同样的 auth1_ Token，不要重试
        const isCurrentDevinAuth = accessToken && accessToken.startsWith('auth1_');
        if ((error.message.includes('401') || error.message.includes('Unauthorized')) && !needReLogin && !isCurrentDevinAuth) {
          console.log(`[401错误] Token验证失败，尝试重新登录: ${account.email}`);
          console.log(`[401错误] 当前使用的Token长度: ${accessToken?.length || 0}`);

          if (!account.email || !account.password) {
            console.error(`[401错误] 账号缺少邮箱或密码，无法重新登录`);
            throw new Error('Token验证失败（401），账号缺少邮箱或密码，无法自动重新获取Token');
          }

          try {
            console.log(`[401重试] 开始重新登录: ${account.email}`);

            // 使用IPC调用主进程获取Token（渲染进程不能直接require主进程模块）
            console.log(`[401重试] 尝试获取Token...`);
            let loginResult;
            if (typeof window !== 'undefined') {
              loginResult = await window.ipcRenderer.invoke('get-account-token', {
                email: account.email,
                password: account.password
              });
            } else {
              const AccountLogin = require('./accountLogin');
              const loginBot = new AccountLogin();
              const res = await loginBot.loginAndGetTokens({ email: account.email, password: account.password }, (msg) => console.log(`[Token获取] ${msg}`));
              if (res.success && res.account) {
                loginResult = {
                  success: true,
                  account: JSON.parse(JSON.stringify(res.account))
                };
              } else {
                loginResult = { success: false, error: res.error || '登录失败' };
              }
            }

            console.log(`[401重试] IPC返回结果:`, loginResult?.success ? '成功' : '失败');

            if (!loginResult || !loginResult.success) {
              const errorDetail = loginResult?.error || '重新登录失败：IPC调用失败';
              console.error(`[401重试] IPC返回错误:`, errorDetail);
              console.error(`[401重试] 完整响应:`, loginResult);
              throw new Error(errorDetail);
            }

            if (!loginResult.account || !loginResult.account.idToken) {
              throw new Error('重新登录失败：返回的Token为空');
            }

            // 检查新 Token 是否仍然是 auth1_ 格式，如果是则放弃重试
            if (loginResult.account.idToken.startsWith('auth1_')) {
              console.log(`[401重试] 重新登录后仍是 auth1_ Token（_devin-auth 账号），无法查询积分`);
              // 返回默认状态而非抛错
              return {
                success: true,
                planName: 'Unknown',
                totalCredits: 0,
                usedCredits: 0,
                usagePercentage: 0,
                authMethod: 'devin-auth',
                querySkipped: true,
                querySkipReason: '_devin-auth 账号暂不支持积分查询',
                newTokenData: {
                  idToken: loginResult.account.idToken,
                  idTokenExpiresAt: loginResult.account.idTokenExpiresAt,
                  refreshToken: loginResult.account.refreshToken,
                  apiKey: loginResult.account.apiKey,
                  name: loginResult.account.name,
                  apiServerUrl: loginResult.account.apiServerUrl
                }
              };
            }

            console.log(`[401重试] 使用新Token重试查询...`);
            // 使用新Token重试，沿用 Devin 扩展头（重新登录后 loginResult.account 可能已带新值）
            const retryDevinExtra = (loginResult.account.devinAuth1Token || loginResult.account.devinAccountId || loginResult.account.devinPrimaryOrgId)
              ? { auth1Token: loginResult.account.devinAuth1Token, accountId: loginResult.account.devinAccountId, primaryOrgId: loginResult.account.devinPrimaryOrgId }
              : undefined;
            const retryUsageInfo = await this.getUsageInfo(loginResult.account.idToken, 0, retryDevinExtra);
            console.log(`[401重试] 查询成功`);

            // Devin Extra 余额查询（401 重试路径）
            const retryAuth1 = (loginResult.account.devinAuth1Token || loginResult.account.devin_auth1_token || loginResult.account.refreshToken || '');
            const retryHasAuth1 = retryAuth1 && typeof retryAuth1 === 'string' && retryAuth1.startsWith('auth1_');
            if (retryHasAuth1) {
              try {
                // DevinAutomation 由 <script> 标签加载为全局 const，在 Node.js 中使用 require
                let DevinAuto;
                if (typeof DevinAutomation !== 'undefined') {
                  DevinAuto = DevinAutomation;
                } else {
                  DevinAuto = require('./devinAutomation');
                }
                const retryOrgId = loginResult.account.devinPrimaryOrgId || loginResult.account.devin_primary_org_id || loginResult.account.cachedDevinPrimaryOrgId;
                let resolvedRetryOrg = retryOrgId;
                if (!resolvedRetryOrg || !resolvedRetryOrg.startsWith('org-')) {
                  try { resolvedRetryOrg = (await DevinAuto.resolveOrg(retryAuth1, retryOrgId)).orgId; } catch (_) {}
                }
                if (resolvedRetryOrg) {
                  const retryCredit = await DevinAuto.checkCreditStatus(retryAuth1, resolvedRetryOrg);
                  if (retryCredit && retryCredit.overageBalanceMicros !== undefined) {
                    const cur = Number(retryUsageInfo.overageBalanceMicros) || 0;
                    const dev = Number(retryCredit.overageBalanceMicros) || 0;
                    retryUsageInfo.overageBalanceMicros = Math.max(cur, dev);
                    console.log(`[Devin Extra 401重试] ${account.email} 余额: $${(retryUsageInfo.overageBalanceMicros / 1000000).toFixed(2)}`);
                  }
                }
              } catch (dErr) {
                console.warn(`[Devin Extra 401重试] 查询失败: ${dErr.message}`);
              }
            }

            if (retryUsageInfo.totalCredits > 0) {
              retryUsageInfo.usagePercentage = Math.round((retryUsageInfo.usedCredits / retryUsageInfo.totalCredits) * 100);
            }

            return {
              success: true,
              ...retryUsageInfo,
              newTokenData: {
                idToken: loginResult.account.idToken,
                idTokenExpiresAt: loginResult.account.idTokenExpiresAt,
                refreshToken: loginResult.account.refreshToken,
                apiKey: loginResult.account.apiKey,
                name: loginResult.account.name,
                apiServerUrl: loginResult.account.apiServerUrl
              }
            };
          } catch (retryError) {
            console.error(`[401重试] 重新登录失败:`, retryError);
            console.error(`[401重试] 错误详情:`, {
              message: retryError.message,
              stack: retryError.stack
            });
            throw new Error(`Token验证失败（401），自动重新获取Token失败: ${retryError.message}`);
          }
        }
        throw error;
      }
    } catch (error) {
      console.error(`查询账号 ${account.email} 失败:`, error);
      return {
        success: false,
        error: error.message,
        planName: 'Error',
        usedCredits: 0,
        totalCredits: 0,
        usagePercentage: 0
      };
    }
  },

  /**
   * 批量查询所有账号（带并发度控制）
   * P2-8: 从纯串行改为并发，默认 3 路并发，大幅降低批量查询耗时
   * 
   * @param {Array} accounts - 账号列表
   * @param {Function} progressCallback - 进度回调函数 (current, total)
   * @param {number} concurrency - 最大并发数，默认 3
   */
  async queryAllAccounts(accounts, progressCallback, concurrency = 5) {
    const results = new Array(accounts.length).fill(null);
    let completedCount = 0;

    // 内联并发限制器（避免引入外部依赖 p-limit）
    const runWithConcurrencyLimit = async (tasks, limit) => {
      const executing = new Set();

      for (let i = 0; i < tasks.length; i++) {
        const task = tasks[i]();

        executing.add(task);
        task.finally(() => executing.delete(task));

        // 达到并发上限时等待任一完成
        if (executing.size >= limit) {
          await Promise.race(executing);
        }
      }

      // 等待所有剩余任务完成
      await Promise.all(executing);
    };

    // 构建任务列表
    const tasks = accounts.map((account, index) => () => {
      return (async () => {
        try {
          const result = await this.queryAccount(account);
          results[index] = {
            email: account.email,
            ...result
          };

          if (!result.success) {
            console.error(`[账号查询] ${account.email} - ${result.error}`);
          }
        } catch (error) {
          console.error(`[账号查询] ${account.email} - ${error.message}`);
          results[index] = {
            email: account.email,
            success: false,
            error: error.message,
            planName: 'Error',
            usedCredits: 0,
            totalCredits: 0,
            usagePercentage: 0
          };
        } finally {
          completedCount++;
          // 调用进度回调
          if (progressCallback) {
            progressCallback(completedCount, accounts.length);
          }
        }

        // 每个请求之间加小延迟，避免触发 429
        // 比串行少很多（串行 4s，并发 1.5s，因为有多路分摊）
        const lastResult = results[index];
        const hasRateLimitError = lastResult?.error && (
          lastResult.error.includes('429') ||
          lastResult.error.includes('请求过于频繁')
        );
        if (hasRateLimitError) {
          // 遇到 429 则长等，给其他并发路也降速
          const delay = CONFIG.RATE_LIMIT_MIN_WAIT || 60000;
          console.warn(`[账号查询] 检测到429错误，延迟${Math.ceil(delay / 1000)}秒`);
          await new Promise(resolve => setTimeout(resolve, delay));
        } else if (index < accounts.length - 1) {
          // 正常情况短延迟
          await new Promise(resolve => setTimeout(resolve, 1500));
        }
      })();
    });

    // 执行并发查询
    console.log(`[账号查询] 开始并发查询 ${accounts.length} 个账号 (并发度: ${concurrency})`);
    await runWithConcurrencyLimit(tasks, concurrency);
    console.log(`[账号查询] 并发查询完成`);

    return results;
  }
};

// 导出模块
if (typeof module !== 'undefined' && module.exports) {
  module.exports = AccountQuery;
}

// 全局函数（用于 HTML 调用）- 封装到命名空间
if (typeof window !== 'undefined') {
  window.AccountQuery = AccountQuery;

  // 查询状态管理（挂载到window上，供 tokenGetter.js 等其他模块检查防重复）
  // 注：原 timer 字段配套的自动定时查询逻辑已移除，仅保留 isQuerying 用于手动批量刷新去重
  const QueryState = {
    isQuerying: false
  };
  window.QueryState = QueryState;

  /**
   * 更新单个账号的 UI 显示（已废弃，现在通过重新加载列表更新）
   * 保留此函数以防其他地方调用
   * @returns {Boolean} 是否成功更新
   */
  function updateAccountUI(email, usageInfo) {
    // 使用data-email属性精确查找
    const row = document.querySelector(`.account-item[data-email="${email}"]`);

    if (!row) {
      console.warn(`[UI更新] 未找到邮箱为 ${email} 的账号行`);
      return false;
    }

    try {
      // 更新订阅类型
      const typeElement = row.querySelector('.acc-col-type');
      if (typeElement) {
        typeElement.textContent = usageInfo.planName || 'Free';

        // 根据套餐类型设置颜色
        if (usageInfo.planName === 'Pro') {
          typeElement.style.color = '#007aff';
        } else if (usageInfo.planName === 'Free') {
          typeElement.style.color = '#86868b';
        } else {
          typeElement.style.color = '#ff3b30';
        }
      }

      // 更新积分信息
      const creditsElement = row.querySelector('.acc-col-credits');
      if (creditsElement) {
        if (usageInfo.success) {
          creditsElement.textContent = `${usageInfo.usedCredits}/${usageInfo.totalCredits}`;

          // 根据使用率设置颜色
          if (usageInfo.usagePercentage >= 80) {
            creditsElement.style.color = '#ff3b30';
          } else if (usageInfo.usagePercentage >= 50) {
            creditsElement.style.color = '#ff9500';
          } else {
            creditsElement.style.color = '#34c759';
          }
        } else {
          creditsElement.textContent = '查询失败';
          creditsElement.style.color = '#ff3b30';
        }
      }

      // 更新使用率
      const usageElement = row.querySelector('.acc-col-usage');
      if (usageElement) {
        if (usageInfo.success) {
          usageElement.textContent = `${usageInfo.usagePercentage}%`;

          // 根据使用率设置颜色
          if (usageInfo.usagePercentage >= 80) {
            usageElement.style.color = '#ff3b30';
          } else if (usageInfo.usagePercentage >= 50) {
            usageElement.style.color = '#ff9500';
          } else {
            usageElement.style.color = '#34c759';
          }
        } else {
          usageElement.textContent = '-';
          usageElement.style.color = '#86868b';
        }
      }

      console.log(`[UI更新] 已更新 ${email} 的显示`);
      return true;
    } catch (error) {
      console.error(`[UI更新] 更新 ${email} 失败:`, error);
      return false;
    }
  }

  // 自动定时查询逻辑已按用户要求整体移除（startAutoQuery/stopAutoQuery/restartAutoQuery/
  // getQueryIntervalFromConfig/isAutoQueryEnabled + DOMContentLoaded 启动 + beforeunload 清理）。
  // 设置面板的"自动刷新"复选框 UI 保留，但勾选已不再绑定任何后台行为。

  // 立即验证模块是否正确导出
  console.log('[AccountQuery] 模块已加载到 window.AccountQuery');
  console.log('[AccountQuery] 可用方法:', Object.keys(AccountQuery));
}
