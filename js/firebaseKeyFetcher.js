function getAxios() {
  if (typeof window !== "undefined" && window.axios) {
    return window.axios;
  }
  if (typeof window !== "undefined" && typeof require !== "undefined") {
    if (!window.axios) {
      throw new Error("axios未初始化");
    }
    return window.axios;
  }
  return require("axios");
}
function getConstants() {
  if (typeof window !== "undefined" && window.CONSTANTS) {
    return window.CONSTANTS;
  }
  return require("./constants");
}
let cachedApiKey = null;
const DISK_CACHE_TTL = 86400000;
function getCacheFilePath() {
  try {
    if (typeof window !== "undefined" && typeof require === "undefined") {
      return null;
    }
    const path = require("path");
    const os = require("os");
    const appDataPath = process.env.APPDATA || path.join(os.homedir(), ".config");
    return path.join(appDataPath, "xinghuowindsurf", "firebase-api-key-cache.json");
  } catch (err) {
    return null;
  }
}
function readDiskCache() {
  try {
    const getcachefilepathResult = getCacheFilePath();
    if (!getcachefilepathResult) {
      return null;
    }
    const fs = require("fs");
    if (!fs.existsSync(getcachefilepathResult)) {
      return null;
    }
    const parseResult = JSON.parse(fs.readFileSync(getcachefilepathResult, "utf8"));
    if (parseResult.apiKey && parseResult.cachedAt && Date.now() - parseResult.cachedAt < DISK_CACHE_TTL) {
      console.log("[FirebaseKeyFetcher] 从磁盘缓存加载 API Key（有效期内）");
      return parseResult.apiKey;
    }
    console.log("[FirebaseKeyFetcher] 磁盘缓存已过期，需要重新获取");
    return null;
  } catch (err) {
    console.warn("[FirebaseKeyFetcher] 读取磁盘缓存失败:", err.message);
    return null;
  }
}
function writeDiskCache(arg1) {
  try {
    const getcachefilepathResult = getCacheFilePath();
    if (!getcachefilepathResult) {
      return;
    }
    const fs = require("fs");
    const path = require("path");
    const dirnameResult = path.dirname(getcachefilepathResult);
    if (!fs.existsSync(dirnameResult)) {
      fs.mkdirSync(dirnameResult, {
        recursive: true
      });
    }
    fs.writeFileSync(getcachefilepathResult, JSON.stringify({
      apiKey: arg1,
      cachedAt: Date.now()
    }), "utf8");
    console.log("[FirebaseKeyFetcher] API Key 已写入磁盘缓存");
  } catch (err) {
    console.warn("[FirebaseKeyFetcher] 写入磁盘缓存失败:", err.message);
  }
}
const FirebaseKeyFetcher = {
  getFallbackKey() {
    return getConstants().FIREBASE_API_KEY || "AIzaSyDsOl-1XpT5err0Tcnx8FFod1H8gVGIycY";
  },
  async getDynamicApiKey() {
    if (cachedApiKey) {
      return cachedApiKey;
    }
    const readdiskcacheResult = readDiskCache();
    if (readdiskcacheResult) {
      cachedApiKey = readdiskcacheResult;
      return cachedApiKey;
    }
    const axios = getAxios();
    try {
      console.log("[FirebaseKeyFetcher] 正在从官网动态获取 API Key...");
      const getResult = await axios.get("https://windsurf.com/account/login", {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
        },
        timeout: 10000
      });
      const data = getResult.data;
      const v1 = data.match(/\/_next\/static\/[^"'\s]+\.js/g) || [];
      const v2 = /AIza[A-Za-z0-9_-]{35,40}/;
      for (const v12 of v1) {
        try {
          const v13 = "https://windsurf.com" + (v12.startsWith("/") ? "" : "/") + v12;
          const getResult2 = await axios.get(v13, {
            headers: {
              "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
            },
            timeout: 10000
          });
          const matchResult = getResult2.data.match(v2);
          if (matchResult && matchResult[0]) {
            cachedApiKey = matchResult[0];
            writeDiskCache(cachedApiKey);
            console.log("[FirebaseKeyFetcher] 动态获取 API Key 成功");
            return cachedApiKey;
          }
        } catch (err) {}
      }
      console.log("[FirebaseKeyFetcher] 未能在 JS 文件中找到 API Key，使用备用 Key");
    } catch (error) {
      console.log("[FirebaseKeyFetcher] 动态获取 API Key 失败 (" + error.message + ")，使用备用 Key");
    }
    return this.getFallbackKey();
  }
};
if (typeof module !== "undefined" && module.exports) {
  module.exports = FirebaseKeyFetcher;
}
if (typeof window !== "undefined") {
  window.FirebaseKeyFetcher = FirebaseKeyFetcher;
}