/**
 * 全局请求队列管理器
 * 确保同一时间只有一个HTTP请求在执行，避免并发请求导致429错误
 */

class RequestQueue {
  constructor() {
    this.queue = []; // 请求队列
    this.isProcessing = false; // 是否正在处理请求
    this.currentRequest = null; // 当前正在执行的请求
    this._cleared = false; // 队列是否被清空（用于中断 processQueue 循环）
  }

  /**
   * 将请求添加到队列并执行
   * @param {Function} requestFn - 返回Promise的请求函数
   * @param {string} requestId - 可选的请求标识（用于日志）
   * @returns {Promise} - 请求结果
   */
  async enqueue(requestFn, requestId = '') {
    return new Promise((resolve, reject) => {
      // 新请求入队时重置 cleared 标记
      this._cleared = false;
      // 将请求添加到队列
      this.queue.push({
        requestFn,
        requestId,
        resolve,
        reject
      });

      // 如果当前没有正在处理的请求，开始处理队列
      if (!this.isProcessing) {
        this.processQueue();
      }
    });
  }

  /**
   * 处理队列中的请求（串行执行）
   */
  async processQueue() {
    if (this.isProcessing || this.queue.length === 0) {
      return;
    }

    this.isProcessing = true;

    while (this.queue.length > 0 && !this._cleared) {
      const { requestFn, requestId, resolve, reject } = this.queue.shift();
      this.currentRequest = requestId || '未知请求';

      try {
        // 执行请求
        const result = await requestFn();
        resolve(result);
      } catch (error) {
        reject(error);
      } finally {
        this.currentRequest = null;
      }
    }

    this.isProcessing = false;
  }

  /**
   * 获取队列状态
   * @returns {Object} 队列状态信息
   */
  getStatus() {
    return {
      queueLength: this.queue.length,
      isProcessing: this.isProcessing,
      currentRequest: this.currentRequest
    };
  }

  /**
   * 清空队列（取消所有待处理的请求）
   */
  clear() {
    // 设置标记，通知 processQueue 循环终止
    this._cleared = true;
    // 拒绝所有待处理的请求
    while (this.queue.length > 0) {
      const { reject } = this.queue.shift();
      reject(new Error('请求队列已清空'));
    }
    // 注意：不直接重置 isProcessing，由 processQueue 循环检测 _cleared 后自行退出
    this.currentRequest = null;
  }
}

// 创建全局单例
let globalRequestQueue = null;

/**
 * 获取全局请求队列实例
 * @returns {RequestQueue} 请求队列实例
 */
function getRequestQueue() {
  if (!globalRequestQueue) {
    globalRequestQueue = new RequestQueue();
  }
  return globalRequestQueue;
}

/**
 * 包装axios请求，使其通过队列执行
 * @param {Function} requestFn - 返回axios请求Promise的函数
 * @param {string} requestId - 可选的请求标识（用于日志）
 * @returns {Promise} - 请求结果
 */
async function queuedRequest(requestFn, requestId = '') {
  const queue = getRequestQueue();
  return queue.enqueue(requestFn, requestId);
}

// 导出模块
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    RequestQueue,
    getRequestQueue,
    queuedRequest
  };
}

// 全局函数（用于 HTML 调用）
if (typeof window !== 'undefined') {
  window.RequestQueue = RequestQueue;
  window.getRequestQueue = getRequestQueue;
  window.queuedRequest = queuedRequest;
}
