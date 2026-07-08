const fs = require("fs");
const path = require("path");
const axios = require("axios");
const crypto = require("crypto");
class AnnouncementManager {
  constructor(arg1) {
    this.dataPath = arg1;
    this.cacheFilePath = path.join(arg1, "announcements_cache.json");
    this.configFilePath = path.join(arg1, "announcements_config.json");
    if (!fs.existsSync(arg1)) {
      fs.mkdirSync(arg1, {
        recursive: true
      });
    }
    this.config = this.loadConfig();
  }
  loadConfig() {
    try {
      if (fs.existsSync(this.configFilePath)) {
        const readfilesyncResult = fs.readFileSync(this.configFilePath, "utf-8");
        return JSON.parse(readfilesyncResult);
      }
    } catch (error) {
      console.error("加载公告配置失败:", error);
    }
    return {
      lastFetchTime: null,
      lastAnnouncementIds: [],
      readAnnouncementIds: [],
      lastAnnouncementHashes: {},
      dismissedAnnouncementHashes: []
    };
  }
  saveConfig() {
    try {
      fs.writeFileSync(this.configFilePath, JSON.stringify(this.config, null, 2), "utf-8");
    } catch (error) {
      console.error("保存公告配置失败:", error);
    }
  }
  loadCache() {
    try {
      if (fs.existsSync(this.cacheFilePath)) {
        const readfilesyncResult = fs.readFileSync(this.cacheFilePath, "utf-8");
        const parseResult = JSON.parse(readfilesyncResult);
        return parseResult.announcements || [];
      }
    } catch (error) {
      console.error("加载公告缓存失败:", error);
    }
    return [];
  }
  saveCache(arg1) {
    try {
      const obj = {
        timestamp: new Date().toISOString(),
        announcements: arg1
      };
      fs.writeFileSync(this.cacheFilePath, JSON.stringify(obj, null, 2), "utf-8");
      return true;
    } catch (error) {
      console.error("保存公告缓存失败:", error);
      return false;
    }
  }
  async fetchFromServer(arg1) {
    try {
      const getResult = await axios.get(arg1, {
        timeout: 10000,
        headers: {
          "Content-Type": "application/json"
        }
      });
      if (getResult.data && getResult.data.announcements) {
        return {
          success: true,
          data: getResult.data.announcements,
          total: getResult.data.total || getResult.data.announcements.length
        };
      }
      return {
        success: false,
        message: "公告数据格式错误"
      };
    } catch (error) {
      console.error("获取公告失败:", error.message);
      let str = "获取公告失败";
      if (error.response) {
        str = "服务器错误 (" + error.response.status + ")";
      } else if (error.code === "ECONNABORTED") {
        str = "请求超时";
      } else if (error.code === "ENOTFOUND" || error.code === "ECONNREFUSED") {
        str = "无法连接到服务器";
      }
      return {
        success: false,
        message: str
      };
    }
  }
  generateAnnouncementHash(arg1) {
    const content = JSON.stringify({
      title: arg1.title || "",
      content: arg1.content || "",
      link_url: arg1.link_url || "",
      link_text: arg1.link_text || ""
    });
    return crypto.createHash("md5").update(content).digest("hex");
  }
  checkContentChanges(arg1) {
    const arr = [];
    const obj = {};
    if (!this.config.lastAnnouncementHashes) {
      this.config.lastAnnouncementHashes = {};
    }
    if (!this.config.dismissedAnnouncementHashes) {
      this.config.dismissedAnnouncementHashes = [];
    }
    for (const v1 of arg1) {
      const generateannouncementhashResult = this.generateAnnouncementHash(v1);
      const v12 = this.config.lastAnnouncementHashes[v1.id];
      obj[v1.id] = generateannouncementhashResult;
      if (v12 && v12 !== generateannouncementhashResult) {
        arr.push({
          ...v1,
          contentChanged: true,
          hash: generateannouncementhashResult
        });
        const indexofResult = this.config.dismissedAnnouncementHashes.indexOf(v12);
        if (indexofResult > -1) {
          this.config.dismissedAnnouncementHashes.splice(indexofResult, 1);
        }
      }
    }
    return {
      changedAnnouncements: arr,
      newHashes: obj,
      hasContentChanges: arr.length > 0
    };
  }
  async getAnnouncements(arg1) {
    const loadcacheResult = this.loadCache();
    let v2 = null;
    try {
      v2 = await this.fetchFromServer(arg1);
    } catch (error) {
      console.error("后台获取公告失败:", error);
    }
    let v3 = false;
    let arr = [];
    let contentChangedIds = [];
    if (v2 && v2.success && v2.data) {
      const data = v2.data;
      const mapResult = data.map(arg12 => arg12.id);
      this.saveCache(data);
      const v1 = this.config.lastAnnouncementIds || [];
      arr = mapResult.filter(arg12 => !v1.includes(arg12));
      const contentCheck = this.checkContentChanges(data);
      contentChangedIds = contentCheck.changedAnnouncements.map(arg12 => arg12.id);
      if (arr.length > 0 || contentCheck.hasContentChanges) {
        v3 = true;
      }
      this.config.lastAnnouncementIds = mapResult;
      this.config.lastAnnouncementHashes = contentCheck.newHashes || {};
      this.config.lastFetchTime = new Date().toISOString();
      this.saveConfig();
      return {
        success: true,
        data: data,
        hasNewAnnouncements: v3,
        newAnnouncementIds: arr,
        contentChangedIds: contentChangedIds,
        contentChangedAnnouncements: contentCheck.changedAnnouncements,
        source: "server"
      };
    }
    if (loadcacheResult.length > 0) {
      return {
        success: true,
        data: loadcacheResult,
        hasNewAnnouncements: false,
        newAnnouncementIds: [],
        contentChangedIds: [],
        contentChangedAnnouncements: [],
        source: "cache",
        message: "使用本地缓存（服务器不可用）"
      };
    }
    return {
      success: false,
      message: v2 ? v2.message : "暂无公告数据"
    };
  }
  markAsRead(arg1) {
    if (!this.config.readAnnouncementIds.includes(arg1)) {
      this.config.readAnnouncementIds.push(arg1);
      this.saveConfig();
    }
  }
  markAsDismissed(arg1) {
    const generateannouncementhashResult = this.generateAnnouncementHash(arg1);
    if (!this.config.dismissedAnnouncementHashes) {
      this.config.dismissedAnnouncementHashes = [];
    }
    if (!this.config.dismissedAnnouncementHashes.includes(generateannouncementhashResult)) {
      this.config.dismissedAnnouncementHashes.push(generateannouncementhashResult);
      this.saveConfig();
    }
  }
  isDismissed(arg1) {
    const generateannouncementhashResult = this.generateAnnouncementHash(arg1);
    return (this.config.dismissedAnnouncementHashes || []).includes(generateannouncementhashResult);
  }
  getUnreadCount() {
    const loadcacheResult = this.loadCache();
    const v1 = this.config.readAnnouncementIds || [];
    return loadcacheResult.filter(arg1 => arg1.id > 1 && !v1.includes(arg1.id)).length;
  }
  isRead(arg1) {
    return (this.config.readAnnouncementIds || []).includes(arg1);
  }
  clearAll() {
    try {
      if (fs.existsSync(this.cacheFilePath)) {
        fs.unlinkSync(this.cacheFilePath);
      }
      if (fs.existsSync(this.configFilePath)) {
        fs.unlinkSync(this.configFilePath);
      }
      this.config = {
        lastFetchTime: null,
        lastAnnouncementIds: [],
        readAnnouncementIds: [],
        lastAnnouncementHashes: {},
        dismissedAnnouncementHashes: []
      };
      return true;
    } catch (error) {
      console.error("清除公告数据失败:", error);
      return false;
    }
  }
}
module.exports = AnnouncementManager;