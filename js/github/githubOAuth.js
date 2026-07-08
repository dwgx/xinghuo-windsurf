'use strict';

const crypto = require("crypto");
const {
  HttpClient
} = require("./httpClient");
const {
  findForm,
  parseForms,
  otpFieldName,
  htmlUnescape
} = require("./formParser");
const {
  codesForTime
} = require("./totp");
const DEFAULT_DEVIN_URL = "https://app.devin.ai";
const GITHUB_BASE = "https://github.com";
const FALLBACK_GITHUB_CLIENT_ID = "Iv1.fffb955bc006997f";
const GITHUB_CONNECTION_ID = "github-devin";
const OAUTH_SCOPE = "user:email";
const SLOW_CALLBACK_TIMEOUT_MS = 60000;
const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const BROWSER_HEADERS = {
  "user-agent": BROWSER_UA,
  accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "accept-language": "en-US,en;q=0.9"
};
class DevinGithubApiError extends Error {}
class DevinAccountNotFoundError extends DevinGithubApiError {}
function emptyResult() {
  return {
    success: false,
    token: "",
    userId: "",
    email: "",
    isNewUser: false,
    orgId: "",
    orgName: "",
    githubConnected: false,
    githubRepoCount: 0,
    githubConnectedName: "",
    ideAuthCode: "",
    githubCookies: {},
    stage: "",
    error: ""
  };
}
function cookieKey(arg1) {
  return arg1.trim().toLowerCase();
}
function stripTrailingSlash(arg1) {
  return arg1.replace(/\/+$/, "");
}
function isDevinCallback(arg1) {
  try {
    const url = new URL(arg1);
    return url.hostname.endsWith("devin.ai") && url.pathname.replace(/\/+$/, "") === "/auth/callback";
  } catch {
    return false;
  }
}
function extractCode(arg1) {
  const v2 = new URL(arg1).searchParams.get("code") || "";
  if (!v2) {
    throw new DevinGithubApiError("回调 URL 里没有 code：" + arg1);
  }
  return v2;
}
function isTwoFactor(arg1, arg2) {
  if (arg1.includes("two-factor")) {
    return true;
  }
  const findformResult = findForm(arg2, {
    actionContains: "two-factor"
  });
  return findformResult !== null && otpFieldName(findformResult.inputs) !== null;
}
function looksLikeDeviceVerification(arg1, arg2) {
  const tolowercaseResult = arg1.toLowerCase();
  return tolowercaseResult.includes("device verification") || tolowercaseResult.includes("verify your device") || arg2.includes("/sessions/verified-device") || tolowercaseResult.includes("verified-device");
}
function hasLoginForm(arg1) {
  return findForm(arg1, {
    hasField: "login"
  }) !== null || findForm(arg1, {
    actionContains: "/session"
  }) !== null;
}
function checkStop(arg1) {
  if (arg1) {
    arg1.checkStop();
  }
}
function httpDateTs(arg1) {
  if (!arg1 || Array.isArray(arg1)) {
    return null;
  }
  const parseResult = Date.parse(arg1);
  if (Number.isNaN(parseResult)) {
    return null;
  } else {
    return parseResult / 1000;
  }
}
function b64url(arg1) {
  return arg1.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function makePkce() {
  const b64urlResult = b64url(crypto.randomBytes(32));
  const b64urlResult2 = b64url(crypto.createHash("sha256").update(b64urlResult).digest());
  return {
    verifier: b64urlResult,
    challenge: b64urlResult2
  };
}
function apiBaseFor(arg1) {
  try {
    const hostname = new URL(arg1).hostname;
    if (hostname.endsWith(".devinenterprise.com")) {
      return "https://api.devinenterprise.com";
    }
  } catch {}
  return "https://api.devin.ai";
}
function safePath(arg1) {
  try {
    const url = new URL(arg1);
    return url.host + url.pathname;
  } catch {
    return "(无法解析的地址)";
  }
}
async function fetchGithubClientId(arg1, arg2, log) {
  const v3 = stripTrailingSlash(arg2) + "/api/auth1/connections";
  try {
    const postResult = await arg1.post(v3, {
      body: "",
      headers: {
        "content-type": "application/json"
      }
    });
    const parseResult = JSON.parse(postResult.text || "{}");
    for (const v1 of parseResult.connections || []) {
      if (v1.type === "github" && v1.client_id) {
        return String(v1.client_id);
      }
    }
  } catch (err) {
    log("   ⚠ 取 GitHub client_id 失败（" + String(err) + "），用内置默认值。");
  }
  return FALLBACK_GITHUB_CLIENT_ID;
}
async function navigateToTotpPage(arg1, arg2, log, arg3) {
  const findformResult = findForm(arg2.text, {
    actionContains: "two-factor"
  });
  if (findformResult && otpFieldName(findformResult.inputs)) {
    return arg2;
  }
  log("   · 2FA 默认方式非 TOTP（可能是 mobile push / passkey），切到 Authenticator app …");
  checkStop(arg3);
  const tostringResult = new URL("/sessions/two-factor", arg2.url).toString();
  const getResult = await arg1.get(tostringResult);
  checkStop(arg3);
  const findformResult2 = findForm(getResult.text, {
    actionContains: "two-factor"
  });
  if (findformResult2 && otpFieldName(findformResult2.inputs)) {
    return getResult;
  }
  log("   · /sessions/two-factor 仍无 TOTP 表单，尝试 /sessions/two-factor/app …");
  checkStop(arg3);
  const appUrl = new URL("/sessions/two-factor/app", arg2.url).toString();
  return await arg1.get(appUrl);
}
async function submitTwoFactor(arg1, arg2, arg3, log, arg4) {
  if (!arg2.totpSecret) {
    throw new DevinGithubApiError("GitHub 开了 2FA 但没给 TOTP 密钥");
  }
  let navigatetototppageResult = await navigateToTotpPage(arg1, arg3, log, arg4);
  const httpdatetsResult = httpDateTs(navigatetototppageResult.headers.date);
  const v5 = Date.now() / 1000;
  const v6 = httpdatetsResult ?? v5;
  if (httpdatetsResult !== null) {
    const v1 = v5 - httpdatetsResult;
    if (Math.abs(v1) >= 10) {
      log("   ⚠ 本机时钟与 GitHub 相差约 " + (v1 >= 0 ? "+" : "") + v1.toFixed(0) + "s，已改用 GitHub 服务器时间算 TOTP。");
    }
  }
  let v7;
  try {
    v7 = codesForTime(arg2.totpSecret, v6);
  } catch (err) {
    throw new DevinGithubApiError(String(err));
  }
  for (let num = 0; num < v7.length; num++) {
    checkStop(arg4);
    const findformResult = findForm(navigatetototppageResult.text, {
      actionContains: "two-factor"
    });
    if (!findformResult) {
      if (navigatetototppageResult.url.includes("two-factor")) {
        throw new DevinGithubApiError("2FA 页没解析出验证码表单（落在 " + navigatetototppageResult.url + "）");
      }
      return navigatetototppageResult;
    }
    const obj = {
      ...findformResult.inputs
    };
    const otpfieldnameResult = otpFieldName(obj);
    if (!otpfieldnameResult) {
      throw new DevinGithubApiError("2FA 表单里没找到验证码字段（" + Object.keys(obj).join(",") + "）");
    }
    obj[otpfieldnameResult] = v7[num];
    const tostringResult = new URL(findformResult.action || "/sessions/two-factor", navigatetototppageResult.url).toString();
    if (num > 0) {
      log("→ 2FA 验证码被拒，换相邻时间窗口重试 …");
    }
    navigatetototppageResult = await arg1.post(tostringResult, {
      form: obj
    });
    checkStop(arg4);
    const v1 = navigatetototppageResult.url.includes("two-factor") && findForm(navigatetototppageResult.text, {
      actionContains: "two-factor"
    }) !== null;
    if (!v1) {
      return navigatetototppageResult;
    }
  }
  throw new DevinGithubApiError("2FA 验证码被拒（密钥不对或时间漂移？）");
}
async function submitGithubCredentials(arg1, arg2, arg3, log, arg4) {
  const v5 = findForm(arg3.text, {
    hasField: "login"
  }) || findForm(arg3.text, {
    actionContains: "/session"
  });
  if (!v5) {
    throw new DevinGithubApiError("GitHub 登录页没解析出登录表单（落在 " + arg3.url + "）");
  }
  const obj = {
    ...v5.inputs
  };
  obj.login = arg2.username;
  obj.password = arg2.password;
  const tostringResult = new URL(v5.action || "/session", arg3.url).toString();
  let postResult = await arg1.post(tostringResult, {
    form: obj
  });
  checkStop(arg4);
  const text = postResult.text;
  if (text.toLowerCase().includes("incorrect username or password")) {
    throw new DevinGithubApiError("GitHub 账号或密码不对");
  }
  if (looksLikeDeviceVerification(text, postResult.url)) {
    throw new DevinGithubApiError("GitHub 要求设备验证（邮箱验证码），纯 API 过不去，需先用浏览器在本机验证一次该账号");
  }
  if (isTwoFactor(postResult.url, text) && arg2.totpSecret) {
    postResult = await submitTwoFactor(arg1, arg2, postResult, log, arg4);
  }
  return postResult;
}
async function githubLogin(arg1, arg2, arg3, log, arg4) {
  let getResult = await arg1.get(arg3);
  checkStop(arg4);
  if (isDevinCallback(getResult.url)) {
    return extractCode(getResult.url);
  }
  if (hasLoginForm(getResult.text)) {
    getResult = await submitGithubCredentials(arg1, arg2, getResult, log, arg4);
  }
  const text = getResult.text;
  if (isDevinCallback(getResult.url)) {
    return extractCode(getResult.url);
  }
  const findformResult = findForm(text, {
    actionContains: "/login/oauth/authorize"
  });
  if (findformResult) {
    const obj = {
      ...findformResult.inputs
    };
    if ("authorize" in obj) {
      obj.authorize = "1";
    }
    const tostringResult = new URL(findformResult.action, getResult.url).toString();
    getResult = await arg1.post(tostringResult, {
      form: obj
    });
    checkStop(arg4);
    if (isDevinCallback(getResult.url)) {
      return extractCode(getResult.url);
    }
  }
  getResult = await arg1.get(arg3);
  if (isDevinCallback(getResult.url)) {
    return extractCode(getResult.url);
  }
  throw new DevinGithubApiError("GitHub 授权完成但没拿到回调 code（停在 " + getResult.url + "）");
}
async function exchangeCode(arg1, arg2, arg3, arg4, arg5) {
  const v6 = stripTrailingSlash(arg2) + "/api/auth1/github/exchange";
  const obj = {
    code: arg3,
    code_verifier: arg4,
    connection_id: GITHUB_CONNECTION_ID,
    mode: arg5,
    redirect_uri: stripTrailingSlash(arg2) + "/auth/callback"
  };
  const postResult = await arg1.post(v6, {
    json: obj
  });
  if (postResult.status !== 200) {
    const sliceResult = postResult.text.slice(0, 200);
    if (postResult.status === 400 && sliceResult.toLowerCase().includes("no account found")) {
      throw new DevinAccountNotFoundError("exchange 接口返回 " + postResult.status + "：" + sliceResult);
    }
    throw new DevinGithubApiError("exchange 接口返回 " + postResult.status + "：" + sliceResult);
  }
  let v7;
  try {
    v7 = JSON.parse(postResult.text);
  } catch (err) {
    throw new DevinGithubApiError("exchange 返回不是 JSON：" + String(err));
  }
  if (!v7.token) {
    throw new DevinGithubApiError("exchange 没返回 token：" + JSON.stringify(v7));
  }
  return v7;
}
async function verifyToken(arg1, arg2, arg3, log) {
  const v4 = stripTrailingSlash(arg2) + "/api/users/post-auth";
  let v5;
  try {
    v5 = await arg1.post(v4, {
      headers: {
        authorization: "Bearer " + arg3,
        accept: "application/json",
        "content-type": "application/json"
      },
      body: "{}"
    });
  } catch (err) {
    log("   ⚠ 验证 token 时请求失败（" + String(err) + "），仅凭 exchange 结果判成功。");
    return {
      ok: true,
      orgId: "",
      orgName: ""
    };
  }
  if (v5.status === 200) {
    let obj = {};
    try {
      obj = JSON.parse(v5.text);
    } catch {
      obj = {};
    }
    return {
      ok: true,
      orgId: String(obj.org_id ?? ""),
      orgName: String(obj.org_name ?? "")
    };
  }
  log("   ⚠ /api/users/post-auth 返回 " + v5.status + "，token 可能无效。");
  return {
    ok: false,
    orgId: "",
    orgName: ""
  };
}
async function mintWindsurfAuthCode(arg1, arg2, arg3, arg4, log) {
  if (!arg3) {
    log("   ⚠ 缺 token，跳过 mint IDE 登录码。");
    return "";
  }
  const v5 = stripTrailingSlash(arg2) + "/api/auth/windsurf/continue";
  const obj = {
    authorization: "Bearer " + arg3,
    accept: "application/json",
    "content-type": "application/json"
  };
  if (arg4) {
    obj["x-cog-org-id"] = arg4;
  }
  let v6;
  try {
    v6 = await arg1.post(v5, {
      headers: obj,
      body: ""
    });
  } catch (err) {
    log("   ⚠ mint IDE 登录码请求失败（" + String(err) + "），跳过自动登录 IDE。");
    return "";
  }
  if (v6.status !== 200) {
    const sliceResult = v6.text.slice(0, 200);
    if (v6.status === 401 || v6.status === 403) {
      log("   ⚠ mint IDE 登录码被拒（" + v6.status + "）：该账号/组织可能没有 Windsurf/Devin 客户端席位。" + sliceResult);
    } else {
      log("   ⚠ /api/auth/windsurf/continue 返回 " + v6.status + "，拿不到 IDE 登录码。" + sliceResult);
    }
    return "";
  }
  let obj2 = {};
  try {
    obj2 = JSON.parse(v6.text);
  } catch {
    log("   ⚠ /api/auth/windsurf/continue 返回不是 JSON。");
    return "";
  }
  return String(obj2.code ?? "");
}
async function oauthAndExchange(arg1, arg2, arg3, arg4, arg5, arg6, log, arg7) {
  const {
    verifier: makepkceResult,
    challenge: makepkceResult2
  } = makePkce();
  const v8 = "auth1-" + crypto.randomUUID();
  const v9 = GITHUB_BASE + "/login/oauth/authorize?client_id=" + arg5 + ("&redirect_uri=" + arg4 + "/auth/callback&scope=" + OAUTH_SCOPE) + ("&state=" + v8 + "&code_challenge=" + makepkceResult2 + "&code_challenge_method=S256");
  const githubloginResult = await githubLogin(arg2, arg3, v9, log, arg7);
  return exchangeCode(arg1, arg4, githubloginResult, makepkceResult, arg6);
}
async function disconnectGithubFromOrg(arg1) {
  const log = arg1.log || (() => {});
  const striptrailingslashResult = stripTrailingSlash(arg1.devinUrl || DEFAULT_DEVIN_URL);
  const trimResult = (arg1.token || "").trim();
  const trimResult2 = (arg1.orgId || "").trim();
  const obj = {
    removed: 0,
    ok: true,
    error: ""
  };
  if (!trimResult || !trimResult2) {
    log("   · 没有上一个会话（token/org 为空），无需断连，跳过。");
    return obj;
  }
  const httpclient = new HttpClient({
    proxy: arg1.proxy,
    verify: arg1.verify,
    timeoutMs: arg1.timeoutMs,
    headers: {
      "user-agent": BROWSER_UA,
      origin: striptrailingslashResult
    }
  });
  const obj2 = {
    authorization: "Bearer " + trimResult,
    "x-cog-org-id": trimResult2,
    accept: "*/*"
  };
  let arr = [];
  try {
    const getResult = await httpclient.get(striptrailingslashResult + ("/api/" + trimResult2 + "/integrations/github"), {
      headers: obj2
    });
    if (getResult.status !== 200) {
      log("   ⚠ 读取旧组织的 GitHub 连接返回 " + getResult.status + "，跳过断连。");
      obj.ok = false;
      obj.error = "list " + getResult.status;
      httpclient.dispose();
      return obj;
    }
    const parseResult = JSON.parse(getResult.text);
    if (Array.isArray(parseResult)) {
      arr = parseResult;
    }
  } catch (err) {
    log("   ⚠ 读取旧组织的 GitHub 连接失败（" + String(err) + "），跳过断连。");
    obj.ok = false;
    obj.error = String(err);
    httpclient.dispose();
    return obj;
  }
  if (arr.length === 0) {
    log("   · 旧组织当前没有 GitHub 连接，无需断连。");
    httpclient.dispose();
    return obj;
  }
  const tolowercaseResult = (arg1.onlyName || "").trim().toLowerCase();
  if (tolowercaseResult) {
    arr = arr.filter(arg12 => String(arg12.account_name ?? "").trim().toLowerCase() === tolowercaseResult);
    if (arr.length === 0) {
      log("   · 没找到上一次工作区账号「" + arg1.onlyName + "」的连接，无需断连。");
      httpclient.dispose();
      return obj;
    }
  }
  for (const v1 of arr) {
    const stringResult = String(v1.account_name ?? "");
    const host = String(v1.host ?? "github.com") || "github.com";
    if (!stringResult) {
      continue;
    }
    const v12 = striptrailingslashResult + ("/api/" + trimResult2 + "/integrations/github?name=" + encodeURIComponent(stringResult) + "&host=" + encodeURIComponent(host));
    try {
      const requestResult = await httpclient.request("DELETE", v12, {
        headers: obj2
      });
      if (requestResult.status >= 200 && requestResult.status < 300) {
        obj.removed += 1;
        log("   ✔ 已卸掉旧组织的 Devin GitHub App：" + stringResult + "@" + host);
      } else {
        log("   ⚠ 卸载 " + stringResult + "@" + host + " 返回 " + requestResult.status + "：" + requestResult.text.slice(0, 160));
        obj.ok = false;
        obj.error = "delete " + requestResult.status;
      }
    } catch (err) {
      log("   ⚠ 卸载 " + stringResult + "@" + host + " 失败：" + String(err));
      obj.ok = false;
      obj.error = String(err);
    }
  }
  httpclient.dispose();
  return obj;
}
async function loginDevinWithGithubApi(arg1, arg2 = {}) {
  const log = arg2.log || (() => {});
  const striptrailingslashResult = stripTrailingSlash(arg2.devinUrl || DEFAULT_DEVIN_URL);
  const v3 = arg2.allowSignup !== false;
  const v4 = arg2.connectGithub !== false;
  const gate = arg2.gate;
  const emptyresultResult = emptyResult();
  const nowResult = Date.now();
  let v5 = nowResult;
  const v6 = arg12 => {
    const nowResult2 = Date.now();
    log("   ⏱ " + arg12 + "：" + (nowResult2 - v5) + "ms（累计 " + (nowResult2 - nowResult) + "ms）");
    v5 = nowResult2;
  };
  if (!arg1.username || !arg1.password) {
    emptyresultResult.stage = "校验";
    emptyresultResult.error = "GitHub 用户名或密码为空";
    return emptyresultResult;
  }
  const obj = {
    proxy: arg2.proxy,
    verify: arg2.verify,
    timeoutMs: arg2.timeoutMs
  };
  const httpclient = new HttpClient({
    ...obj,
    headers: {
      "user-agent": BROWSER_UA,
      origin: striptrailingslashResult,
      referer: striptrailingslashResult + "/auth/login"
    }
  });
  const httpclient2 = new HttpClient({
    ...obj,
    headers: BROWSER_HEADERS
  });
  const v7 = arg2.seedGithubCookies || {};
  const loginSeed = v7[cookieKey(arg1.username)];
  if (loginSeed && loginSeed.length > 0) {
    httpclient2.jar.setCookies(GITHUB_BASE + "/", loginSeed);
  }
  try {
    checkStop(gate);
    emptyresultResult.stage = "connections";
    const fetchgithubclientidResult = await fetchGithubClientId(httpclient, striptrailingslashResult, log);
    v6("取 client_id");
    emptyresultResult.stage = "github-oauth";
    let v1;
    try {
      v1 = await oauthAndExchange(httpclient, httpclient2, arg1, striptrailingslashResult, fetchgithubclientidResult, "login", log, gate);
    } catch (err) {
      if (!(err instanceof DevinAccountNotFoundError) || !v3) {
        throw err;
      }
      log("→ 该 GitHub 号在 Devin 还没账号，自动改用注册(signup)流程重试 …");
      emptyresultResult.stage = "signup";
      v1 = await oauthAndExchange(httpclient, httpclient2, arg1, striptrailingslashResult, fetchgithubclientidResult, "signup", log, gate);
      emptyresultResult.isNewUser = true;
    }
    v6("GitHub OAuth + 换 token");
    emptyresultResult.stage = "exchange";
    emptyresultResult.token = String(v1.token ?? "");
    emptyresultResult.userId = String(v1.user_id ?? "");
    emptyresultResult.email = String(v1.email ?? "");
    emptyresultResult.isNewUser = emptyresultResult.isNewUser || Boolean(v1.is_new_user);
    emptyresultResult.stage = "verify";
    const verifytokenResult = await verifyToken(httpclient, striptrailingslashResult, emptyresultResult.token, log);
    emptyresultResult.orgId = verifytokenResult.orgId;
    emptyresultResult.orgName = verifytokenResult.orgName;
    if (!verifytokenResult.ok) {
      emptyresultResult.error = "拿到了 token 但验证登录态失败";
      return emptyresultResult;
    }
    v6("验证 token");
    if (v4) {
      emptyresultResult.stage = "connect-github";
      if (arg2.skipIfConnected) {
        try {
          const obj2 = {
            authorization: "Bearer " + emptyresultResult.token,
            "x-cog-org-id": emptyresultResult.orgId,
            accept: "*/*"
          };
          const getResult = await httpclient.get(striptrailingslashResult + ("/api/" + emptyresultResult.orgId + "/integrations/github"), {
            headers: obj2
          });
          if (getResult.status === 200) {
            const parseResult = JSON.parse(getResult.text);
            const v12 = Array.isArray(parseResult) ? parseResult : [];
            if (v12.length > 0) {
              const stringResult = String(v12[0].account_name ?? "");
              log("   · 该账号的 org 已绑定 GitHub（" + (stringResult || "?") + "），直接登录，跳过装 App。");
              emptyresultResult.githubConnected = true;
              emptyresultResult.githubConnectedName = stringResult;
              emptyresultResult.githubRepoCount = v12.reduce((arg12, arg22) => arg12 + Number(arg22.num_repos ?? arg22.repo_count ?? 0), 0);
              v6("检查已有 GitHub 连接（已绑定，跳过装 App）");
            }
          }
        } catch (err) {
          log("   ⚠ 查询已有 GitHub 连接失败（" + String(err) + "），继续。");
        }
      }
    }
    emptyresultResult.githubCookies[cookieKey(arg1.username)] = httpclient2.jar.list(GITHUB_BASE + "/");
    emptyresultResult.stage = "ide-code";
    emptyresultResult.ideAuthCode = await mintWindsurfAuthCode(httpclient, striptrailingslashResult, emptyresultResult.token, emptyresultResult.orgId, log);
    v6("mint IDE 登录码");
    emptyresultResult.stage = "done";
    emptyresultResult.success = true;
    log("✔ GitHub=" + arg1.username + " 登录 Devin 成功（user_id=" + emptyresultResult.userId + "）；登录耗时 " + (Date.now() - nowResult) + "ms");
    return emptyresultResult;
  } catch (err) {
    if (err instanceof DevinGithubApiError) {
      emptyresultResult.error = err.message;
      log("✘ GitHub=" + arg1.username + " 登录失败（" + emptyresultResult.stage + "）：" + err.message);
      return emptyresultResult;
    }
    emptyresultResult.error = (err && err.name || "Error") + ": " + String(err);
    log("✘ GitHub=" + arg1.username + " 崩了（" + emptyresultResult.stage + "）：" + String(err));
    return emptyresultResult;
  } finally {
    httpclient.dispose();
    httpclient2.dispose();
  }
}
async function mintIdeAuthCode(arg1) {
  const log = arg1.log || (() => {});
  const striptrailingslashResult = stripTrailingSlash(arg1.devinUrl || DEFAULT_DEVIN_URL);
  const httpclient = new HttpClient({
    proxy: arg1.proxy,
    verify: arg1.verify,
    timeoutMs: arg1.timeoutMs,
    headers: {
      "user-agent": BROWSER_UA,
      origin: striptrailingslashResult,
      referer: striptrailingslashResult + "/auth/windsurf/success"
    }
  });
  try {
    return await mintWindsurfAuthCode(httpclient, striptrailingslashResult, arg1.token, arg1.orgId || "", log);
  } finally {
    httpclient.dispose();
  }
}
module.exports = {
  loginDevinWithGithubApi: loginDevinWithGithubApi,
  disconnectGithubFromOrg: disconnectGithubFromOrg,
  mintIdeAuthCode: mintIdeAuthCode,
  DevinGithubApiError: DevinGithubApiError,
  DevinAccountNotFoundError: DevinAccountNotFoundError,
  DEFAULT_DEVIN_URL: DEFAULT_DEVIN_URL
};