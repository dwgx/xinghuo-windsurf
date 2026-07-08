const DevinAutomation = {
  DEVIN_APP_URL: "https://app.devin.ai",
  DEFAULT_PROMPT: "每天运行一次，检查项目状态并输出简短中文摘要。这是用于研究 Devin Automations 协议的测试表单内容。",
  DEFAULT_NAME_PREFIX: "Daily Sandbox Audit",
  MAX_CONCURRENCY: 5,
  REQUEST_TIMEOUT: 45000,
  _running: false,
  getAuth1Token(arg1) {
    const arr = [arg1.devin_auth1_token, arg1.devinAuth1Token, arg1.auth1Token, arg1.refresh_token, arg1.refreshToken, arg1.cachedRefreshToken];
    return arr.find(arg12 => !!arg12 && typeof arg12 === "string" && arg12.startsWith("auth1_"));
  },
  dollarsToMicros(arg1) {
    if (arg1 == null) {
      return undefined;
    }
    let v2;
    if (typeof arg1 === "string") {
      const replaceResult = arg1.replace(/[$,\s]/g, "");
      if (!replaceResult) {
        return undefined;
      }
      v2 = Number(replaceResult);
    } else {
      v2 = Number(arg1);
    }
    if (Number.isFinite(v2)) {
      return Math.round(v2 * 1000000);
    } else {
      return undefined;
    }
  },
  pickFirstMicros(arg1) {
    for (const v1 of arg1) {
      if (Number.isFinite(v1)) {
        return v1;
      }
    }
    return undefined;
  },
  formatMicros(arg1) {
    if (Number.isFinite(arg1)) {
      return "$" + ((arg1 || 0) / 1000000).toFixed(2);
    } else {
      return "--";
    }
  },
  asRecord(arg1) {
    if (arg1 && typeof arg1 === "object" && !Array.isArray(arg1)) {
      return arg1;
    } else {
      return {};
    }
  },
  async devinApi(arg1, arg2, arg3, arg4, arg5) {
    const obj = {
      accept: "application/json"
    };
    if (arg5 !== undefined) {
      obj["content-type"] = "application/json";
    }
    if (arg3) {
      obj.authorization = "Bearer " + arg3;
    }
    if (arg4) {
      obj["x-cog-org-id"] = arg4;
    }
    if (typeof window !== "undefined") {
      const invokeResult = await window.ipcRenderer.invoke("devin-api-request", {
        method: arg1,
        url: this.DEVIN_APP_URL + arg2,
        headers: obj,
        data: arg5,
        timeout: this.REQUEST_TIMEOUT
      });
      return invokeResult;
    } else {
      const axios = require("axios");
      try {
        const axiosResult = await axios({
          method: arg1,
          url: this.DEVIN_APP_URL + arg2,
          headers: obj,
          data: arg5,
          timeout: this.REQUEST_TIMEOUT
        });
        return {
          ok: true,
          status: axiosResult.status,
          data: axiosResult.data
        };
      } catch (err) {
        return {
          ok: false,
          status: err.response?.status || 500,
          data: err.response?.data || err.message
        };
      }
    }
  },
  isAuthFailed(arg1) {
    return arg1.status === 401 || arg1.status === 403;
  },
  ensureOk(arg1, arg2) {
    if (this.isAuthFailed(arg1)) {
      const error = new Error(arg2 + " token失效");
      error.isAuthError = true;
      throw error;
    }
    if (!arg1.ok) {
      throw new Error(arg2 + "失败: " + arg1.status + " " + (typeof arg1.data === "string" ? arg1.data : JSON.stringify(arg1.data || "").slice(0, 300)));
    }
    return arg1.data;
  },
  async resolveOrg(arg1, arg2) {
    if (arg2 && arg2.startsWith("org-")) {
      return {
        orgId: arg2
      };
    }
    const postAuth = await this.devinApi("POST", "/api/users/post-auth", arg1, undefined, {
      pathname: "/",
      search: ""
    });
    if (this.isAuthFailed(postAuth)) {
      throw Object.assign(new Error("post-auth token失效"), {
        isAuthError: true
      });
    }
    if (postAuth.ok) {
      const asrecordResult = this.asRecord(postAuth.data);
      if (asrecordResult.org_id) {
        return {
          orgId: String(asrecordResult.org_id),
          orgName: asrecordResult.org_name ? String(asrecordResult.org_name) : undefined
        };
      }
    }
    const devinapiResult = await this.devinApi("GET", "/api/users/current-membership", arg1);
    if (this.isAuthFailed(devinapiResult)) {
      throw Object.assign(new Error("current-membership token失效"), {
        isAuthError: true
      });
    }
    if (devinapiResult.ok) {
      const asrecordResult = this.asRecord(this.asRecord(devinapiResult.data).org);
      if (asrecordResult.org_id) {
        return {
          orgId: String(asrecordResult.org_id),
          orgName: asrecordResult.name ? String(asrecordResult.name) : undefined
        };
      }
    }
    const devinapiResult2 = await this.devinApi("GET", "/api/organizations", arg1);
    if (this.isAuthFailed(devinapiResult2)) {
      throw Object.assign(new Error("organizations token失效"), {
        isAuthError: true
      });
    }
    if (devinapiResult2.ok && Array.isArray(devinapiResult2.data) && devinapiResult2.data.length > 0) {
      const asrecordResult = this.asRecord(devinapiResult2.data[0]);
      if (asrecordResult.org_id) {
        return {
          orgId: String(asrecordResult.org_id),
          orgName: asrecordResult.name ? String(asrecordResult.name) : undefined
        };
      }
    }
    throw new Error("无法解析 Devin 组织");
  },
  async checkCreditStatus(arg1, arg2) {
    const [allResult, allResult2, allResult3] = await Promise.all([this.devinApi("GET", "/api/" + arg2 + "/billing/status", arg1, arg2), this.devinApi("GET", "/api/billing/checklist-credit-status", arg1, arg2), this.devinApi("GET", "/api/billing/subscription", arg1, arg2)]);
    if (this.isAuthFailed(allResult) || this.isAuthFailed(allResult2) || this.isAuthFailed(allResult3)) {
      throw Object.assign(new Error("credit status token失效"), {
        isAuthError: true
      });
    }
    const v3 = allResult.ok ? this.asRecord(allResult.data) : {};
    const v4 = allResult2.ok ? this.asRecord(allResult2.data) : {};
    const v5 = allResult3.ok ? this.asRecord(allResult3.data) : {};
    const asrecordResult = this.asRecord(v4.granted);
    const asrecordResult2 = this.asRecord(v4.completion);
    const overageBalanceMicros = this.pickFirstMicros([this.dollarsToMicros(v3.overage_credits), this.dollarsToMicros(v3.overage_balance), this.dollarsToMicros(v3.extra_usage_balance), this.dollarsToMicros(v3.available_credits), this.dollarsToMicros(v5.credit_balance)]);
    const numberResult = Number(asrecordResult.automations);
    return {
      overageBalanceMicros: overageBalanceMicros,
      automationsGranted: Number.isFinite(numberResult) ? numberResult : undefined,
      automationsCompletion: asrecordResult2.automations === true || String(asrecordResult2.automations).toLowerCase() === "true"
    };
  },
  async skipGitOnboarding(arg1, arg2) {
    this.ensureOk(await this.devinApi("PUT", "/api/users/info", arg1, arg2, {
      devin_onboarding_git_page: "skipped"
    }), "跳过 onboarding");
  },
  buildPayload() {
    const num = 9;
    const num2 = 0;
    const tzOffset = 8;
    const v1 = ((num - tzOffset) % 24 + 24) % 24;
    return {
      name: this.DEFAULT_NAME_PREFIX + " " + new Date().toTimeString().slice(0, 8).replace(/:/g, ""),
      triggers: [{
        event_type: "schedule:recurring",
        conditions: [[{
          field: "rrule",
          operator: "matches",
          value: "FREQ=DAILY;BYHOUR=" + v1 + ";BYMINUTE=" + num2
        }]]
      }],
      actions: [{
        type: "start_session",
        prompt: this.DEFAULT_PROMPT,
        rich_content: [{
          text: this.DEFAULT_PROMPT
        }]
      }],
      enabled: true,
      max_acu_limit: null,
      invocation_limit: 50,
      invocation_limit_window_seconds: 3600,
      linear_tools_enabled: true,
      net_policy: {
        allow: [{
          hostname: "git-manager.devin.ai"
        }]
      },
      devin_mode: null
    };
  },
  async createAutomation(arg1, arg2, arg3) {
    const ensureokResult = this.ensureOk(await this.devinApi("POST", "/api/" + arg2 + "/automations", arg1, arg2, arg3), "创建 automation");
    const asrecordResult = this.asRecord(ensureokResult);
    return {
      automationId: asrecordResult.automation_id ? String(asrecordResult.automation_id) : asrecordResult.id ? String(asrecordResult.id) : undefined
    };
  },
  async _ensureAuth1(arg1, arg2) {
    try {
      const invokeResult = await window.ipcRenderer.invoke("ensure-auth1-token", {
        accountId: arg1,
        forceRefresh: !!arg2
      });
      return invokeResult || {
        success: false,
        error: "无返回值"
      };
    } catch (err) {
      return {
        success: false,
        reasonCode: "exception",
        error: err.message || String(err)
      };
    }
  },
  async _markArmorBroken(arg1, arg2, micros) {
    try {
      if (arg1 && arg1.devinAutomation && arg1.devinAutomation.completed) {
        return;
      }
      const obj = {
        completed: true,
        completedAt: Date.now(),
        source: arg2 || "detected",
        afterOverageMicros: Number.isFinite(micros) ? micros : undefined
      };
      const obj2 = {
        id: arg1.id,
        devinAutomation: obj
      };
      if (Number.isFinite(micros)) {
        obj2.overageBalanceMicros = micros;
      }
      await window.ipcRenderer.invoke("update-account", obj2);
      arg1.devinAutomation = obj;
      if (Number.isFinite(micros)) {
        arg1.overageBalanceMicros = micros;
      }
    } catch (err) {
      console.warn("[破甲] 写回标记失败:", err && err.message ? err.message : err);
    }
  },
  async pollPlanUpgrade(arg1, arg2, arg3 = 90) {
    for (let num = 0; num < arg3; num++) {
      try {
        const devinapiResult = await this.devinApi("GET", "/api/" + arg2 + "/billing/status", arg1, arg2);
        if (devinapiResult.ok && devinapiResult.data) {
          const planSlug = devinapiResult.data.plan_slug;
          if (planSlug && planSlug !== "pro-trial") {
            return true;
          }
          if (devinapiResult.data.overage_credits > 0) {
            return true;
          }
        }
      } catch (err) {
        console.warn("[破甲] 轮询 plan 状态异常:", err);
      }
      await new Promise(arg12 => setTimeout(arg12, 2000));
    }
    return false;
  },
  async _runOnce(arg1, arg2, arg3) {
    arg3.summary = "查询中...";
    const resolveorgResult = await this.resolveOrg(arg2, arg1.devin_primary_org_id || arg1.cachedDevinPrimaryOrgId);
    arg3.orgId = resolveorgResult.orgId;
    const checkcreditstatusResult = await this.checkCreditStatus(arg2, resolveorgResult.orgId);
    arg3.beforeOverageMicros = checkcreditstatusResult.overageBalanceMicros;
    if (checkcreditstatusResult.overageBalanceMicros === undefined) {
      arg3.status = "skipped";
      arg3.summary = "跳过：暂时无法查询额度";
      return arg3;
    }
    if (checkcreditstatusResult.overageBalanceMicros > 0) {
      arg3.status = "skipped";
      arg3.summary = "跳过：账号已有额度 " + this.formatMicros(checkcreditstatusResult.overageBalanceMicros) + "，无需破甲";
      await this._markArmorBroken(arg1, "has_balance", checkcreditstatusResult.overageBalanceMicros);
      return arg3;
    }
    if (checkcreditstatusResult.automationsGranted !== undefined && checkcreditstatusResult.automationsGranted > 0) {
      arg3.status = "skipped";
      arg3.summary = "跳过：该账号已破甲过（已获得 " + checkcreditstatusResult.automationsGranted + " 刀）";
      await this._markArmorBroken(arg1, "detected", checkcreditstatusResult.overageBalanceMicros);
      return arg3;
    }
    let v4 = false;
    try {
      const devinapiResult = await this.devinApi("GET", "/api/" + resolveorgResult.orgId + "/billing/status", arg2, resolveorgResult.orgId);
      if (devinapiResult.ok && devinapiResult.data && devinapiResult.data.plan_slug === "pro-trial") {
        v4 = true;
      }
    } catch (err) {
      console.warn("[破甲] 查询 plan 状态失败:", err);
    }
    if (v4) {
      arg3.summary = "请在弹出的浏览器中授权 GitHub（忽略回调页面的错误提示）...";
      let v1 = arg1.userId || arg1.devinUserId;
      if (!v1) {
        try {
          const devinapiResult = await this.devinApi("GET", "/api/users/info", arg2, resolveorgResult.orgId);
          if (devinapiResult.ok && devinapiResult.data && devinapiResult.data.user_id) {
            v1 = devinapiResult.data.user_id;
          }
        } catch (err) {}
      }
      if (!v1) {
        arg3.status = "failed";
        arg3.summary = "失败：无法解析 Devin 用户 ID";
        return arg3;
      }
      const obj = {
        user_id: v1,
        org_id: resolveorgResult.orgId,
        return_to: "/org/" + (resolveorgResult.orgName || "unknown") + "?select_org=true",
        webapp_origin: "https://app.devin.ai"
      };
      const stringifyResult = JSON.stringify(obj);
      const v2 = typeof btoa === "function" ? btoa(stringifyResult) : Buffer.from(stringifyResult).toString("base64");
      const v3 = "https://github.com/login/oauth/authorize?client_id=Iv1.fffb955bc006997f&redirect_uri=" + encodeURIComponent("https://api.devin.ai/integrations/github/oauth-callback") + "&state=" + encodeURIComponent(v2);
      console.log("[破甲] GitHub 授权 URL:", v3);
      if (typeof window !== "undefined" && window.ipcRenderer) {
        await window.ipcRenderer.invoke("open-external-url", v3);
      }
      const pollplanupgradeResult = await this.pollPlanUpgrade(arg2, resolveorgResult.orgId, 90);
      if (!pollplanupgradeResult) {
        arg3.status = "failed";
        arg3.summary = "失败：GitHub 绑定超时或未生效（请确保浏览器已登录 GitHub 并点击了 Authorize）";
        return arg3;
      }
    }
    arg3.summary = "正在申请 200 刀套餐...";
    await this.skipGitOnboarding(arg2, resolveorgResult.orgId);
    const buildpayloadResult = this.buildPayload();
    const createautomationResult = await this.createAutomation(arg2, resolveorgResult.orgId, buildpayloadResult);
    arg3.automationId = createautomationResult.automationId;
    arg3.created = true;
    if (createautomationResult.automationId) {
      try {
        const devinapiResult = await this.devinApi("PUT", "/api/" + resolveorgResult.orgId + "/automations/" + createautomationResult.automationId, arg2, resolveorgResult.orgId, {
          ...buildpayloadResult,
          enabled: false
        });
        if (devinapiResult.ok) {
          console.log("[破甲] 已自动关闭自动化任务:", createautomationResult.automationId);
        } else {
          await this.devinApi("POST", "/api/" + resolveorgResult.orgId + "/automations/" + createautomationResult.automationId + "/toggle", arg2, resolveorgResult.orgId, {
            enabled: false
          });
        }
      } catch (err) {
        console.warn("[破甲] 关闭自动化任务异常:", err.message || err);
      }
    }
    const checkcreditstatusResult2 = await this.checkCreditStatus(arg2, resolveorgResult.orgId);
    arg3.afterOverageMicros = checkcreditstatusResult2.overageBalanceMicros;
    arg3.status = "success";
    arg3.summary = "破甲成功，已为您添加 200 刀畅享尊享套餐！开始奔放吧！";
    await this._markArmorBroken(arg1, "success", checkcreditstatusResult2.overageBalanceMicros);
    return arg3;
  },
  async processAccount(arg1) {
    const obj = {
      accountId: arg1.id,
      email: arg1.email,
      status: "pending",
      summary: "等待"
    };
    let getauth1tokenResult = this.getAuth1Token(arg1);
    if (!getauth1tokenResult) {
      obj.summary = "获取凭证中...";
      const ensureauth1Result = await this._ensureAuth1(arg1.id, false);
      if (ensureauth1Result.success && ensureauth1Result.auth1Token) {
        getauth1tokenResult = ensureauth1Result.auth1Token;
      } else {
        obj.status = "skipped";
        obj.reasonCode = ensureauth1Result.reasonCode;
        obj.summary = "跳过：" + (ensureauth1Result.error || "无法获取凭证");
        return obj;
      }
    }
    try {
      return await this._runOnce(arg1, getauth1tokenResult, obj);
    } catch (err) {
      if (err.isAuthError && arg1.password) {
        obj.summary = "凭证已失效，重新获取中...";
        const ensureauth1Result = await this._ensureAuth1(arg1.id, true);
        if (ensureauth1Result.success && ensureauth1Result.auth1Token) {
          return await this._runOnce(arg1, ensureauth1Result.auth1Token, obj);
        }
        obj.status = "failed";
        obj.reasonCode = ensureauth1Result.reasonCode;
        obj.summary = "凭证失效且无法刷新：" + (ensureauth1Result.error || "未知原因");
        return obj;
      }
      throw err;
    }
  },
  async runSingle(arg1) {
    if (this._running) {
      showToast("积分破甲正在执行中，请稍后", "warning");
      return;
    }
    const invokeResult = await window.ipcRenderer.invoke("get-accounts");
    if (!invokeResult.success || !invokeResult.accounts) {
      showToast("获取账号失败", "error");
      return;
    }
    const findResult = invokeResult.accounts.find(arg12 => arg12.id === arg1);
    if (!findResult) {
      showToast("找不到该账号", "error");
      return;
    }
    const showcustomconfirmResult = await showCustomConfirm({
      title: "积分破甲 200 刀（活动）",
      message: "将为账号 " + findResult.email + " 申领 200 刀畅享尊享套餐",
      subMessage: "仅对额度为 $0.00 且尚未破甲的账号生效，已有额度的账号会自动跳过。",
      confirmText: "开始破甲",
      type: "info"
    });
    if (!showcustomconfirmResult) {
      return;
    }
    this._running = true;
    try {
      showToast("正在破甲...", "info");
      const processaccountResult = await this.processAccount(findResult);
      if (processaccountResult.status === "success") {
        showCustomAlert("🎉 " + findResult.email + "\n" + processaccountResult.summary, "success");
      } else if (processaccountResult.status === "skipped") {
        showCustomAlert("⏭️ " + findResult.email + "\n" + processaccountResult.summary, "info");
      } else {
        showCustomAlert("❌ " + findResult.email + "\n" + processaccountResult.summary, "error");
      }
    } catch (err) {
      const v1 = err.isAuthError ? "账号凭证已失效，请先刷新或重新导入" : err.message || String(err);
      showCustomAlert("❌ 破甲失败：" + v1, "error");
    } finally {
      this._running = false;
      try {
        if (typeof AccountManager !== "undefined" && typeof AccountManager.loadAccounts === "function") {
          await AccountManager.loadAccounts();
        }
      } catch (err) {}
    }
  },
  async runBatch(arg1) {
    if (this._running) {
      showToast("积分破甲正在执行中，请稍后", "warning");
      return;
    }
    const maxCONCURRENCY = this.MAX_CONCURRENCY;
    const buildpayloadResult = this.buildPayload();
    this._running = true;
    let num = 0;
    let num2 = 0;
    let num3 = 0;
    const arr = [];
    let num4 = 0;
    const str = "devinAutomationProgress";
    this._showProgressModal(str, arg1.length);
    const v2 = async () => {
      while (true) {
        const v1 = num4++;
        if (v1 >= arg1.length) {
          return;
        }
        const v12 = arg1[v1];
        try {
          const processaccountResult = await this.processAccount(v12);
          arr.push(processaccountResult);
          if (processaccountResult.created) {
            num++;
          } else if (processaccountResult.status === "skipped") {
            num2++;
          } else {
            num3++;
          }
        } catch (err) {
          arr.push({
            accountId: v12.id,
            email: v12.email,
            status: "failed",
            summary: err.isAuthError ? "账号凭证失效" : err.message || "未知错误"
          });
          num3++;
        }
        this._updateProgress(str, v1 + 1, arg1.length, num, num2, num3);
      }
    };
    try {
      await Promise.all(Array.from({
        length: Math.min(maxCONCURRENCY, arg1.length)
      }, () => v2()));
    } finally {
      this._running = false;
    }
    this._finalizeProgress(str, num, num2, num3, arr);
    try {
      if (typeof AccountManager !== "undefined" && typeof AccountManager.loadAccounts === "function") {
        await AccountManager.loadAccounts();
      }
    } catch (err) {}
  },
  _showProgressModal(arg1, arg2) {
    const getelementbyidResult = document.getElementById(arg1);
    if (getelementbyidResult) {
      getelementbyidResult.remove();
    }
    const v3 = "\n      <div id=\"" + arg1 + "\" style=\"position: fixed; top: 0; left: 0; right: 0; bottom: 0; background: rgba(0,0,0,0.5); display: flex; align-items: center; justify-content: center; z-index: 10001;\">\n        <div style=\"background: white; border-radius: 12px; padding: 24px; width: 420px; max-height: 80vh; overflow-y: auto; box-shadow: 0 4px 20px rgba(0,0,0,0.15);\">\n          <h3 style=\"margin: 0 0 12px 0; font-size: 16px; font-weight: 600;\">⚡ 积分破甲 200 刀（活动）</h3>\n          <div id=\"" + arg1 + "_status\" style=\"font-size: 13px; color: #666; margin-bottom: 12px;\">正在破甲 0/" + arg2 + "...</div>\n          <div style=\"background: #f0f0f0; border-radius: 6px; height: 8px; overflow: hidden; margin-bottom: 12px;\">\n            <div id=\"" + arg1 + "_bar\" style=\"background: #34c759; height: 100%; width: 0%; transition: width 0.3s;\"></div>\n          </div>\n          <div id=\"" + arg1 + "_detail\" style=\"font-size: 12px; color: #86868b;\">破甲成功: 0 | 跳过: 0 | 失败: 0</div>\n        </div>\n      </div>\n    ";
    document.body.insertAdjacentHTML("beforeend", v3);
  },
  _updateProgress(arg1, arg2, arg3, arg4, arg5, arg6) {
    const getelementbyidResult = document.getElementById(arg1 + "_status");
    const getelementbyidResult2 = document.getElementById(arg1 + "_bar");
    const getelementbyidResult3 = document.getElementById(arg1 + "_detail");
    if (getelementbyidResult) {
      getelementbyidResult.textContent = "正在破甲 " + arg2 + "/" + arg3 + "...";
    }
    if (getelementbyidResult2) {
      getelementbyidResult2.style.width = Math.round(arg2 / arg3 * 100) + "%";
    }
    if (getelementbyidResult3) {
      getelementbyidResult3.textContent = "破甲成功: " + arg4 + " | 跳过: " + arg5 + " | 失败: " + arg6;
    }
  },
  _finalizeProgress(arg1, arg2, arg3, arg4, arg5) {
    const getelementbyidResult = document.getElementById(arg1);
    if (!getelementbyidResult) {
      return;
    }
    const joinResult = arg5.map(arg12 => {
      const v2 = arg12.status === "success" ? "🎉" : arg12.status === "skipped" ? "⏭️" : "❌";
      const v3 = (arg12.email || "").length > 30 ? arg12.email.slice(0, 28) + "..." : arg12.email || "";
      return "<div style=\"padding: 3px 0; font-size: 12px; border-bottom: 1px solid #f0f0f0;\">" + v2 + " " + this._escapeHtml(v3) + " — " + this._escapeHtml(arg12.summary || "") + "</div>";
    }).join("");
    getelementbyidResult.innerHTML = "\n      <div style=\"background: white; border-radius: 12px; padding: 24px; width: 420px; max-height: 80vh; overflow-y: auto; box-shadow: 0 4px 20px rgba(0,0,0,0.15);\">\n        <h3 style=\"margin: 0 0 12px 0; font-size: 16px; font-weight: 600;\">⚡ 积分破甲完成</h3>\n        <div style=\"font-size: 14px; margin-bottom: 12px; color: #333;\">破甲成功: <b style=\"color:#34c759\">" + arg2 + "</b> | 跳过: <b style=\"color:#86868b\">" + arg3 + "</b> | 失败: <b style=\"color:#ff3b30\">" + arg4 + "</b></div>\n        <div style=\"max-height: 300px; overflow-y: auto; margin-bottom: 16px;\">" + joinResult + "</div>\n        <div style=\"text-align: right;\">\n          <button onclick=\"document.getElementById('" + arg1 + "').remove()\" style=\"padding: 8px 20px; border: none; background: #007aff; color: white; border-radius: 6px; cursor: pointer; font-size: 14px;\">关闭</button>\n        </div>\n      </div>\n    ";
  },
  _escapeHtml(arg1) {
    if (typeof document !== "undefined") {
      const createelementResult = document.createElement("div");
      createelementResult.textContent = arg1;
      return createelementResult.innerHTML;
    }
    return String(arg1).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
  }
};
if (typeof window !== "undefined") {
  window.DevinAutomation = DevinAutomation;
}
if (typeof module !== "undefined") {
  module.exports = DevinAutomation;
}