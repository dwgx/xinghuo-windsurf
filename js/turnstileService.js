/**
 * Cloudflare Turnstile 人机验证服务
 * 直接调用后端验证窗口，不显示额外的前端弹窗
 */
const TurnstileService = {
  isVerifying: false,

  /**
   * 初始化服务
   */
  init() {
    console.log('[TurnstileService] 初始化');
  },

  /**
   * 获取 Token（Promise 版）
   * 直接调用后端的验证 IPC，无需额外的前端弹窗
   * @returns {Promise<{success: boolean, token?: string, cookies?: string, error?: string}>}
   */
  async getToken() {
    if (this.isVerifying) {
      console.log('[TurnstileService] 已在验证中，忽略重复调用');
      return { success: false, error: '正在验证中' };
    }

    this.isVerifying = true;
    console.log('[TurnstileService] 显示验证弹窗...');

    try {
      // 直接调用后端验证窗口
      const result = await window.ipcRenderer.invoke('get-turnstile-token');

      if (result.success && result.token) {
        console.log('[TurnstileService] 验证成功');
        this.isVerifying = false;
        return {
          success: true,
          token: result.token,
          cookies: result.cookies || ''
        };
      } else {
        console.warn('[TurnstileService] 验证失败:', result.error);
        this.isVerifying = false;
        return {
          success: false,
          error: result.error || '验证失败'
        };
      }
    } catch (error) {
      console.error('[TurnstileService] 验证异常:', error);
      this.isVerifying = false;
      return {
        success: false,
        error: error.message || '验证异常'
      };
    }
  }
};

// 挂载到全局
window.TurnstileService = TurnstileService;

// 自动初始化
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => TurnstileService.init());
} else {
  TurnstileService.init();
}
