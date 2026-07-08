const fs = require("fs").promises;
const path = require("path");
const os = require("os");
const envPaths = require("./envPaths");
class SharedDataManager {
  constructor() {
    let v1;
    try {
      const getshareddatadirResult = envPaths.getSharedDataDir();
      v1 = getshareddatadirResult.dir;
      if (getshareddatadirResult.fallbackUsed) {
        console.warn("[共享数据] 主共享目录不可写，已降级到:", v1, "尝试过:", getshareddatadirResult.tried);
      }
    } catch (err) {
      const appDataPath = process.env.APPDATA || (process.platform === "darwin" ? path.join(os.homedir(), "Library", "Application Support") : os.homedir());
      v1 = path.join(appDataPath, ".xinghuowindsurf", "shared-data");
      console.warn("[共享数据] 共享目录探测失败，使用默认路径:", v1, err && err.message);
    }
    this.dataDir = v1;
    this.accountsFile = path.join(this.dataDir, "accounts.json");
    this.syncFlagFile = path.join(this.dataDir, ".sync-flag");
    this._lastSharedContentHash = "";
    this._lastReverseSyncTime = 0;
  }
  async ensureDataDir() {
    try {
      await fs.mkdir(this.dataDir, {
        recursive: true
      });
    } catch (error) {
      console.error("[共享数据] 创建目录失败:", error);
      throw error;
    }
  }
  async syncAccounts(arg1, arg2 = {}) {
    try {
      await this.ensureDataDir();
      const deletedSet = new Set((Array.isArray(arg2.deletedEmails) ? arg2.deletedEmails : []).filter(Boolean).map(arg12 => String(arg12).toLowerCase()));
      const mapResult = (arg1 || []).map(arg12 => ({
        ...arg12,
        name: arg12.name || arg12.email,
        password: arg12.password || "",
        apiKey: arg12.apiKey || "",
        apiServerUrl: arg12.apiServerUrl || "https://server.self-serve.windsurf.com",
        refreshToken: arg12.refreshToken || "",
        idToken: arg12.idToken || "",
        idTokenExpiresAt: arg12.idTokenExpiresAt || 0,
        planName: arg12.planName || arg12.type || "",
        createdAt: arg12.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        source: "electron"
      }));
      let arr = [];
      let num = 0;
      if (!arg2.forceOverwrite) {
        try {
          const readsharedaccountsResult = await this.readSharedAccounts();
          if (readsharedaccountsResult.success && Array.isArray(readsharedaccountsResult.accounts) && readsharedaccountsResult.accounts.length > 0) {
            const set = new Set(mapResult.map(arg12 => (arg12.email || "").toLowerCase()).filter(Boolean));
            arr = readsharedaccountsResult.accounts.filter(arg12 => {
              const tolowercaseResult = (arg12.email || "").toLowerCase();
              if (!tolowercaseResult) {
                return false;
              }
              if (set.has(tolowercaseResult)) {
                return false;
              }
              if (deletedSet.has(tolowercaseResult)) {
                return false;
              }
              return true;
            });
            num = arr.length;
          }
        } catch (err) {
          console.warn("[共享数据] 合并共享文件失败，本次仅写入主软件数据:", err.message);
          arr = [];
        }
      }
      const arr2 = [...mapResult, ...arr];
      await fs.writeFile(this.accountsFile, JSON.stringify(arr2, null, 2), {
        encoding: "utf-8"
      });
      await fs.writeFile(this.syncFlagFile, Date.now().toString(), {
        encoding: "utf-8"
      });
      if (num > 0) {
        console.log("[共享数据] 已同步主软件 " + mapResult.length + " 个账号 + 保留共享独有 " + num + " 个（防止覆盖插件加的号）");
      } else if (deletedSet.size > 0) {
        console.log("[共享数据] 已同步 " + mapResult.length + " 个账号，同时清除 " + deletedSet.size + " 个被主软件删除的邮箱");
      } else if (arg2.forceOverwrite) {
        console.log("[共享数据] 已强制覆盖共享文件为 " + mapResult.length + " 个账号");
      } else {
        console.log("[共享数据] 已同步 " + mapResult.length + " 个账号到共享文件");
      }
      return {
        success: true,
        total: arr2.length,
        mergedExtras: num
      };
    } catch (error) {
      console.error("[共享数据] 同步账号失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  }
  async readSharedAccounts() {
    try {
      const readfileResult = await fs.readFile(this.accountsFile, "utf-8");
      return {
        success: true,
        accounts: JSON.parse(readfileResult)
      };
    } catch (error) {
      if (error.code === "ENOENT") {
        return {
          success: true,
          accounts: []
        };
      }
      console.error("[共享数据] 读取共享账号失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  }
  async syncFromShared(arg1) {
    try {
      const readsharedaccountsResult = await this.readSharedAccounts();
      if (!readsharedaccountsResult.success) {
        return {
          success: true,
          updatedCount: 0,
          addedCount: 0,
          removedCount: 0
        };
      }
      const v1 = Array.isArray(readsharedaccountsResult.accounts) ? readsharedaccountsResult.accounts : [];
      let arr = [];
      try {
        const readfileResult = await fs.readFile(arg1, "utf-8");
        arr = JSON.parse(readfileResult);
        if (!Array.isArray(arr)) {
          arr = [];
        }
      } catch (error) {
        if (error.code !== "ENOENT") {
          console.error("[共享数据] 读取主体账号文件失败:", error);
        }
        return {
          success: false,
          error: error.message
        };
      }
      if (v1.length === 0 && arr.length > 0) {
        console.warn("[共享数据] 共享文件为空但主文件非空，疑似中间态写入，跳过本次反向同步");
        return {
          success: true,
          updatedCount: 0,
          addedCount: 0,
          removedCount: 0
        };
      }
      const arr2 = ["type", "planName", "billingStrategy", "dailyQuotaRemainingPercent", "weeklyQuotaRemainingPercent", "dailyQuotaResetAtUnix", "weeklyQuotaResetAtUnix", "availablePromptCredits", "availableFlowCredits", "monthlyPromptCredits", "monthlyFlowCredits", "credits", "totalCredits", "usedCredits", "usage", "planInfo", "planStart", "expiresAt", "queryUpdatedAt", "refreshToken", "idToken", "idTokenExpiresAt", "manualFrozen", "authProvider", "devinAuth1Token", "devinAccountId", "devinPrimaryOrgId", "authMethod"];
      const v2 = arg12 => arg12 === undefined || arg12 === null || arg12 === "";
      const v3 = arg12 => v2(arg12) || arg12 === 0;
      const set = new Set(["dailyQuotaRemainingPercent", "weeklyQuotaRemainingPercent"]);
      const v4 = (arg12, arg2, arg3) => {
        if (arg12 === arg2) {
          return true;
        }
        if (set.has(arg3)) {
          if (v2(arg12) && v2(arg2)) {
            return true;
          }
        } else if (v3(arg12) && v3(arg2)) {
          return true;
        }
        if (arg12 === null || arg2 === null || arg12 === undefined || arg2 === undefined) {
          return false;
        }
        if (typeof arg12 === "object" || typeof arg2 === "object") {
          try {
            return JSON.stringify(arg12) === JSON.stringify(arg2);
          } catch {
            return false;
          }
        }
        return false;
      };
      let num = 0;
      let num2 = 0;
      let num3 = 0;
      for (const v12 of v1) {
        const v13 = arr.find(arg12 => arg12.id === v12.id) || arr.find(arg12 => arg12.email && v12.email && arg12.email.toLowerCase() === v12.email.toLowerCase());
        if (!v13) {
          if (v12.email) {
            const toisostringResult = new Date().toISOString();
            arr.push({
              ...v12,
              createdAt: v12.createdAt || toisostringResult,
              updatedAt: v12.updatedAt || toisostringResult
            });
            num2++;
          }
          continue;
        }
        let v22 = false;
        for (const v14 of arr2) {
          if (v12[v14] !== undefined && v12[v14] !== null && v12[v14] !== "") {
            if (!v4(v13[v14], v12[v14], v14)) {
              v13[v14] = v12[v14];
              v22 = true;
            }
          }
        }
        if (v22) {
          v13.updatedAt = v12.updatedAt || new Date().toISOString();
          num++;
        }
      }
      const sharedIdSet = new Set();
      const sharedEmailSet = new Set();
      for (const v12 of v1) {
        if (v12.id) {
          sharedIdSet.add(v12.id);
        }
        if (v12.email) {
          sharedEmailSet.add(String(v12.email).toLowerCase());
        }
      }
      const filterResult = arr.filter(arg12 => {
        if (!arg12.id && !arg12.email) {
          return true;
        }
        const v22 = arg12.id && sharedIdSet.has(arg12.id) || arg12.email && sharedEmailSet.has(String(arg12.email).toLowerCase());
        if (!v22) {
          num3++;
          return false;
        }
        return true;
      });
      if (num3 > 0) {
        arr = filterResult;
      }
      const v5 = num + num2 + num3;
      if (v5 > 0) {
        await fs.writeFile(arg1, JSON.stringify(arr, null, 2), {
          encoding: "utf-8"
        });
        console.log("[共享数据] 反向同步完成: 新增 " + num2 + " / 删除 " + num3 + " / 更新 " + num);
      }
      return {
        success: true,
        updatedCount: v5,
        addedCount: num2,
        removedCount: num3
      };
    } catch (error) {
      console.error("[共享数据] 反向同步失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  }
  watchSharedFile(arg1, arg2) {
    const fsSync = require("fs");
    const crypto = require("crypto");
    if (!fsSync.existsSync(this.dataDir)) {
      console.warn("[共享数据] 共享数据目录不存在，无法监听");
      return null;
    }
    const num = 5000;
    let v3 = null;
    const watchResult = fsSync.watch(this.dataDir, (arg12, arg22) => {
      if (arg22 !== "accounts.json") {
        return;
      }
      if (v3) {
        clearTimeout(v3);
      }
      v3 = setTimeout(async () => {
        try {
          const nowResult = Date.now();
          if (nowResult - this._lastReverseSyncTime < num) {
            return;
          }
          try {
            const readfileResult = await fs.readFile(this.accountsFile, "utf-8");
            const parseResult = JSON.parse(readfileResult);
            if (Array.isArray(parseResult)) {
              const mapResult = parseResult.map(arg13 => {
                const {
                  updatedAt: v2,
                  source: v32,
                  createdAt: v4,
                  ...v5
                } = arg13;
                return v5;
              });
              const contentHash = crypto.createHash("md5").update(JSON.stringify(mapResult)).digest("hex");
              if (contentHash === this._lastSharedContentHash) {
                return;
              }
              this._lastSharedContentHash = contentHash;
            }
          } catch {}
          const syncfromsharedResult = await this.syncFromShared(arg1);
          if (syncfromsharedResult.updatedCount > 0) {
            this._lastReverseSyncTime = Date.now();
            if (syncfromsharedResult.addedCount > 0 || syncfromsharedResult.removedCount > 0) {
              console.log("[共享数据] 检测到插件更新，已反向同步 " + syncfromsharedResult.updatedCount + " 个账号");
            }
            if (typeof arg2 === "function") {
              try {
                arg2({
                  updatedCount: syncfromsharedResult.updatedCount,
                  addedCount: syncfromsharedResult.addedCount || 0,
                  removedCount: syncfromsharedResult.removedCount || 0
                });
              } catch (err) {
                console.warn("[共享数据] onSynced 回调异常（忽略）:", err && err.message);
              }
            }
          }
        } catch (err) {
          console.warn("[共享数据] 反向同步异常:", err.message);
        }
      }, 500);
    });
    console.log("[共享数据] 已开始监听共享文件变化（反向同步）");
    return watchResult;
  }
  getDataDir() {
    return this.dataDir;
  }
}
const sharedDataManager = new SharedDataManager();
module.exports = {
  SharedDataManager: SharedDataManager,
  sharedDataManager: sharedDataManager
};