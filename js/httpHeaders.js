const WINDSURF_VERSION = "1.4.2";
const CHROME_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36";
const BASE_HEADERS = {
  "User-Agent": CHROME_UA,
  Referer: "https://windsurf.com/",
  Origin: "https://windsurf.com"
};
function getFirebaseHeaders() {
  return {
    "Content-Type": "application/json",
    Accept: "*/*",
    "Accept-Language": "zh-CN,zh;q=0.9",
    "Sec-Fetch-Dest": "empty",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Site": "cross-site",
    "X-Client-Version": "Chrome/JsCore/11.0.0/FirebaseCore-web",
    ...BASE_HEADERS
  };
}
function getDevinAuthHeaders() {
  return {
    "Content-Type": "application/json",
    Accept: "*/*",
    "Accept-Language": "zh-CN,zh;q=0.9",
    "Sec-Fetch-Dest": "empty",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Site": "same-origin",
    Referer: "https://windsurf.com/account/login",
    ...BASE_HEADERS
  };
}
function getProtobufHeaders() {
  return {
    "Content-Type": "application/proto",
    Accept: "*/*",
    "Accept-Language": "zh-CN,zh;q=0.9",
    "connect-protocol-version": "1",
    "Sec-Fetch-Dest": "empty",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Site": "same-site",
    Referer: "https://windsurf.com/",
    ...BASE_HEADERS
  };
}
function getWindsurfClientHeaders() {
  return {
    "Content-Type": "application/proto",
    Accept: "*/*",
    "Accept-Language": "zh-CN,zh;q=0.9",
    "connect-protocol-version": "1",
    "Sec-Fetch-Dest": "empty",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Site": "same-site",
    Referer: "https://windsurf.com/",
    "User-Agent": CHROME_UA
  };
}
function getPlanStatusHeaders(arg1) {
  return {
    "Content-Type": "application/json",
    Accept: "*/*",
    "Accept-Language": "zh-CN,zh;q=0.9",
    "connect-protocol-version": "1",
    "X-Auth-Token": arg1,
    "x-devin-session-token": arg1,
    "Sec-Fetch-Dest": "empty",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Site": "same-site",
    Referer: "https://windsurf.com/",
    ...BASE_HEADERS
  };
}
module.exports = {
  WINDSURF_VERSION: WINDSURF_VERSION,
  CHROME_UA: CHROME_UA,
  BASE_HEADERS: BASE_HEADERS,
  getFirebaseHeaders: getFirebaseHeaders,
  getDevinAuthHeaders: getDevinAuthHeaders,
  getProtobufHeaders: getProtobufHeaders,
  getWindsurfClientHeaders: getWindsurfClientHeaders,
  getPlanStatusHeaders: getPlanStatusHeaders
};
if (typeof window !== "undefined") {
  window.HttpHeaders = module.exports;
}