const axios = require("axios");
const WindsurfPostAuth = require("./windsurfPostAuth");
const protobufHelper = require("./protobufHelper");
const WINDSURF_BASE_URL = "https://web-backend.windsurf.com";
const DEFAULT_TIMEOUT = 30000;
function encodeStringFieldOne(arg1) {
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
function buildGetCurrentUserBody(arg1) {
  return Buffer.concat([encodeStringFieldOne(arg1), Buffer.from([16, 1, 24, 1, 32, 1])]);
}
function stripConnectEnvelope(arg1) {
  if (arg1.length >= 5 && arg1[0] === 0) {
    return arg1.slice(5);
  }
  return arg1;
}
function parseDevinJwtPayload(arg1) {
  const obj = {
    email: null,
    sub: null,
    exp: null
  };
  if (!arg1 || typeof arg1 !== "string") {
    return obj;
  }
  let v2 = arg1;
  if (arg1.startsWith("devin-session-token$")) {
    v2 = arg1.substring("devin-session-token$".length);
  } else if (arg1.startsWith("auth1_")) {
    return obj;
  }
  const splitResult = v2.split(".");
  if (splitResult.length < 2) {
    return obj;
  }
  try {
    let replaceResult = splitResult[1].replace(/-/g, "+").replace(/_/g, "/");
    while (replaceResult.length % 4 !== 0) {
      replaceResult += "=";
    }
    const tostringResult = Buffer.from(replaceResult, "base64").toString("utf8");
    const parseResult = JSON.parse(tostringResult);
    return {
      email: typeof parseResult.email === "string" ? parseResult.email : null,
      sub: typeof parseResult.sub === "string" ? parseResult.sub : null,
      exp: typeof parseResult.exp === "number" ? parseResult.exp : null
    };
  } catch (err) {
    return obj;
  }
}
async function getCurrentUserBySessionToken(sessionToken, arg1 = {}) {
  const v2 = arg1.timeout || DEFAULT_TIMEOUT;
  const v3 = WINDSURF_BASE_URL + "/exa.seat_management_pb.SeatManagementService/GetCurrentUser";
  try {
    const postResult = await axios.post(v3, {
      auth_token: sessionToken
    }, {
      headers: {
        "Content-Type": "application/json",
        Accept: "*/*",
        "Accept-Language": "zh-CN,zh;q=0.9",
        "connect-protocol-version": "1",
        "X-Auth-Token": sessionToken,
        "x-devin-session-token": sessionToken,
        Origin: "https://windsurf.com",
        Referer: "https://windsurf.com/",
        "Sec-Fetch-Dest": "empty",
        "Sec-Fetch-Mode": "cors",
        "Sec-Fetch-Site": "same-site",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36"
      },
      timeout: v2,
      validateStatus: () => true
    });
    if (postResult.status !== 200) {
      const v12 = typeof postResult.data === "string" ? postResult.data : JSON.stringify(postResult.data);
      return {
        success: false,
        email: null,
        apiKey: null,
        name: null,
        userId: null,
        teamId: null,
        raw: null,
        error: "GetCurrentUser HTTP " + postResult.status + ": " + (v12 || "").substring(0, 200)
      };
    }
    const data = postResult.data;
    const v1 = data.user || {};
    return {
      success: !!v1.email,
      email: v1.email || null,
      apiKey: v1.apiKey || null,
      name: v1.name || null,
      userId: v1.id || null,
      teamId: v1.teamId || null,
      raw: data,
      error: v1.email ? undefined : "GetCurrentUser 响应未包含 email 字段"
    };
  } catch (err) {
    return {
      success: false,
      email: null,
      apiKey: null,
      name: null,
      userId: null,
      teamId: null,
      raw: null,
      error: "GetCurrentUser 网络异常: " + err.message
    };
  }
}
async function getPlanStatusBySessionToken(sessionToken, arg1 = {}) {
  const v2 = arg1.timeout || DEFAULT_TIMEOUT;
  const v3 = WINDSURF_BASE_URL + "/exa.seat_management_pb.SeatManagementService/GetPlanStatus";
  try {
    const postResult = await axios.post(v3, {
      auth_token: sessionToken
    }, {
      headers: {
        "Content-Type": "application/json",
        Accept: "*/*",
        "connect-protocol-version": "1",
        Authorization: "Bearer " + sessionToken,
        "X-Auth-Token": sessionToken,
        "x-devin-session-token": sessionToken,
        Origin: "https://windsurf.com",
        Referer: "https://windsurf.com/",
        "User-Agent": "Windsurf/1.4.2"
      },
      timeout: v2,
      validateStatus: () => true
    });
    if (postResult.status !== 200) {
      return {
        success: false,
        planStatus: {},
        error: "GetPlanStatus HTTP " + postResult.status + ": " + JSON.stringify(postResult.data).substring(0, 200)
      };
    }
    const v1 = postResult.data?.planStatus || postResult.data || {};
    return {
      success: true,
      planStatus: v1
    };
  } catch (err) {
    return {
      success: false,
      planStatus: {},
      error: "GetPlanStatus 网络异常: " + err.message
    };
  }
}
async function importDevinAccount(arg1, arg2 = {}) {
  const log = typeof arg2.logger === "function" ? arg2.logger : () => {};
  const v3 = arg2.timeout || DEFAULT_TIMEOUT;
  const trimResult = (arg2.fallbackEmail || "").trim();
  if (!arg1 || typeof arg1 !== "string") {
    return {
      success: false,
      error: "token 为空"
    };
  }
  const trimResult2 = arg1.trim();
  let sessionToken;
  let v4;
  if (trimResult2.startsWith("devin-session-token$")) {
    sessionToken = trimResult2;
    v4 = "devin-session-token$";
    log("[Token导入] 识别到 devin-session-token$ 前缀，跳过交换");
  } else if (trimResult2.startsWith("auth1_")) {
    v4 = "auth1_";
    log("[Token导入] 识别到 auth1_ 前缀，调用 WindsurfPostAuth 交换 session_token...");
    try {
      const exchangesessiontokenResult = await WindsurfPostAuth.exchangeSessionToken(trimResult2, {
        timeout: v3
      });
      if (!exchangesessiontokenResult || !exchangesessiontokenResult.startsWith("devin-session-token$")) {
        return {
          success: false,
          error: "WindsurfPostAuth 交换失败，未获得 devin-session-token$ 形式的 session_token"
        };
      }
      sessionToken = exchangesessiontokenResult;
      log("[Token导入] ✅ 已换取 session_token (" + sessionToken.length + " chars)");
    } catch (err) {
      return {
        success: false,
        error: "WindsurfPostAuth 交换异常: " + err.message
      };
    }
  } else {
    return {
      success: false,
      error: "Token 必须以 devin-session-token$ 或 auth1_ 开头"
    };
  }
  let getcurrentuserbysessiontokenResult = await getCurrentUserBySessionToken(sessionToken, {
    timeout: v3
  });
  let str = "GetCurrentUser";
  if (!getcurrentuserbysessiontokenResult.success || !getcurrentuserbysessiontokenResult.email) {
    log("[Token导入] GetCurrentUser 未取到 email (" + (getcurrentuserbysessiontokenResult.error || "unknown") + ")，尝试从 JWT 兜底...");
    const parsedevinjwtpayloadResult = parseDevinJwtPayload(sessionToken);
    if (parsedevinjwtpayloadResult.email) {
      getcurrentuserbysessiontokenResult = {
        ...getcurrentuserbysessiontokenResult,
        success: true,
        email: parsedevinjwtpayloadResult.email,
        userId: getcurrentuserbysessiontokenResult.userId || parsedevinjwtpayloadResult.sub
      };
      str = "JWT";
      log("[Token导入] ✅ JWT 兜底取到 email: " + parsedevinjwtpayloadResult.email);
    } else if (trimResult) {
      getcurrentuserbysessiontokenResult = {
        ...getcurrentuserbysessiontokenResult,
        success: true,
        email: trimResult
      };
      str = "fallback";
      log("[Token导入] ✅ 用表单备注邮箱兜底: " + trimResult);
    } else {
      const v1 = "devin_" + Date.now() + "@session.local";
      getcurrentuserbysessiontokenResult = {
        ...getcurrentuserbysessiontokenResult,
        success: true,
        email: v1
      };
      str = "placeholder";
      log("[Token导入] ⚠️ 所有兜底失败，使用占位邮箱: " + v1);
    }
  }
  const getplanstatusbysessiontokenResult = await getPlanStatusBySessionToken(sessionToken, {
    timeout: v3
  });
  if (!getplanstatusbysessiontokenResult.success) {
    log("[Token导入] GetPlanStatus 失败: " + getplanstatusbysessiontokenResult.error);
  }
  return {
    success: true,
    sessionToken: sessionToken,
    email: getcurrentuserbysessiontokenResult.email,
    apiKey: getcurrentuserbysessiontokenResult.apiKey || "",
    name: getcurrentuserbysessiontokenResult.name || "",
    userId: getcurrentuserbysessiontokenResult.userId || "",
    teamId: getcurrentuserbysessiontokenResult.teamId || "",
    planStatus: getplanstatusbysessiontokenResult.planStatus || {},
    sourcePrefix: v4,
    emailSource: str
  };
}
async function emailStart(arg1, arg2 = "login", arg3 = "Windsurf") {
  try {
    const postResult = await axios.post("https://windsurf.com/_devin-auth/email/start", {
      email: arg1.trim(),
      mode: arg2,
      product: arg3
    }, {
      headers: {
        "Content-Type": "application/json",
        Accept: "*/*",
        "Accept-Language": "zh-CN,zh;q=0.9",
        Origin: "https://windsurf.com",
        Referer: "https://windsurf.com/account/login",
        "Sec-Fetch-Dest": "empty",
        "Sec-Fetch-Mode": "cors",
        "Sec-Fetch-Site": "same-origin",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36"
      },
      timeout: DEFAULT_TIMEOUT,
      validateStatus: () => true
    });
    if (postResult.status !== 200) {
      const v12 = typeof postResult.data === "string" ? postResult.data : JSON.stringify(postResult.data);
      return {
        success: false,
        error: "emailStart HTTP " + postResult.status + ": " + (v12 || "").substring(0, 300)
      };
    }
    const v1 = postResult.data?.email_verification_token;
    if (!v1) {
      return {
        success: false,
        error: "服务端未返回 email_verification_token"
      };
    }
    return {
      success: true,
      email_verification_token: v1
    };
  } catch (err) {
    return {
      success: false,
      error: "emailStart 网络异常: " + err.message
    };
  }
}
async function nativeEmailStart(arg1, arg2 = "signup") {
  try {
    const postResult = await axios.post("https://app.devin.ai/api/auth1/email/start", {
      email: arg1.trim(),
      mode: arg2
    }, {
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "Accept-Language": "zh-CN,zh;q=0.9",
        Origin: "https://app.devin.ai",
        Referer: "https://app.devin.ai/auth/signup",
        "Sec-Fetch-Dest": "empty",
        "Sec-Fetch-Mode": "cors",
        "Sec-Fetch-Site": "same-origin",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36"
      },
      timeout: DEFAULT_TIMEOUT,
      validateStatus: () => true
    });
    if (postResult.status !== 200) {
      const v12 = typeof postResult.data === "string" ? postResult.data : JSON.stringify(postResult.data);
      return {
        success: false,
        error: "nativeEmailStart HTTP " + postResult.status + ": " + (v12 || "").substring(0, 300)
      };
    }
    const v1 = postResult.data?.email_verification_token;
    if (!v1) {
      return {
        success: false,
        error: "服务端未返回 email_verification_token"
      };
    }
    return {
      success: true,
      email_verification_token: v1
    };
  } catch (err) {
    return {
      success: false,
      error: "nativeEmailStart 网络异常: " + err.message
    };
  }
}
async function emailComplete(arg1) {
  const obj = {
    email_verification_token: arg1.emailVerificationToken,
    code: arg1.code,
    mode: arg1.mode || "login",
    product: arg1.product || "Windsurf"
  };
  if (arg1.mode === "signup") {
    if (arg1.password) {
      obj.password = arg1.password;
    }
    if (arg1.name) {
      obj.name = arg1.name;
    }
  }
  try {
    const postResult = await axios.post("https://windsurf.com/_devin-auth/email/complete", obj, {
      headers: {
        "Content-Type": "application/json",
        Accept: "*/*",
        "Accept-Language": "zh-CN,zh;q=0.9",
        Origin: "https://windsurf.com",
        Referer: "https://windsurf.com/account/login",
        "Sec-Fetch-Dest": "empty",
        "Sec-Fetch-Mode": "cors",
        "Sec-Fetch-Site": "same-origin",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36"
      },
      timeout: DEFAULT_TIMEOUT,
      validateStatus: () => true
    });
    if (postResult.status !== 200) {
      const v12 = typeof postResult.data === "string" ? postResult.data : JSON.stringify(postResult.data);
      return {
        success: false,
        error: "emailComplete HTTP " + postResult.status + ": " + (v12 || "").substring(0, 300)
      };
    }
    const v1 = postResult.data?.token || postResult.data?.auth1_token;
    if (!v1) {
      return {
        success: false,
        error: "服务端未返回 auth1_token"
      };
    }
    return {
      success: true,
      auth1_token: v1,
      user_id: postResult.data?.user_id || postResult.data?.account_id || null,
      email: postResult.data?.email || null
    };
  } catch (err) {
    return {
      success: false,
      error: "emailComplete 网络异常: " + err.message
    };
  }
}
async function nativeEmailComplete(arg1) {
  const obj = {
    email_verification_token: arg1.emailVerificationToken,
    code: arg1.code,
    mode: arg1.mode || "signup"
  };
  try {
    const postResult = await axios.post("https://app.devin.ai/api/auth1/email/complete", obj, {
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "Accept-Language": "zh-CN,zh;q=0.9",
        Origin: "https://app.devin.ai",
        Referer: "https://app.devin.ai/auth/signup",
        "Sec-Fetch-Dest": "empty",
        "Sec-Fetch-Mode": "cors",
        "Sec-Fetch-Site": "same-origin",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36"
      },
      timeout: DEFAULT_TIMEOUT,
      validateStatus: () => true
    });
    if (postResult.status !== 200) {
      const v12 = typeof postResult.data === "string" ? postResult.data : JSON.stringify(postResult.data);
      return {
        success: false,
        error: "nativeEmailComplete HTTP " + postResult.status + ": " + (v12 || "").substring(0, 300)
      };
    }
    const v1 = postResult.data?.token || postResult.data?.auth1_token;
    if (!v1) {
      return {
        success: false,
        error: "服务端未返回 auth1_token"
      };
    }
    return {
      success: true,
      auth1_token: v1,
      user_id: postResult.data?.user_id || postResult.data?.account_id || null,
      email: postResult.data?.email || null
    };
  } catch (err) {
    return {
      success: false,
      error: "nativeEmailComplete 网络异常: " + err.message
    };
  }
}
async function repairPlaceholderEmails(arg1, arg2 = {}) {
  const log = typeof arg2.logger === "function" ? arg2.logger : () => {};
  const v3 = arg2.timeout || DEFAULT_TIMEOUT;
  const arr = [];
  for (const v1 of arg1) {
    if (!v1.email) {
      continue;
    }
    if (!/@imported/i.test(v1.email) && !/@session\.local/i.test(v1.email)) {
      continue;
    }
    const email = v1.email;
    const v12 = v1.devinAuth1Token || "";
    let sessionToken = (v1.idToken || "").trim();
    if ((!sessionToken || !sessionToken.startsWith("devin-session-token$")) && v12 && v12.startsWith("auth1_")) {
      log("[修复] " + email + ": session token 不可用，尝试用 auth1 交换...");
      try {
        sessionToken = await WindsurfPostAuth.exchangeSessionToken(v12, {
          timeout: v3
        });
        log("[修复] " + email + ": auth1 交换成功");
        v1.idToken = sessionToken;
      } catch (err) {
        log("[修复] " + email + ": auth1 交换失败: " + err.message + "，跳过");
        continue;
      }
    }
    if (!sessionToken || !sessionToken.startsWith("devin-session-token$")) {
      log("[修复] " + email + ": 无可用 session token，跳过");
      continue;
    }
    const getcurrentuserbysessiontokenResult = await getCurrentUserBySessionToken(sessionToken, {
      timeout: v3
    });
    if (getcurrentuserbysessiontokenResult.success && getcurrentuserbysessiontokenResult.email) {
      v1.email = getcurrentuserbysessiontokenResult.email;
      if (getcurrentuserbysessiontokenResult.apiKey && (!v1.apiKey || v1.apiKey.startsWith("devin-session-token$"))) {
        v1.apiKey = getcurrentuserbysessiontokenResult.apiKey;
      }
      if (getcurrentuserbysessiontokenResult.name) {
        v1.name = getcurrentuserbysessiontokenResult.name;
      }
      v1.updatedAt = new Date().toISOString();
      arr.push({
        oldEmail: email,
        newEmail: getcurrentuserbysessiontokenResult.email
      });
      log("[修复] ✅ " + email + " → " + getcurrentuserbysessiontokenResult.email);
    } else {
      const parsedevinjwtpayloadResult = parseDevinJwtPayload(sessionToken);
      if (parsedevinjwtpayloadResult.email) {
        v1.email = parsedevinjwtpayloadResult.email;
        v1.updatedAt = new Date().toISOString();
        arr.push({
          oldEmail: email,
          newEmail: parsedevinjwtpayloadResult.email
        });
        log("[修复] ✅ " + email + " → " + parsedevinjwtpayloadResult.email + "（JWT 兜底）");
      } else {
        log("[修复] ❌ " + email + ": GetCurrentUser 失败: " + (getcurrentuserbysessiontokenResult.error || "unknown"));
      }
    }
  }
  return {
    repairedCount: arr.length,
    details: arr
  };
}
module.exports = {
  importDevinAccount: importDevinAccount,
  getCurrentUserBySessionToken: getCurrentUserBySessionToken,
  getPlanStatusBySessionToken: getPlanStatusBySessionToken,
  parseDevinJwtPayload: parseDevinJwtPayload,
  repairPlaceholderEmails: repairPlaceholderEmails,
  emailStart: emailStart,
  nativeEmailStart: nativeEmailStart,
  emailComplete: emailComplete,
  nativeEmailComplete: nativeEmailComplete,
  _buildGetCurrentUserBody: buildGetCurrentUserBody,
  _stripConnectEnvelope: stripConnectEnvelope
};