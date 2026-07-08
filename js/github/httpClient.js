'use strict';

const http = require("http");
const https = require("https");
const tls = require("tls");
const {
  URL,
  URLSearchParams
} = require("url");
const {
  CookieJar
} = require("./cookieJar");
const DEFAULT_TIMEOUT_MS = 30000;
function isRetriableConnError(arg1) {
  const v2 = arg1 && arg1.code || "";
  if (["ECONNRESET", "ECONNREFUSED", "EPIPE", "ETIMEDOUT", "ECONNABORTED"].includes(v2)) {
    return true;
  }
  const v3 = arg1 && arg1.message || "";
  return /socket hang up|socket disconnected|代理 CONNECT 失败|代理连接超时/.test(v3);
}
function lowerKeys(arg1) {
  const obj = {};
  for (const [v1, v2] of Object.entries(arg1)) {
    obj[v1.toLowerCase()] = v2;
  }
  return obj;
}
function encodeBody(arg1, arg2) {
  if (arg1.form !== undefined) {
    const urlsearchparams = new URLSearchParams();
    for (const [v1, v2] of Object.entries(arg1.form)) {
      urlsearchparams.append(v1, v2);
    }
    if (arg2["content-type"] === undefined) {
      arg2["content-type"] = "application/x-www-form-urlencoded";
    }
    return Buffer.from(urlsearchparams.toString(), "utf8");
  }
  if (arg1.json !== undefined) {
    if (arg2["content-type"] === undefined) {
      arg2["content-type"] = "application/json";
    }
    return Buffer.from(JSON.stringify(arg1.json), "utf8");
  }
  if (arg1.body !== undefined) {
    if (Buffer.isBuffer(arg1.body)) {
      return arg1.body;
    } else {
      return Buffer.from(arg1.body, "utf8");
    }
  }
  return undefined;
}
function makeProxyHttpsAgent(arg1, arg2, arg3, arg4) {
  const v5 = new https.Agent({
    keepAlive: true,
    maxSockets: 8
  });
  const v6 = arg1.port ? Number(arg1.port) : 80;
  const v7 = (arg12, arg22) => {
    const host = arg12.host || "";
    const v3 = Number(arg12.port) || 443;
    const requestResult = http.request({
      host: arg1.hostname,
      port: v6,
      method: "CONNECT",
      path: host + ":" + v3,
      headers: arg4
    });
    requestResult.on("connect", (arg13, arg23) => {
      if (arg13.statusCode !== 200) {
        arg23.destroy();
        arg22(new Error("代理 CONNECT 失败：HTTP " + arg13.statusCode));
        return;
      }
      const connectResult = tls.connect({
        socket: arg23,
        servername: arg12.servername || host,
        rejectUnauthorized: arg2
      }, () => arg22(null, connectResult));
      connectResult.on("error", arg14 => arg22(arg14));
    });
    requestResult.on("error", arg13 => arg22(arg13));
    requestResult.setTimeout(arg3, () => requestResult.destroy(new Error("代理连接超时")));
    requestResult.end();
  };
  v5.createConnection = v7;
  return v5;
}
class HttpClient {
  constructor(arg1 = {}) {
    this.jar = new CookieJar();
    this.baseHeaders = lowerKeys({
      "accept-encoding": "identity",
      ...(arg1.headers || {})
    });
    this.verify = arg1.verify !== false;
    this.timeoutMs = arg1.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const trimResult = (arg1.proxy || "").trim();
    this.proxy = trimResult ? new URL(trimResult) : undefined;
    const obj = {
      keepAlive: true,
      maxSockets: 8
    };
    this.httpAgent = new http.Agent(obj);
    this.httpsAgent = this.proxy ? makeProxyHttpsAgent(this.proxy, this.verify, this.timeoutMs, this._proxyAuthHeader()) : new https.Agent(obj);
  }
  dispose() {
    try {
      this.httpsAgent.destroy();
    } catch (err) {}
    try {
      this.httpAgent.destroy();
    } catch (err) {}
  }
  get(arg1, arg2 = {}) {
    return this.request("GET", arg1, arg2);
  }
  post(arg1, arg2 = {}) {
    return this.request("POST", arg1, arg2);
  }
  async request(arg1, arg2, arg3 = {}) {
    const v4 = arg3.followRedirects !== false;
    const v5 = arg3.maxRedirects ?? 10;
    const v6 = arg3.timeoutMs ?? this.timeoutMs;
    let touppercaseResult = arg1.toUpperCase();
    let v7 = arg2;
    const lowerkeysResult = lowerKeys(arg3.headers || {});
    let encodebodyResult = encodeBody(arg3, lowerkeysResult);
    const arr = [];
    for (let num = 0; num <= v5; num++) {
      let v1;
      try {
        v1 = await this._rawRequest(touppercaseResult, v7, lowerkeysResult, encodebodyResult, v6);
      } catch (err) {
        if (!isRetriableConnError(err)) {
          throw err;
        }
        v1 = await this._rawRequest(touppercaseResult, v7, lowerkeysResult, encodebodyResult, v6);
      }
      this.jar.setFromResponse(v7, v1.headers["set-cookie"]);
      const status = v1.status;
      const v2 = v1.headers.location || "";
      const v3 = status >= 300 && status < 400 && v2 && v4;
      if (!v3) {
        return {
          status: status,
          url: v7,
          headers: v1.headers,
          text: v1.body,
          history: arr
        };
      }
      arr.push({
        url: v7,
        status: status,
        location: v2
      });
      const tostringResult = new URL(v2, v7).toString();
      if ((status === 301 || status === 302 || status === 303) && touppercaseResult !== "GET" && touppercaseResult !== "HEAD") {
        touppercaseResult = "GET";
        encodebodyResult = undefined;
        delete lowerkeysResult["content-type"];
        delete lowerkeysResult["content-length"];
      }
      v7 = tostringResult;
    }
    throw new Error("重定向次数超过上限（" + v5 + "）：" + v7);
  }
  _rawRequest(arg1, arg2, arg3, arg4, arg5) {
    const url = new URL(arg2);
    const v6 = url.protocol === "https:";
    const v7 = url.port ? Number(url.port) : v6 ? 443 : 80;
    const obj = {
      ...this.baseHeaders,
      ...arg3,
      host: url.host
    };
    const cookieheaderResult = this.jar.cookieHeader(arg2);
    if (cookieheaderResult) {
      obj.cookie = cookieheaderResult;
    }
    if (arg4 && obj["content-length"] === undefined) {
      obj["content-length"] = String(arg4.length);
    }
    return new Promise((arg12, arg22) => {
      const v3 = arg13 => {
        const arr = [];
        arg13.on("data", arg14 => arr.push(arg14));
        arg13.on("end", () => arg12({
          status: arg13.statusCode || 0,
          headers: arg13.headers,
          body: Buffer.concat(arr).toString("utf8")
        }));
        arg13.on("error", arg22);
      };
      const v4 = arg13 => {
        arg13.on("error", arg22);
        arg13.setTimeout(arg5 || this.timeoutMs, () => arg13.destroy(new Error("请求超时")));
        if (arg4) {
          arg13.write(arg4);
        }
        arg13.end();
      };
      if (this.proxy) {
        if (v6) {
          const requestResult3 = https.request({
            host: url.hostname,
            port: v7,
            method: arg1,
            path: url.pathname + url.search,
            headers: obj,
            rejectUnauthorized: this.verify,
            agent: this.httpsAgent
          }, v3);
          v4(requestResult3);
          return;
        }
        const v1 = this.proxy.port ? Number(this.proxy.port) : 80;
        const requestResult2 = http.request({
          host: this.proxy.hostname,
          port: v1,
          method: arg1,
          path: arg2,
          headers: {
            ...obj,
            ...this._proxyAuthHeader()
          },
          agent: this.httpAgent
        }, v3);
        v4(requestResult2);
        return;
      }
      const v5 = v6 ? https : http;
      const requestResult = v5.request({
        host: url.hostname,
        port: v7,
        method: arg1,
        path: url.pathname + url.search,
        headers: obj,
        rejectUnauthorized: this.verify,
        agent: v6 ? this.httpsAgent : this.httpAgent
      }, v3);
      v4(requestResult);
    });
  }
  _proxyAuthHeader() {
    if (this.proxy && this.proxy.username) {
      const v1 = decodeURIComponent(this.proxy.username) + ":" + decodeURIComponent(this.proxy.password);
      return {
        "proxy-authorization": "Basic " + Buffer.from(v1).toString("base64")
      };
    }
    return {};
  }
}
module.exports = {
  HttpClient: HttpClient
};