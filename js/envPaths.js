'use strict';

const fs = require("fs");
const path = require("path");
const os = require("os");
const DEFAULT_PRODUCT_NAME = "Windsurf";
const SHARED_ROOT_DIRNAME = ".xinghuowindsurf";
const SHARED_SUBDIR = "shared-data";
function safeGetElectronApp() {
  try {
    const electron = require("electron");
    if (electron && electron.app) {
      return electron.app;
    } else {
      return null;
    }
  } catch (err) {
    return null;
  }
}
function detectProductName(arg1) {
  const v2 = arg1 || {};
  if (v2.configured && typeof v2.configured === "string" && v2.configured.trim()) {
    return v2.configured.trim();
  }
  const app = safeGetElectronApp();
  if (app && typeof app.getName === "function") {
    try {
      const getnameResult = app.getName();
      if (getnameResult && typeof getnameResult === "string" && getnameResult.trim()) {
        return getnameResult.trim();
      }
    } catch (err) {}
  }
  try {
    const basenameResult = path.basename(process.execPath || "", path.extname(process.execPath || ""));
    if (basenameResult && !/^(node|electron)$/i.test(basenameResult)) {
      return basenameResult;
    }
  } catch (err) {}
  return DEFAULT_PRODUCT_NAME;
}
function getAppDataRoot() {
  const homedirResult = os.homedir();
  if (process.platform === "win32") {
    return process.env.APPDATA || path.join(homedirResult, "AppData", "Roaming");
  }
  if (process.platform === "darwin") {
    return path.join(homedirResult, "Library", "Application Support");
  }
  return process.env.XDG_CONFIG_HOME || path.join(homedirResult, ".config");
}
function probeWritable(arg1) {
  if (!arg1 || typeof arg1 !== "string") {
    return false;
  }
  try {
    fs.mkdirSync(arg1, {
      recursive: true
    });
    const joinResult = path.join(arg1, ".wprobe_" + process.pid + "_" + Date.now());
    fs.writeFileSync(joinResult, "ok");
    try {
      fs.unlinkSync(joinResult);
    } catch (err) {}
    return true;
  } catch (err) {
    return false;
  }
}
function pickWritableDir(arg1, arg2) {
  const arr = [];
  const v3 = Array.isArray(arg1) ? arg1.filter(Boolean) : [];
  for (const v1 of v3) {
    arr.push(v1);
    if (probeWritable(v1)) {
      return {
        dir: v1,
        fallbackUsed: false,
        tried: arr
      };
    }
  }
  const joinResult = path.join(os.tmpdir(), arg2 || "xinghuowindsurf-fallback");
  arr.push(joinResult);
  try {
    fs.mkdirSync(joinResult, {
      recursive: true
    });
  } catch (err) {}
  return {
    dir: joinResult,
    fallbackUsed: true,
    tried: arr
  };
}
function getSharedDataDir(arg1) {
  const v2 = arg1 || {};
  const arr = [];
  if (v2.override) {
    arr.push(v2.override);
  }
  arr.push(path.join(getAppDataRoot(), SHARED_ROOT_DIRNAME, SHARED_SUBDIR));
  arr.push(path.join(os.homedir(), SHARED_ROOT_DIRNAME, SHARED_SUBDIR));
  return pickWritableDir(arr, "xinghuowindsurf-shared-data");
}
function getProductUserDataCandidates(arg1) {
  const v2 = arg1 || detectProductName();
  const homedirResult = os.homedir();
  const arr = [];
  if (process.platform === "win32") {
    const appData = process.env.APPDATA || path.join(homedirResult, "AppData", "Roaming");
    arr.push(path.join(appData, v2));
    if (v2 !== DEFAULT_PRODUCT_NAME) {
      arr.push(path.join(appData, DEFAULT_PRODUCT_NAME));
    }
  } else if (process.platform === "darwin") {
    arr.push(path.join(homedirResult, "Library", "Application Support", v2));
    if (v2 !== DEFAULT_PRODUCT_NAME) {
      arr.push(path.join(homedirResult, "Library", "Application Support", DEFAULT_PRODUCT_NAME));
    }
  } else {
    const v1 = process.env.XDG_CONFIG_HOME || path.join(homedirResult, ".config");
    arr.push(path.join(v1, v2));
    if (v2 !== DEFAULT_PRODUCT_NAME) {
      arr.push(path.join(v1, DEFAULT_PRODUCT_NAME));
    }
  }
  return arr;
}
function resolveProductUserData(arg1) {
  const getproductuserdatacandidatesResult = getProductUserDataCandidates(arg1);
  for (const v1 of getproductuserdatacandidatesResult) {
    try {
      if (fs.existsSync(v1)) {
        return {
          dir: v1,
          existed: true,
          tried: getproductuserdatacandidatesResult
        };
      }
    } catch (err) {}
  }
  return {
    dir: getproductuserdatacandidatesResult[0],
    existed: false,
    tried: getproductuserdatacandidatesResult
  };
}
module.exports = {
  DEFAULT_PRODUCT_NAME: DEFAULT_PRODUCT_NAME,
  SHARED_ROOT_DIRNAME: SHARED_ROOT_DIRNAME,
  SHARED_SUBDIR: SHARED_SUBDIR,
  detectProductName: detectProductName,
  getAppDataRoot: getAppDataRoot,
  probeWritable: probeWritable,
  pickWritableDir: pickWritableDir,
  getSharedDataDir: getSharedDataDir,
  getProductUserDataCandidates: getProductUserDataCandidates,
  resolveProductUserData: resolveProductUserData
};