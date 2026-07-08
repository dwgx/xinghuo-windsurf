const {
  app
} = require("electron");
const axios = require("axios");
const fs = require("fs");
const path = require("path");
const {
  promisify
} = require("util");
const stream = require("stream");
const pipeline = promisify(stream.pipeline);
const API_CONFIG = {
  BASE_URL: "https://api.wffree.icu/api",
  FALLBACK_URL: "https://api1.wffree.icu/api",
  TIMEOUT: 10000
};
let currentUpdateApiUrl = API_CONFIG.BASE_URL;
let updateApiFailCount = 0;
const UPDATE_RECOVERY_INTERVAL = 300000;
let lastUpdateFallbackTime = 0;
function getUpdateApiUrl() {
  if (currentUpdateApiUrl === API_CONFIG.FALLBACK_URL && Date.now() - lastUpdateFallbackTime > UPDATE_RECOVERY_INTERVAL) {
    console.log("[UpdateManager] 尝试恢复主 API...");
    currentUpdateApiUrl = API_CONFIG.BASE_URL;
    updateApiFailCount = 0;
  }
  return currentUpdateApiUrl;
}
function markUpdateApiFailure() {
  updateApiFailCount++;
  if (currentUpdateApiUrl === API_CONFIG.BASE_URL && updateApiFailCount >= 2) {
    console.log("[UpdateManager] 主 API 连续失败，切换到备用 API: " + API_CONFIG.FALLBACK_URL);
    currentUpdateApiUrl = API_CONFIG.FALLBACK_URL;
    lastUpdateFallbackTime = Date.now();
    updateApiFailCount = 0;
  }
}
function markUpdateApiSuccess() {
  updateApiFailCount = 0;
}
class UpdateManager {
  constructor() {
    this.currentVersion = app.getVersion();
  }
  getOSType() {
    return process.platform;
  }
  selectDownloadUrl(arg1) {
    const osType = this.getOSType();
    if (osType === "win32") {
      return arg1.download_url_windows || arg1.download_url || "";
    } else if (osType === "darwin") {
      const arch = process.arch;
      if (arch === "arm64") {
        console.log("[UpdateManager] 检测到 Apple Silicon (arm64)");
        return arg1.download_url_mac_arm || arg1.download_url_mac || arg1.download_url || "";
      } else {
        console.log("[UpdateManager] 检测到 Intel Mac (x64)");
        return arg1.download_url_mac_intel || arg1.download_url_mac || arg1.download_url || "";
      }
    } else {
      console.warn("[UpdateManager] 不支持的操作系统: " + osType);
      return arg1.download_url || arg1.download_url_windows || "";
    }
  }
  async checkForUpdates() {
    try {
      const osType = this.getOSType();
      console.log("[UpdateManager] 开始检查更新，当前版本: " + this.currentVersion + ", 系统: " + osType);
      const getResult = await axios.get(getUpdateApiUrl() + "/client/version/latest", {
        timeout: API_CONFIG.TIMEOUT
      });
      markUpdateApiSuccess();
      const data = getResult.data;
      if (!data || !data.version) {
        console.log("[UpdateManager] 暂无新版本发布");
        return {
          success: true,
          hasUpdate: false,
          currentVersion: this.currentVersion,
          latestVersion: this.currentVersion,
          message: data?.message || "暂无新版本"
        };
      }
      const version = data.version;
      const v1 = this.compareVersions(this.currentVersion, version) < 0;
      const selectdownloadurlResult = this.selectDownloadUrl(data);
      console.log("[UpdateManager] 检查完成 - 当前: " + this.currentVersion + ", 最新: " + version + ", 有更新: " + v1);
      return {
        success: true,
        hasUpdate: v1,
        currentVersion: this.currentVersion,
        latestVersion: version,
        downloadUrl: selectdownloadurlResult,
        downloadUrlWindows: data.download_url_windows,
        downloadUrlMac: data.download_url_mac,
        downloadUrlMacArm: data.download_url_mac_arm,
        downloadUrlMacIntel: data.download_url_mac_intel,
        downloadUrlPlugin: data.download_url_plugin,
        releaseNotes: data.release_notes,
        forceUpdate: data.force_update || false,
        osType: osType,
        arch: process.arch
      };
    } catch (error) {
      console.error("[UpdateManager] 检查更新失败:", error.message);
      markUpdateApiFailure();
      let errorMessage = error.message;
      if (error.code === "ECONNABORTED" || error.code === "ETIMEDOUT") {
        errorMessage = "连接超时，请检查网络连接";
      } else if (error.code === "ENOTFOUND" || error.code === "ECONNREFUSED") {
        errorMessage = "无法连接到服务器";
      } else if (error.response) {
        errorMessage = "服务器错误: " + error.response.status;
      }
      return {
        success: false,
        hasUpdate: false,
        currentVersion: this.currentVersion,
        latestVersion: null,
        error: errorMessage
      };
    }
  }
  compareVersions(arg1, arg2) {
    if (!arg1 || !arg2) {
      return 0;
    }
    const mapResult = arg1.split(".").map(Number);
    const mapResult2 = arg2.split(".").map(Number);
    for (let num = 0; num < Math.max(mapResult.length, mapResult2.length); num++) {
      const v1 = mapResult[num] || 0;
      const v2 = mapResult2[num] || 0;
      if (v1 < v2) {
        return -1;
      }
      if (v1 > v2) {
        return 1;
      }
    }
    return 0;
  }
  async downloadUpdateFile(arg1, arg2) {
    let v3 = null;
    try {
      if (!arg1) {
        return {
          success: false,
          error: "下载链接为空"
        };
      }
      console.log("[UpdateManager] 开始下载更新文件: " + arg1);
      const getpathResult = app.getPath("downloads");
      const url = new URL(arg1);
      const pathname = url.pathname;
      let v1 = path.basename(pathname) || "update-" + Date.now() + ".exe";
      const osType = this.getOSType();
      if (osType === "win32" && !v1.match(/\.(exe|msi)$/i)) {
        const v12 = arg1.includes(".msi") ? ".msi" : ".exe";
        const v2 = v1.replace(/\.[^/.]+$/, "") || "update";
        v1 = "" + v2 + v12;
      } else if (osType === "darwin" && !v1.match(/\.(dmg|zip)$/i)) {
        const v12 = arg1.includes(".dmg") ? ".dmg" : ".zip";
        const v2 = v1.replace(/\.[^/.]+$/, "") || "update";
        v1 = "" + v2 + v12;
      }
      v3 = path.join(getpathResult, v1);
      const axiosResult = await axios({
        method: "GET",
        url: arg1,
        responseType: "stream",
        timeout: 300000,
        maxRedirects: 5
      });
      const parseintResult = parseInt(axiosResult.headers["content-length"] || "0", 10);
      let num = 0;
      const createwritestreamResult = fs.createWriteStream(v3);
      axiosResult.data.on("data", arg12 => {
        num += arg12.length;
        if (arg2 && typeof arg2 === "function") {
          const v12 = parseintResult > 0 ? Math.round(num / parseintResult * 100) : 0;
          arg2({
            loaded: num,
            total: parseintResult,
            percent: v12
          });
        }
      });
      await pipeline(axiosResult.data, createwritestreamResult);
      console.log("[UpdateManager] 下载完成: " + v3);
      return {
        success: true,
        filePath: v3
      };
    } catch (error) {
      console.error("[UpdateManager] 下载失败:", error.message);
      if (v3 && fs.existsSync(v3)) {
        try {
          fs.unlinkSync(v3);
        } catch (unlinkError) {
          console.warn("[UpdateManager] 清理下载文件失败:", unlinkError.message);
        }
      }
      let errorMessage = error.message;
      if (error.code === "ECONNABORTED" || error.code === "ETIMEDOUT") {
        errorMessage = "下载超时，请检查网络连接";
      } else if (error.code === "ENOTFOUND" || error.code === "ECONNREFUSED") {
        errorMessage = "无法连接到下载服务器";
      } else if (error.response && error.response.status) {
        errorMessage = "下载失败: HTTP " + error.response.status;
      }
      return {
        success: false,
        error: errorMessage
      };
    }
  }
}
module.exports = UpdateManager;