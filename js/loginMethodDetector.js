const axios = require("axios");
const {
  encodeProtobufString,
  decodeCheckUserLoginMethod
} = require("./protobufHelper");
async function sniffLoginMethod(arg1) {
  console.log("[登录探测] 开始探测 " + arg1 + " 的登录方式...");
  const [allsettledResult, allsettledResult2, allsettledResult3] = await Promise.allSettled([checkUserLoginMethod(arg1), checkDevinConnections(arg1), checkDevinNativeConnections(arg1)]);
  let v2;
  if (allsettledResult.status === "fulfilled") {
    v2 = allsettledResult.value;
    console.log("[登录探测] WS 侧: userExists=" + v2.userExists + ", isMigrated=" + v2.isMigrated + ", hasPassword=" + v2.hasPassword);
  } else {
    console.log("[登录探测] WS 侧探测失败: " + (allsettledResult.reason?.message || allsettledResult.reason) + ", 使用默认值");
    v2 = {
      redirectUrl: "",
      disallowEnterpriseUserLogin: false,
      userExists: false,
      isMigrated: false,
      hasPassword: false
    };
  }
  let v3 = null;
  if (allsettledResult2.status === "fulfilled") {
    v3 = allsettledResult2.value;
    console.log("[登录探测] Devin 桥接侧: method=" + v3.method + ", hasPassword=" + v3.hasPassword + ", sso=" + v3.hasSsoConnection);
  } else {
    console.log("[登录探测] Devin 桥接侧探测失败: " + (allsettledResult2.reason?.message || allsettledResult2.reason) + "（不影响判定）");
  }
  let v4 = null;
  if (allsettledResult3.status === "fulfilled") {
    v4 = allsettledResult3.value;
    console.log("[登录探测] Devin 原生侧: method=" + v4.method + ", hasPassword=" + v4.hasPassword);
  } else {
    console.log("[登录探测] Devin 原生侧探测失败: " + (allsettledResult3.reason?.message || allsettledResult3.reason) + "（不影响判定）");
  }
  let v5;
  let v6;
  if (v2.disallowEnterpriseUserLogin) {
    v5 = "blocked";
    v6 = "企业用户被限制普通登录";
  } else if (v3 && v3.hasSsoConnection && !v2.isMigrated) {
    v5 = "sso";
    v6 = "该邮箱绑定企业 SSO";
  } else if (v2.userExists && !v2.isMigrated) {
    if (v2.hasPassword) {
      v5 = "firebase";
      v6 = "老账号已设密码，走 Firebase";
    } else {
      v5 = "no_password";
      v6 = "老账号未设密码（仅 OAuth）";
    }
  } else if (v2.isMigrated || v3 && v3.method === "auth1") {
    v5 = "devin";
    v6 = "已迁移或新 Auth1 账号，走 Devin 桥接侧";
  } else if (v4 && v4.method === "auth1") {
    if (v4.hasPassword) {
      v5 = "devin_native";
      v6 = "Devin 原生账号（app.devin.ai），走原生侧密码登录";
    } else {
      v5 = "devin_native_no_password";
      v6 = "Devin 原生账号未设密码，需改用邮箱验证码登录";
    }
  } else if (!v2.userExists && (!v3 || !v3.method || v3.method === "not_found") && (!v4 || !v4.method || v4.method === "not_found")) {
    v5 = "not_found";
    v6 = "该邮箱尚未注册";
  } else {
    v5 = "not_found";
    v6 = "无法自动判定，将按默认顺序尝试";
  }
  console.log("[登录探测] 结论: " + v5 + " — " + v6);
  return {
    recommended: v5,
    reason: v6,
    userExists: v2.userExists,
    isMigrated: v2.isMigrated,
    hasPassword: v2.hasPassword,
    disallowEnterprise: v2.disallowEnterpriseUserLogin,
    devinMethod: v3 ? v3.method : undefined,
    hasSsoConnection: v3 ? v3.hasSsoConnection : false,
    devinNativeMethod: v4 ? v4.method : undefined,
    devinNativeHasPassword: v4 ? v4.hasPassword : undefined
  };
}
async function checkUserLoginMethod(arg1) {
  const str = "https://web-backend.windsurf.com/exa.seat_management_pb.SeatManagementService/CheckUserLoginMethod";
  const encodeprotobufstringResult = encodeProtobufString(arg1);
  const postResult = await axios.post(str, encodeprotobufstringResult, {
    headers: {
      "Content-Type": "application/proto",
      Accept: "application/proto",
      "connect-protocol-version": "1",
      Origin: "https://windsurf.com",
      Referer: "https://windsurf.com/account/login"
    },
    timeout: 10000,
    responseType: "arraybuffer",
    proxy: false
  });
  return decodeCheckUserLoginMethod(Buffer.from(postResult.data));
}
async function checkDevinConnections(arg1) {
  const postResult = await axios.post("https://windsurf.com/_devin-auth/connections", {
    product: "windsurf",
    email: arg1
  }, {
    headers: {
      "Content-Type": "application/json",
      Accept: "*/*",
      Origin: "https://windsurf.com",
      Referer: "https://windsurf.com/account/login",
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36"
    },
    timeout: 10000,
    proxy: false
  });
  const data = postResult.data;
  const authMethod = data.auth_method;
  const v2 = authMethod?.sso_connections || data.sso_connections;
  const v3 = Array.isArray(v2) && v2.length > 0;
  return {
    method: authMethod?.method || data.method,
    hasPassword: authMethod?.has_password || data.has_password,
    hasSsoConnection: v3
  };
}
async function checkDevinNativeConnections(arg1) {
  const postResult = await axios.post("https://app.devin.ai/api/auth1/connections", {
    product: "devin",
    email: arg1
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
    timeout: 10000,
    proxy: false
  });
  const data = postResult.data;
  const authMethod = data.auth_method;
  return {
    method: authMethod?.method || data.method,
    hasPassword: authMethod?.has_password || data.has_password
  };
}
module.exports = {
  sniffLoginMethod: sniffLoginMethod,
  checkUserLoginMethod: checkUserLoginMethod,
  checkDevinConnections: checkDevinConnections,
  checkDevinNativeConnections: checkDevinNativeConnections
};