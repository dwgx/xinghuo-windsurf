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
  return require("./constants");
}
function getPostAuth() {
  if (typeof window !== "undefined" && window.WindsurfPostAuth) {
    return window.WindsurfPostAuth;
  }
  return require("./windsurfPostAuth");
}
function getApiHelper() {
  if (typeof window !== "undefined" && window.ApiHelper) {
    return window.ApiHelper;
  }
  return require("./apiHelper");
}
function getAccountLogin() {
  if (typeof window !== "undefined" && window.AccountLogin) {
    return window.AccountLogin;
  }
  return require("./accountLogin");
}
const DEFAULT_API_SERVER_URL = "https://server.self-serve.windsurf.com";
const REQUEST_TIMEOUT = 30000;
function isAuth1(arg1) {
  return !!arg1 && typeof arg1 === "string" && arg1.startsWith("auth1_");
}
function isSessionJwt(arg1) {
  return !!arg1 && typeof arg1 === "string" && arg1.startsWith("devin-session-token$");
}
function isDevinLike(arg1) {
  return isAuth1(arg1) || isSessionJwt(arg1);
}
async function _pathFirebase(arg1, arg2, arg3 = null) {
  const axios = getAxios();
  const CONSTANTS = getConstants();
  const getapihelperResult = getApiHelper();
  let v4 = null;
  let v5 = null;
  let num = 3600;
  if (arg3 && !isDevinLike(arg3)) {
    v4 = arg3;
  } else {
    if (!arg2) {
      throw new Error("Firebase 路径需要密码");
    }
    const AccountLogin = getAccountLogin();
    const accountlogin = new AccountLogin();
    const loginwithemailpasswordResult = await accountlogin.loginWithEmailPassword(arg1, arg2);
    const v1 = loginwithemailpasswordResult && loginwithemailpasswordResult.idToken;
    if (!v1) {
      throw new Error("Firebase 登录未返回 idToken");
    }
    if (isDevinLike(v1)) {
      throw new Error("Firebase 登录返回的是 Devin Token（" + v1.slice(0, 12) + "...），此账号不在 Firebase 体系");
    }
    v4 = v1;
    v5 = loginwithemailpasswordResult.refreshToken;
    num = parseInt(loginwithemailpasswordResult.expiresIn || 3600, 10);
  }
  const registeruserResult = await getapihelperResult.registerUser(v4);
  const v6 = registeruserResult && registeruserResult.data;
  if (!v6 || !v6.api_key) {
    throw new Error("RegisterUser 未返回 api_key");
  }
  return {
    apiKey: v6.api_key,
    name: v6.name || arg1.split("@")[0],
    apiServerUrl: v6.api_server_url || DEFAULT_API_SERVER_URL,
    idToken: v4,
    refreshToken: v5,
    expiresIn: num,
    authMethod: "firebase"
  };
}
async function _pathDevin(arg1, arg2, arg3 = null) {
  const axios = getAxios();
  const CONSTANTS = getConstants();
  const PostAuth = getPostAuth();
  const getapihelperResult = getApiHelper();
  let v4 = null;
  let sessionJwt = null;
  if (isAuth1(arg3)) {
    v4 = arg3;
  } else if (isSessionJwt(arg3)) {
    sessionJwt = arg3;
  }
  if (!v4 && !sessionJwt) {
    if (!arg2) {
      throw new Error("Devin 路径需要密码");
    }
    const AccountLogin = getAccountLogin();
    const accountlogin = new AccountLogin();
    const loginwithemailpasswordResult = await accountlogin.loginWithEmailPassword(arg1, arg2);
    const v1 = loginwithemailpasswordResult && loginwithemailpasswordResult.idToken;
    if (!v1) {
      throw new Error("Devin 登录未返回 idToken");
    }
    if (!isDevinLike(v1)) {
      throw new Error("Devin 登录返回的是 Firebase Token（" + v1.slice(0, 12) + "...），此账号不在 Devin 体系");
    }
    if (isSessionJwt(v1)) {
      sessionJwt = v1;
    } else {
      v4 = v1;
    }
  }
  if (!sessionJwt) {
    sessionJwt = await PostAuth.exchangeSessionToken(v4, {
      timeout: REQUEST_TIMEOUT
    });
    if (!sessionJwt && arg2) {
      console.log("[apiKeyFiller] PostAuth 失败，auth1_token 可能已过期，重新登录获取新 token...");
      const AccountLogin = getAccountLogin();
      const accountlogin = new AccountLogin();
      const loginwithemailpasswordResult = await accountlogin.loginWithEmailPassword(arg1, arg2);
      const v1 = loginwithemailpasswordResult && loginwithemailpasswordResult.idToken;
      if (v1 && isAuth1(v1) && v1 !== v4) {
        v4 = v1;
        sessionJwt = await PostAuth.exchangeSessionToken(v4, {
          timeout: REQUEST_TIMEOUT
        });
      } else if (v1 && isSessionJwt(v1)) {
        sessionJwt = v1;
      }
    }
    if (!sessionJwt) {
      throw new Error("WindsurfPostAuth 未返回 session token（auth1_token 可能已过期）");
    }
  }
  let str = "";
  let str2 = "";
  let str3 = "";
  try {
    const registeruserResult = await getapihelperResult.registerUser(sessionJwt);
    const v1 = registeruserResult && registeruserResult.data;
    if (v1 && v1.api_key) {
      str = v1.api_key;
      str2 = v1.name || "";
      str3 = v1.api_server_url || "";
    }
  } catch (err) {}
  if (!str) {
    str = sessionJwt;
    str3 = str3 || DEFAULT_API_SERVER_URL;
  }
  if (!str2) {
    str2 = arg1.split("@")[0];
  }
  return {
    apiKey: str,
    name: str2,
    apiServerUrl: str3,
    idToken: v4 || sessionJwt,
    refreshToken: v4 || sessionJwt,
    expiresIn: 86400,
    authMethod: "devin-auth"
  };
}
function _decideOrder(arg1, arg2) {
  const v3 = arg1 && arg1.authMethod;
  const v4 = arg2 && arg2.idToken || arg1 && arg1.idToken || "";
  if (v3 === "devin-auth" || isDevinLike(v4)) {
    return ["devin", "firebase"];
  }
  if (v3 === "firebase") {
    return ["firebase", "devin"];
  }
  return ["firebase", "devin"];
}
async function fillApiKey(arg1, arg2 = null) {
  if (!arg1 || !arg1.email) {
    return {
      success: false,
      reason: "缺少 email",
      errors: []
    };
  }
  const decideorderResult = _decideOrder(arg1, arg2);
  const errors = [];
  for (const v1 of decideorderResult) {
    try {
      let v12;
      if (v1 === "firebase") {
        const v13 = arg2 && arg2.idToken && !isDevinLike(arg2.idToken) ? arg2.idToken : null;
        v12 = await _pathFirebase(arg1.email, arg1.password, v13);
      } else {
        const v13 = arg2 && arg2.idToken && isDevinLike(arg2.idToken) ? arg2.idToken : isDevinLike(arg1.idToken) ? arg1.idToken : null;
        v12 = await _pathDevin(arg1.email, arg1.password, v13);
      }
      return {
        success: true,
        pathUsed: v1,
        apiKey: v12.apiKey,
        name: v12.name,
        apiServerUrl: v12.apiServerUrl,
        idToken: v12.idToken,
        refreshToken: v12.refreshToken,
        idTokenExpiresAt: Date.now() + (v12.expiresIn || 3600) * 1000,
        authMethod: v12.authMethod,
        errors: errors
      };
    } catch (err) {
      errors.push({
        path: v1,
        status: err && err.response && err.response.status,
        message: err && err.message || String(err)
      });
    }
  }
  return {
    success: false,
    reason: "两路均失败",
    errors: errors
  };
}
const api = {
  fillApiKey: fillApiKey,
  isAuth1: isAuth1,
  isSessionJwt: isSessionJwt,
  isDevinLike: isDevinLike,
  _pathFirebase: _pathFirebase,
  _pathDevin: _pathDevin
};
if (typeof module !== "undefined" && module.exports) {
  module.exports = api;
}
if (typeof window !== "undefined") {
  window.ApiKeyFiller = api;
}