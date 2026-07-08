const ResilientHttpClient = require("./resilientHttpClient");
const CONSTANTS = require("./constants");
const path = require("path");
const fs = require("fs").promises;
const axios = require("axios");
class ApiHelper {
  static async _withTokenRefresh(arg1, arg2, arg3) {
    if (typeof arg1 === "string") {
      return await arg2(arg1);
    }
    const v4 = arg1;
    const nowResult = Date.now();
    const v5 = !v4.idToken || !v4.idTokenExpiresAt || nowResult >= v4.idTokenExpiresAt - 300000;
    if (v5) {
      console.log("[ApiHelper] 账号 " + v4.email + " Token 已过期或即将过期，主动触发更新...");
      await this._refreshToken(v4, arg3);
    }
    try {
      const v1 = v4.authMethod === "devin-auth" && v4.apiKey && v4.apiKey.startsWith("devin-session-token$") ? v4.apiKey : v4.idToken;
      return await arg2(v1);
    } catch (error) {
      const v1 = error.response && error.response.status;
      if (v1 === 401 || v1 === 403 || error.message && error.message.includes("401")) {
        console.log("[ApiHelper] 账号 " + v4.email + " 接口返回 401/403，Token 突然失效，触发重新登录...");
        await this._refreshToken(v4, arg3);
        const v12 = v4.authMethod === "devin-auth" && v4.apiKey && v4.apiKey.startsWith("devin-session-token$") ? v4.apiKey : v4.idToken;
        return await arg2(v12);
      }
      throw error;
    }
  }
  static async _refreshToken(arg1, arg2) {
    const AccountLogin = require("./accountLogin");
    const loginBot = new AccountLogin();
    const loginandgettokensResult = await loginBot.loginAndGetTokens(arg1, arg12 => console.log("[ApiHelper Refresh] " + arg12));
    if (loginandgettokensResult.success && loginandgettokensResult.account) {
      arg1.idToken = loginandgettokensResult.account.idToken;
      arg1.idTokenExpiresAt = loginandgettokensResult.account.idTokenExpiresAt;
      arg1.refreshToken = loginandgettokensResult.account.refreshToken;
      arg1.apiKey = loginandgettokensResult.account.apiKey;
      arg1.authMethod = loginandgettokensResult.account.authMethod;
      arg1.apiKey = loginandgettokensResult.account.apiKey || arg1.apiKey;
      console.log("[ApiHelper] 账号 " + arg1.email + " Token 刷新成功，新有效期至: " + new Date(arg1.idTokenExpiresAt).toLocaleString());
      if (typeof arg2 === "function") {
        await arg2(arg1);
      }
    } else {
      throw new Error("Token 刷新失败: " + loginandgettokensResult.error);
    }
  }
  static async getPlanStatus(arg1, arg2, arg3) {
    const getclientResult = ResilientHttpClient.getClient();
    const v4 = arg1 && typeof arg1 === "object";
    const obj = {};
    if (v4) {
      if (arg1.devinAuth1Token) {
        obj["x-devin-auth1-token"] = arg1.devinAuth1Token;
      }
      if (arg1.devinAccountId) {
        obj["x-devin-account-id"] = arg1.devinAccountId;
      }
      if (arg1.devinPrimaryOrgId) {
        obj["x-devin-primary-org-id"] = arg1.devinPrimaryOrgId;
      }
    }
    return this._withTokenRefresh(arg1, async arg12 => {
      const v2 = v4 && (arg1.authProvider === "devin" || arg1.authMethod === "devin-auth" || arg1.devinAuth1Token || arg1.devinAccountId || arg1.devinPrimaryOrgId);
      const sessionHeader = typeof arg12 === "string" && (arg12.startsWith("devin-session-token$") || v2) ? {
        "x-devin-session-token": arg12
      } : {};
      const postResult = await getclientResult.post("https://web-backend.windsurf.com/exa.seat_management_pb.SeatManagementService/GetPlanStatus", arg2 || {}, {
        headers: {
          "Content-Type": "application/json",
          Accept: "*/*",
          "connect-protocol-version": "1",
          Authorization: "Bearer " + arg12,
          "X-Auth-Token": arg12,
          Origin: "https://windsurf.com",
          Referer: "https://windsurf.com/",
          "User-Agent": "Windsurf/1.4.2",
          ...sessionHeader,
          ...obj
        }
      });
      return postResult.data;
    }, arg3);
  }
  static async getCurrentUser(arg1, arg2) {
    const getclientResult = ResilientHttpClient.getClient();
    return this._withTokenRefresh(arg1, async arg12 => {
      const postResult = await getclientResult.post("https://web-backend.windsurf.com/exa.seat_management_pb.SeatManagementService/GetCurrentUser", {}, {
        headers: {
          "Content-Type": "application/json",
          Accept: "*/*",
          "Accept-Language": "zh-CN,zh;q=0.9",
          "connect-protocol-version": "1",
          Authorization: "Bearer " + arg12,
          "X-Auth-Token": arg12,
          Origin: "https://windsurf.com",
          Referer: "https://windsurf.com/",
          "Sec-Fetch-Dest": "empty",
          "Sec-Fetch-Mode": "cors",
          "Sec-Fetch-Site": "same-site",
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36"
        }
      });
      return postResult.data;
    }, arg2);
  }
  static async activateAccount(arg1, arg2) {
    if (!arg1 || !arg2) {
      return {
        success: false,
        error: "activateAccount 需要 idToken 和 apiKey"
      };
    }
    if (arg2.startsWith("devin-synthetic-apikey$")) {
      return {
        success: false,
        error: "apiKey 是 Windsurf 合成占位符，不能用于激活"
      };
    }
    if (arg2.startsWith("devin-session-token$")) {
      return {
        success: false,
        error: "apiKey 是 Devin sessionToken，激活接口不接受此格式"
      };
    }
    try {
      const getclientResult = ResilientHttpClient.getClient();
      const postResult = await getclientResult.post("https://web-backend.windsurf.com/exa.seat_management_pb.SeatManagementService/GetCurrentUser", {
        auth_token: arg1,
        include_subscription: true
      }, {
        headers: {
          "Content-Type": "application/json",
          Accept: "*/*",
          "connect-protocol-version": "1",
          Authorization: "Basic " + arg2,
          Origin: "https://windsurf.com",
          Referer: "https://windsurf.com/",
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36"
        },
        timeout: 15000
      });
      return {
        success: true,
        data: postResult.data,
        status: postResult.status
      };
    } catch (err) {
      const v1 = err && err.response && err.response.status;
      const v2 = err && err.message ? err.message : String(err);
      return {
        success: false,
        error: v2,
        status: v1
      };
    }
  }
  static async exchangeAuthToken(arg1, arg2, arg3) {
    const getclientResult = ResilientHttpClient.getClient();
    return this._withTokenRefresh(arg1, async arg12 => {
      const postResult = await getclientResult.post("https://web-backend.windsurf.com/exa.seat_management_pb.SeatManagementService/WindsurfPostAuth", arg2 || {}, {
        headers: {
          "Content-Type": "application/json",
          Accept: "*/*",
          "Accept-Language": "zh-CN,zh;q=0.9",
          "connect-protocol-version": "1",
          Authorization: "Bearer " + arg12,
          "X-Auth-Token": arg12,
          Origin: "https://windsurf.com",
          Referer: "https://windsurf.com/account/login",
          "Sec-Fetch-Dest": "empty",
          "Sec-Fetch-Mode": "cors",
          "Sec-Fetch-Site": "same-site",
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36"
        }
      });
      return postResult.data;
    }, arg3);
  }
  static async checkProTrialEligibility(arg1, arg2) {
    const getclientResult = ResilientHttpClient.getClient();
    const v3 = arg1 && typeof arg1 === "object";
    const obj = {};
    if (v3) {
      if (arg1.devinAuth1Token) {
        obj["x-devin-auth1-token"] = arg1.devinAuth1Token;
      }
      if (arg1.devinAccountId) {
        obj["x-devin-account-id"] = arg1.devinAccountId;
      }
      if (arg1.devinPrimaryOrgId) {
        obj["x-devin-primary-org-id"] = arg1.devinPrimaryOrgId;
      }
    }
    try {
      return await this._withTokenRefresh(arg1, async arg12 => {
        const sessionHeader = typeof arg12 === "string" && arg12.startsWith("devin-session-token$") ? {
          "x-devin-session-token": arg12
        } : {};
        const postResult = await getclientResult.post("https://web-backend.windsurf.com/exa.seat_management_pb.SeatManagementService/CheckProTrialEligibility", {
          auth_token: arg12
        }, {
          headers: {
            "Content-Type": "application/json",
            Accept: "*/*",
            "connect-protocol-version": "1",
            Authorization: "Bearer " + arg12,
            "X-Auth-Token": arg12,
            Origin: "https://windsurf.com",
            Referer: "https://windsurf.com/",
            "User-Agent": "Windsurf/1.4.2",
            ...sessionHeader,
            ...obj
          },
          timeout: 15000
        });
        const v2 = postResult && postResult.data;
        if (!v2 || typeof v2 !== "object") {
          return {
            ok: false,
            error: "响应体格式异常（非 JSON 对象）",
            status: postResult && postResult.status,
            raw: v2
          };
        }
        const arr = ["is_eligible", "isEligible", "eligible", "is_pro_trial_eligible", "isProTrialEligible"];
        let v32;
        let v4 = null;
        for (const v1 of arr) {
          if (typeof v2[v1] === "boolean") {
            v32 = v2[v1];
            v4 = v1;
            break;
          }
        }
        if (typeof v32 !== "boolean") {
          const filterResult = Object.keys(v2).filter(arg13 => typeof v2[arg13] === "boolean");
          if (filterResult.length === 1) {
            v32 = v2[filterResult[0]];
            v4 = filterResult[0] + " (auto-detected)";
          }
        }
        if (typeof v32 !== "boolean" && Object.keys(v2).length === 0) {
          v32 = false;
          v4 = "(empty response → 视为 not_eligible)";
        }
        if (typeof v32 !== "boolean") {
          return {
            ok: false,
            error: "试用资格字段缺失（已尝试: " + arr.join(", ") + "）",
            status: postResult && postResult.status,
            raw: v2
          };
        }
        return {
          ok: true,
          isEligible: v32,
          raw: v2,
          hitField: v4
        };
      }, arg2);
    } catch (error) {
      const v1 = error && error.response && error.response.status;
      const v2 = error && error.message ? error.message : String(error);
      return {
        ok: false,
        error: v2,
        status: v1
      };
    }
  }
  static async subscribeToPlan(arg1, arg2, arg3) {
    const getclientResult = ResilientHttpClient.getClient();
    return this._withTokenRefresh(arg1, async arg12 => {
      const postResult = await getclientResult.post("https://web-backend.windsurf.com/exa.seat_management_pb.SeatManagementService/SubscribeToPlan", arg2, {
        headers: {
          "Content-Type": "application/json",
          Accept: "*/*",
          "Accept-Language": "zh-CN,zh;q=0.9",
          "connect-protocol-version": "1",
          Authorization: "Bearer " + arg12,
          "X-Auth-Token": arg12,
          Origin: "https://windsurf.com",
          Referer: "https://windsurf.com/",
          "Sec-Fetch-Dest": "empty",
          "Sec-Fetch-Mode": "cors",
          "Sec-Fetch-Site": "same-site",
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36"
        }
      });
      return postResult.data;
    }, arg3);
  }
  static async deleteUser(arg1, arg2, arg3) {
    const getclientResult = ResilientHttpClient.getClient();
    return this._withTokenRefresh(arg1, async arg12 => {
      const postResult = await getclientResult.post("https://web-backend.windsurf.com/exa.seat_management_pb.SeatManagementService/DeleteUser", arg2 || {}, {
        headers: {
          "Content-Type": "application/json",
          Accept: "*/*",
          "Accept-Language": "zh-CN,zh;q=0.9",
          "connect-protocol-version": "1",
          Authorization: "Bearer " + arg12,
          "X-Auth-Token": arg12,
          Origin: "https://windsurf.com",
          Referer: "https://windsurf.com/",
          "Sec-Fetch-Dest": "empty",
          "Sec-Fetch-Mode": "cors",
          "Sec-Fetch-Site": "same-site",
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36"
        }
      });
      return postResult.data;
    }, arg3);
  }
  static async registerUser(arg1) {
    const getclientResult = ResilientHttpClient.getClient();
    try {
      const postResult = await getclientResult.post("https://register.windsurf.com/exa.seat_management_pb.SeatManagementService/RegisterUser", {
        firebase_id_token: arg1
      }, {
        headers: {
          "Content-Type": "application/json",
          Accept: "*/*",
          "Accept-Language": "zh-CN,zh;q=0.9",
          "connect-protocol-version": "1",
          Authorization: "Bearer " + arg1,
          "X-Auth-Token": arg1,
          Origin: "https://windsurf.com",
          Referer: "https://windsurf.com/",
          "Sec-Fetch-Dest": "empty",
          "Sec-Fetch-Mode": "cors",
          "Sec-Fetch-Site": "same-site",
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36"
        },
        timeout: 30000
      });
      return postResult;
    } catch (err) {
      console.log("[ApiHelper] RegisterUser 官方直连失败: " + err.message + "，尝试 ZHC 反代兜底...");
    }
    try {
      const fromResult = Buffer.from(arg1, "utf8");
      const arr = [];
      let length = fromResult.length;
      while (length > 127) {
        arr.push(length & 127 | 128);
        length >>>= 7;
      }
      arr.push(length & 127);
      const concatResult = Buffer.concat([Buffer.from([10]), Buffer.from(arr), fromResult]);
      const postResult = await axios.post(CONSTANTS.ZHC_PROXY_REGISTER_URL, concatResult, {
        headers: {
          "Content-Type": "application/proto",
          Accept: "*/*",
          "Accept-Language": "zh-CN,zh;q=0.9",
          "Connect-Protocol-Version": "1",
          Origin: "https://windsurf.com",
          Referer: "https://windsurf.com/",
          "Sec-Fetch-Dest": "empty",
          "Sec-Fetch-Mode": "cors",
          "Sec-Fetch-Site": "same-site",
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36"
        },
        responseType: "arraybuffer",
        timeout: 30000
      });
      const parseregisterresponseResult = this._parseRegisterResponse(Buffer.from(postResult.data));
      if (parseregisterresponseResult.api_key) {
        console.log("[ApiHelper] ZHC 反代 RegisterUser 兜底成功");
        return {
          data: parseregisterresponseResult
        };
      }
      console.log("[ApiHelper] ZHC 反代返回无 API Key");
    } catch (err) {
      console.log("[ApiHelper] ZHC 反代兜底失败: " + err.message);
    }
    throw new Error("RegisterUser 官方直连和 ZHC 反代均失败");
  }
  static _parseRegisterResponse(arg1) {
    const obj = {
      api_key: "",
      name: "",
      api_server_url: ""
    };
    let offset = 0;
    while (offset < arg1.length) {
      const v1 = arg1[offset++];
      const v2 = v1 >> 3;
      if ((v1 & 7) !== 2) {
        break;
      }
      let num = 0;
      let num2 = 0;
      while (offset < arg1.length) {
        const v12 = arg1[offset++];
        num |= (v12 & 127) << num2;
        if (!(v12 & 128)) {
          break;
        }
        num2 += 7;
      }
      const tostringResult = arg1.slice(offset, offset + num).toString("utf8");
      offset += num;
      if (v2 === 1) {
        obj.api_key = tostringResult;
      } else if (v2 === 2) {
        obj.name = tostringResult;
      } else if (v2 === 3) {
        obj.api_server_url = tostringResult;
      }
    }
    return obj;
  }
  static async verifyDevice(arg1, arg2) {
    const getclientResult = ResilientHttpClient.getClient();
    const postResult = await getclientResult.post(arg1 + "/api/verify", arg2);
    return postResult.data;
  }
  static async getProducts(arg1, arg2) {
    const getclientResult = ResilientHttpClient.getClient();
    const getResult = await getclientResult.get(arg1 + "/api/products", {
      params: {
        machineId: arg2
      }
    });
    return getResult.data;
  }
  static async createPayOrder(arg1, arg2) {
    const getclientResult = ResilientHttpClient.getClient();
    const postResult = await getclientResult.post(arg1 + "/pay", arg2);
    return postResult.data;
  }
  static async checkPayStatus(arg1, arg2) {
    const getclientResult = ResilientHttpClient.getClient();
    const getResult = await getclientResult.get(arg1 + "/check", {
      params: {
        id: arg2
      }
    });
    return getResult.data;
  }
}
module.exports = ApiHelper;