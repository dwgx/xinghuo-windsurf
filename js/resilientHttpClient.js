class ResilientHttpClient {
  static _instance = null;
  static _consecutiveFailures = 0;
  static FAILURE_THRESHOLD = 3;
  static getClient() {
    if (!this._instance) {
      this._instance = this._createClient();
    }
    return this._instance;
  }
  static _createClient() {
    let axios;
    try {
      axios = require("axios");
    } catch (err) {
      console.warn("[HttpClient] axios 加载失败:", err.message);
      return null;
    }
    const createResult = axios.create({
      timeout: 30000,
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36"
      }
    });
    createResult.interceptors.response.use(arg1 => {
      if (this._consecutiveFailures > 0) {
        console.log("[HttpClient] 请求成功，重置失败计数器 (之前连续失败 " + this._consecutiveFailures + " 次)");
      }
      this._consecutiveFailures = 0;
      return arg1;
    }, error => {
      this._consecutiveFailures++;
      console.log("[HttpClient] 请求失败 (连续 " + this._consecutiveFailures + "/" + this.FAILURE_THRESHOLD + "): " + (error.code || error.message));
      if (this._consecutiveFailures >= this.FAILURE_THRESHOLD) {
        console.log("[HttpClient] 连续失败达到阈值，重建 HTTP 客户端");
        this.rebuild();
      }
      return Promise.reject(error);
    });
    console.log("[HttpClient] HTTP 客户端已创建");
    return createResult;
  }
  static rebuild() {
    this._instance = null;
    this._consecutiveFailures = 0;
    console.log("[HttpClient] HTTP 客户端已重建，失败计数器已重置");
  }
  static getConsecutiveFailures() {
    return this._consecutiveFailures;
  }
}
module.exports = ResilientHttpClient;
if (typeof window !== "undefined") {
  window.ResilientHttpClient = ResilientHttpClient;
}