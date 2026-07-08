const path = require("path");
const fs = require("fs").promises;
function encodeVarint(arg1) {
  const arr = [];
  while (arg1 > 127) {
    arr.push(arg1 & 127 | 128);
    arg1 >>>= 7;
  }
  arr.push(arg1 & 127);
  return Buffer.from(arr);
}
function encodeTag(fieldNumber, arg1) {
  return encodeVarint(fieldNumber << 3 | arg1);
}
function encodeLengthDelimited(fieldNumber, arg1) {
  const encodetagResult = encodeTag(fieldNumber, 2);
  const encodevarintResult = encodeVarint(arg1.length);
  return Buffer.concat([encodetagResult, encodevarintResult, arg1]);
}
function encodeVarintField(fieldNumber, arg1) {
  const encodetagResult = encodeTag(fieldNumber, 0);
  const encodevarintResult = encodeVarint(arg1);
  return Buffer.concat([encodetagResult, encodevarintResult]);
}
function encodeTimestamp(arg1) {
  const encodevarintfieldResult = encodeVarintField(1, arg1);
  return encodevarintfieldResult;
}
function buildGetAnalyticsBody(arg1, arg2, arg3 = false) {
  const str = "Asia/Shanghai";
  const arr = [];
  arr.push(encodeLengthDelimited(2, encodeLengthDelimited(1, Buffer.alloc(0))));
  const encodelengthdelimitedResult = encodeLengthDelimited(1, Buffer.from(str, "utf8"));
  arr.push(encodeLengthDelimited(2, encodeLengthDelimited(2, encodelengthdelimitedResult)));
  arr.push(encodeLengthDelimited(2, encodeLengthDelimited(3, Buffer.alloc(0))));
  arr.push(encodeLengthDelimited(2, encodeLengthDelimited(10, encodelengthdelimitedResult)));
  arr.push(encodeLengthDelimited(2, encodeLengthDelimited(12, Buffer.alloc(0))));
  if (arg3) {
    arr.push(encodeLengthDelimited(2, encodeLengthDelimited(15, Buffer.alloc(0))));
  }
  arr.push(encodeLengthDelimited(2, encodeLengthDelimited(17, Buffer.alloc(0))));
  arr.push(encodeLengthDelimited(2, encodeLengthDelimited(23, Buffer.alloc(0))));
  arr.push(encodeLengthDelimited(2, encodeLengthDelimited(24, Buffer.alloc(0))));
  arr.push(encodeLengthDelimited(2, encodeLengthDelimited(25, Buffer.alloc(0))));
  arr.push(encodeLengthDelimited(3, encodeTimestamp(arg1)));
  arr.push(encodeLengthDelimited(4, encodeTimestamp(arg2)));
  return Buffer.concat(arr);
}
function buildCascadeOnlyBody(arg1, arg2) {
  const arr = [];
  arr.push(encodeLengthDelimited(2, encodeLengthDelimited(23, Buffer.alloc(0))));
  arr.push(encodeLengthDelimited(2, encodeLengthDelimited(24, Buffer.alloc(0))));
  arr.push(encodeLengthDelimited(2, encodeLengthDelimited(25, Buffer.alloc(0))));
  arr.push(encodeLengthDelimited(3, encodeTimestamp(arg1)));
  arr.push(encodeLengthDelimited(4, encodeTimestamp(arg2)));
  return Buffer.concat(arr);
}
function parseProtobuf(arg1, arg2 = 0) {
  if (!arg1 || arg1.length === 0) {
    return {};
  }
  if (arg2 > 10) {
    return {};
  }
  let pos = 0;
  if (arg1.length >= 5 && arg1[0] === 0) {
    pos = 5;
  }
  const obj = {};
  while (pos < arg1.length) {
    let num = 0;
    let num2 = 0;
    while (pos < arg1.length) {
      const v12 = arg1[pos++];
      num |= (v12 & 127) << num2;
      if ((v12 & 128) === 0) {
        break;
      }
      num2 += 7;
      if (num2 > 28) {
        return obj;
      }
    }
    const v1 = num & 7;
    const fieldNumber = num >>> 3;
    if (fieldNumber === 0) {
      break;
    }
    if (v1 === 0) {
      let num3 = 0;
      let num4 = 0;
      while (pos < arg1.length) {
        const v13 = arg1[pos++];
        num3 |= (v13 & 127) << num4;
        if ((v13 & 128) === 0) {
          break;
        }
        num4 += 7;
        if (num4 > 35) {
          break;
        }
      }
      const v12 = "int_" + fieldNumber;
      obj[v12] = num3;
    } else if (v1 === 1) {
      if (pos + 8 > arg1.length) {
        break;
      }
      const sliceResult = arg1.slice(pos, pos + 8);
      pos += 8;
      obj["double_" + fieldNumber] = sliceResult.readDoubleLE(0);
    } else if (v1 === 2) {
      let num3 = 0;
      let num4 = 0;
      while (pos < arg1.length) {
        const v13 = arg1[pos++];
        num3 |= (v13 & 127) << num4;
        if ((v13 & 128) === 0) {
          break;
        }
        num4 += 7;
        if (num4 > 28) {
          break;
        }
      }
      if (num3 < 0 || num3 > 16777216 || pos + num3 > arg1.length) {
        break;
      }
      const sliceResult = arg1.slice(pos, pos + num3);
      pos += num3;
      const tryparsesubmessageResult = tryParseSubMessage(sliceResult, arg2 + 1);
      const v12 = "sub_" + fieldNumber;
      if (obj[v12]) {
        if (!Array.isArray(obj[v12])) {
          obj[v12] = [obj[v12]];
        }
        obj[v12].push(tryparsesubmessageResult);
      } else {
        obj[v12] = tryparsesubmessageResult;
      }
    } else if (v1 === 5) {
      pos += 4;
      if (pos > arg1.length) {
        break;
      }
    } else {
      break;
    }
  }
  return obj;
}
function tryParseSubMessage(arg1, arg2) {
  if (arg1.length === 0) {
    return {};
  }
  if (isLikelyString(arg1)) {
    return arg1.toString("utf8");
  }
  return parseProtobuf(arg1, arg2);
}
function isLikelyString(arg1) {
  if (arg1.length === 0) {
    return false;
  }
  for (let num = 0; num < arg1.length; num++) {
    const num2 = arg1[num];
    if (num2 < 32 && num2 !== 9 && num2 !== 10 && num2 !== 13) {
      return false;
    }
  }
  if (arg1.length > 2) {
    const v1 = arg1[0] & 7;
    const v2 = arg1[0] >> 3;
    if (v2 > 0 && v2 <= 30 && (v1 === 0 || v1 === 2)) {
      return false;
    }
  }
  return true;
}
function extractAnalytics(arg1) {
  const obj = {
    totalAcceptedLines: 0,
    totalSuggestedLines: 0,
    toolUsage: {},
    modelUsage: {},
    totalTokens: 0,
    totalSessions: 0,
    chatsSent: 0,
    chatsAccepted: 0,
    chatCodeBlocks: 0,
    completionAcceptances: 0,
    completionRejections: 0,
    completionLinesAccepted: 0,
    languageUsage: {},
    aiCodePercent: 0,
    codeiumBytes: 0,
    userBytes: 0,
    totalBytes: 0
  };
  const sub1 = arg1.sub_1;
  if (!sub1) {
    return obj;
  }
  const v2 = Array.isArray(sub1) ? sub1 : [sub1];
  for (const v1 of v2) {
    if (typeof v1 !== "object" || v1 === null) {
      continue;
    }
    extractCascadeLines(v1.sub_18, obj);
    extractToolUsage(v1.sub_19, obj);
    extractModelUsage(v1.sub_20, obj);
    extractCompletionStats(v1.sub_1, obj);
    extractChatStats(v1.sub_11, obj);
    extractLanguageUsage(v1.sub_3, obj);
    extractCodeContribution(v1.sub_9, obj);
  }
  return obj;
}
function extractCascadeLines(arg1, arg2) {
  if (!arg1 || typeof arg1 !== "object") {
    return;
  }
  const sub1 = arg1.sub_1;
  if (!sub1) {
    return;
  }
  const v3 = Array.isArray(sub1) ? sub1 : [sub1];
  for (const v1 of v3) {
    if (typeof v1 !== "object") {
      continue;
    }
    arg2.totalSuggestedLines += v1.int_2 || 0;
    arg2.totalAcceptedLines += v1.int_3 || 0;
  }
}
function extractToolUsage(arg1, arg2) {
  if (!arg1 || typeof arg1 !== "object") {
    return;
  }
  const sub1 = arg1.sub_1;
  if (!sub1) {
    return;
  }
  const v3 = Array.isArray(sub1) ? sub1 : [sub1];
  for (const v1 of v3) {
    if (typeof v1 !== "object") {
      continue;
    }
    const v12 = v1.sub_2 || "unknown";
    const v2 = v1.int_3 || 0;
    if (typeof v12 === "string") {
      arg2.toolUsage[v12] = (arg2.toolUsage[v12] || 0) + v2;
    }
  }
}
function extractModelUsage(arg1, arg2) {
  if (!arg1 || typeof arg1 !== "object") {
    return;
  }
  const sub1 = arg1.sub_1;
  if (!sub1) {
    return;
  }
  const v3 = Array.isArray(sub1) ? sub1 : [sub1];
  for (const v1 of v3) {
    if (typeof v1 !== "object") {
      continue;
    }
    const v12 = v1.sub_2 || "unknown";
    const sessions = v1.int_4 || 0;
    const v2 = v1.int_5 || 0;
    if (typeof v12 === "string") {
      if (!arg2.modelUsage[v12]) {
        arg2.modelUsage[v12] = {
          sessions: 0,
          tokens: 0
        };
      }
      arg2.modelUsage[v12].sessions += sessions;
      arg2.modelUsage[v12].tokens += v2;
      arg2.totalTokens += v2;
      arg2.totalSessions += sessions;
    }
  }
}
function extractCompletionStats(arg1, arg2) {
  if (!arg1 || typeof arg1 !== "object") {
    return;
  }
  const v3 = arg1.sub_1 || arg1;
  arg2.completionAcceptances += v3.int_1 || 0;
  arg2.completionRejections += v3.int_2 || 0;
  arg2.completionLinesAccepted += v3.int_3 || 0;
}
function extractChatStats(arg1, arg2) {
  if (!arg1 || typeof arg1 !== "object") {
    return;
  }
  const v3 = arg1.sub_1 || arg1;
  arg2.chatsSent += v3.int_1 || 0;
  arg2.chatsAccepted += v3.int_3 || 0;
  arg2.chatCodeBlocks += v3.int_7 || 0;
}
function extractLanguageUsage(arg1, arg2) {
  if (!arg1 || typeof arg1 !== "object") {
    return;
  }
  const sub1 = arg1.sub_1;
  if (!sub1) {
    return;
  }
  const v3 = Array.isArray(sub1) ? sub1 : [sub1];
  const obj = {
    4: "C++",
    6: "CSS",
    10: "Go",
    15: "HTML",
    17: "Java",
    18: "JavaScript",
    19: "JSON",
    21: "Kotlin",
    24: "Markdown",
    27: "PHP",
    30: "Python",
    33: "Rust",
    36: "Shell",
    37: "SQL",
    38: "Swift",
    39: "TypeScript",
    40: "TSX",
    42: "Vue",
    44: "YAML",
    45: "JSX"
  };
  for (const v1 of v3) {
    if (typeof v1 !== "object") {
      continue;
    }
    const v12 = v1.int_1 || 0;
    const v2 = obj[v12] || "Lang_" + v12;
    const v32 = v1.sub_2 || {};
    const v4 = v32.int_1 || 0;
    if (v4 > 0) {
      arg2.languageUsage[v2] = (arg2.languageUsage[v2] || 0) + v4;
    }
  }
}
function extractCodeContribution(arg1, arg2) {
  if (!arg1 || typeof arg1 !== "object") {
    return;
  }
  arg2.aiCodePercent = (arg1.double_1 || 0) * 100;
  arg2.userBytes = arg1.int_4 || 0;
  arg2.codeiumBytes = arg1.int_5 || 0;
  arg2.totalBytes = arg1.int_6 || 0;
}
async function fetchAnalytics(arg1) {
  const axios = getAxios();
  const str = "https://web-backend.windsurf.com/exa.user_analytics_pb.UserAnalyticsService/GetAnalytics";
  const floorResult = Math.floor(Date.now() / 1000);
  const v2 = floorResult - 2592000;
  const obj = {
    "Content-Type": "application/proto",
    Accept: "*/*",
    "connect-protocol-version": "1",
    "x-auth-token": arg1,
    "x-devin-session-token": arg1,
    Origin: "https://windsurf.com",
    Referer: "https://windsurf.com/",
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36"
  };
  const arr = [() => buildGetAnalyticsBody(v2, floorResult, false), () => buildCascadeOnlyBody(v2, floorResult)];
  for (const v1 of arr) {
    try {
      const v1Result = v1();
      const postResult = await axios.post(str, v1Result, {
        headers: obj,
        timeout: 15000,
        responseType: "arraybuffer",
        proxy: false
      });
      if (postResult.status === 200 && postResult.data) {
        const fromResult = Buffer.from(postResult.data);
        const parseprotobufResult = parseProtobuf(fromResult);
        const extractanalyticsResult = extractAnalytics(parseprotobufResult);
        const v12 = extractanalyticsResult.totalAcceptedLines > 0 || extractanalyticsResult.totalTokens > 0 || extractanalyticsResult.chatsSent > 0 || extractanalyticsResult.completionAcceptances > 0;
        if (v12) {
          console.log("[Analytics] ✅ 获取成功: " + extractanalyticsResult.totalAcceptedLines + " 行代码, " + extractanalyticsResult.totalTokens + " tokens, " + extractanalyticsResult.chatsSent + " chats");
          return extractanalyticsResult;
        }
      }
    } catch (err) {
      console.log("[Analytics] 请求失败: " + err.message);
    }
  }
  console.log("[Analytics] 所有降级策略均失败，跳过");
  return null;
}
function getCacheFilePath() {
  try {
    const {
      sharedDataManager: sharedDataManager
    } = require("./sharedDataManager");
    return path.join(sharedDataManager.getDataDir(), "analytics-cache.json");
  } catch {
    const os = require("os");
    return path.join(os.homedir(), ".xinghuo-windsurf", "analytics-cache.json");
  }
}
async function readCache() {
  try {
    const readfileResult = await fs.readFile(getCacheFilePath(), "utf-8");
    return JSON.parse(readfileResult);
  } catch {
    return getEmptyCache();
  }
}
async function writeCache(arg1) {
  const getcachefilepathResult = getCacheFilePath();
  await fs.mkdir(path.dirname(getcachefilepathResult), {
    recursive: true
  });
  await fs.writeFile(getcachefilepathResult, JSON.stringify(arg1, null, 2), "utf-8");
}
function getEmptyCache() {
  return {
    lastUpdated: null,
    accountsCollected: 0,
    collectHistory: {},
    totalAcceptedLines: 0,
    totalSuggestedLines: 0,
    totalTokens: 0,
    totalSessions: 0,
    chatsSent: 0,
    chatsAccepted: 0,
    chatCodeBlocks: 0,
    completionAcceptances: 0,
    completionRejections: 0,
    completionLinesAccepted: 0,
    aiCodePercent: 0,
    codeiumBytes: 0,
    userBytes: 0,
    totalBytes: 0,
    toolUsage: {},
    modelUsage: {},
    languageUsage: {}
  };
}
async function accumulateAnalytics(arg1, arg2) {
  if (!arg2) {
    return;
  }
  const readcacheResult = await readCache();
  const nowResult = Date.now();
  const num = 21600000;
  const arg12 = readcacheResult.collectHistory[arg1];
  if (arg12 && nowResult - arg12 < num) {
    console.log("[Analytics] 账号 " + arg1 + " 6小时内已采集，跳过累加");
    return;
  }
  readcacheResult.totalAcceptedLines += arg2.totalAcceptedLines || 0;
  readcacheResult.totalSuggestedLines += arg2.totalSuggestedLines || 0;
  readcacheResult.totalTokens += arg2.totalTokens || 0;
  readcacheResult.totalSessions += arg2.totalSessions || 0;
  readcacheResult.chatsSent += arg2.chatsSent || 0;
  readcacheResult.chatsAccepted += arg2.chatsAccepted || 0;
  readcacheResult.chatCodeBlocks += arg2.chatCodeBlocks || 0;
  readcacheResult.completionAcceptances += arg2.completionAcceptances || 0;
  readcacheResult.completionRejections += arg2.completionRejections || 0;
  readcacheResult.completionLinesAccepted += arg2.completionLinesAccepted || 0;
  if (arg2.totalBytes > 0) {
    readcacheResult.codeiumBytes += arg2.codeiumBytes || 0;
    readcacheResult.userBytes += arg2.userBytes || 0;
    readcacheResult.totalBytes += arg2.totalBytes || 0;
    if (readcacheResult.totalBytes > 0) {
      readcacheResult.aiCodePercent = (readcacheResult.totalBytes - readcacheResult.userBytes) / readcacheResult.totalBytes * 100;
    }
  }
  for (const [v1, v2] of Object.entries(arg2.toolUsage || {})) {
    readcacheResult.toolUsage[v1] = (readcacheResult.toolUsage[v1] || 0) + v2;
  }
  for (const [v1, v2] of Object.entries(arg2.modelUsage || {})) {
    if (!readcacheResult.modelUsage[v1]) {
      readcacheResult.modelUsage[v1] = {
        sessions: 0,
        tokens: 0
      };
    }
    readcacheResult.modelUsage[v1].sessions += v2.sessions || 0;
    readcacheResult.modelUsage[v1].tokens += v2.tokens || 0;
  }
  for (const [v1, v2] of Object.entries(arg2.languageUsage || {})) {
    readcacheResult.languageUsage[v1] = (readcacheResult.languageUsage[v1] || 0) + v2;
  }
  readcacheResult.collectHistory[arg1] = nowResult;
  if (!arg12) {
    readcacheResult.accountsCollected = (readcacheResult.accountsCollected || 0) + 1;
  }
  readcacheResult.lastUpdated = new Date().toISOString();
  await writeCache(readcacheResult);
  console.log("[Analytics] ✅ 账号 " + arg1 + " 数据已累加到缓存 (已采集 " + readcacheResult.accountsCollected + " 个账号)");
}
async function collectForAccount(arg1, arg2) {
  try {
    const readcacheResult = await readCache();
    const arg22 = readcacheResult.collectHistory[arg2];
    const num = 21600000;
    if (arg22 && Date.now() - arg22 < num) {
      return;
    }
    const fetchanalyticsResult = await fetchAnalytics(arg1);
    if (fetchanalyticsResult) {
      await accumulateAnalytics(arg2, fetchanalyticsResult);
    }
  } catch (err) {
    console.warn("[Analytics] 采集失败 (" + arg2 + "): " + err.message);
  }
}
async function getAggregatedData() {
  return await readCache();
}
function getAxios() {
  if (typeof window !== "undefined" && window.axios) {
    return window.axios;
  }
  try {
    return require("axios");
  } catch {
    return null;
  }
}
module.exports = {
  collectForAccount: collectForAccount,
  getAggregatedData: getAggregatedData,
  fetchAnalytics: fetchAnalytics,
  accumulateAnalytics: accumulateAnalytics,
  readCache: readCache,
  getEmptyCache: getEmptyCache
};
if (typeof window !== "undefined") {
  window.AnalyticsService = module.exports;
}