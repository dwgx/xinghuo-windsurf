const fs = require("fs");
const path = require("path");
const OperationType = {
  ADD_ACCOUNT: "add_account",
  DELETE_ACCOUNT: "delete_account",
  SWITCH_ACCOUNT: "switch_account",
  PATCH_APPLY: "patch_apply",
  PATCH_REMOVE: "patch_remove",
  TOKEN_REFRESH: "token_refresh",
  QUOTA_QUERY: "quota_query",
  MACHINE_ID_RESET: "machine_id_reset",
  BATCH_OPERATION: "batch_operation",
  ERROR: "error"
};
const OperationStatus = {
  SUCCESS: "success",
  FAILED: "failed",
  SKIPPED: "skipped"
};
class OperationLogger {
  static _logPath = null;
  static _logs = null;
  static MAX_LOGS = 500;
  static _ensureLogPath() {
    if (this._logPath) {
      return this._logPath;
    }
    try {
      const os = require("os");
      const homedirResult = os.homedir();
      const logDir = path.join(homedirResult, ".xinghuowindsurf");
      if (!fs.existsSync(logDir)) {
        fs.mkdirSync(logDir, {
          recursive: true
        });
      }
      this._logPath = path.join(logDir, "operation_logs.json");
      return this._logPath;
    } catch (err) {
      console.warn("[OperationLogger] 无法创建日志目录:", err.message);
      return null;
    }
  }
  static _loadLogs() {
    if (this._logs !== null) {
      return this._logs;
    }
    const logPath = this._ensureLogPath();
    if (!logPath) {
      this._logs = [];
      return this._logs;
    }
    try {
      if (fs.existsSync(logPath)) {
        const readfilesyncResult = fs.readFileSync(logPath, "utf-8");
        this._logs = JSON.parse(readfilesyncResult);
        if (!Array.isArray(this._logs)) {
          this._logs = [];
        }
      } else {
        this._logs = [];
      }
    } catch (err) {
      console.warn("[OperationLogger] 日志文件解析失败，将重置:", err.message);
      this._logs = [];
    }
    return this._logs;
  }
  static _saveLogs() {
    const logPath = this._ensureLogPath();
    if (!logPath || !this._logs) {
      return;
    }
    try {
      if (this._logs.length > this.MAX_LOGS) {
        this._logs = this._logs.slice(-this.MAX_LOGS);
      }
      fs.writeFileSync(logPath, JSON.stringify(this._logs, null, 2), "utf-8");
    } catch (err) {
      console.warn("[OperationLogger] 保存日志失败:", err.message);
    }
  }
  static log(type, arg1, arg2, arg3 = {}) {
    const logs = this._loadLogs();
    const obj = {
      id: Date.now().toString(36) + Math.random().toString(36).substring(2, 6),
      type: type,
      status: arg1,
      message: arg2,
      timestamp: new Date().toISOString(),
      ...arg3
    };
    logs.push(obj);
    console.log("[操作日志] [" + type + "] [" + arg1 + "] " + arg2);
    setImmediate(() => this._saveLogs());
    return obj;
  }
  static success(type, arg1, arg2 = {}) {
    return this.log(type, OperationStatus.SUCCESS, arg1, arg2);
  }
  static fail(type, arg1, arg2 = {}) {
    return this.log(type, OperationStatus.FAILED, arg1, arg2);
  }
  static getRecent(page = 1, pageSize = 50) {
    const logs = this._loadLogs();
    const reverseResult = [...logs].reverse();
    const v1 = (page - 1) * pageSize;
    const v2 = v1 + pageSize;
    return {
      logs: reverseResult.slice(v1, v2),
      total: logs.length
    };
  }
  static getByType(type, arg1 = 50) {
    const logs = this._loadLogs();
    return logs.filter(arg12 => arg12.type === type).slice(-arg1).reverse();
  }
  static clear() {
    this._logs = [];
    this._saveLogs();
    console.log("[OperationLogger] 日志已清空");
  }
}
module.exports = {
  OperationLogger: OperationLogger,
  OperationType: OperationType,
  OperationStatus: OperationStatus
};
if (typeof window !== "undefined") {
  window.OperationLogger = OperationLogger;
  window.OperationType = OperationType;
  window.OperationStatus = OperationStatus;
}