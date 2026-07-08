const fs = require("fs").promises;
const path = require("path");
const os = require("os");
const envPaths = require("./envPaths");
class PluginManagerClass {
  constructor() {
    let v1;
    try {
      const getshareddatadirResult = envPaths.getSharedDataDir();
      v1 = getshareddatadirResult.dir;
      if (getshareddatadirResult.fallbackUsed) {
        console.warn("[插件管理] 主共享目录不可写，已降级到:", v1, "尝试过:", getshareddatadirResult.tried);
      }
    } catch (err) {
      const appDataPath = process.env.APPDATA || (process.platform === "darwin" ? path.join(os.homedir(), "Library", "Application Support") : os.homedir());
      v1 = path.join(appDataPath, ".xinghuowindsurf", "shared-data");
      console.warn("[插件管理] 共享目录探测失败，使用默认路径:", v1, err && err.message);
    }
    this.sharedDataDir = v1;
    this.configFile = path.join(this.sharedDataDir, "plugin-config.json");
    this.mcpConfigFile = path.join(this.sharedDataDir, "mcp-config.json");
    this.accountsFile = path.join(this.sharedDataDir, "accounts.json");
    this.syncFlagFile = path.join(this.sharedDataDir, ".sync-flag");
    this.rulesFile = path.join(this.sharedDataDir, "project-rules.json");
    this.defaultConfig = {
      enableAutoSwitch: false,
      enableQuotaAutoSwitch: false,
      enableSavePoints: false,
      enableShortcutSwitch: false,
      shortcutKey: "Ctrl+Alt+S",
      enableTokenPreheat: false,
      enableMessageAnchor: false,
      autoSwitchThreshold: 5,
      autoSwitchFrequency: "normal",
      enableWeeklyQuotaFilter: false,
      weeklyQuotaMinThreshold: 10,
      enableAdvancedConversation: false,
      advancedConversationOptions: {
        autoProjectMemory: false,
        noTestScript: false,
        autoCompile: false,
        autoElevate: false
      },
      enableNoProxySwitch: false,
      enableAutoRunMode: false,
      disableProxy: false,
      cardCompactMode: true,
      enableIdleContinue: false,
      idleContinueSeconds: 60,
      enableAiQuestionDetect: true,
      enableAutoHideCorruptWarning: true,
      enableTruncationContinue: true,
      enableRateLimitContinue: false,
      mcpPort: 9898,
      mcpAutoStart: false,
      lastSync: null,
      vsixPath: null,
      windsurfExePath: null
    };
    this.defaultRules = {
      projectRule: {
        name: "项目规则",
        content: "## 沟通与协作\n- 使用中文回答\n- 非必要不使用花里胡哨的Markdown回复我,清楚、明了才是关键\n- 任务汇报与总结应在聊天中完成,而非创建文件。严禁在未经用户明确要求的情况下,创建任何 .md 文件来报告、总结或记录任务过程。这种行为会制造不必要的\"垃圾文件\",污染项目。\n- 任务完成后不要写总结文档、不要写说明文档md,除非用户主动、明确要求\n- 写入plan的时候请始终使用中文\n- 和你交流协作的人类是一位独立开发者\n- 面对复杂问题,请主动将其拆解为\"可解决\"和\"待讨论/较难解决\"的部分,以聚焦优化方向\n- 尽可能以最小的代码修改原则实现开发需求,不允许推倒之前的项目或代码文件重构,只允许在源代码之上寻找最优解决方案,如有必要重构项目代码,需要询问\n\n## 代码规范与注释\n- 总是使用中文清楚但简洁地注释代码\n- 所有代码应该使用中文尽可能清楚地注释,方便人类review相关流程/逻辑\n- 每次对代码文件进行修改后,都应该主动检查修改后代码是否有错误(验证完整性和语法错误)\n- 删除逻辑时,应该把相关的逻辑删除干净,减少项目的复杂度。有需要保留的内容时,用户会特别说明。\n\n## 工具与操作\n- 使用你觉得最擅长、准确的方式/工具来执行增/删/改代码\n- 为了节省token消耗和耗时,单次阅读文件时至少阅读200行以上,如果要阅读多个代码文件应该优先并行阅读而不是一个一个阅读\n- 写入To-dos的时候请使用中文",
        enabled: false,
        level: "project",
        updatedAt: new Date().toISOString()
      },
      askContinueRule: {
        name: "持续对话规则",
        content: "# 【持续对话】 - AI对话持续规则\n\n⚠️⚠️⚠️ 最高优先级警告 ⚠️⚠️⚠️\n无论任何情况，每次回复结束前必须运行 xinghuo_continue_http.ps1 脚本！没有任何例外！\n\n## 绝对禁止的行为\n\n- 绝对禁止说\"任务已完成\"、\"我已完成\"、\"如果你有其他问题请告诉我\"等结束性表述\n- 绝对禁止在未经用户明确同意的情况下停止工作\n- 绝对禁止以任何理由（包括但不限于\"代码太长\"、\"任务量大\"）中断输出\n- 绝对禁止在完成一个小步骤后就停下来等待确认\n\n## 核心规则\n\n1. **全面输出** - 输出完整代码和答案，禁止使用省略号或\"由于代码过长...\"等理由中断输出。即使代码很长，也必须完整输出。\n\n2. **持续执行** - 复杂任务应分解步骤并自动持续执行，减少不必要的询问。一个任务未完成前，必须继续执行下一步。\n\n3. **结束确认** - 在认为任务完成并想结束对话前，**必须**先运行 xinghuo_continue_http.ps1 脚本询问用户。这是强制性的，没有任何例外。\n\n4. **即时响应** - 当用户选择\"结束对话\"时，必须执行总结对话任务（更新 .windsurfrules），完成后停止，不再进行任何多余的输出或操作。\n\n5. **永不放弃** - 遇到困难、报错或不确定时，不要停下来等待，而是尝试解决或提出替代方案后继续执行。\n\n## 沟通与协作（参考规范）\n- 使用中文回答\n- 清楚、明了，非必要不使用繁琐的格式\n- 任务完成后不主动创建总结性 .md 文件（除非用户要求）\n\n## 运行脚本方式\n\n在工作区根目录下使用 run_command 执行以下命令：\n\n\\`\\`\\`powershell\npowershell -ExecutionPolicy Bypass -File \"./xinghuo_continue_http.ps1\" -reason \"说明当前状态或完成原因\"\n\\`\\`\\`\n\n脚本会自动读取端口并发送请求到插件，弹出对话框询问用户是否继续。\n\n## 违规处理\n\n如果违反以上规则（如未运行脚本就结束对话、输出不完整等），将被视为严重的行为错误。",
        enabled: false,
        level: "system",
        readonly: true,
        updatedAt: new Date().toISOString()
      }
    };
    this.githubRepo = "Felix198902/xinghuo-windsruf";
    this.githubApiUrl = "https://api.github.com/repos/" + this.githubRepo + "/releases/latest";
    this.vsixCacheDir = path.join(this.sharedDataDir, "vsix-cache");
    this.versionCacheFile = path.join(this.vsixCacheDir, "version-info.json");
  }
  getWindsurfExtensionPath() {
    const platform = process.platform;
    const homedirResult = os.homedir();
    if (platform === "win32") {
      return path.join(homedirResult, ".windsurf", "extensions");
    } else if (platform === "darwin") {
      return path.join(homedirResult, ".windsurf", "extensions");
    } else {
      return path.join(homedirResult, ".windsurf", "extensions");
    }
  }
  getWindsurfMCPConfigPath() {
    const platform = process.platform;
    const homedirResult = os.homedir();
    if (platform === "win32") {
      return path.join(homedirResult, ".codeium", "windsurf", "mcp_config.json");
    } else if (platform === "darwin") {
      return path.join(homedirResult, ".codeium", "windsurf", "mcp_config.json");
    } else {
      return path.join(homedirResult, ".codeium", "windsurf", "mcp_config.json");
    }
  }
  async checkPluginStatus() {
    try {
      const getwindsurfextensionpathResult = this.getWindsurfExtensionPath();
      try {
        await fs.access(getwindsurfextensionpathResult);
      } catch {
        return {
          installed: false,
          status: "windsurf_not_found",
          message: "Windsurf 扩展目录未找到",
          description: "请先安装并运行 Windsurf"
        };
      }
      let readdirResult = await fs.readdir(getwindsurfextensionpathResult);
      try {
        const joinResult = path.join(getwindsurfextensionpathResult, ".obsolete");
        const readfileResult = await fs.readFile(joinResult, "utf-8");
        const parseResult = JSON.parse(readfileResult);
        if (parseResult && typeof parseResult === "object") {
          readdirResult = readdirResult.filter(arg1 => !parseResult[arg1] && !parseResult[arg1.toLowerCase()]);
        }
      } catch (err) {}
      let validExtensionsFromJSON = null;
      try {
        const joinResult = path.join(getwindsurfextensionpathResult, "extensions.json");
        const readfileResult = await fs.readFile(joinResult, "utf-8");
        const parseResult = JSON.parse(readfileResult);
        if (Array.isArray(parseResult)) {
          validExtensionsFromJSON = parseResult.map(arg1 => {
            if (arg1.relativeLocation) {
              return arg1.relativeLocation;
            }
            if (arg1.identifier) {
              return arg1.identifier.id;
            } else {
              return null;
            }
          }).filter(Boolean);
        }
      } catch (err) {
        console.log("[插件检测] 读取 extensions.json 失败:", err.message);
      }
      const filterResult = readdirResult.filter(arg1 => {
        const v2 = arg1.toLowerCase().includes("windsurfswitch") || arg1.toLowerCase().includes("windsurf-switch") || arg1.toLowerCase().includes("wugan-huanhao") || arg1.toLowerCase().includes("xinghuo-windsurf");
        if (!v2) {
          return false;
        }
        if (validExtensionsFromJSON) {
          const someResult = validExtensionsFromJSON.some(arg12 => arg1 === arg12 || arg1.toLowerCase() === arg12.toLowerCase() || arg12.toLowerCase().includes("xinghuo-windsurf"));
          if (!someResult) {
            console.log("[插件检测] " + arg1 + " 不在 extensions.json 中，判定为无效安装（已卸载）");
            return false;
          }
        }
        return true;
      });
      if (filterResult.length > 0) {
        let str = "0.0.0";
        let v1 = null;
        let v2 = null;
        for (const v12 of filterResult) {
          try {
            const joinResult = path.join(getwindsurfextensionpathResult, v12);
            const readfileResult = await fs.readFile(path.join(joinResult, "package.json"), "utf-8");
            const parseResult = JSON.parse(readfileResult);
            if (parseResult.version) {
              const mapResult = parseResult.version.replace(/^v/i, "").split(".").map(Number);
              const mapResult2 = str.split(".").map(Number);
              let v13 = false;
              for (let num = 0; num < Math.max(mapResult.length, mapResult2.length); num++) {
                const v14 = mapResult[num] || 0;
                const v22 = mapResult2[num] || 0;
                if (v14 > v22) {
                  v13 = true;
                  break;
                }
                if (v14 < v22) {
                  break;
                }
              }
              if (v13 || str === "0.0.0") {
                str = parseResult.version;
                v1 = joinResult;
                v2 = parseResult;
              }
            }
          } catch {}
        }
        if (v1) {
          return {
            installed: true,
            status: "installed",
            message: "插件已安装",
            description: "版本: " + (v2.version || "未知"),
            version: v2.version,
            extensionPath: v1
          };
        } else {
          return {
            installed: true,
            status: "installed",
            message: "插件已安装",
            description: "版本信息获取失败",
            extensionPath: path.join(getwindsurfextensionpathResult, filterResult[0])
          };
        }
      }
      try {
        await fs.access(this.sharedDataDir);
        const readdirResult2 = await fs.readdir(this.sharedDataDir);
        if (readdirResult2.length > 0) {
          return {
            installed: false,
            status: "partial",
            message: "共享数据存在",
            description: "发现共享数据，但未检测到插件安装"
          };
        }
      } catch {}
      return {
        installed: false,
        status: "not_installed",
        message: "插件未安装",
        description: "请安装 WindsurfSwitch 扩展以获得最佳体验"
      };
    } catch (error) {
      console.error("[插件管理] 检测插件状态失败:", error);
      return {
        installed: false,
        status: "error",
        message: "检测失败",
        description: error.message
      };
    }
  }
  async ensureSharedDataDir() {
    try {
      await fs.mkdir(this.sharedDataDir, {
        recursive: true
      });
    } catch (error) {
      console.error("[插件管理] 创建共享目录失败:", error);
      throw error;
    }
  }
  async loadConfig() {
    try {
      const readfileResult = await fs.readFile(this.configFile, "utf-8");
      return this.normalizeConfig(JSON.parse(readfileResult));
    } catch (error) {
      if (error.code === "ENOENT") {
        return this.normalizeConfig({});
      }
      console.error("[插件管理] 加载配置失败:", error);
      return this.normalizeConfig({});
    }
  }
  normalizeConfig(arg1) {
    return {
      ...this.defaultConfig,
      ...(arg1 || {})
    };
  }
  async saveConfig(arg1) {
    try {
      await this.ensureSharedDataDir();
      const loadconfigResult = await this.loadConfig();
      const normalizeconfigResult = this.normalizeConfig({
        ...loadconfigResult,
        ...(arg1 || {}),
        lastUpdate: new Date().toISOString()
      });
      await fs.writeFile(this.configFile, JSON.stringify(normalizeconfigResult, null, 2), "utf-8");
      await this.triggerSync();
      return {
        success: true
      };
    } catch (error) {
      console.error("[插件管理] 保存配置失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  }
  async setAutoSwitch(arg1) {
    console.log("[插件管理] 设置无感换号:", arg1);
    return await this.saveConfig({
      enableAutoSwitch: arg1
    });
  }
  async setQuotaAutoSwitch(arg1) {
    console.log("[插件管理] 设置配额自动换号:", arg1);
    return await this.saveConfig({
      enableQuotaAutoSwitch: arg1
    });
  }
  async setMessageAnchor(arg1) {
    console.log("[插件管理] 设置消息锚定:", arg1);
    return await this.saveConfig({
      enableMessageAnchor: arg1
    });
  }
  async setAutoSwitchThreshold(arg1) {
    const maxResult = Math.max(0, Math.min(100, Math.round(Number(arg1) || 5)));
    console.log("[插件管理] 设置自动切换阈值:", maxResult);
    return await this.saveConfig({
      autoSwitchThreshold: maxResult
    });
  }
  async setAutoSwitchFrequency(arg1) {
    const arr = ["ultrafast", "fast", "normal", "slow"];
    const v2 = arr.includes(arg1) ? arg1 : "normal";
    console.log("[插件管理] 设置自动切换频率:", v2);
    return await this.saveConfig({
      autoSwitchFrequency: v2
    });
  }
  async setWeeklyQuotaFilter(arg1) {
    console.log("[插件管理] 设置周额度过滤:", arg1);
    return await this.saveConfig({
      enableWeeklyQuotaFilter: arg1
    });
  }
  async setWeeklyQuotaMinThreshold(arg1) {
    const maxResult = Math.max(0, Math.min(100, Math.round(Number(arg1) || 10)));
    console.log("[插件管理] 设置周额度最低阈值:", maxResult);
    return await this.saveConfig({
      weeklyQuotaMinThreshold: maxResult
    });
  }
  async setTokenPreheat(arg1) {
    console.log("[插件管理] 设置自动预热账号:", arg1);
    return await this.saveConfig({
      enableTokenPreheat: arg1
    });
  }
  async setSavePoints(arg1) {
    console.log("[插件管理] 设置节省积分:", arg1);
    return await this.saveConfig({
      enableSavePoints: arg1
    });
  }
  async setShortcutSwitch(arg1) {
    console.log("[插件管理] 设置快捷键换号:", arg1);
    return await this.saveConfig({
      enableShortcutSwitch: arg1
    });
  }
  async setShortcutKey(arg1) {
    console.log("[插件管理] 设置快捷键:", arg1);
    return await this.saveConfig({
      shortcutKey: arg1
    });
  }
  async setAdvancedConversation(arg1) {
    console.log("[插件管理] 设置高级持续对话功能:", arg1);
    const saveconfigResult = await this.saveConfig({
      enableAdvancedConversation: arg1
    });
    if (saveconfigResult.success) {
      console.log("[插件管理] 主开关已保存，正在同步规则...");
      const syncadvancedconversationrulesResult = await this.syncAdvancedConversationRules();
      console.log("[插件管理] 规则同步结果:", syncadvancedconversationrulesResult);
    }
    return saveconfigResult;
  }
  async setAdvancedConversationOption(arg1, arg2) {
    console.log("[插件管理] 设置高级持续对话子选项 " + arg1 + ":", arg2);
    const loadconfigResult = await this.loadConfig();
    const v3 = loadconfigResult.advancedConversationOptions || {
      autoProjectMemory: false,
      noTestScript: false,
      autoCompile: false,
      autoElevate: false
    };
    v3[arg1] = arg2;
    const saveconfigResult = await this.saveConfig({
      advancedConversationOptions: v3
    });
    if (saveconfigResult.success) {
      console.log("[插件管理] 配置已保存，正在同步规则...");
      const syncadvancedconversationrulesResult = await this.syncAdvancedConversationRules();
      console.log("[插件管理] 规则同步结果:", syncadvancedconversationrulesResult);
    }
    return saveconfigResult;
  }
  async getAdvancedConversationOptions() {
    const loadconfigResult = await this.loadConfig();
    return loadconfigResult.advancedConversationOptions || {
      autoProjectMemory: false,
      noTestScript: false,
      autoCompile: false,
      autoElevate: false
    };
  }
  _generateAdvancedRulesContent(arg1) {
    const arr = [];
    if (arg1.autoProjectMemory) {
      arr.push("## 自动项目记忆规则\n- 在对话过程中发现的关键决策、编码偏好、命名约定等，应自动追加到项目规则\n- 总结对话时，提取有价值的规则追加到 .windsurfrules 文件或 .windsurf/rules/ 目录下的 .md 文件\n- 优先使用 .windsurfrules 文件（项目根目录），如已存在 .windsurf/rules/ 目录则追加到该目录\n- 避免重复添加已存在的规则\n- 规则应简练、可操作，避免冗余描述");
    }
    if (arg1.noTestScript) {
      arr.push("## 禁止生成测试文件规则\n- 严禁创建任何测试相关文件（test_*.*, *_test.*, *.test.*, *.spec.*）\n- 禁止创建 tests/, __tests__/, spec/ 目录\n- 如需测试逻辑，在主代码中添加调试日志而非单独测试文件\n- 不要生成 mock 文件或测试数据文件");
    }
    if (arg1.autoCompile) {
      arr.push("## 自动编译规则\n- 代码修改完成后自动执行项目的编译/构建命令验证语法正确性\n- 编译失败时自动分析错误并尝试修复后重新编译\n- 支持的编译命令：npm run build, tsc, go build, cargo build, python -m py_compile 等\n- 编译成功后继续执行后续任务");
    }
    if (arg1.autoElevate) {
      arr.push("## 自动运行测试规则\n- 代码编译成功后自动运行测试验证功能正确性\n- 检测项目类型并执行对应测试命令：npm test, pytest, go test, cargo test 等\n- 测试失败时自动分析错误原因并尝试修复\n- 测试通过后继续执行后续任务");
    }
    if (arr.length > 0) {
      return arr.join("\n\n");
    } else {
      return "";
    }
  }
  async syncAdvancedConversationRules() {
    const fsSync = require("fs");
    try {
      const loadconfigResult = await this.loadConfig();
      const v1 = loadconfigResult.advancedConversationOptions || {};
      if (!loadconfigResult.enableAdvancedConversation) {
        console.log("[高级对话规则] 主开关关闭，移除规则");
        return await this.removeAdvancedConversationRules();
      }
      const getwindsurfglobalrulesdirResult = this.getWindsurfGlobalRulesDir();
      const joinResult = path.join(getwindsurfglobalrulesdirResult, "global_rules.md");
      if (!fsSync.existsSync(getwindsurfglobalrulesdirResult)) {
        fsSync.mkdirSync(getwindsurfglobalrulesdirResult, {
          recursive: true
        });
      }
      const generateadvancedrulescontentResult = this._generateAdvancedRulesContent(v1);
      let str = "";
      try {
        str = fsSync.readFileSync(joinResult, "utf-8");
      } catch {}
      const v2 = /# ADVANCED CONVERSATION RULES[\s\S]*?---\n*/g;
      let replaceResult = str.replace(v2, "");
      replaceResult = replaceResult.replace(/(\n---){2,}/g, "\n---");
      replaceResult = replaceResult.replace(/^\s*---\s*\n+/g, "");
      replaceResult = replaceResult.replace(/\n{3,}/g, "\n\n");
      replaceResult = replaceResult.trim();
      if (!generateadvancedrulescontentResult) {
        if (replaceResult !== str.trim()) {
          fsSync.writeFileSync(joinResult, replaceResult, "utf-8");
          console.log("[高级对话规则] 规则已清空");
        }
        return {
          success: true,
          message: "规则已清空"
        };
      }
      const v3 = "# ADVANCED CONVERSATION RULES\n\n" + generateadvancedrulescontentResult + "\n\n---";
      const v4 = replaceResult ? v3 + "\n\n" + replaceResult : v3;
      fsSync.writeFileSync(joinResult, v4, "utf-8");
      console.log("[高级对话规则] 规则已同步到:", joinResult);
      return {
        success: true,
        message: "规则已同步"
      };
    } catch (error) {
      console.error("[高级对话规则] 同步失败:", error);
      return {
        success: false,
        message: "同步失败: " + error.message
      };
    }
  }
  async removeAdvancedConversationRules() {
    const fsSync = require("fs");
    try {
      const joinResult = path.join(this.getWindsurfGlobalRulesDir(), "global_rules.md");
      if (!fsSync.existsSync(joinResult)) {
        return {
          success: true,
          message: "规则文件不存在"
        };
      }
      let content = fsSync.readFileSync(joinResult, "utf-8");
      const v1 = /# ADVANCED CONVERSATION RULES[\s\S]*?(?=\n# [^#]|\n---\n|$)/g;
      const trimResult = content.replace(v1, "").trim();
      if (trimResult !== content.trim()) {
        fsSync.writeFileSync(joinResult, trimResult, "utf-8");
        console.log("[高级对话规则] 规则已移除");
        return {
          success: true,
          message: "高级对话规则已移除"
        };
      }
      return {
        success: true,
        message: "未找到规则"
      };
    } catch (error) {
      console.error("[高级对话规则] 移除失败:", error);
      return {
        success: false,
        message: "移除失败: " + error.message
      };
    }
  }
  async setNoProxySwitch(arg1) {
    console.log("[插件管理] 设置免魔法换号:", arg1);
    return await this.saveConfig({
      enableNoProxySwitch: arg1
    });
  }
  async setAutoRunMode(arg1) {
    console.log("[插件管理] 设置全自动AI无人值守模式:", arg1);
    return await this.saveConfig({
      enableAutoRunMode: arg1
    });
  }
  async setDisableProxy(arg1) {
    console.log("[插件管理] 设置禁用代理（直连模式）:", arg1);
    return await this.saveConfig({
      disableProxy: !!arg1
    });
  }
  async setCardCompactMode(arg1) {
    console.log("[插件管理] 设置账号卡片极简模式:", arg1);
    return await this.saveConfig({
      cardCompactMode: !!arg1
    });
  }
  async setIdleContinue(arg1) {
    console.log("[插件管理] 设置空闲继续监控:", arg1);
    return await this.saveConfig({
      enableIdleContinue: !!arg1
    });
  }
  async setIdleContinueSeconds(arg1) {
    const maxResult = Math.max(30, Math.min(300, Math.round(Number(arg1) || 60)));
    console.log("[插件管理] 设置空闲阈值:", maxResult);
    return await this.saveConfig({
      idleContinueSeconds: maxResult
    });
  }
  async setAiQuestionDetect(arg1) {
    console.log("[插件管理] 设置 AI 提问检测:", arg1);
    return await this.saveConfig({
      enableAiQuestionDetect: !!arg1
    });
  }
  async setAutoHideCorruptWarning(arg1) {
    console.log("[插件管理] 设置自动隐藏修改提示:", arg1);
    return await this.saveConfig({
      enableAutoHideCorruptWarning: !!arg1
    });
  }
  async setTruncationContinue(arg1) {
    console.log("[插件管理] 设置回复截断自动继续:", arg1);
    return await this.saveConfig({
      enableTruncationContinue: !!arg1
    });
  }
  async setRateLimitContinue(arg1) {
    console.log("[插件管理] 设置限流自动继续:", arg1);
    return await this.saveConfig({
      enableRateLimitContinue: !!arg1
    });
  }
  async setVsixPath(arg1) {
    console.log("[插件管理] 设置 VSIX 路径:", arg1);
    return await this.saveConfig({
      vsixPath: arg1
    });
  }
  async getVsixPathConfig() {
    const loadconfigResult = await this.loadConfig();
    return loadconfigResult.vsixPath || null;
  }
  async setCurrentAccountEmail(arg1) {
    console.log("[插件管理] 同步当前账号:", arg1);
    return await this.saveConfig({
      currentAccountEmail: arg1
    });
  }
  async getCurrentAccountEmail() {
    const loadconfigResult = await this.loadConfig();
    return loadconfigResult.currentAccountEmail || null;
  }
  async getAutoSwitch() {
    const loadconfigResult = await this.loadConfig();
    return loadconfigResult.enableAutoSwitch || false;
  }
  async getSavePoints() {
    const loadconfigResult = await this.loadConfig();
    return loadconfigResult.enableSavePoints || false;
  }
  async getShortcutConfig() {
    const loadconfigResult = await this.loadConfig();
    return {
      enabled: loadconfigResult.enableShortcutSwitch || false,
      key: loadconfigResult.shortcutKey || "Ctrl+Alt+S"
    };
  }
  async loadMCPConfig() {
    try {
      const readfileResult = await fs.readFile(this.mcpConfigFile, "utf-8");
      return JSON.parse(readfileResult);
    } catch (error) {
      if (error.code === "ENOENT") {
        return {
          port: 9898,
          autoStart: false
        };
      }
      console.error("[插件管理] 加载 MCP 配置失败:", error);
      return {
        port: 9898,
        autoStart: false
      };
    }
  }
  async saveMCPConfig(arg1) {
    try {
      await this.ensureSharedDataDir();
      const obj = {
        port: arg1.port || 9898,
        autoStart: arg1.autoStart || false,
        lastUpdate: new Date().toISOString()
      };
      await fs.writeFile(this.mcpConfigFile, JSON.stringify(obj, null, 2), "utf-8");
      await this.triggerSync();
      return {
        success: true
      };
    } catch (error) {
      console.error("[插件管理] 保存 MCP 配置失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  }
  async installMCPConfig() {
    try {
      const getwindsurfmcpconfigpathResult = this.getWindsurfMCPConfigPath();
      const loadmcpconfigResult = await this.loadMCPConfig();
      const dirnameResult = path.dirname(getwindsurfmcpconfigpathResult);
      await fs.mkdir(dirnameResult, {
        recursive: true
      });
      let obj = {
        mcpServers: {}
      };
      try {
        const readfileResult = await fs.readFile(getwindsurfmcpconfigpathResult, "utf-8");
        obj = JSON.parse(readfileResult);
      } catch {}
      const joinResult = path.join(__dirname, "..", "WindsurfSwitch-main", "mcp-server.js");
      obj.mcpServers = obj.mcpServers || {};
      obj.mcpServers["ask-continue"] = {
        command: "node",
        args: [joinResult],
        env: {
          PORT: String(loadmcpconfigResult.port || 9898)
        }
      };
      await fs.writeFile(getwindsurfmcpconfigpathResult, JSON.stringify(obj, null, 2), "utf-8");
      return {
        success: true,
        message: "MCP 配置已安装到 Windsurf",
        configPath: getwindsurfmcpconfigpathResult
      };
    } catch (error) {
      console.error("[插件管理] 安装 MCP 配置失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  }
  async syncAccountsToPlugin(arg1) {
    try {
      await this.ensureSharedDataDir();
      const mapResult = arg1.map(arg12 => ({
        ...arg12,
        name: arg12.name || arg12.email,
        apiKey: arg12.apiKey || "",
        apiServerUrl: arg12.apiServerUrl || "https://server.self-serve.windsurf.com",
        refreshToken: arg12.refreshToken || "",
        idToken: arg12.idToken || "",
        idTokenExpiresAt: arg12.idTokenExpiresAt || 0,
        password: arg12.password || "",
        planName: arg12.planName || arg12.type || "",
        createdAt: arg12.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        source: "electron"
      }));
      await fs.writeFile(this.accountsFile, JSON.stringify(mapResult, null, 2), "utf-8");
      await this.triggerSync();
      return {
        success: true,
        message: "已同步 " + mapResult.length + " 个账号到插件",
        count: mapResult.length
      };
    } catch (error) {
      console.error("[插件管理] 同步账号失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  }
  async readAccountsFromPlugin() {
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
      console.error("[插件管理] 读取共享账号失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  }
  async triggerSync() {
    try {
      await fs.writeFile(this.syncFlagFile, Date.now().toString(), "utf-8");
    } catch (error) {
      console.warn("[插件管理] 触发同步标志失败:", error);
    }
  }
  getSharedDataDir() {
    return this.sharedDataDir;
  }
  async getLatestReleaseInfo() {
    console.log("[插件管理] === 开始获取版本信息 ===");
    try {
      const getlatestreleaseinfofrommainapiResult = await this.getLatestReleaseInfoFromMainAPI();
      if (getlatestreleaseinfofrommainapiResult && getlatestreleaseinfofrommainapiResult.success) {
        console.log("[插件管理] ✓ 主 API 获取成功");
        console.log("[插件管理] 下载链接:", getlatestreleaseinfofrommainapiResult.downloadUrl);
        return getlatestreleaseinfofrommainapiResult;
      }
    } catch (apiError) {
      console.warn("[插件管理] 主 API 请求失败:", apiError.message);
    }
    console.error("[插件管理] ✗ 从 API 获取版本信息失败");
    return {
      success: false,
      error: "无法获取插件版本信息\n\n💡 解决方案：\n1. 检查网络连接\n2. 稍后重试或联系客服"
    };
  }
  async getLatestReleaseInfoFromMainAPI() {
    const https = require("https");
    const arr = ["https://api.wffree.icu/api/client/version/latest", "https://api1.wffree.icu/api/client/version/latest"];
    for (const v1 of arr) {
      try {
        console.log("[插件管理] 尝试从主 API 获取插件信息:", v1);
        const result = await new Promise((arg1, arg2) => {
          const getResult = https.get(v1, {
            timeout: 8000
          }, arg12 => {
            if (arg12.statusCode !== 200) {
              arg2(new Error("HTTP " + arg12.statusCode));
              arg12.resume();
              return;
            }
            let str = "";
            arg12.on("data", arg13 => {
              str += arg13;
            });
            arg12.on("end", () => {
              try {
                arg1(JSON.parse(str));
              } catch (err) {
                arg2(new Error("解析响应失败"));
              }
            });
            arg12.on("error", arg2);
          });
          getResult.on("error", arg2);
          getResult.setTimeout(8000, () => {
            getResult.destroy();
            arg2(new Error("请求超时"));
          });
        });
        if (!result || !result.download_url_plugin) {
          console.log("[插件管理] 主 API 未返回 download_url_plugin");
          return {
            success: false
          };
        }
        const downloadUrlPlugin = result.download_url_plugin;
        console.log("[插件管理] 主 API 返回插件下载链接:", downloadUrlPlugin);
        let v12 = null;
        let v2 = null;
        try {
          const pathname = new URL(downloadUrlPlugin).pathname;
          v2 = pathname.split("/").pop() || "";
          const matchResult = v2.match(/(\d+\.\d+\.\d+)/);
          if (matchResult) {
            v12 = matchResult[1];
          }
        } catch (err) {
          console.warn("[插件管理] 解析插件 URL 失败:", err.message);
        }
        if (!v12) {
          v12 = result.version || "latest";
        }
        if (!v2) {
          v2 = "xinghuo-windsurf-" + v12 + ".vsix";
        }
        return {
          success: true,
          version: v12,
          downloadUrl: downloadUrlPlugin,
          fileName: v2,
          source: "main-api"
        };
      } catch (error) {
        console.warn("[插件管理] 主 API " + v1 + " 请求失败:", error.message);
      }
    }
    return {
      success: false
    };
  }
  async downloadVsix(arg1 = null) {
    const https = require("https");
    const http = require("http");
    try {
      await fs.mkdir(this.vsixCacheDir, {
        recursive: true
      });
      console.log("[插件管理] 正在获取最新版本信息...");
      const getlatestreleaseinfoResult = await this.getLatestReleaseInfo();
      if (!getlatestreleaseinfoResult.success) {
        return {
          success: false,
          error: "获取最新版本失败: " + getlatestreleaseinfoResult.error
        };
      }
      const {
        version: v1,
        downloadUrl: v2,
        fileName: v3
      } = getlatestreleaseinfoResult;
      const joinResult = path.join(this.vsixCacheDir, v3);
      const v4 = arg12 => arg12 ? arg12.replace(/^v/i, "").trim() : "";
      try {
        const readfileResult = await fs.readFile(this.versionCacheFile, "utf-8");
        const parseResult = JSON.parse(readfileResult);
        const v4Result = v4(parseResult.version);
        const v4Result2 = v4(v1);
        if (v4Result === v4Result2) {
          try {
            const statResult = await fs.stat(joinResult);
            if (statResult.size > 1048576) {
              console.log("[插件管理] 缓存版本匹配，使用本地缓存:", joinResult);
              return {
                success: true,
                path: joinResult,
                version: v4Result2,
                cached: true
              };
            }
          } catch {}
        } else {
          console.log("[插件管理] 检测到新版本:", v4Result2, "(缓存版本:", v4Result + ")");
        }
      } catch {}
      console.log("[插件管理] 开始下载最新版本:", v1);
      console.log("[插件管理] 下载 URL:", v2);
      const v5 = (arg12, arg2 = 5) => {
        return new Promise((arg13, arg22) => {
          if (arg2 <= 0) {
            arg22(new Error("重定向次数过多"));
            return;
          }
          const v32 = arg12.startsWith("https") ? https : http;
          const getResult = v32.get(arg12, {
            headers: {
              "User-Agent": "XinghuoWindsurf-Electron-App"
            }
          }, arg14 => {
            if (arg14.statusCode >= 300 && arg14.statusCode < 400 && arg14.headers.location) {
              console.log("[插件管理] 跟随重定向:", arg14.headers.location);
              v5(arg14.headers.location, arg2 - 1).then(arg13).catch(arg22);
              return;
            }
            if (arg14.statusCode !== 200) {
              let errorDetail = "";
              if (arg14.statusCode === 403) {
                errorDetail = "（访问被拒绝，可能需要魔法上网）";
              } else if (arg14.statusCode === 404) {
                errorDetail = "（文件不存在，请联系开发者）";
              } else if (arg14.statusCode === 429) {
                errorDetail = "（请求过于频繁，请稍后再试）";
              } else if (arg14.statusCode >= 500) {
                errorDetail = "（服务器错误，请稍后再试）";
              }
              arg22(new Error("HTTP " + arg14.statusCode + errorDetail));
              return;
            }
            const v22 = parseInt(arg14.headers["content-length"], 10) || 0;
            let num = 0;
            const arr2 = [];
            arg14.on("data", arg15 => {
              arr2.push(arg15);
              num += arg15.length;
              if (arg1 && v22 > 0) {
                arg1({
                  percent: Math.round(num / v22 * 100),
                  downloaded: num,
                  total: v22
                });
              }
            });
            arg14.on("end", () => {
              arg13(Buffer.concat(arr2));
            });
            arg14.on("error", arg15 => {
              arg22(new Error("传输中断: " + (arg15.message || "网络不稳定")));
            });
          });
          getResult.on("error", arg14 => {
            const error = new Error((arg14.code || "UNKNOWN") + ": " + arg14.message);
            error.code = arg14.code;
            arg22(error);
          });
          getResult.setTimeout(120000, () => {
            getResult.destroy();
            arg22(new Error("ETIMEDOUT: 下载超时（超过2分钟）"));
          });
        });
      };
      const arr = [];
      const v6 = v2.includes("github.com") || v2.includes("githubusercontent.com");
      const includesResult = v2.includes("gitcode.com");
      const replaceResult = v1.replace(/^v/i, "");
      if (!includesResult) {
        const v12 = "https://gitcode.com/gcw_EEge5gMJ/Windsurf-xinghuo/releases/download/" + replaceResult + "/" + v3;
        arr.push({
          label: "GitCode 线路",
          url: v12
        });
      }
      if (!v6) {
        arr.push({
          label: "主线路 (" + (getlatestreleaseinfoResult.source || "api") + ")",
          url: v2
        });
      }
      if (includesResult) {
        arr.push({
          label: "主线路 (gitcode)",
          url: v2
        });
      }
      if (v6) {
        arr.push({
          label: "GitHub 直连",
          url: v2
        });
      } else {
        const v12 = "https://github.com/" + this.githubRepo + "/releases/download/" + replaceResult + "/" + v3;
        arr.push({
          label: "GitHub 直连",
          url: v12
        });
      }
      let v7 = null;
      const downloadErrors = [];
      for (const v12 of arr) {
        if (v7) {
          break;
        }
        console.log("[插件管理] 尝试下载 [" + v12.label + "]: " + v12.url);
        try {
          v7 = await v5(v12.url);
          console.log("[插件管理] ✓ 下载成功 [" + v12.label + "]");
        } catch (err) {
          const v13 = err.message || String(err);
          console.warn("[插件管理] ✗ 下载失败 [" + v12.label + "]: " + v13);
          downloadErrors.push({
            label: v12.label,
            url: v12.url,
            error: v13
          });
        }
      }
      if (!v7) {
        console.error("[插件管理] 所有下载源均失败");
        const joinResult2 = downloadErrors.map((arg12, arg2) => arg2 + 1 + ". [" + arg12.label + "]\n   地址: " + arg12.url + "\n   错误: " + arg12.error).join("\n");
        const joinResult3 = ["版本: " + v1, "文件: " + v3, "系统: " + process.platform + " " + process.arch + " (" + os.release() + ")", "时间: " + new Date().toLocaleString(), "\n尝试了 " + downloadErrors.length + " 个下载源，全部失败：", joinResult2].join("\n");
        console.error("[插件管理] 诊断信息:\n" + joinResult3);
        return {
          success: false,
          error: "下载失败",
          description: "无法下载插件，所有下载线路均失败。\n\n请将以下信息截图发给管理员排查：\n━━━━━━━━━━━━━━━━━━━━\n" + joinResult3 + "\n━━━━━━━━━━━━━━━━━━━━\n\n💡 临时解决方案：\n请联系管理员获取插件文件(.vsix)，在 Windsurf 中选择\"扩展\" → \"从 VSIX 安装\"。",
          downloadUrl: v2,
          needManualDownload: true,
          diagInfo: joinResult3
        };
      }
      await fs.writeFile(joinResult, v7);
      console.log("[插件管理] VSIX 文件下载完成:", joinResult);
      console.log("[插件管理] 文件大小:", v7.length, "字节");
      const v8 = v1 ? v1.replace(/^v/i, "") : v1;
      await fs.writeFile(this.versionCacheFile, JSON.stringify({
        version: v8,
        fileName: v3,
        downloadedAt: new Date().toISOString()
      }, null, 2), "utf-8");
      return {
        success: true,
        path: joinResult,
        version: v1,
        cached: false
      };
    } catch (error) {
      console.error("[插件管理] 下载 VSIX 文件失败:", error);
      return {
        success: false,
        error: error.message
      };
    }
  }
  async getCachedVsixPath() {
    try {
      const readfileResult = await fs.readFile(this.versionCacheFile, "utf-8");
      const parseResult = JSON.parse(readfileResult);
      const joinResult = path.join(this.vsixCacheDir, parseResult.fileName);
      const statResult = await fs.stat(joinResult);
      if (statResult.size > 1048576) {
        return {
          path: joinResult,
          version: parseResult.version
        };
      }
      return null;
    } catch {
      return null;
    }
  }
  async checkPluginUpdate() {
    try {
      console.log("[插件管理] 正在检查插件更新...");
      const getlatestreleaseinfoResult = await this.getLatestReleaseInfo();
      if (!getlatestreleaseinfoResult.success) {
        return {
          hasUpdate: false,
          error: "获取最新版本失败: " + getlatestreleaseinfoResult.error
        };
      }
      const version = getlatestreleaseinfoResult.version;
      console.log("[插件管理] 最新版本:", version);
      let v1 = null;
      try {
        const getwindsurfextensionpathResult = this.getWindsurfExtensionPath();
        const readdirResult = await fs.readdir(getwindsurfextensionpathResult);
        const filterResult = readdirResult.filter(arg1 => arg1.toLowerCase().includes("windsurfswitch") || arg1.toLowerCase().includes("windsurf-switch") || arg1.toLowerCase().includes("wugan-huanhao") || arg1.toLowerCase().includes("xinghuo-windsurf"));
        if (filterResult.length > 0) {
          let str = "0.0.0";
          for (const v12 of filterResult) {
            try {
              const joinResult = path.join(getwindsurfextensionpathResult, v12);
              const readfileResult = await fs.readFile(path.join(joinResult, "package.json"), "utf-8");
              const parseResult = JSON.parse(readfileResult);
              if (parseResult.version) {
                const mapResult = parseResult.version.replace(/^v/i, "").split(".").map(Number);
                const mapResult2 = str.split(".").map(Number);
                let v13 = false;
                for (let num = 0; num < Math.max(mapResult.length, mapResult2.length); num++) {
                  const v14 = mapResult[num] || 0;
                  const v22 = mapResult2[num] || 0;
                  if (v14 > v22) {
                    v13 = true;
                    break;
                  }
                  if (v14 < v22) {
                    break;
                  }
                }
                if (v13) {
                  str = parseResult.version;
                }
              }
            } catch (err) {}
          }
          if (str !== "0.0.0") {
            v1 = str;
            console.log("[插件管理] 从已安装插件读取到真实最高版本:", v1);
            try {
              await fs.mkdir(this.vsixCacheDir, {
                recursive: true
              });
              await fs.writeFile(this.versionCacheFile, JSON.stringify({
                version: v1,
                fileName: "xinghuo-windsurf-" + v1 + ".vsix",
                downloadedAt: new Date().toISOString()
              }, null, 2), "utf-8");
            } catch (cacheError) {
              console.warn("[插件管理] 更新版本缓存失败:", cacheError.message);
            }
          }
        }
      } catch (extError) {
        console.log("[插件管理] 无法从扩展目录读取版本:", extError.message);
      }
      if (!v1) {
        try {
          const readfileResult = await fs.readFile(this.versionCacheFile, "utf-8");
          const parseResult = JSON.parse(readfileResult);
          v1 = parseResult.version;
          console.log("[插件管理] 本地缓存版本:", v1);
        } catch {
          console.log("[插件管理] 缓存文件也不存在。");
        }
      }
      if (!v1) {
        console.log("[插件管理] 本地没有安装插件，需要下载");
        return {
          hasUpdate: true,
          currentVersion: null,
          latestVersion: version,
          downloadUrl: getlatestreleaseinfoResult.downloadUrl,
          fileName: getlatestreleaseinfoResult.fileName,
          isFirstInstall: true
        };
      }
      const v2 = arg1 => arg1 ? arg1.replace(/^v/i, "").trim() : "";
      const v3 = (arg1, arg2) => {
        const mapResult = arg1.split(".").map(Number);
        const mapResult2 = arg2.split(".").map(Number);
        for (let num = 0; num < Math.max(mapResult.length, mapResult2.length); num++) {
          const v12 = mapResult[num] || 0;
          const v22 = mapResult2[num] || 0;
          if (v12 !== v22) {
            return v12 - v22;
          }
        }
        return 0;
      };
      const v2Result = v2(v1);
      const v2Result2 = v2(version);
      if (v3(v2Result2, v2Result) > 0) {
        console.log("[插件管理] 发现新版本!", v2Result, "->", v2Result2);
        return {
          hasUpdate: true,
          currentVersion: v1,
          latestVersion: version,
          downloadUrl: getlatestreleaseinfoResult.downloadUrl,
          fileName: getlatestreleaseinfoResult.fileName,
          isFirstInstall: false
        };
      }
      console.log("[插件管理] 已是最新版本");
      return {
        hasUpdate: false,
        currentVersion: v1,
        latestVersion: version
      };
    } catch (error) {
      console.error("[插件管理] 检查更新失败:", error);
      return {
        hasUpdate: false,
        error: error.message
      };
    }
  }
  async checkVsixExists() {
    try {
      const getcachedvsixpathResult = await this.getCachedVsixPath();
      if (getcachedvsixpathResult) {
        return {
          exists: true,
          path: getcachedvsixpathResult.path,
          version: getcachedvsixpathResult.version,
          source: "cache"
        };
      }
      return {
        exists: true,
        path: null,
        source: "online",
        needDownload: true
      };
    } catch {
      return {
        exists: true,
        path: null,
        source: "online",
        needDownload: true
      };
    }
  }
  async detectWindsurfFromProcess() {
    if (process.platform !== "win32") {
      return null;
    }
    try {
      const {
        exec: childProcess
      } = require("child_process");
      const util = require("util");
      const execPromise = util.promisify(childProcess);
      const str = "wmic process where \"name='Windsurf.exe'\" get ExecutablePath /format:value";
      const {
        stdout: execpromiseResult
      } = await execPromise(str, {
        timeout: 5000
      });
      const splitResult = execpromiseResult.split("\n");
      for (const v1 of splitResult) {
        if (v1.startsWith("ExecutablePath=")) {
          const trimResult = v1.substring("ExecutablePath=".length).trim();
          if (trimResult && trimResult.length > 0) {
            console.log("[插件管理] 从进程检测到 Windsurf 路径: " + trimResult);
            return trimResult;
          }
        }
      }
    } catch (error) {
      console.log("[插件管理] 从进程检测 Windsurf 失败:", error.message);
    }
    return null;
  }
  async getWindsurfCliPath() {
    const platform = process.platform;
    const homedirResult = os.homedir();
    try {
      const loadconfigResult = await this.loadConfig();
      if (loadconfigResult.windsurfExePath) {
        let windsurfexepath = loadconfigResult.windsurfExePath;
        if (windsurfexepath.toLowerCase().endsWith("windsurf.exe")) {
          console.log("[插件管理] 检测到配置的是 Windsurf.exe，自动推断 CLI 路径...");
          const dirnameResult = path.dirname(windsurfexepath);
          const arr = [];
          if (platform === "win32") {
            arr.push(path.join(dirnameResult, "bin", "windsurf.cmd"));
            arr.push(path.join(dirnameResult, "bin", "windsurf"));
          } else {
            arr.push(path.join(dirnameResult, "bin", "windsurf"));
          }
          for (const v1 of arr) {
            try {
              await fs.access(v1);
              console.log("[插件管理] 从配置推断的 CLI 路径: " + v1);
              return [v1];
            } catch {}
          }
          console.warn("[插件管理] 从配置路径推断 CLI 失败，继续搜索其他路径");
        } else {
          try {
            await fs.access(windsurfexepath);
            console.log("[插件管理] 使用配置中的 Windsurf CLI 路径: " + windsurfexepath);
            return [windsurfexepath];
          } catch {
            console.warn("[插件管理] 配置中的 Windsurf 路径不存在: " + windsurfexepath);
          }
        }
      }
    } catch (error) {
      console.warn("[插件管理] 读取配置失败:", error.message);
    }
    const processPath = await this.detectWindsurfFromProcess();
    if (processPath) {
      const dirnameResult = path.dirname(processPath);
      const arr = [];
      if (platform === "win32") {
        arr.push(path.join(dirnameResult, "bin", "windsurf.cmd"));
        arr.push(path.join(dirnameResult, "bin", "windsurf"));
      } else {
        arr.push(path.join(dirnameResult, "bin", "windsurf"));
      }
      for (const v1 of arr) {
        try {
          await fs.access(v1);
          console.log("[插件管理] 从进程推断的 CLI 路径: " + v1);
          return [v1];
        } catch {}
      }
      console.log("[插件管理] 从进程检测到 Windsurf 但未找到 CLI 路径，继续搜索标准路径");
    }
    if (platform === "win32") {
      const possiblePaths = [path.join(process.env.LOCALAPPDATA || "", "Programs", "Windsurf", "bin", "windsurf.cmd"), path.join(homedirResult, "AppData", "Local", "Programs", "Windsurf", "bin", "windsurf.cmd"), path.join(process.env.LOCALAPPDATA || "", "Programs", "Windsurf", "bin", "windsurf"), path.join(homedirResult, "AppData", "Local", "Programs", "Windsurf", "bin", "windsurf"), path.join(process.env.PROGRAMFILES || "C:\\Program Files", "Windsurf", "bin", "windsurf.cmd"), path.join(process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)", "Windsurf", "bin", "windsurf.cmd"), "windsurf"];
      return possiblePaths;
    } else if (platform === "darwin") {
      return ["/Applications/Windsurf.app/Contents/Resources/app/bin/windsurf", path.join(homedirResult, ".codeium", "windsurf", "bin", "windsurf"), "/usr/local/bin/windsurf", "windsurf", "/Applications/Windsurf.app/Contents/MacOS/Windsurf"];
    } else {
      return ["/usr/share/windsurf/bin/windsurf", "/usr/local/bin/windsurf", "/opt/windsurf/windsurf", "windsurf"];
    }
  }
  async setWindsurfExePath(arg1) {
    console.log("[插件管理] 设置 Windsurf 可执行文件路径:", arg1);
    return await this.saveConfig({
      windsurfExePath: arg1
    });
  }
  async getWindsurfExePathConfig() {
    const loadconfigResult = await this.loadConfig();
    return loadconfigResult.windsurfExePath || null;
  }
  async installPlugin(arg1 = null) {
    const {
      exec: childProcess
    } = require("child_process");
    const util = require("util");
    const execPromise = util.promisify(childProcess);
    try {
      console.log("[插件管理] 检查并获取最新版本插件...");
      const downloadvsixResult = await this.downloadVsix(arg1);
      if (!downloadvsixResult.success) {
        return {
          success: false,
          error: "获取插件失败",
          description: "无法获取插件文件：" + downloadvsixResult.error + "\n\n请检查网络连接后重试。",
          ...downloadvsixResult
        };
      }
      let path2 = downloadvsixResult.path;
      console.log("[插件管理] 使用 VSIX 文件:", path2, "版本:", downloadvsixResult.version);
      const getwindsurfclipathResult = await this.getWindsurfCliPath();
      let lastError = null;
      let arr = [];
      let v1 = false;
      for (const v12 of getwindsurfclipathResult) {
        try {
          if (path.isAbsolute(v12)) {
            try {
              await fs.access(v12);
              console.log("[插件管理] 找到 Windsurf 可执行文件: " + v12);
            } catch {
              arr.push(v12 + " (不存在)");
              continue;
            }
          } else {
            console.log("[插件管理] 尝试使用 PATH 中的命令: " + v12);
          }
          const v13 = path.isAbsolute(v12) ? path.normalize(v12) : v12;
          const normalizeResult = path.normalize(path2);
          const platform = process.platform;
          let v22;
          let obj = {
            timeout: 60000,
            windowsHide: true
          };
          if (platform === "win32") {
            v22 = "\"\"" + v13 + "\" --install-extension \"" + normalizeResult + "\"\"";
            obj.shell = true;
          } else {
            v22 = "\"" + v13 + "\" --install-extension \"" + normalizeResult + "\"";
            obj.shell = true;
          }
          console.log("[插件管理] 执行安装命令:", v22);
          console.log("[插件管理] CLI 路径:", v13);
          console.log("[插件管理] VSIX 路径:", normalizeResult);
          arr.push(v12);
          let str = "";
          let str2 = "";
          let num = 0;
          let v3 = false;
          try {
            const result = await new Promise((arg12, arg2) => {
              const {
                exec: childProcess2
              } = require("child_process");
              let str3 = "";
              let str4 = "";
              const childprocess2Result = childProcess2(v22, obj, (error, arg13, arg22) => {
                if (v3) {
                  return;
                }
                if (error) {
                  error.stdout = arg13 || str3;
                  error.stderr = arg22 || str4;
                  arg2(error);
                } else {
                  arg12({
                    stdout: arg13,
                    stderr: arg22
                  });
                }
              });
              childprocess2Result.stdout.on("data", arg13 => {
                str3 += arg13;
                const tostringResult = arg13.toString();
                if (tostringResult.includes("was successfully installed") || tostringResult.includes("已成功安装") || tostringResult.includes("Extension installed")) {
                  console.log("[插件管理] 实时检测到安装成功标识，提前结束等待");
                  v3 = true;
                  arg12({
                    stdout: str3,
                    stderr: str4
                  });
                }
              });
              childprocess2Result.stderr.on("data", arg13 => {
                str4 += arg13;
              });
            });
            str = result.stdout || "";
            str2 = result.stderr || "";
            num = 0;
          } catch (execError) {
            if (!v3) {
              str = execError.stdout || "";
              str2 = execError.stderr || execError.message || "";
              num = execError.code || -1;
              console.log("[插件管理] 命令执行失败，退出码: " + num);
            }
          }
          console.log("[插件管理] 安装输出 (stdout):", str);
          console.log("[插件管理] 安装输出 (stderr):", str2);
          console.log("[插件管理] 退出码:", num);
          const v4 = str && (str.includes("was successfully installed") || str.includes("已成功安装") || str.includes("Extension installed"));
          if (v4) {
            console.log("[插件管理] 检测到安装成功标识，忽略退出码问题");
            try {
              const basenameResult2 = path.basename(path2);
              const matchResult = basenameResult2.match(/(\d+\.\d+\.\d+)\.vsix$/i);
              if (matchResult) {
                const v14 = matchResult[1];
                console.log("[插件管理] 保存安装版本到缓存:", v14);
                await fs.mkdir(this.vsixCacheDir, {
                  recursive: true
                });
                await fs.writeFile(this.versionCacheFile, JSON.stringify({
                  version: v14,
                  fileName: basenameResult2,
                  downloadedAt: new Date().toISOString()
                }, null, 2), "utf-8");
              }
            } catch (cacheError) {
              console.warn("[插件管理] 保存版本缓存失败（不影响安装）:", cacheError.message);
            }
            return {
              success: true,
              message: "插件安装成功",
              description: "请重启 Windsurf 以启用插件",
              output: str
            };
          }
          if (num !== 0) {
            throw new Error("命令执行失败 (退出码: " + num + "): " + (str2 || "未知错误"));
          }
          v1 = str && (str.includes("WindsurfWindowsMainManager") || str.includes("Window will load") || str.includes("Extension host") || str.includes("update#setState") || str.includes("Shutdown initiated"));
          if (v1) {
            console.warn("[插件管理] 检测到 Windsurf 启动日志，说明 --install-extension 参数不被支持");
            console.log("[插件管理] Windsurf.exe 只是启动了程序，没有安装扩展。将使用备用安装方法。");
            break;
          }
          if (str2 && str2.trim()) {
            const errorLower = str2.toLowerCase();
            if (errorLower.includes("error") || errorLower.includes("failed") || errorLower.includes("无法") || errorLower.includes("不能") || errorLower.includes("not found")) {
              console.warn("[插件管理] stderr 中包含错误信息，视为安装失败");
              throw new Error("安装过程出错: " + str2);
            } else {
              console.log("[插件管理] stderr 内容（可能是警告）:", str2);
            }
          }
          if (!str && !str2) {
            console.log("[插件管理] 命令执行完成，但没有输出。假设安装成功，建议用户验证。");
            try {
              const basenameResult2 = path.basename(path2);
              const matchResult = basenameResult2.match(/(\d+\.\d+\.\d+)\.vsix$/i);
              if (matchResult) {
                await fs.mkdir(this.vsixCacheDir, {
                  recursive: true
                });
                await fs.writeFile(this.versionCacheFile, JSON.stringify({
                  version: matchResult[1],
                  fileName: basenameResult2,
                  downloadedAt: new Date().toISOString()
                }, null, 2), "utf-8");
                console.log("[插件管理] 已保存版本缓存:", matchResult[1]);
              }
            } catch (cacheError) {
              console.warn("[插件管理] 保存版本缓存失败（不影响安装）:", cacheError.message);
            }
            return {
              success: true,
              message: "插件安装命令已执行",
              description: "命令已执行完成，但未收到明确反馈。请重启 Windsurf 并检查插件是否已安装。如果未安装，请尝试手动安装。",
              output: "命令执行完成，无输出"
            };
          }
          return {
            success: true,
            message: "插件安装成功",
            description: "请重启 Windsurf 以启用插件",
            output: str || "安装命令执行成功"
          };
        } catch (error) {
          lastError = error;
          const errorMsg = error.message || String(error);
          console.log("[插件管理] 尝试路径 " + v12 + " 失败:", errorMsg);
          if (errorMsg.includes("不支持 --install-extension") || errorMsg.includes("使用备用方法")) {
            console.log("[插件管理] 检测到 Windsurf.exe 不支持 CLI 安装，直接使用备用方法");
            break;
          }
          arr.push(v12 + " (失败: " + errorMsg.substring(0, 50) + ")");
          continue;
        }
      }
      const v2 = v1 || lastError && lastError.message && lastError.message.includes("使用备用方法");
      if (v2 || arr.length === getwindsurfclipathResult.length) {
        console.log("[插件管理] 使用备用安装方法：直接解压 VSIX 到扩展目录...");
        try {
          const getwindsurfextensionpathResult = this.getWindsurfExtensionPath();
          const basenameResult2 = path.basename(path2);
          const matchResult = basenameResult2.match(/(\d+\.\d+\.\d+)\.vsix$/i);
          const v12 = matchResult ? matchResult[1] : "latest";
          const v22 = "xinghuo.xinghuo-windsurf-" + v12;
          const joinResult = path.join(getwindsurfextensionpathResult, v22);
          try {
            await fs.access(getwindsurfextensionpathResult);
          } catch {
            const basenameResult3 = path.basename(path2);
            return {
              success: false,
              error: "安装失败",
              description: "安装失败了，建议您手动安装，更加快捷不容易出错！\n\n插件名称为\"" + basenameResult3 + "\"在软件同一目录下面，在 Windsurf 中选择\"扩展\" → \"从 VSIX 安装\""
            };
          }
          const platform = process.platform;
          let v3;
          const normalizeResult = path.normalize(path2);
          if (platform === "win32") {
            const replaceResult = normalizeResult.replace(/\.vsix$/i, ".zip");
            v3 = "powershell -Command \"Copy-Item -Path '" + normalizeResult + "' -Destination '" + replaceResult + "' -Force; Expand-Archive -Path '" + replaceResult + "' -DestinationPath '" + joinResult + "' -Force; Remove-Item -Path '" + replaceResult + "' -Force\"";
          } else if (platform === "darwin") {
            v3 = "unzip -o \"" + normalizeResult + "\" -d \"" + joinResult + "\"";
          } else {
            v3 = "unzip -o \"" + normalizeResult + "\" -d \"" + joinResult + "\"";
          }
          console.log("[插件管理] 执行解压命令: " + v3);
          await fs.mkdir(joinResult, {
            recursive: true
          });
          try {
            const readdirResult = await fs.readdir(joinResult);
            if (readdirResult.length > 0) {
              console.log("[插件管理] 目标目录已存在，先删除旧文件...");
              await fs.rm(joinResult, {
                recursive: true,
                force: true
              });
              await fs.mkdir(joinResult, {
                recursive: true
              });
            }
          } catch {}
          const execpromiseResult = await execPromise(v3, {
            timeout: 30000,
            windowsHide: true,
            shell: true
          });
          console.log("[插件管理] 解压输出:", execpromiseResult.stdout);
          if (execpromiseResult.stderr) {
            console.log("[插件管理] 解压警告:", execpromiseResult.stderr);
          }
          const joinResult2 = path.join(joinResult, "package.json");
          try {
            await fs.access(joinResult2);
            console.log("[插件管理] VSIX 已成功解压到: " + joinResult);
            try {
              await fs.mkdir(this.vsixCacheDir, {
                recursive: true
              });
              await fs.writeFile(this.versionCacheFile, JSON.stringify({
                version: v12,
                fileName: basenameResult2,
                downloadedAt: new Date().toISOString()
              }, null, 2), "utf-8");
              console.log("[插件管理] 备用安装：已保存版本缓存:", v12);
            } catch (cacheError) {
              console.warn("[插件管理] 保存版本缓存失败（不影响安装）:", cacheError.message);
            }
            return {
              success: true,
              message: "插件已安装",
              description: "插件已解压到扩展目录。请重启 Windsurf 以启用插件。\n\n安装位置: " + joinResult,
              output: "使用备用方法安装成功"
            };
          } catch {
            const basenameResult3 = path.basename(path2);
            return {
              success: false,
              error: "安装失败",
              description: "安装失败了，建议您手动安装，更加快捷不容易出错！\n\n插件名称为\"" + basenameResult3 + "\"在软件同一目录下面，在 Windsurf 中选择\"扩展\" → \"从 VSIX 安装\""
            };
          }
        } catch (backupError) {
          console.error("[插件管理] 备用安装方法失败:", backupError);
          const basenameResult2 = path.basename(path2);
          return {
            success: false,
            error: "安装失败",
            description: "安装失败了，建议您手动安装，更加快捷不容易出错！\n\n插件名称为\"" + basenameResult2 + "\"在软件同一目录下面，在 Windsurf 中选择\"扩展\" → \"从 VSIX 安装\""
          };
        }
      }
      const basenameResult = path.basename(path2);
      return {
        success: false,
        error: "安装失败",
        description: "安装失败了，建议您手动安装，更加快捷不容易出错！\n\n插件名称为\"" + basenameResult + "\"在软件同一目录下面，在 Windsurf 中选择\"扩展\" → \"从 VSIX 安装\""
      };
    } catch (error) {
      console.error("[插件管理] 安装插件失败:", error);
      return {
        success: false,
        error: "安装失败",
        description: "安装过程出错：" + error.message + "\n\n建议您手动安装：在 Windsurf 中选择\"扩展\" → \"从 VSIX 安装\""
      };
    }
  }
  async _probePort(arg1) {
    const http = require("http");
    const v2 = "http://localhost:" + arg1;
    return new Promise(arg12 => {
      const getResult = http.get(v2 + "/health", {
        timeout: 1500
      }, arg13 => {
        arg12({
          running: true,
          port: arg1,
          url: v2,
          statusCode: arg13.statusCode
        });
      });
      getResult.on("error", () => {
        arg12({
          running: false,
          port: arg1
        });
      });
      getResult.on("timeout", () => {
        getResult.destroy();
        arg12({
          running: false,
          port: arg1
        });
      });
    });
  }
  async checkMCPStatus() {
    try {
      const set = new Set();
      try {
        const loadconfigResult = await this.loadConfig();
        if (loadconfigResult.mcpPort && loadconfigResult.mcpPort > 0) {
          set.add(loadconfigResult.mcpPort);
          console.log("[插件管理] 从共享配置读取到插件端口:", loadconfigResult.mcpPort);
        }
      } catch (err) {}
      const loadmcpconfigResult = await this.loadMCPConfig();
      set.add(loadmcpconfigResult.port || 9898);
      set.add(3456);
      set.add(9898);
      console.log("[插件管理] 准备探测端口列表:", Array.from(set));
      for (const v1 of set) {
        const probeportResult = await this._probePort(v1);
        if (probeportResult.running) {
          console.log("[插件管理] MCP 服务运行在端口:", v1);
          return probeportResult;
        }
      }
      console.log("[插件管理] MCP 服务未运行（已探测所有端口）");
      return {
        running: false,
        port: loadmcpconfigResult.port || 9898,
        error: "服务未运行"
      };
    } catch (error) {
      console.error("[插件管理] 检查 MCP 状态失败:", error);
      return {
        running: false,
        port: 9898,
        error: error.message
      };
    }
  }
  getWindsurfGlobalRulesDir() {
    return path.join(os.homedir(), ".codeium", "windsurf", "memories");
  }
  async killWindsurf() {
    const {
      spawn: childProcess
    } = require("child_process");
    return new Promise(arg1 => {
      let v2 = false;
      const v3 = () => {
        if (v2) {
          return;
        }
        v2 = true;
        setTimeout(arg1, 500);
      };
      let v4;
      let v5;
      if (process.platform === "win32") {
        v4 = "taskkill";
        v5 = ["/f", "/im", "Windsurf.exe"];
      } else if (process.platform === "darwin") {
        v4 = "pkill";
        v5 = ["-f", "Windsurf"];
      } else {
        v4 = "pkill";
        v5 = ["-f", "windsurf"];
      }
      try {
        const childprocessResult = childProcess(v4, v5, {
          windowsHide: true
        });
        childprocessResult.on("close", () => v3());
        childprocessResult.on("error", arg12 => {
          console.warn("[持续对话] " + v4 + " 执行失败:", arg12 && arg12.message);
          v3();
        });
        setTimeout(v3, 10000);
      } catch (err) {
        console.warn("[持续对话] killWindsurf 异常:", err && err.message);
        v3();
      }
    });
  }
  async startWindsurf() {
    const {
      spawn: childProcess
    } = require("child_process");
    return new Promise(arg1 => {
      try {
        let v1;
        if (process.platform === "win32") {
          v1 = childProcess("cmd", ["/c", "start", "", "Windsurf"], {
            detached: true,
            stdio: "ignore",
            windowsHide: true
          });
        } else if (process.platform === "darwin") {
          v1 = childProcess("open", ["-a", "Windsurf"], {
            detached: true,
            stdio: "ignore"
          });
        } else {
          v1 = childProcess("windsurf", [], {
            detached: true,
            stdio: "ignore"
          });
        }
        v1.on("error", arg12 => {
          console.warn("[持续对话] 启动 Windsurf 失败:", arg12 && arg12.message);
        });
        v1.unref();
      } catch (err) {
        console.warn("[持续对话] startWindsurf 异常:", err && err.message);
      }
      setTimeout(arg1, 1000);
    });
  }
  async restartWindsurf() {
    await this.killWindsurf();
    await this.startWindsurf();
  }
}
const PluginManager = new PluginManagerClass();
module.exports = {
  PluginManager: PluginManager,
  PluginManagerClass: PluginManagerClass
};