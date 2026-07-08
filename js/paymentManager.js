const axios = require("axios");
const API_CONFIG = {
  BASE_URL: "https://api.wffree.icu/api",
  FALLBACK_URL: "https://api1.wffree.icu/api",
  TIMEOUT: 10000
};
let currentPaymentApiUrl = API_CONFIG.BASE_URL;
let paymentApiFailCount = 0;
const PAYMENT_RECOVERY_INTERVAL = 300000;
let lastPaymentFallbackTime = 0;
function getPaymentApiUrl() {
  if (currentPaymentApiUrl === API_CONFIG.FALLBACK_URL && Date.now() - lastPaymentFallbackTime > PAYMENT_RECOVERY_INTERVAL) {
    console.log("[PaymentManager] 尝试恢复主 API...");
    currentPaymentApiUrl = API_CONFIG.BASE_URL;
    paymentApiFailCount = 0;
  }
  return currentPaymentApiUrl;
}
function markPaymentApiFailure() {
  paymentApiFailCount++;
  if (currentPaymentApiUrl === API_CONFIG.BASE_URL && paymentApiFailCount >= 2) {
    console.log("[PaymentManager] 主 API 连续失败，切换到备用 API: " + API_CONFIG.FALLBACK_URL);
    currentPaymentApiUrl = API_CONFIG.FALLBACK_URL;
    lastPaymentFallbackTime = Date.now();
    paymentApiFailCount = 0;
  }
}
function markPaymentApiSuccess() {
  paymentApiFailCount = 0;
}
class PaymentManager {
  constructor() {}
  async createOrder(type) {
    try {
      const postResult = await axios.post(getPaymentApiUrl() + "/payment/create-order", {
        product_id: type
      }, {
        timeout: API_CONFIG.TIMEOUT
      });
      markPaymentApiSuccess();
      return {
        success: true,
        data: postResult.data
      };
    } catch (error) {
      console.error("创建订单失败:", error);
      markPaymentApiFailure();
      return this.handleError(error);
    }
  }
  async checkStatus(arg1) {
    try {
      const getResult = await axios.get(getPaymentApiUrl() + "/payment/check-order", {
        params: {
          order_id: arg1
        },
        timeout: API_CONFIG.TIMEOUT
      });
      markPaymentApiSuccess();
      return {
        success: true,
        data: getResult.data
      };
    } catch (error) {
      console.error("查询订单状态失败:", error);
      markPaymentApiFailure();
      return this.handleError(error);
    }
  }
  async getProducts() {
    try {
      const getResult = await axios.get(getPaymentApiUrl() + "/payment/products", {
        timeout: API_CONFIG.TIMEOUT
      });
      markPaymentApiSuccess();
      return {
        success: true,
        data: getResult.data
      };
    } catch (error) {
      console.error("获取商品列表失败:", error);
      markPaymentApiFailure();
      return this.handleError(error);
    }
  }
  async getNotice() {
    try {
      const getResult = await axios.get(getPaymentApiUrl() + "/payment/notice", {
        timeout: API_CONFIG.TIMEOUT
      });
      markPaymentApiSuccess();
      return {
        success: true,
        data: getResult.data
      };
    } catch (error) {
      console.error("获取购买提示失败:", error);
      markPaymentApiFailure();
      return this.handleError(error);
    }
  }
  handleError(error) {
    let str = "请求失败";
    if (error.response) {
      str = error.response.data?.detail || error.response.data?.message || "服务器错误 (" + error.response.status + ")";
    } else if (error.code === "ECONNABORTED") {
      str = "请求超时";
    } else if (error.code === "ENOTFOUND" || error.code === "ECONNREFUSED") {
      str = "无法连接到服务器";
    }
    return {
      success: false,
      message: str,
      statusCode: error.response?.status
    };
  }
}
module.exports = PaymentManager;