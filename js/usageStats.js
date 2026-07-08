const UsageStats = {
  _refreshTimer: null,
  _lastStats: null,
  init() {
    this.loadAndRender();
    this._refreshTimer = setInterval(() => {
      const getelementbyidResult = document.getElementById("usageStats");
      if (getelementbyidResult && getelementbyidResult.classList.contains("active")) {
        this.loadAndRender();
      }
    }, 10000);
  },
  _ensureSpinnerStyle() {
    if (document.getElementById("usageStatsSpinnerStyle")) {
      return;
    }
    const createelementResult = document.createElement("style");
    createelementResult.id = "usageStatsSpinnerStyle";
    createelementResult.textContent = "\n      @keyframes us-spin { to { transform: rotate(360deg); } }\n      #usageStatsRefreshBtn { transition: background 0.2s, border-color 0.2s; }\n      #usageStatsRefreshBtn:hover { background: rgba(0, 122, 255, 0.08); border-color: rgba(0, 122, 255, 0.2); }\n      #usageStatsRefreshBtn.us-spinning { pointer-events: none; opacity: 0.7; }\n      #usageStatsRefreshBtn.us-spinning i { animation: us-spin 0.8s linear infinite; }\n    ";
    document.head.appendChild(createelementResult);
  },
  refresh() {
    this.loadAndRender({
      showSpinner: true
    });
  },
  destroy() {
    if (this._refreshTimer) {
      clearInterval(this._refreshTimer);
      this._refreshTimer = null;
    }
  },
  async loadAndRender(arg1) {
    this._ensureSpinnerStyle();
    const v2 = arg1 && arg1.showSpinner === true;
    if (v2) {
      const getelementbyidResult = document.getElementById("usageStatsRefreshBtn");
      if (getelementbyidResult) {
        getelementbyidResult.classList.add("us-spinning");
      }
    }
    try {
      const [allResult, allResult2] = await Promise.all([window.ipcRenderer.invoke("get-usage-stats"), window.ipcRenderer.invoke("get-analytics-data").catch(() => ({
        success: false
      }))]);
      this._analyticsData = allResult2.success ? allResult2.data : null;
      if (allResult.success && allResult.stats) {
        this._lastStats = allResult.stats;
        this.render(allResult.stats);
      } else if (allResult.success && !allResult.stats) {
        this.renderEmpty();
      }
    } catch (err) {
      console.warn("[使用统计] 加载失败:", err);
    } finally {
      if (v2) {
        const getelementbyidResult = document.getElementById("usageStatsRefreshBtn");
        if (getelementbyidResult) {
          getelementbyidResult.classList.remove("us-spinning");
        }
      }
    }
  },
  formatNumber(arg1) {
    if (arg1 === undefined || arg1 === null) {
      return "0";
    }
    if (arg1 >= 1000000) {
      return (arg1 / 1000000).toFixed(1) + "M";
    }
    if (arg1 >= 1000) {
      return (arg1 / 1000).toFixed(1) + "k";
    }
    return String(arg1);
  },
  formatPercent(arg1) {
    if (arg1 === undefined || arg1 === null) {
      return "0%";
    }
    return Math.round(arg1) + "%";
  },
  formatHour(arg1) {
    return String(arg1).padStart(2, "0") + ":00";
  },
  AI_PRICE_PER_MILLION_TOKENS: 4,
  estimateSavedMoneyByTokens(arg1) {
    const v2 = (arg1 || 0) * 1.3;
    return (v2 / 1000000 * this.AI_PRICE_PER_MILLION_TOKENS).toFixed(2);
  },
  estimatePerMessageValue(arg1, arg2) {
    const v3 = arg1 || 0;
    let v4 = arg2 || 0;
    if (v4 <= 0 && v3 > 0) {
      v4 = Math.max(1, Math.round(v3 / 15000));
    }
    if (v4 <= 0) {
      return "0.01";
    }
    const parsefloatResult = parseFloat(this.estimateSavedMoneyByTokens(v3));
    const v5 = parsefloatResult / v4;
    return Math.max(0.01, v5).toFixed(2);
  },
  formatMoney(arg1) {
    const splitResult = String(arg1).split(".");
    return {
      dollars: splitResult[0],
      cents: splitResult[1] || "00"
    };
  },
  renderEmpty() {
    const getelementbyidResult = document.getElementById("usageStatsContent");
    if (!getelementbyidResult) {
      return;
    }
    getelementbyidResult.innerHTML = "\n      <div class=\"settings-card-new\" style=\"text-align: center; padding: 60px 20px;\">\n        <i data-lucide=\"bar-chart-2\" style=\"width: 40px; height: 40px; color: var(--text-muted); opacity: 0.3; margin-bottom: 14px;\"></i>\n        <div style=\"font-size: 14px; font-weight: 500; color: var(--text-main); margin-bottom: 6px;\">暂无使用统计数据</div>\n        <div style=\"font-size: 12px; color: var(--text-muted);\">开始使用 Windsurf 后，统计数据将自动生成</div>\n      </div>\n    ";
    this._initIcons(getelementbyidResult);
  },
  render(arg1) {
    const getelementbyidResult = document.getElementById("usageStatsContent");
    if (!getelementbyidResult) {
      return;
    }
    const estimatesavedmoneybytokensResult = this.estimateSavedMoneyByTokens(arg1.totalEstimatedPromptTokens);
    const formatmoneyResult = this.formatMoney(estimatesavedmoneybytokensResult);
    const estimatesavedmoneybytokensResult2 = this.estimateSavedMoneyByTokens(arg1.todayEstimatedPromptTokens);
    const formatmoneyResult2 = this.formatMoney(estimatesavedmoneybytokensResult2);
    const estimatepermessagevalueResult = this.estimatePerMessageValue(arg1.totalEstimatedPromptTokens, arg1.totalMessageSent);
    const v2 = arg1.last7Days || [];
    const maxResult = Math.max(...v2.map(arg12 => arg12.messageSent), 1);
    getelementbyidResult.innerHTML = "\n      <!-- 节省金额英雄卡片 -->\n      <div class=\"settings-card-new\" style=\"padding: 0; overflow: hidden; margin-bottom: 16px;\">\n        <!-- 主区域：大金额展示 -->\n        <div style=\"padding: 24px 24px 16px; background: linear-gradient(135deg, rgba(52, 199, 89, 0.06) 0%, rgba(0, 122, 255, 0.04) 100%);\">\n          <div style=\"display: flex; align-items: flex-start; gap: 16px;\">\n            <div style=\"width: 44px; height: 44px; border-radius: 12px; flex-shrink: 0; box-shadow: 0 4px 14px rgba(0, 0, 0, 0.1); overflow: hidden;\">\n              <svg width=\"44\" height=\"44\" viewBox=\"0 0 1024 1024\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><rect width=\"1024\" height=\"1024\" rx=\"100\" fill=\"#F9F3E9\"/><path d=\"M897.246 286.869H889.819C850.735 286.808 819.017 318.46 819.017 357.539V515.589C819.017 547.15 792.93 572.716 761.882 572.716C743.436 572.716 725.02 563.433 714.093 547.85L552.673 317.304C539.28 298.16 517.486 286.747 493.895 286.747C457.094 286.747 423.976 318.034 423.976 356.657V515.619C423.976 547.181 398.103 572.746 366.842 572.746C348.335 572.746 329.949 563.463 319.021 547.881L138.395 289.882C134.316 284.038 125.154 286.93 125.154 294.052V431.892C125.154 438.862 127.285 445.619 131.272 451.34L309.037 705.2C319.539 720.204 335.033 731.344 352.9 735.392C397.616 745.557 438.77 711.135 438.77 667.278V508.406C438.77 476.845 464.339 451.279 495.904 451.279H495.995C515.02 451.279 532.857 460.562 543.785 476.145L705.235 706.661C718.659 725.835 739.327 737.218 763.983 737.218C801.606 737.218 833.841 705.9 833.841 667.308V508.376C833.841 476.815 859.41 451.249 890.975 451.249H897.276C901.233 451.249 904.43 448.053 904.43 444.097V294.021C904.43 290.065 901.233 286.869 897.276 286.869H897.246Z\" fill=\"#0B100F\"/></svg>\n            </div>\n            <div style=\"flex: 1;\">\n              <div style=\"font-size: 11px; color: var(--text-muted); letter-spacing: 0.3px; margin-bottom: 4px;\">已为您节省</div>\n              <div style=\"display: flex; align-items: baseline; gap: 1px;\">\n                <span style=\"font-size: 36px; font-weight: 800; color: #34c759; letter-spacing: -1px; line-height: 1;\">$" + formatmoneyResult.dollars + "</span>\n                <span style=\"font-size: 20px; font-weight: 700; color: #34c759; letter-spacing: -0.5px;\">." + formatmoneyResult.cents + "</span>\n              </div>\n            </div>\n            <button onclick=\"UsageStats.refresh()\" id=\"usageStatsRefreshBtn\" title=\"刷新数据\"\n              style=\"background: rgba(255, 255, 255, 0.7); border: 1px solid var(--glass-border, rgba(0, 0, 0, 0.08)); border-radius: 10px; padding: 8px 12px; cursor: pointer; flex-shrink: 0; display: flex; align-items: center; gap: 6px; color: var(--text-muted); font-size: 12px; line-height: 1; height: 32px;\">\n              <i data-lucide=\"refresh-cw\" style=\"width: 14px; height: 14px;\"></i>\n              <span style=\"font-weight: 500;\">刷新</span>\n            </button>\n          </div>\n        </div>\n        <!-- 费用分解 -->\n        <div style=\"padding: 0; border-top: 1px solid var(--glass-border);\">\n          <div style=\"display: grid; grid-template-columns: 1fr 1fr 1fr; text-align: center;\">\n            <div style=\"padding: 12px 8px; border-right: 1px solid var(--glass-border);\">\n              <div style=\"font-size: 15px; font-weight: 700; color: var(--primary, #007aff);\">$" + formatmoneyResult2.dollars + "." + formatmoneyResult2.cents + "</div>\n              <div style=\"font-size: 10px; color: var(--text-muted); margin-top: 2px;\">今日节省</div>\n            </div>\n            <div style=\"padding: 12px 8px; border-right: 1px solid var(--glass-border);\">\n              <div style=\"font-size: 15px; font-weight: 700; color: var(--text-main);\">$" + estimatepermessagevalueResult + "</div>\n              <div style=\"font-size: 10px; color: var(--text-muted); margin-top: 2px;\">您的每条消息价值</div>\n            </div>\n            <div style=\"padding: 12px 8px;\">\n              <div style=\"font-size: 15px; font-weight: 700; color: var(--text-main);\">" + this.formatNumber(arg1.totalMessageSent) + "</div>\n              <div style=\"font-size: 10px; color: var(--text-muted); margin-top: 2px;\">累计消息</div>\n            </div>\n          </div>\n        </div>\n        <!-- 底部指标条 -->\n        <div style=\"display: grid; grid-template-columns: 1fr 1fr; border-top: 1px solid var(--glass-border);\">\n          <div style=\"padding: 10px 18px; display: flex; align-items: center; gap: 8px; border-right: 1px solid var(--glass-border);\">\n            <i data-lucide=\"flame\" style=\"width: 13px; height: 13px; color: #ff9500;\"></i>\n            <span style=\"font-size: 12px; color: var(--text-muted);\">连续使用</span>\n            <span style=\"font-size: 13px; font-weight: 600; color: var(--text-main); margin-left: auto;\">" + (arg1.streakDays || 0) + " 天</span>\n          </div>\n          <div style=\"padding: 10px 18px; display: flex; align-items: center; gap: 8px;\">\n            <i data-lucide=\"calendar\" style=\"width: 13px; height: 13px; color: var(--primary, #007aff);\"></i>\n            <span style=\"font-size: 12px; color: var(--text-muted);\">累计使用</span>\n            <span style=\"font-size: 13px; font-weight: 600; color: var(--text-main); margin-left: auto;\">" + (arg1.totalActiveDays || 0) + " 天</span>\n          </div>\n        </div>\n      </div>\n\n      <!-- 今日统计 + 累计统计 并排 -->\n      <div style=\"display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-bottom: 16px;\">\n        <!-- 今日统计卡片 -->\n        <div class=\"settings-card-new\" style=\"padding: 0; overflow: hidden;\">\n          <div style=\"padding: 14px 18px 10px; border-bottom: 1px solid var(--glass-border); display: flex; align-items: center; gap: 6px;\">\n            <i data-lucide=\"activity\" style=\"width: 13px; height: 13px; color: var(--text-muted);\"></i>\n            <span style=\"font-size: 12px; font-weight: 600; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.5px;\">今日统计</span>\n          </div>\n          <div style=\"padding: 4px 0;\">\n            " + this._renderListItem("message-circle", "#007aff", "消息数", this.formatNumber(arg1.todayMessageSent)) + "\n            " + this._renderListItem("refresh-cw", "#5856d6", "换号次数", String(arg1.todaySwitchCount)) + "\n            " + this._renderListItem("pie-chart", "#ff9500", "配额消耗", this.formatPercent(arg1.todayDailyQuotaConsumed)) + "\n            " + this._renderListItem("clock", "#34c759", "活跃时段", this.formatHour(arg1.todayPeakHour)) + "\n            " + this._renderListItem("type", "#007aff", "Prompt Tokens", this.formatNumber(arg1.todayEstimatedPromptTokens)) + "\n            " + this._renderListItem("alert-triangle", arg1.todayErrorCount > 0 ? "#ff3b30" : "#86868b", "错误次数", String(arg1.todayErrorCount), true) + "\n          </div>\n        </div>\n\n        <!-- 累计统计卡片 -->\n        <div class=\"settings-card-new\" style=\"padding: 0; overflow: hidden;\">\n          <div style=\"padding: 14px 18px 10px; border-bottom: 1px solid var(--glass-border); display: flex; align-items: center; gap: 6px;\">\n            <i data-lucide=\"trending-up\" style=\"width: 13px; height: 13px; color: var(--text-muted);\"></i>\n            <span style=\"font-size: 12px; font-weight: 600; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.5px;\">累计统计</span>\n          </div>\n          <div style=\"padding: 4px 0;\">\n            " + this._renderListItem("message-circle", "#007aff", "总消息数", this.formatNumber(arg1.totalMessageSent)) + "\n            " + this._renderListItem("refresh-cw", "#5856d6", "总换号次数", String(arg1.totalSwitchCount)) + "\n            " + this._renderListItem("type", "#007aff", "总 Tokens", this.formatNumber(arg1.totalEstimatedPromptTokens)) + "\n            " + this._renderListItem("alert-triangle", "#86868b", "总错误", String(arg1.totalErrorCount)) + "\n            " + this._renderListItem("flame", "#ff9500", "历史最高连续", (arg1.maxStreakDays || 0) + " 天", true) + "\n          </div>\n        </div>\n      </div>\n\n      <!-- 最近 7 天请求趋势 -->\n      <div class=\"settings-card-new\" style=\"padding: 0; overflow: hidden;\">\n        <div style=\"padding: 14px 18px 10px; border-bottom: 1px solid var(--glass-border); display: flex; align-items: center; gap: 6px;\">\n          <i data-lucide=\"bar-chart-2\" style=\"width: 13px; height: 13px; color: var(--text-muted);\"></i>\n          <span style=\"font-size: 12px; font-weight: 600; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.5px;\">最近 7 天请求趋势</span>\n        </div>\n        <div style=\"padding: 20px 16px 16px;\">\n          <div style=\"display: flex; align-items: flex-end; gap: 6px; height: 100px;\">\n            " + this._renderTrendBars(v2, maxResult) + "\n          </div>\n        </div>\n      </div>\n    ";
    if (this._analyticsData && this._analyticsData.lastUpdated) {
      getelementbyidResult.innerHTML += this._renderAnalyticsSection(this._analyticsData);
    }
    this._initIcons(getelementbyidResult);
  },
  _renderListItem(arg1, arg2, arg3, arg4, arg5) {
    const v6 = arg5 ? "" : "border-bottom: 1px solid var(--glass-border);";
    return "\n      <div style=\"display: flex; align-items: center; padding: 10px 18px; " + v6 + "\">\n        <div style=\"width: 26px; height: 26px; background: " + arg2 + "12; border-radius: 7px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; margin-right: 10px;\">\n          <i data-lucide=\"" + arg1 + "\" style=\"width: 13px; height: 13px; color: " + arg2 + ";\"></i>\n        </div>\n        <span style=\"font-size: 13px; color: var(--text-main); flex: 1;\">" + arg3 + "</span>\n        <span style=\"font-size: 14px; font-weight: 600; color: var(--text-main);\">" + arg4 + "</span>\n      </div>\n    ";
  },
  _BAR_MAX_HEIGHT: 64,
  _renderTrendBars(arg1, arg2) {
    let str = "";
    arg1.forEach((arg12, arg22) => {
      const v3 = arg2 > 0 ? arg12.messageSent / arg2 : 0;
      const maxResult = Math.max(4, Math.round(v3 * this._BAR_MAX_HEIGHT));
      const sliceResult = arg12.date.slice(5);
      const v4 = arg22 === arg1.length - 1;
      const v5 = v4 ? "linear-gradient(180deg, var(--primary, #007aff), #0051d5)" : "rgba(0, 122, 255, 0.15)";
      const v6 = v4 ? "var(--primary, #007aff)" : "var(--text-muted)";
      const v7 = v4 ? "font-weight: 600; color: var(--primary, #007aff);" : "";
      str += "\n        <div style=\"display: flex; flex-direction: column; align-items: center; flex: 1; gap: 5px;\">\n          <div style=\"font-size: 10px; font-weight: 600; color: " + v6 + "; min-height: 14px;\">" + (arg12.messageSent || "") + "</div>\n          <div style=\"flex: 1;\"></div>\n          <div style=\"width: 100%; max-width: 36px; height: " + maxResult + "px; background: " + v5 + "; border-radius: 4px 4px 2px 2px; transition: height 0.4s ease; flex-shrink: 0;\"></div>\n          <div style=\"font-size: 9px; color: var(--text-muted); flex-shrink: 0; " + v7 + "\">" + sliceResult + "</div>\n        </div>\n      ";
    });
    return str;
  },
  _initIcons(arg1) {
    if (typeof lucide !== "undefined") {
      requestAnimationFrame(() => {
        const queryselectorallResult = arg1.querySelectorAll("[data-lucide]");
        if (queryselectorallResult.length > 0) {
          lucide.createIcons({
            nodes: Array.from(queryselectorallResult)
          });
        }
      });
    }
  },
  _renderAnalyticsSection(arg1) {
    const sliceResult = Object.entries(arg1.modelUsage || {}).map(([arg12, arg2]) => ({
      name: arg12,
      sessions: arg2.sessions || 0,
      tokens: arg2.tokens || 0
    })).sort((arg12, arg2) => arg2.sessions - arg12.sessions).slice(0, 5);
    const v2 = sliceResult.reduce((arg12, arg2) => arg12 + arg2.sessions, 0) || 1;
    const sliceResult2 = Object.entries(arg1.languageUsage || {}).sort((arg12, arg2) => arg2[1] - arg12[1]).slice(0, 6);
    const v3 = sliceResult2.length > 0 ? sliceResult2[0][1] : 1;
    const sliceResult3 = Object.entries(arg1.toolUsage || {}).sort((arg12, arg2) => arg2[1] - arg12[1]).slice(0, 5);
    const v4 = sliceResult3.reduce((arg12, arg2) => arg12 + arg2[1], 0) || 1;
    const arr = ["#007aff", "#5856d6", "#34c759", "#ff9500", "#ff3b30", "#af52de"];
    let str = "";
    const tofixedResult = Math.min(99.9, arg1.aiCodePercent || 0).toFixed(1);
    const v5 = arg1.totalAcceptedLines || 0;
    const v6 = arg1.totalSuggestedLines || 0;
    const v7 = arg1.completionAcceptances > 0 ? (arg1.completionAcceptances / (arg1.completionAcceptances + arg1.completionRejections) * 100).toFixed(1) : "0";
    str += "\n      <div class=\"settings-card-new\" style=\"padding: 0; overflow: hidden; margin-top: 16px;\">\n        <div style=\"padding: 14px 18px 10px; border-bottom: 1px solid var(--glass-border); display: flex; align-items: center; gap: 6px;\">\n          <i data-lucide=\"cpu\" style=\"width: 13px; height: 13px; color: var(--text-muted);\"></i>\n          <span style=\"font-size: 12px; font-weight: 600; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.5px;\">AI 深度分析</span>\n          <span style=\"margin-left: auto; font-size: 10px; color: var(--text-muted); opacity: 0.5;\">已采集 " + (arg1.accountsCollected || 0) + " 个账号</span>\n        </div>\n        <div style=\"display: grid; grid-template-columns: 1fr 1fr 1fr; text-align: center; border-bottom: 1px solid var(--glass-border);\">\n          <div style=\"padding: 14px 8px; border-right: 1px solid var(--glass-border);\">\n            <div style=\"font-size: 22px; font-weight: 800; background: linear-gradient(135deg, #007aff, #5856d6); -webkit-background-clip: text; -webkit-text-fill-color: transparent;\">" + this.formatNumber(v5) + "</div>\n            <div style=\"font-size: 10px; color: var(--text-muted); margin-top: 2px;\">AI 生成代码行</div>\n          </div>\n          <div style=\"padding: 14px 8px; border-right: 1px solid var(--glass-border);\">\n            <div style=\"font-size: 22px; font-weight: 800; color: #34c759;\">" + v7 + "%</div>\n            <div style=\"font-size: 10px; color: var(--text-muted); margin-top: 2px;\">补全接受率</div>\n          </div>\n          <div style=\"padding: 14px 8px;\">\n            <div style=\"font-size: 22px; font-weight: 800; color: #ff9500;\">" + this.formatNumber(arg1.chatsSent || 0) + "</div>\n            <div style=\"font-size: 10px; color: var(--text-muted); margin-top: 2px;\">Chat 对话</div>\n          </div>\n        </div>\n        <div style=\"display: grid; grid-template-columns: 1fr 1fr 1fr; text-align: center;\">\n          <div style=\"padding: 10px 8px; border-right: 1px solid var(--glass-border);\">\n            <div style=\"font-size: 15px; font-weight: 700; color: var(--text-main);\">" + this.formatNumber(arg1.totalSessions || 0) + "</div>\n            <div style=\"font-size: 10px; color: var(--text-muted); margin-top: 2px;\">模型调用</div>\n          </div>\n          <div style=\"padding: 10px 8px; border-right: 1px solid var(--glass-border);\">\n            <div style=\"font-size: 15px; font-weight: 700; color: var(--text-main);\">" + this.formatNumber(arg1.completionAcceptances || 0) + "</div>\n            <div style=\"font-size: 10px; color: var(--text-muted); margin-top: 2px;\">补全采纳</div>\n          </div>\n          <div style=\"padding: 10px 8px;\">\n            <div style=\"font-size: 15px; font-weight: 700; color: var(--text-main);\">" + this.formatNumber(arg1.chatCodeBlocks || 0) + "</div>\n            <div style=\"font-size: 10px; color: var(--text-muted); margin-top: 2px;\">代码块引用</div>\n          </div>\n        </div>\n      </div>";
    if (sliceResult.length > 0) {
      let str2 = "";
      sliceResult.forEach((arg12, arg2) => {
        const tofixedResult2 = (arg12.sessions / v2 * 100).toFixed(1);
        const v32 = arr[arg2 % arr.length];
        str2 += "\n          <div style=\"display: flex; align-items: center; padding: 8px 18px; " + (arg2 < sliceResult.length - 1 ? "border-bottom: 1px solid var(--glass-border);" : "") + "\">\n            <div style=\"width: 8px; height: 8px; border-radius: 50%; background: " + v32 + "; margin-right: 10px; flex-shrink: 0;\"></div>\n            <span style=\"font-size: 12px; color: var(--text-main); flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;\">" + arg12.name + "</span>\n            <span style=\"font-size: 11px; color: var(--text-muted); margin-right: 8px;\">" + this.formatNumber(arg12.sessions) + " 次</span>\n            <div style=\"width: 60px; height: 6px; background: var(--glass-border); border-radius: 3px; overflow: hidden;\">\n              <div style=\"width: " + tofixedResult2 + "%; height: 100%; background: " + v32 + "; border-radius: 3px;\"></div>\n            </div>\n            <span style=\"font-size: 10px; color: var(--text-muted); width: 36px; text-align: right;\">" + tofixedResult2 + "%</span>\n          </div>";
      });
      str += "\n        <div class=\"settings-card-new\" style=\"padding: 0; overflow: hidden; margin-top: 16px;\">\n          <div style=\"padding: 14px 18px 10px; border-bottom: 1px solid var(--glass-border); display: flex; align-items: center; gap: 6px;\">\n            <i data-lucide=\"brain\" style=\"width: 13px; height: 13px; color: var(--text-muted);\"></i>\n            <span style=\"font-size: 12px; font-weight: 600; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.5px;\">模型使用排行</span>\n          </div>\n          <div style=\"padding: 4px 0;\">" + str2 + "</div>\n        </div>";
    }
    if (sliceResult2.length > 0) {
      let str2 = "";
      sliceResult2.forEach(([arg12, arg2], arg3) => {
        const v42 = arg2 / v3;
        const maxResult = Math.max(8, Math.round(v42 * 100));
        const v52 = arr[arg3 % arr.length];
        str2 += "\n          <div style=\"display: flex; align-items: center; padding: 7px 18px; " + (arg3 < sliceResult2.length - 1 ? "border-bottom: 1px solid var(--glass-border);" : "") + "\">\n            <span style=\"font-size: 12px; color: var(--text-main); width: 80px; flex-shrink: 0;\">" + arg12 + "</span>\n            <div style=\"flex: 1; height: 6px; background: var(--glass-border); border-radius: 3px; overflow: hidden; margin: 0 10px;\">\n              <div style=\"width: " + maxResult + "%; height: 100%; background: linear-gradient(90deg, " + v52 + ", " + v52 + "88); border-radius: 3px;\"></div>\n            </div>\n            <span style=\"font-size: 11px; font-weight: 600; color: var(--text-main); width: 40px; text-align: right;\">" + this.formatNumber(arg2) + "</span>\n          </div>";
      });
      str += "\n        <div class=\"settings-card-new\" style=\"padding: 0; overflow: hidden; margin-top: 16px;\">\n          <div style=\"padding: 14px 18px 10px; border-bottom: 1px solid var(--glass-border); display: flex; align-items: center; gap: 6px;\">\n            <i data-lucide=\"code-2\" style=\"width: 13px; height: 13px; color: var(--text-muted);\"></i>\n            <span style=\"font-size: 12px; font-weight: 600; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.5px;\">编程语言分布</span>\n          </div>\n          <div style=\"padding: 4px 0;\">" + str2 + "</div>\n        </div>";
    }
    if (sliceResult3.length > 0) {
      let str2 = "";
      sliceResult3.forEach(([arg12, arg2], arg3) => {
        const tofixedResult2 = (arg2 / v4 * 100).toFixed(1);
        const v42 = arr[arg3 % arr.length];
        const replaceResult = arg12.replace(/^mcp\d+_/, "").replace(/_exa$/, "");
        str2 += "\n          <div style=\"display: flex; align-items: center; padding: 8px 18px; " + (arg3 < sliceResult3.length - 1 ? "border-bottom: 1px solid var(--glass-border);" : "") + "\">\n            <div style=\"width: 8px; height: 8px; border-radius: 2px; background: " + v42 + "; margin-right: 10px; flex-shrink: 0;\"></div>\n            <span style=\"font-size: 12px; color: var(--text-main); flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;\">" + replaceResult + "</span>\n            <span style=\"font-size: 11px; color: var(--text-muted); margin-right: 8px;\">" + this.formatNumber(arg2) + " 次</span>\n            <span style=\"font-size: 10px; color: var(--text-muted); width: 36px; text-align: right;\">" + tofixedResult2 + "%</span>\n          </div>";
      });
      str += "\n        <div class=\"settings-card-new\" style=\"padding: 0; overflow: hidden; margin-top: 16px;\">\n          <div style=\"padding: 14px 18px 10px; border-bottom: 1px solid var(--glass-border); display: flex; align-items: center; gap: 6px;\">\n            <i data-lucide=\"wrench\" style=\"width: 13px; height: 13px; color: var(--text-muted);\"></i>\n            <span style=\"font-size: 12px; font-weight: 600; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.5px;\">工具使用排行</span>\n          </div>\n          <div style=\"padding: 4px 0;\">" + str2 + "</div>\n        </div>";
    }
    return str;
  }
};
window.UsageStats = UsageStats;