const {
  exec
} = require("child_process");
const {
  promisify
} = require("util");
const crypto = require("crypto");
const {
  v4: uuidv4
} = require("uuid");
const fs = require("fs").promises;
const path = require("path");
const os = require("os");
const execAsync = promisify(exec);
let logCallback = null;
function setLogCallback(arg1) {
  logCallback = arg1;
}
function log(arg1, type = "info") {
  console.log(arg1);
  if (logCallback) {
    logCallback({
      message: arg1,
      type: type
    });
  }
}
function generateMachineIds() {
  const platform = process.platform;
  return {
    mainMachineId: uuidv4().toLowerCase(),
    telemetryMachineId: crypto.createHash("sha256").update(crypto.randomBytes(32)).digest("hex"),
    macMachineId: platform === "darwin" ? crypto.createHash("sha512").update(crypto.randomBytes(64)).digest("hex") : null,
    sqmId: "{" + uuidv4().toUpperCase() + "}",
    devDeviceId: uuidv4().toLowerCase(),
    serviceMachineId: uuidv4().toLowerCase()
  };
}
function getWindsurfUserDataPath() {
  const platform = process.platform;
  if (platform === "win32") {
    return path.join(process.env.APPDATA, "Windsurf");
  } else if (platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", "Windsurf");
  } else {
    return path.join(os.homedir(), ".config", "Windsurf");
  }
}
async function detectWindsurfInstallPath() {
  const platform = process.platform;
  if (platform !== "win32") {
    return null;
  }
  const username = os.userInfo().username;
  const possiblePaths = ["C:\\Users\\" + username + "\\AppData\\Local\\Programs\\Windsurf", "C:\\Users\\Administrator\\AppData\\Local\\Programs\\Windsurf", "C:\\Users\\admin\\AppData\\Local\\Programs\\Windsurf", "D:\\Windsurf", "E:\\Windsurf", "F:\\Windsurf", "D:\\Programs\\Windsurf", "E:\\Programs\\Windsurf", "F:\\Programs\\Windsurf", "D:\\Program Files\\Windsurf", "E:\\Program Files\\Windsurf", "F:\\Program Files\\Windsurf"];
  for (const v1 of possiblePaths) {
    try {
      const joinResult = path.join(v1, "Windsurf.exe");
      await fs.access(joinResult);
      log(" 检测到 Windsurf 安装路径: " + v1, "success");
      return v1;
    } catch (err) {}
  }
  log(" 未能自动检测到 Windsurf 安装路径", "warning");
  return null;
}
function getWindsurfPaths() {
  const getwindsurfuserdatapathResult = getWindsurfUserDataPath();
  return {
    userDataPath: getwindsurfuserdatapathResult,
    machineIdFile: path.join(getwindsurfuserdatapathResult, "machineid"),
    storageJson: path.join(getwindsurfuserdatapathResult, "User", "globalStorage", "storage.json"),
    stateDb: path.join(getwindsurfuserdatapathResult, "User", "globalStorage", "state.vscdb")
  };
}
async function checkWindsurfRunning() {
  try {
    const {
      WindsurfPathDetector: requireResult
    } = require(path.join(__dirname, "..", "js", "accountSwitcher"));
    return await requireResult.isRunning();
  } catch (error) {
    log("检测运行状态失败: " + error.message, "warning");
    return false;
  }
}
async function closeWindsurf() {
  try {
    log(" 正在关闭 Windsurf 应用...", "info");
    const {
      WindsurfPathDetector: requireResult
    } = require(path.join(__dirname, "..", "js", "accountSwitcher"));
    await requireResult.closeWindsurf();
    log(" Windsurf 应用已关闭", "success");
    return {
      success: true
    };
  } catch (error) {
    log(" 关闭 Windsurf 失败: " + error.message, "error");
    return {
      success: false,
      error: error.message
    };
  }
}
async function updateMachineIdFile(arg1, arg2) {
  try {
    log(" 正在更新 machineid 文件...", "info");
    await fs.mkdir(path.dirname(arg1), {
      recursive: true
    });
    await fs.writeFile(arg1, arg2, "utf-8");
    log(" machineid 文件已更新: " + arg2, "success");
    return {
      success: true
    };
  } catch (error) {
    log(" 更新 machineid 文件失败: " + error.message, "error");
    return {
      success: false,
      error: error.message
    };
  }
}
async function updateStorageJson(arg1, arg2) {
  try {
    log(" 正在更新 storage.json...", "info");
    await fs.mkdir(path.dirname(arg1), {
      recursive: true
    });
    let obj = {};
    try {
      const content = await fs.readFile(arg1, "utf-8");
      obj = JSON.parse(content);
      log(" 已读取现有 storage.json", "success");
    } catch (err) {
      log(" 未找到现有 storage.json，将创建新文件", "info");
    }
    obj["telemetry.machineId"] = arg2.telemetryMachineId;
    obj["telemetry.sqmId"] = arg2.sqmId;
    obj["telemetry.devDeviceId"] = arg2.devDeviceId;
    if (arg2.macMachineId) {
      obj["telemetry.macMachineId"] = arg2.macMachineId;
    }
    await fs.writeFile(arg1, JSON.stringify(obj, null, 2));
    log(" storage.json 已更新", "success");
    log("  - telemetry.machineId: " + arg2.telemetryMachineId.substring(0, 16) + "...", "info");
    log("  - telemetry.sqmId: " + arg2.sqmId, "info");
    log("  - telemetry.devDeviceId: " + arg2.devDeviceId, "info");
    if (arg2.macMachineId) {
      log("  - telemetry.macMachineId: " + arg2.macMachineId.substring(0, 16) + "...", "info");
    }
    return {
      success: true
    };
  } catch (error) {
    log(" 更新 storage.json 失败: " + error.message, "error");
    return {
      success: false,
      error: error.message
    };
  }
}
async function updateServiceMachineId(arg1, arg2) {
  try {
    log(" 正在更新 state.vscdb 中的 serviceMachineId...", "info");
    try {
      await fs.access(arg1);
    } catch (err) {
      log(" 数据库文件不存在，跳过更新 serviceMachineId", "info");
      return {
        success: true
      };
    }
    let SQL;
    let v1;
    try {
      const initSqlJs = require("sql.js");
      const dbBuffer = await fs.readFile(arg1);
      const initPromise = initSqlJs();
      const timeoutPromise = new Promise((arg12, arg22) => setTimeout(() => arg22(new Error("sql.js初始化超时")), 10000));
      SQL = await Promise.race([initPromise, timeoutPromise]);
      v1 = new SQL.Database(dbBuffer);
    } catch (sqlError) {
      log("sql.js初始化失败: " + sqlError.message, "error");
      log("这可能是首次运行，将跳过机器码重置", "info");
      return {
        success: false,
        error: sqlError.message
      };
    }
    try {
      v1.run("INSERT OR REPLACE INTO ItemTable (key, value) VALUES (?, ?)", ["storage.serviceMachineId", arg2]);
      const exportResult = v1.export();
      await fs.writeFile(arg1, exportResult);
      log(" serviceMachineId 已更新: " + arg2, "success");
      return {
        success: true
      };
    } finally {
      v1.close();
    }
  } catch (error) {
    log(" 更新 serviceMachineId 失败: " + error.message, "error");
    return {
      success: false,
      error: error.message
    };
  }
}
async function clearWindsurfCache() {
  try {
    log(" 正在清除 Windsurf 缓存目录...", "info");
    const getwindsurfuserdatapathResult = getWindsurfUserDataPath();
    const arr = [path.join(getwindsurfuserdatapathResult, "Cache"), path.join(getwindsurfuserdatapathResult, "CachedData"), path.join(getwindsurfuserdatapathResult, "CachedExtensions"), path.join(getwindsurfuserdatapathResult, "CachedExtensionVSIXs"), path.join(getwindsurfuserdatapathResult, "Code Cache"), path.join(getwindsurfuserdatapathResult, "GPUCache")];
    let num = 0;
    for (const v1 of arr) {
      try {
        await fs.access(v1);
        await fs.rm(v1, {
          recursive: true,
          force: true
        });
        log(" 已清除: " + path.basename(v1), "success");
        num++;
      } catch (err) {}
    }
    log(" Windsurf 缓存目录清除完成 (清除了 " + num + " 个目录)", "success");
    return {
      success: true
    };
  } catch (error) {
    log(" 清除 Windsurf 缓存失败（可忽略）: " + error.message, "warning");
    return {
      success: true
    };
  }
}
async function resetMacIdentifiers() {
  try {
    log(" 正在重置 macOS Windsurf 系统标识符...", "info");
    const homedirResult = os.homedir();
    const arr = [path.join(homedirResult, "Library/Caches/com.windsurf"), path.join(homedirResult, "Library/Saved Application State/com.windsurf.savedState")];
    let num = 0;
    for (const v1 of arr) {
      try {
        await fs.access(v1);
        await fs.rm(v1, {
          recursive: true,
          force: true
        });
        log(" 已删除缓存目录: " + path.basename(v1), "success");
        num++;
      } catch (err) {
        log(" 跳过不存在的目录: " + path.basename(v1), "info");
      }
    }
    const joinResult = path.join(homedirResult, "Library/Application Support/Windsurf/.installerId");
    try {
      await fs.access(joinResult);
      await fs.unlink(joinResult);
      log(" 已删除 .installerId 文件", "success");
      num++;
    } catch (err) {
      log(" 跳过不存在的 .installerId 文件", "info");
    }
    log(" macOS Windsurf 系统标识符已重置 (清理了 " + num + " 项)", "success");
    return {
      success: true
    };
  } catch (error) {
    log(" 重置 macOS Windsurf 标识符失败: " + error.message, "error");
    return {
      success: false,
      error: error.message
    };
  }
}
async function resetWindowsIdentifiers(arg1) {
  if (process.platform !== "win32") {
    return {
      success: true
    };
  }
  let num = 0;
  try {
    log(" 正在重置 Windows 注册表标识符...", "info");
    try {
      const execasyncResult = execAsync("reg query \"HKLM\\SOFTWARE\\Microsoft\\Cryptography\" /v MachineGuid");
      const joinResult = path.join(os.homedir(), ".windsurf_machine_guid_backup");
      await fs.writeFile(joinResult, JSON.stringify({
        backupTime: new Date().toISOString(),
        command: "reg query HKLM\\SOFTWARE\\Microsoft\\Cryptography /v MachineGuid"
      }), "utf-8");
      log(" 已备份注册表信息到 " + joinResult, "info");
    } catch (err) {
      log(" 备份注册表信息失败（可忽略）: " + err.message, "warning");
    }
    const mainmachineid = arg1.mainMachineId;
    try {
      await execAsync("reg add \"HKLM\\SOFTWARE\\Microsoft\\Cryptography\" /v MachineGuid /t REG_SZ /d \"" + mainmachineid + "\" /f");
      log(" 注册表 MachineGuid 已重置: " + mainmachineid, "success");
      num++;
    } catch (err) {
      if (err.message.includes("拒绝") || err.message.includes("denied") || err.message.includes("Access")) {
        log(" 注册表 MachineGuid 重置需要管理员权限，已跳过", "warning");
        log("   提示: 以管理员身份运行本软件可完成更深度的重置", "warning");
      } else {
        log(" 注册表 MachineGuid 重置失败: " + err.message, "warning");
      }
    }
    try {
      await execAsync("reg add \"HKLM\\SOFTWARE\\Microsoft\\SQMClient\" /v MachineId /t REG_SZ /d \"" + arg1.sqmId + "\" /f");
      log(" 注册表 SQMClient MachineId 已重置", "success");
      num++;
    } catch (err) {
      log(" 注册表 SQMClient MachineId 重置跳过: " + err.message, "warning");
    }
  } catch (regError) {
    log(" 注册表重置出错: " + regError.message, "warning");
  }
  try {
    const joinResult = path.join(getWindsurfUserDataPath(), "Local State");
    try {
      const content = await fs.readFile(joinResult, "utf-8");
      const parseResult = JSON.parse(content);
      let v1 = false;
      if (parseResult.os_crypt && parseResult.os_crypt.audit_enabled !== undefined) {
        log(" Local State os_crypt 字段存在（不修改加密配置）", "info");
      }
      if (parseResult.user_experience_metrics) {
        parseResult.user_experience_metrics.client_id = arg1.devDeviceId;
        v1 = true;
      }
      if (parseResult.crash_reporter) {
        parseResult.crash_reporter.client_id = arg1.devDeviceId;
        v1 = true;
      }
      if (v1) {
        await fs.writeFile(joinResult, JSON.stringify(parseResult, null, 2));
        log(" Local State 中的 device_id/client_id 已重置", "success");
        num++;
      } else {
        log(" Local State 中无需重置的字段", "info");
      }
    } catch (err) {
      log(" Local State 处理失败（可忽略）: " + err.message, "warning");
    }
  } catch (error) {
    log(" Local State 重置出错: " + error.message, "warning");
  }
  try {
    const joinResult = path.join(getWindsurfUserDataPath(), "User", "globalStorage");
    const arr = ["codeium.windsurf", "codeium.codeium"];
    for (const v1 of arr) {
      const joinResult2 = path.join(joinResult, v1);
      try {
        await fs.access(joinResult2);
        await fs.rm(joinResult2, {
          recursive: true,
          force: true
        });
        log(" 已清理扩展存储: " + v1, "success");
        num++;
      } catch (err) {}
    }
  } catch (error) {
    log(" 扩展存储清理出错: " + error.message, "warning");
  }
  log(" Windows 标识符重置完成 (重置了 " + num + " 项)", "success");
  return {
    success: true,
    resetCount: num
  };
}
async function fullResetWindsurf(arg1 = null) {
  try {
    log("", "info");
    log("=".repeat(60), "info");
    log(" 开始重置 Windsurf 机器ID", "info");
    log("=".repeat(60), "info");
    log("", "info");
    if (process.platform === "win32" && !arg1) {
      log(" 步骤 0: 检测 Windsurf 安装路径", "info");
      const detectwindsurfinstallpathResult = await detectWindsurfInstallPath();
      if (detectwindsurfinstallpathResult) {
        log(" 已检测到安装路径: " + detectwindsurfinstallpathResult, "success");
      } else {
        log(" 未检测到安装路径，将使用默认配置路径", "warning");
      }
      log("", "info");
    }
    const checkwindsurfrunningResult = await checkWindsurfRunning();
    if (checkwindsurfrunningResult) {
      const closeResult = await closeWindsurf();
      if (!closeResult.success) {
        throw new Error(closeResult.error);
      }
    } else {
      log(" Windsurf 未运行，无需关闭", "info");
    }
    log("", "info");
    log(" 步骤 1: 生成新的机器ID", "info");
    const generatemachineidsResult = generateMachineIds();
    log(" 已生成新的机器ID", "success");
    log("  - 主机器ID: " + generatemachineidsResult.mainMachineId, "info");
    log("  - 遥测ID: " + generatemachineidsResult.telemetryMachineId.substring(0, 16) + "...", "info");
    log("  - SQM ID: " + generatemachineidsResult.sqmId, "info");
    log("  - 开发设备ID: " + generatemachineidsResult.devDeviceId, "info");
    log("  - 服务ID: " + generatemachineidsResult.serviceMachineId, "info");
    if (generatemachineidsResult.macMachineId) {
      log("  - macOS机器ID: " + generatemachineidsResult.macMachineId.substring(0, 16) + "...", "info");
    }
    log("", "info");
    log(" 步骤 2: 更新配置文件", "info");
    const paths = getWindsurfPaths();
    const updatemachineidfileResult = await updateMachineIdFile(paths.machineIdFile, generatemachineidsResult.mainMachineId);
    if (!updatemachineidfileResult.success) {
      throw new Error("更新 machineid 文件失败");
    }
    const updatestoragejsonResult = await updateStorageJson(paths.storageJson, generatemachineidsResult);
    if (!updatestoragejsonResult.success) {
      throw new Error("更新 storage.json 失败");
    }
    const updateservicemachineidResult = await updateServiceMachineId(paths.stateDb, generatemachineidsResult.serviceMachineId);
    if (!updateservicemachineidResult.success) {
      log(" 更新数据库失败，但继续执行", "warning");
    }
    log("", "info");
    log(" 步骤 3: 清除 Windsurf 缓存目录", "info");
    await clearWindsurfCache();
    log("", "info");
    log(" 步骤 4: 平台特定处理", "info");
    const platform = process.platform;
    if (platform === "darwin") {
      await resetMacIdentifiers();
    } else if (platform === "win32") {
      await resetWindowsIdentifiers(generatemachineidsResult);
    } else {
      log(" 当前平台无额外处理", "info");
    }
    log("", "info");
    log("=".repeat(60), "success");
    log(" Windsurf 机器ID重置成功！", "success");
    log("=".repeat(60), "success");
    log("", "info");
    log(" 提示: 请重新启动 Windsurf 应用以使更改生效", "warning");
    return {
      success: true,
      message: "Windsurf 机器ID重置成功",
      machineIds: generatemachineidsResult
    };
  } catch (error) {
    log("", "info");
    log("=".repeat(60), "error");
    log(" Windsurf 机器ID重置失败: " + error.message, "error");
    log("=".repeat(60), "error");
    return {
      success: false,
      error: error.message
    };
  }
}
module.exports = {
  fullResetWindsurf: fullResetWindsurf,
  setLogCallback: setLogCallback,
  getWindsurfUserDataPath: getWindsurfUserDataPath,
  getWindsurfPaths: getWindsurfPaths,
  checkWindsurfRunning: checkWindsurfRunning,
  closeWindsurf: closeWindsurf,
  detectWindsurfInstallPath: detectWindsurfInstallPath
};