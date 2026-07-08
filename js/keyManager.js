const axios = require("axios");
const fs = require("fs");
const path = require("path");
const API_CONFIG = {
  BASE_URL: "https://api.wffree.icu/api/client",
  FALLBACK_URL: "https://api1.wffree.icu/api/client",
  TIMEOUT: 3000
};
let currentApiUrl = API_CONFIG.BASE_URL;
let primaryApiFailCount = 0;
const PRIMARY_RECOVERY_INTERVAL = 300000;
let lastFallbackTime = 0;
function getApiUrl() {
  if (currentApiUrl === API_CONFIG.FALLBACK_URL && Date.now() - lastFallbackTime > PRIMARY_RECOVERY_INTERVAL) {
    console.log("[KeyManager] 尝试恢复主 API...");
    currentApiUrl = API_CONFIG.BASE_URL;
    primaryApiFailCount = 0;
  }
  return currentApiUrl;
}
function markApiFailure() {
  primaryApiFailCount++;
  if (currentApiUrl === API_CONFIG.BASE_URL && primaryApiFailCount >= 2) {
    console.log("[KeyManager] 主 API 连续失败，切换到备用 API: " + API_CONFIG.FALLBACK_URL);
    currentApiUrl = API_CONFIG.FALLBACK_URL;
    lastFallbackTime = Date.now();
    primaryApiFailCount = 0;
  }
}
function markApiSuccess() {
  primaryApiFailCount = 0;
}
class KeyManager {
  constructor(appDataPath) {
    this.appDataPath = appDataPath;
    this.keyFilePath = path.join(appDataPath, "activation-key.json");
    this.keyData = this.loadKey();
  }
  loadKey() {
    try {
      if (fs.existsSync(this.keyFilePath)) {
        const readfilesyncResult = fs.readFileSync(this.keyFilePath, "utf-8");
        return JSON.parse(readfilesyncResult);
      }
    } catch (error) {
      console.error("加载秘钥失败:", error);
    }
    return {
      key: null,
      savedAt: null,
      lastChecked: null,
      expiresAt: null
    };
  }
  saveKey(arg1) {
    try {
      if (!fs.existsSync(this.appDataPath)) {
        fs.mkdirSync(this.appDataPath, {
          recursive: true
        });
      }
      this.keyData = {
        key: arg1,
        savedAt: new Date().toISOString(),
        lastChecked: null,
        expiresAt: null
      };
      fs.writeFileSync(this.keyFilePath, JSON.stringify(this.keyData, null, 2));
      console.log("✅ 秘钥已保存");
      return true;
    } catch (error) {
      console.error("保存秘钥失败:", error);
      return false;
    }
  }
  getKey() {
    return this.keyData.key;
  }
  hasKey() {
    return !!this.keyData.key;
  }
  async checkKeyStatus() {
    if (!this.keyData.key) {
      return {
        success: false,
        message: "未设置秘钥"
      };
    }
    try {
      const getResult = await axios.get(getApiUrl() + "/key/status", {
        timeout: API_CONFIG.TIMEOUT,
        headers: {
          "X-API-Key": this.keyData.key
        }
      });
      markApiSuccess();
      this.keyData.lastChecked = new Date().toISOString();
      if (getResult.data && getResult.data.expires_at) {
        this.keyData.expiresAt = getResult.data.expires_at;
      }
      this.saveKeyData();
      return {
        success: true,
        data: getResult.data
      };
    } catch (error) {
      console.error("查询秘钥状态失败:", error);
      markApiFailure();
      let str = "查询失败";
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
  async getAccount() {
    if (!this.keyData.key) {
      return {
        success: false,
        message: "未设置秘钥"
      };
    }
    try {
      const postResult = await axios.post(getApiUrl() + "/account/get", {}, {
        timeout: API_CONFIG.TIMEOUT,
        headers: {
          "X-API-Key": this.keyData.key
        }
      });
      markApiSuccess();
      return {
        success: true,
        data: postResult.data
      };
    } catch (error) {
      console.error("获取账号失败:", error);
      markApiFailure();
      let str = "获取账号失败";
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
  saveKeyData() {
    try {
      fs.writeFileSync(this.keyFilePath, JSON.stringify(this.keyData, null, 2));
      return true;
    } catch (error) {
      console.error("保存秘钥数据失败:", error);
      return false;
    }
  }
  getKeyInfo() {
    return {
      hasKey: this.hasKey(),
      key: this.keyData.key,
      savedAt: this.keyData.savedAt,
      lastChecked: this.keyData.lastChecked,
      expiresAt: this.keyData.expiresAt
    };
  }
  static updateAPIConfig(arg1) {
    if (arg1.BASE_URL) {
      API_CONFIG.BASE_URL = arg1.BASE_URL;
    }
    if (arg1.TIMEOUT) {
      API_CONFIG.TIMEOUT = arg1.TIMEOUT;
    }
  }
  static getAPIConfig() {
    return {
      ...API_CONFIG
    };
  }
}
module.exports = KeyManager;