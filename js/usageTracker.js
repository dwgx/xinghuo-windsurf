/**
 * 使用数据追踪模块
 * 负责记录每日注册数、绑卡数等使用数据
 */

const UsageTracker = {
  /**
   * 获取今天的日期字符串 (YYYY-MM-DD)
   */
  getTodayStr() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  },

  /**
   * 获取使用数据（从localStorage或配置文件）
   */
  async getUsageData() {
    try {
      // 优先从配置文件读取
      if (window.ipcRenderer) {
        const result = await window.ipcRenderer.invoke('load-windsurf-config');
        if (result.success && result.config && result.config.usageData) {
          return result.config.usageData;
        }
      }
      
      // 降级到localStorage
      const stored = localStorage.getItem('usageData');
      if (stored) {
        return JSON.parse(stored);
      }
    } catch (error) {
      console.error('获取使用数据失败:', error);
    }

    return { date: '', registerCount: 0, bindCardCount: 0 };
  },

  /**
   * 保存使用数据
   */
  async saveUsageData(usageData) {
    try {
      // 优先保存到配置文件
      if (window.ipcRenderer) {
        const result = await window.ipcRenderer.invoke('load-windsurf-config');
        const config = result.success ? result.config : {};
        config.usageData = usageData;

        await window.ipcRenderer.invoke('save-windsurf-config', config);
      }

      // 同时保存到localStorage（作为备份）
      localStorage.setItem('usageData', JSON.stringify(usageData));
    } catch (error) {
      console.error('保存使用数据失败:', error);
      // 降级到localStorage
      try {
        localStorage.setItem('usageData', JSON.stringify(usageData));
      } catch (e) {
        console.error('保存到localStorage也失败:', e);
      }
    }
  },

  /**
   * 增加注册计数
   */
  async incrementRegisterCount(count = 1) {
    const today = this.getTodayStr();
    const usageData = await this.getUsageData();

    if (usageData.date !== today) {
      // 新的一天，重置计数
      usageData.date = today;
      usageData.registerCount = count;
    } else {
      usageData.registerCount = (usageData.registerCount || 0) + count;
    }

    await this.saveUsageData(usageData);
    return usageData.registerCount;
  },

  /**
   * 增加绑卡计数
   */
  async incrementBindCardCount(count = 1) {
    const today = this.getTodayStr();
    const usageData = await this.getUsageData();

    if (usageData.date !== today) {
      // 新的一天，重置计数
      usageData.date = today;
      usageData.bindCardCount = count;
    } else {
      usageData.bindCardCount = (usageData.bindCardCount || 0) + count;
    }

    await this.saveUsageData(usageData);
    return usageData.bindCardCount;
  },

  /**
   * 获取今日注册数
   */
  async getTodayRegisterCount() {
    const today = this.getTodayStr();
    const usageData = await this.getUsageData();
    
    if (usageData.date !== today) {
      return 0;
    }
    
    return usageData.registerCount || 0;
  },

  /**
   * 获取今日绑卡数
   */
  async getTodayBindCardCount() {
    const today = this.getTodayStr();
    const usageData = await this.getUsageData();
    
    if (usageData.date !== today) {
      return 0;
    }
    
    return usageData.bindCardCount || 0;
  }
};

// 如果在浏览器环境，挂载到window对象
if (typeof window !== 'undefined') {
  window.UsageTracker = UsageTracker;
}

// 如果在Node.js环境，导出模块
if (typeof module !== 'undefined' && module.exports) {
  module.exports = UsageTracker;
}