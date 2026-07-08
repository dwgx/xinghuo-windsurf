'use strict';

const fs = require("fs");
const path = require("path");
const CHANNEL_COOLDOWN_MS = 600000;
const SESSION_TOKEN_CACHE_TTL_MS = 2700000;
const COOLDOWN_FILENAME = "channel-cooldowns.json";
const _channelCooldowns = new Map();
const _sessionTokenCache = new Map();
let _sharedDataDir = null;
function _getSharedDataDir() {
  if (_sharedDataDir) {
    return _sharedDataDir;
  }
  try {
    const envpaths = require("./envPaths");
    const getshareddatadirResult = envpaths.getSharedDataDir();
    _sharedDataDir = getshareddatadirResult.dir;
    return _sharedDataDir;
  } catch (err) {
    return null;
  }
}
function _getCooldownFilePath() {
  const getshareddatadirResult = _getSharedDataDir();
  if (!getshareddatadirResult) {
    return null;
  }
  return path.join(getshareddatadirResult, COOLDOWN_FILENAME);
}
function _loadFromDisk() {
  const getcooldownfilepathResult = _getCooldownFilePath();
  if (!getcooldownfilepathResult) {
    return;
  }
  try {
    if (!fs.existsSync(getcooldownfilepathResult)) {
      return;
    }
    const readfilesyncResult = fs.readFileSync(getcooldownfilepathResult, "utf-8");
    const parseResult = JSON.parse(readfilesyncResult);
    const nowResult = Date.now();
    if (parseResult.cooldowns && typeof parseResult.cooldowns === "object") {
      for (const [v1, v2] of Object.entries(parseResult.cooldowns)) {
        if (typeof v2 === "number" && v2 > nowResult) {
          const getResult = _channelCooldowns.get(v1);
          if (!getResult || v2 > getResult) {
            _channelCooldowns.set(v1, v2);
          }
        }
      }
    }
  } catch (err) {}
}
function _saveToDisk() {
  const getcooldownfilepathResult = _getCooldownFilePath();
  if (!getcooldownfilepathResult) {
    return;
  }
  try {
    const nowResult = Date.now();
    const obj = {};
    for (const [v12, v2] of _channelCooldowns) {
      if (v2 > nowResult) {
        obj[v12] = v2;
      }
    }
    const obj2 = {
      _comment: "通道 429 冷却状态（主体软件 + 插件共享），勿手动修改",
      updatedAt: new Date().toISOString(),
      updatedBy: "main-app",
      cooldowns: obj
    };
    const dirnameResult = path.dirname(getcooldownfilepathResult);
    if (!fs.existsSync(dirnameResult)) {
      fs.mkdirSync(dirnameResult, {
        recursive: true
      });
    }
    const v1 = getcooldownfilepathResult + ".tmp." + Date.now();
    fs.writeFileSync(v1, JSON.stringify(obj2, null, 2), "utf-8");
    fs.renameSync(v1, getcooldownfilepathResult);
  } catch (err) {
    console.warn("[ChannelCooldown] 持久化失败:", err.message);
  }
}
let _diskLoaded = false;
function _ensureDiskLoaded() {
  if (!_diskLoaded) {
    _diskLoaded = true;
    _loadFromDisk();
  }
}
function isChannelInCooldown(arg1) {
  _ensureDiskLoaded();
  const getResult = _channelCooldowns.get(arg1);
  if (!getResult) {
    return false;
  }
  if (Date.now() >= getResult) {
    _channelCooldowns.delete(arg1);
    return false;
  }
  return true;
}
function markChannelCooldown(arg1, arg2) {
  const v3 = arg2 || CHANNEL_COOLDOWN_MS;
  _channelCooldowns.set(arg1, Date.now() + v3);
  console.log("[ChannelCooldown] 通道 " + arg1 + " 被 429 限流，冷却 " + Math.ceil(v3 / 60000) + " 分钟");
  _saveToDisk();
}
function is429Error(error) {
  if (!error) {
    return false;
  }
  const v1 = error.response?.status || error.status;
  if (v1 === 429) {
    return true;
  }
  const v2 = error.message || String(error);
  return v2.includes("429") || v2.includes("Too Many Requests");
}
function getCooldownStatus() {
  _ensureDiskLoaded();
  const nowResult = Date.now();
  const arr = [];
  for (const [v1, v2] of _channelCooldowns) {
    const v12 = v2 - nowResult;
    if (v12 > 0) {
      arr.push({
        url: v1,
        remainingMs: v12
      });
    }
  }
  return arr;
}
function getCachedSessionToken(arg1) {
  const getResult = _sessionTokenCache.get(arg1);
  if (!getResult) {
    return null;
  }
  if (Date.now() >= getResult.expiresAt) {
    _sessionTokenCache.delete(arg1);
    return null;
  }
  return getResult.sessionToken;
}
function cacheSessionToken(arg1, sessionToken, arg2) {
  const v3 = arg2 || SESSION_TOKEN_CACHE_TTL_MS;
  _sessionTokenCache.set(arg1, {
    sessionToken: sessionToken,
    expiresAt: Date.now() + v3
  });
  _cleanExpiredSessionCache();
}
function clearSessionTokenCache(arg1) {
  if (arg1) {
    _sessionTokenCache.delete(arg1);
  } else {
    _sessionTokenCache.clear();
  }
}
function _cleanExpiredSessionCache() {
  const nowResult = Date.now();
  for (const [v1, v2] of _sessionTokenCache) {
    if (nowResult >= v2.expiresAt) {
      _sessionTokenCache.delete(v1);
    }
  }
}
module.exports = {
  isChannelInCooldown: isChannelInCooldown,
  markChannelCooldown: markChannelCooldown,
  is429Error: is429Error,
  getCooldownStatus: getCooldownStatus,
  CHANNEL_COOLDOWN_MS: CHANNEL_COOLDOWN_MS,
  getCachedSessionToken: getCachedSessionToken,
  cacheSessionToken: cacheSessionToken,
  clearSessionTokenCache: clearSessionTokenCache,
  SESSION_TOKEN_CACHE_TTL_MS: SESSION_TOKEN_CACHE_TTL_MS
};