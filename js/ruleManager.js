const fs = require("fs").promises;
class RuleManager {
  constructor(arg1) {
    this.pm = arg1;
  }
  async loadRules() {
    try {
      const readfileResult = await fs.readFile(this.pm.rulesFile, "utf-8");
      const parseResult = JSON.parse(readfileResult);
      const obj = {
        projectRule: parseResult.projectRule || null,
        systemRule: parseResult.systemRule || null,
        askContinueRule: parseResult.askContinueRule || null
      };
      return obj;
    } catch (error) {
      if (error.code === "ENOENT") {
        return {
          projectRule: null,
          systemRule: null,
          askContinueRule: null
        };
      }
      console.error("[规则管理] 加载规则配置失败:", error);
      return {
        projectRule: null,
        systemRule: null,
        askContinueRule: null
      };
    }
  }
  async saveRules(arg1) {
    try {
      await this.pm.ensureSharedDataDir();
      await fs.writeFile(this.pm.rulesFile, JSON.stringify(arg1, null, 2), "utf-8");
      await this.pm.triggerSync();
      return {
        success: true
      };
    } catch (error) {
      console.error("[规则管理] 保存规则配置失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  }
  async updateRule(arg1, arg2) {
    try {
      const loadrulesResult = await this.loadRules();
      const arr = ["projectRule", "systemRule", "askContinueRule"];
      if (!arr.includes(arg1)) {
        return {
          success: false,
          error: "规则类型不存在"
        };
      }
      loadrulesResult[arg1] = {
        ...(loadrulesResult[arg1] || {}),
        ...arg2,
        updatedAt: new Date().toISOString()
      };
      return await this.saveRules(loadrulesResult);
    } catch (error) {
      console.error("[规则管理] 更新规则失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  }
  async resetRule(arg1) {
    try {
      const loadrulesResult = await this.loadRules();
      if (!this.pm.defaultRules[arg1]) {
        return {
          success: false,
          error: "规则类型不存在"
        };
      }
      loadrulesResult[arg1] = {
        ...this.pm.defaultRules[arg1],
        updatedAt: new Date().toISOString()
      };
      return await this.saveRules(loadrulesResult);
    } catch (error) {
      console.error("[规则管理] 重置规则失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  }
}
module.exports = RuleManager;