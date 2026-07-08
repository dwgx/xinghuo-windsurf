function getAxios() {
  if (typeof window !== "undefined" && window.axios) {
    return window.axios;
  }
  return require("axios");
}
function getConstants() {
  if (typeof window !== "undefined" && window.CONSTANTS) {
    return window.CONSTANTS;
  }
  try {
    return require("./constants");
  } catch (err) {
    return {};
  }
}
function getChannelCooldown() {
  if (typeof window !== "undefined") {
    return null;
  }
  try {
    return require("./channelCooldown");
  } catch (err) {
    return null;
  }
}
const DIRECT_POST_AUTH_URLS = ["https://windsurf.com/_backend/exa.seat_management_pb.SeatManagementService/WindsurfPostAuth", "https://web-backend.windsurf.com/exa.seat_management_pb.SeatManagementService/WindsurfPostAuth"];
function buildPostAuthBody(arg1) {
  const fromResult = Buffer.from(arg1, "utf8");
  const arr = [10];
  let length = fromResult.length;
  while (length > 127) {
    arr.push(length & 127 | 128);
    length >>= 7;
  }
  arr.push(length & 127);
  return Buffer.concat([Buffer.from(arr), fromResult]);
}
function decodePostAuthResponse(arg1) {
  const v2 = Buffer.isBuffer(arg1) ? arg1 : Buffer.from(arg1);
  const obj = {
    session_token: "",
    auth1_token: "",
    account_id: "",
    primary_org_id: ""
  };
  let pos = 0;
  if (v2.length >= 5 && v2[0] === 0) {
    pos = 5;
  }
  while (pos < v2.length) {
    const v1 = v2[pos++];
    const v22 = v1 & 7;
    const fieldNumber = v1 >> 3;
    if (v22 === 2) {
      let num = 0;
      let num2 = 0;
      while (pos < v2.length) {
        const v12 = v2[pos++];
        num |= (v12 & 127) << num2;
        if ((v12 & 128) === 0) {
          break;
        }
        num2 += 7;
      }
      if (pos + num > v2.length) {
        break;
      }
      const tostringResult = v2.slice(pos, pos + num).toString("utf8");
      pos += num;
      if (fieldNumber === 1) {
        obj.session_token = tostringResult;
      } else if (fieldNumber === 3) {
        obj.auth1_token = tostringResult;
      } else if (fieldNumber === 4) {
        obj.account_id = tostringResult;
      } else if (fieldNumber === 5) {
        obj.primary_org_id = tostringResult;
      }
    } else if (v22 === 0) {
      while (pos < v2.length && v2[pos++] & 128);
    } else {
      break;
    }
  }
  return obj;
}
function extractSessionToken(arg1) {
  const decodepostauthresponseResult = decodePostAuthResponse(arg1);
  return decodepostauthresponseResult.session_token || null;
}
async function _exchangeViaWorker(arg1, arg2, arg3) {
  const axios = getAxios();
  const v4 = arg1.replace(/\/+$/, "") + "/postauth";
  const postResult = await axios.post(v4, {
    auth1_token: arg2
  }, {
    headers: {
      "Content-Type": "application/json",
      "X-Auth-Key": getConstants().WORKER_AUTH_KEY
    },
    timeout: arg3,
    validateStatus: arg12 => arg12 >= 200 && arg12 < 300
  });
  const v5 = postResult && postResult.data;
  if (v5 && v5.ok && typeof v5.session_token === "string" && v5.session_token.startsWith("devin-session-token$")) {
    return {
      session_token: v5.session_token,
      auth1_token: typeof v5.auth1_token === "string" ? v5.auth1_token : "",
      account_id: typeof v5.account_id === "string" ? v5.account_id : "",
      primary_org_id: typeof v5.primary_org_id === "string" ? v5.primary_org_id : ""
    };
  }
  return null;
}
async function _exchangeDirect(arg1, arg2, arg3) {
  const buildpostauthbodyResult = buildPostAuthBody(arg2);
  if (typeof window !== "undefined" && window.ipcRenderer) {
    const invokeResult = await window.ipcRenderer.invoke("proxy-http-request", {
      method: "POST",
      url: arg1,
      headers: {
        "Content-Type": "application/proto",
        Accept: "*/*",
        "Accept-Language": "zh-CN,zh;q=0.9",
        "connect-protocol-version": "1",
        Origin: "https://app.devin.ai",
        Referer: "https://app.devin.ai/auth/signup",
        "Sec-Fetch-Dest": "empty",
        "Sec-Fetch-Mode": "cors",
        "Sec-Fetch-Site": "same-site",
        "X-Devin-Auth1-Token": arg2,
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36"
      },
      data: {
        type: "Buffer",
        data: Array.from(buildpostauthbodyResult)
      },
      timeout: arg3,
      responseType: "arraybuffer"
    });
    if (!invokeResult.ok) {
      const error = new Error("HTTP " + invokeResult.status);
      error.response = {
        status: invokeResult.status,
        data: invokeResult.data
      };
      throw error;
    }
    const v1 = invokeResult.data && invokeResult.data.type === "Buffer" ? new Uint8Array(invokeResult.data.data) : invokeResult.data;
    const decodepostauthresponseResult = decodePostAuthResponse(v1);
    if (decodepostauthresponseResult.session_token && decodepostauthresponseResult.session_token.startsWith("devin-session-token$")) {
      return decodepostauthresponseResult;
    }
    return null;
  } else {
    const axios = getAxios();
    const postResult = await axios.post(arg1, buildpostauthbodyResult, {
      headers: {
        "Content-Type": "application/proto",
        Accept: "*/*",
        "Accept-Language": "zh-CN,zh;q=0.9",
        "connect-protocol-version": "1",
        Origin: "https://app.devin.ai",
        Referer: "https://app.devin.ai/auth/signup",
        "X-Devin-Auth1-Token": arg2,
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36"
      },
      timeout: arg3,
      responseType: "arraybuffer"
    });
    const decodepostauthresponseResult = decodePostAuthResponse(postResult.data);
    if (decodepostauthresponseResult.session_token && decodepostauthresponseResult.session_token.startsWith("devin-session-token$")) {
      return decodepostauthresponseResult;
    }
    return null;
  }
}
async function exchangeFullPostAuth(arg1, arg2 = {}) {
  if (!arg1 || typeof arg1 !== "string") {
    throw new Error("exchangeFullPostAuth: auth1Token 必须为非空字符串");
  }
  const v3 = arg2.timeout || 30000;
  const maxResult = Math.max(8000, Math.floor(v3 / 2));
  const getconstantsResult = getConstants();
  const filterResult = [getconstantsResult.WORKER_URL, getconstantsResult.WORKER_URL_BACKUP, getconstantsResult.WORKER_URL_BACKUP_2].filter(Boolean);
  const errors = [];
  for (const v1 of DIRECT_POST_AUTH_URLS) {
    try {
      const exchangedirectResult = await _exchangeDirect(v1, arg1, maxResult);
      if (exchangedirectResult) {
        if (typeof console !== "undefined") {
          console.log("[WindsurfPostAuth] 直连通道成功: " + v1);
        }
        return exchangedirectResult;
      }
      errors.push("Direct(" + v1 + "): no session_token in proto response");
    } catch (err) {
      const v12 = err.response && err.response.status;
      const v2 = err.message || String(err);
      errors.push("Direct(" + v1 + "): " + (v12 ? "HTTP " + v12 : v2));
    }
  }
  const getchannelcooldownResult = getChannelCooldown();
  for (const v1 of filterResult) {
    if (getchannelcooldownResult && getchannelcooldownResult.isChannelInCooldown(v1)) {
      errors.push("Worker(" + v1 + "): 冷却中(跳过)");
      if (typeof console !== "undefined") {
        console.log("[WindsurfPostAuth] ⏭️ Worker " + v1 + " 在 429 冷却中，跳过");
      }
      continue;
    }
    try {
      const exchangeviaworkerResult = await _exchangeViaWorker(v1, arg1, maxResult);
      if (exchangeviaworkerResult) {
        if (typeof console !== "undefined") {
          console.log("[WindsurfPostAuth] Worker 通道成功: " + v1);
        }
        return exchangeviaworkerResult;
      }
      errors.push("Worker(" + v1 + "): no valid session in response");
    } catch (err) {
      const v12 = err.response && err.response.status;
      const v2 = err.message || String(err);
      errors.push("Worker(" + v1 + "): " + (v12 ? "HTTP " + v12 : v2));
      if (getchannelcooldownResult && (v12 === 429 || v2.includes("429") || v2.includes("Too Many Requests"))) {
        getchannelcooldownResult.markChannelCooldown(v1);
      }
    }
  }
  if (typeof console !== "undefined") {
    console.warn("[WindsurfPostAuth] 交换失败（全部通道失败）: " + errors.join(" | "));
  }
  return null;
}
async function exchangeSessionToken(arg1, arg2 = {}) {
  const getchannelcooldownResult = getChannelCooldown();
  if (getchannelcooldownResult) {
    const getcachedsessiontokenResult = getchannelcooldownResult.getCachedSessionToken(arg1);
    if (getcachedsessiontokenResult) {
      if (typeof console !== "undefined") {
        console.log("[WindsurfPostAuth] 复用缓存的 session token，跳过交换");
      }
      return getcachedsessiontokenResult;
    }
  }
  const exchangefullpostauthResult = await exchangeFullPostAuth(arg1, arg2);
  const sessionToken = exchangefullpostauthResult ? exchangefullpostauthResult.session_token : null;
  if (sessionToken && getchannelcooldownResult) {
    getchannelcooldownResult.cacheSessionToken(arg1, sessionToken);
  }
  return sessionToken;
}
function isDevinToken(arg1) {
  return !!arg1 && (arg1.startsWith("auth1_") || arg1.startsWith("devin-session-token$"));
}
function isSessionToken(arg1) {
  return !!arg1 && arg1.startsWith("devin-session-token$");
}
async function resolveToApiToken(arg1, arg2 = {}) {
  if (!arg1) {
    return arg1;
  }
  if (isSessionToken(arg1)) {
    return arg1;
  }
  if (arg1.startsWith("auth1_")) {
    const session = await exchangeSessionToken(arg1, arg2);
    return session || arg1;
  }
  return arg1;
}
const api = {
  exchangeSessionToken: exchangeSessionToken,
  exchangeFullPostAuth: exchangeFullPostAuth,
  resolveToApiToken: resolveToApiToken,
  isDevinToken: isDevinToken,
  isSessionToken: isSessionToken,
  _buildPostAuthBody: buildPostAuthBody,
  _extractSessionToken: extractSessionToken,
  _decodePostAuthResponse: decodePostAuthResponse
};
if (typeof module !== "undefined" && module.exports) {
  module.exports = api;
}
if (typeof window !== "undefined") {
  window.WindsurfPostAuth = api;
}