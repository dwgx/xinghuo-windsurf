/**
 * 授权管理模块
 * 负责机器码生成、授权验证、限制检查等功能
 * 参考demo2项目的实现逻辑
 */

// 在Node.js环境和Electron渲染进程中都可以使用
// 使用 nodeCrypto 避免与浏览器全局 crypto 对象冲突
let os, nodeCrypto;
try {
  os = require('os');
  nodeCrypto = require('crypto');
} catch (e) {
  // 如果require失败（在浏览器环境中），尝试从全局获取
  console.warn('无法加载Node.js模块，授权管理功能可能受限');
}

const MembershipManager = {
  // 授权类型常量
  MEMBERSHIP_TYPE: {
    NORMAL: 'normal',      // 普通用户
    VIP: 'vip'             // 高级授权
  },

  // 普通用户限制常量
  LIMITS: {
    NORMAL: {
      REGISTER_PER_DAY: 20,      // 每天最多注册账号数
      BIND_CARD_PER_DAY: 10,      // 每天最多绑卡数
      AI_PROMPT_MAX: 10          // AI提示词最多创建数
    },
    VIP: {
      REGISTER_PER_DAY: -1,      // -1表示无限制
      BIND_CARD_PER_DAY: -1,     // -1表示无限制
      AI_PROMPT_MAX: -1          // -1表示无限制
    }
  },

  // 缓存机器码，避免重复获取
  _cachedMachineId: null,

  /**
   * 通过WMIC命令获取硬件信息（仅Windows）
   * @param {string} command - WMIC命令
   * @returns {string} 命令输出或空字符串
   */
  _execWmicCommand(command) {
    try {
      const { execSync } = require('child_process');
      const result = execSync(command, {
        encoding: 'utf-8',
        timeout: 5000,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe']
      });
      // 解析输出，移除表头和空行
      const lines = result.split('\n').map(l => l.trim()).filter(l => l && l !== '');
      // 返回第二行（第一行是表头）
      return lines.length > 1 ? lines[1] : (lines[0] || '');
    } catch (e) {
      console.warn(`[机器码] WMIC命令执行失败: ${command}`, e.message);
      return '';
    }
  },

  /**
   * 生成固定机器码（稳定版 - 只使用硬件信息）
   * 使用底层硬件信息（CPU ID、BIOS序列号、主板序列号、硬盘序列号）生成唯一ID
   * 确保同一设备ID绝对稳定，不受任何外部因素影响：
   * - 不使用MAC地址（网络变化会改变）
   * - 不使用主机名（可能随网络环境变化）
   * - 不使用用户目录（可能变化）
   * - 只使用物理硬件序列号和系统架构
   * 
   * 重要：机器码生成后会持久化保存，后续直接从配置文件读取，不再重新生成
   * 
   * 注意：此方法只能在Node.js环境（主进程）中使用
   * 在渲染进程中应通过IPC调用主进程的get-machine-id获取
   * @returns {string|null} 设备唯一标识（32字符MD5哈希），在浏览器环境返回null
   */
  /**
   * 生成固定机器码（稳定版 - 硬件信息 + 随机UUID）
   * 
   * 核心原则：硬件信息 + 随机UUID 双重保障唯一性
   * - 硬件信息：作为设备特征（可能相同，不可靠）
   * - 随机UUID：确保绝对唯一（首次生成后持久化）
   * 
   * 注意：此方法只能在Node.js环境（主进程）中使用
   * 在渲染进程中应通过IPC调用主进程的get-machine-id获取
   * @returns {string|null} 设备唯一标识（32字符MD5哈希），在浏览器环境返回null
   */
  getMachineId() {
    // 如果已缓存，直接返回（同一进程内机器码不会变化）
    if (this._cachedMachineId) {
      return this._cachedMachineId;
    }

    // 在浏览器环境中，不直接生成机器码，应通过IPC获取
    if (typeof window !== 'undefined' && (!os || !nodeCrypto)) {
      return null;
    }

    if (!os || !nodeCrypto) {
      console.error('授权管理模块的getMachineId方法需要Node.js环境');
      return null;
    }

    try {
      // 组合硬件信息 + 随机UUID 生成唯一标识
      const components = [];
      const platform = os.platform();

      // ========== Windows 平台：使用 WMIC 获取硬件信息 ==========
      if (platform === 'win32') {
        // 1. CPU ProcessorId
        const cpuId = this._execWmicCommand('wmic cpu get ProcessorId');
        if (cpuId && cpuId !== 'ProcessorId') {
          components.push(`cpu:${cpuId}`);
          console.log(`[机器码] CPU ID: ${cpuId.substring(0, 8)}...`);
        }

        // 2. BIOS序列号
        const biosSerial = this._execWmicCommand('wmic bios get SerialNumber');
        if (biosSerial && biosSerial !== 'SerialNumber' && biosSerial !== 'To Be Filled By O.E.M.') {
          components.push(`bios:${biosSerial}`);
          console.log(`[机器码] BIOS序列号: ${biosSerial.substring(0, 8)}...`);
        }

        // 3. 主板序列号
        const boardSerial = this._execWmicCommand('wmic baseboard get SerialNumber');
        if (boardSerial && boardSerial !== 'SerialNumber' && boardSerial !== 'To Be Filled By O.E.M.') {
          components.push(`board:${boardSerial}`);
          console.log(`[机器码] 主板序列号: ${boardSerial.substring(0, 8)}...`);
        }

        // 4. 硬盘序列号
        const diskSerial = this._execWmicCommand('wmic diskdrive get SerialNumber');
        if (diskSerial && diskSerial !== 'SerialNumber') {
          components.push(`disk:${diskSerial}`);
          console.log(`[机器码] 硬盘序列号: ${diskSerial.substring(0, 8)}...`);
        }
      }
      // ========== macOS 平台 ==========
      else if (platform === 'darwin') {
        try {
          const { execSync } = require('child_process');
          const hardwareUUID = execSync('system_profiler SPHardwareDataType | grep "Hardware UUID"', {
            encoding: 'utf-8', timeout: 5000
          }).trim().split(':')[1]?.trim() || '';
          if (hardwareUUID) {
            components.push(`uuid:${hardwareUUID}`);
          }
          const serialNumber = execSync('system_profiler SPHardwareDataType | grep "Serial Number"', {
            encoding: 'utf-8', timeout: 5000
          }).trim().split(':')[1]?.trim() || '';
          if (serialNumber) {
            components.push(`serial:${serialNumber}`);
          }
        } catch (e) {
          console.warn('[机器码] macOS硬件信息获取失败:', e.message);
        }
      }
      // ========== Linux 平台 ==========
      else {
        try {
          const fs = require('fs');
          if (fs.existsSync('/etc/machine-id')) {
            const machineId = fs.readFileSync('/etc/machine-id', 'utf-8').trim();
            if (machineId) components.push(`mid:${machineId}`);
          }
          if (fs.existsSync('/sys/class/dmi/id/product_uuid')) {
            const productUuid = fs.readFileSync('/sys/class/dmi/id/product_uuid', 'utf-8').trim();
            if (productUuid) components.push(`uuid:${productUuid}`);
          }
        } catch (e) {
          console.warn('[机器码] Linux硬件信息获取失败:', e.message);
        }
      }

      // 添加系统平台信息
      components.push(`sys:${platform}-${os.arch()}`);

      // ========== 核心改进：始终添加随机UUID因子确保唯一性 ==========
      // 无论硬件信息是否获取成功，都添加一个随机UUID
      // 这确保即使硬件信息完全相同的设备也能生成不同的机器码
      const randomUUID = nodeCrypto.randomUUID ? nodeCrypto.randomUUID() : nodeCrypto.randomBytes(16).toString('hex');
      components.push(`rand:${randomUUID}`);
      console.log(`[机器码] 添加随机UUID因子确保唯一性`);

      console.log(`[机器码] 使用了 ${components.length} 个组件（含随机UUID）`);

      // 合并并生成MD5哈希
      const combined = components.join('|');
      const machineId = nodeCrypto.createHash('md5').update(combined, 'utf8').digest('hex');

      console.log(`[授权管理] 设备ID已生成: ${machineId.substring(0, 8)}...${machineId.substring(machineId.length - 4)}`);

      // 缓存机器码
      this._cachedMachineId = machineId;

      return machineId;

    } catch (error) {
      console.error('[授权管理] 获取设备ID失败:', error);
      // 降级方案：纯随机UUID
      const fallbackId = nodeCrypto.randomUUID ? nodeCrypto.randomUUID().replace(/-/g, '') :
        nodeCrypto.randomBytes(16).toString('hex');
      console.warn('[机器码] 使用纯随机UUID作为机器码');
      this._cachedMachineId = fallbackId;
      return fallbackId;
    }
  },

  /**
   * 获取今天的日期字符串 (YYYY-MM-DD)
   * @returns {string} 日期字符串
   */
  getTodayStr() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  },

  /**
   * 检查是否为高级授权
   * 同时支持 expireTime（时间戳）和 expireDate（日期字符串）两种过期判断方式
   * @param {Object} membershipData - 授权数据对象
   * @returns {boolean} 是否为高级授权
   */
  isVipMember(membershipData) {
    if (!membershipData) return false;

    // 检查授权状态
    const authorized = membershipData.authorized === true;
    const isLifetime = membershipData.isLifetime === true || membershipData.is_permanent === true;

    // 如果明确标记已过期，直接返回 false
    if (membershipData.expired === true) {
      console.log('[授权检查] 检测到 expired=true，授权已过期');
      return false;
    }

    // 如果 authorized 不为 true，直接返回 false
    if (!authorized) {
      return false;
    }

    // 永久授权判断
    if (isLifetime) {
      return true;
    }
    if (membershipData.expireDate === '永久') {
      return true;
    }

    // 非永久卡：检查是否在有效期内
    const now = Date.now();

    // 优先使用 expireTime 时间戳判断（更精确）
    if (membershipData.expireTime) {
      const expireTime = membershipData.expireTime;
      if (now > expireTime) {
        console.log('[授权检查] expireTime 判断：授权已过期');
        return false;
      }
      // 未过期
      return true;
    }

    // 其次使用 expireDate 字符串判断
    if (membershipData.expireDate) {
      try {
        // 如果 expireDate 只是日期 (YYYY-MM-DD)，则将其视为该日的 23:59:59 到期
        let expireStr = membershipData.expireDate;
        if (/^\d{4}-\d{2}-\d{2}$/.test(expireStr)) {
          expireStr = `${expireStr} 23:59:59`;
        }

        const expire = new Date(expireStr);
        if (now > expire.getTime()) {
          console.log('[授权检查] expireDate 判断：授权已过期');
          return false;
        }
        // 未过期
        return true;
      } catch (e) {
        console.warn('解析过期日期失败:', e);
      }
    }

    // daysLeft 判断（兼容旧数据）
    if (typeof membershipData.daysLeft === 'number') {
      if (membershipData.daysLeft > 0) {
        return true;
      } else {
        console.log('[授权检查] daysLeft 判断：授权已过期');
        return false;
      }
    }

    // 没有任何过期信息的情况下，默认返回 false（安全起见）
    console.log('[授权检查] 无过期信息，默认返回未授权');
    return false;
  },

  /**
   * 检查是否可以注册账号
   * @param {number} count - 想要注册的数量
   * @param {Object} membershipData - 授权数据
   * @param {Object} usageData - 使用数据（包含每日注册数）
   * @returns {Object} { allowed: boolean, message: string, maxAllowed?: number }
   */
  canRegister(count, membershipData, usageData) {
    // 如果是高级授权，无限制
    if (this.isVipMember(membershipData)) {
      return {
        allowed: true,
        message: '高级授权，无限制注册'
      };
    }

    // 普通用户检查限制
    const today = this.getTodayStr();
    const todayRegisterCount = (usageData && usageData.date === today) ? (usageData.registerCount || 0) : 0;
    const limit = this.LIMITS.NORMAL.REGISTER_PER_DAY;
    const remaining = limit - todayRegisterCount;

    if (remaining <= 0) {
      return {
        allowed: false,
        message: `普通用户每天最多注册 ${limit} 个账号，今日额度已用完`
      };
    }

    if (count > remaining) {
      return {
        allowed: false,
        message: `普通用户每天最多注册 ${limit} 个账号，今日剩余 ${remaining} 个，无法注册 ${count} 个`,
        maxAllowed: remaining
      };
    }

    return {
      allowed: true,
      message: `可以注册 ${count} 个账号（今日已注册 ${todayRegisterCount}/${limit}）`,
      remaining: remaining - count
    };
  },

  /**
   * 检查是否可以绑卡
   * @param {number} count - 想要绑卡的数量
   * @param {Object} membershipData - 授权数据
   * @param {Object} usageData - 使用数据（包含每日绑卡数）
   * @returns {Object} { allowed: boolean, message: string, maxAllowed?: number }
   */
  canBindCard(count, membershipData, usageData) {
    // 如果是高级授权，无限制
    if (this.isVipMember(membershipData)) {
      return {
        allowed: true,
        message: '高级授权，无限制绑卡'
      };
    }

    // 普通用户检查限制
    const today = this.getTodayStr();
    const todayBindCount = (usageData && usageData.date === today) ? (usageData.bindCardCount || 0) : 0;
    const limit = this.LIMITS.NORMAL.BIND_CARD_PER_DAY;
    const remaining = limit - todayBindCount;

    if (remaining <= 0) {
      return {
        allowed: false,
        message: `普通用户每天最多绑卡 ${limit} 张，今日额度已用完`
      };
    }

    if (count > remaining) {
      return {
        allowed: false,
        message: `普通用户每天最多绑卡 ${limit} 张，今日剩余 ${remaining} 张，无法绑定 ${count} 张`,
        maxAllowed: remaining
      };
    }

    return {
      allowed: true,
      message: `可以绑卡 ${count} 张（今日已绑定 ${todayBindCount}/${limit}）`,
      remaining: remaining - count
    };
  },

  /**
   * 检查是否可以创建AI提示词
   * @param {number} currentCount - 当前已有的提示词数量
   * @param {Object} membershipData - 授权数据
   * @returns {Object} { allowed: boolean, message: string }
   */
  canCreateAIPrompt(currentCount, membershipData) {
    // 如果是高级授权，无限制
    if (this.isVipMember(membershipData)) {
      return {
        allowed: true,
        message: '高级授权，无限制创建提示词'
      };
    }

    // 普通用户检查限制
    const limit = this.LIMITS.NORMAL.AI_PROMPT_MAX;
    if (currentCount >= limit) {
      return {
        allowed: false,
        message: '高级授权可无限制使用！如有大量提示词记录需求请激活高级模式！',
        needUpgrade: true
      };
    }

    return {
      allowed: true,
      message: `可以创建提示词（当前 ${currentCount}/${limit}）`,
      remaining: limit - currentCount
    };
  },

  /**
   * 检查是否可以使用批量绑卡功能
   * @param {Object} membershipData - 授权数据
   * @returns {boolean} 是否可以使用批量绑卡
   */
  canUseBatchBindCard(membershipData) {
    // 只有高级授权可以使用批量绑卡
    return this.isVipMember(membershipData);
  }
};

// 如果在Node.js环境，导出模块
if (typeof module !== 'undefined' && module.exports) {
  module.exports = MembershipManager;
}

// 如果在浏览器环境，挂载到window对象
if (typeof window !== 'undefined') {
  window.MembershipManager = MembershipManager;
}