const RATE_LIMIT_MIN_WAIT = 60000;
const RATE_LIMIT_MAX_WAIT = 300000;
function calculateRateLimitWaitTime(error) {
  const v1 = error.response?.headers?.["retry-after"] || error.response?.headers?.["Retry-After"];
  if (v1) {
    const parseintResult = parseInt(v1, 10);
    if (!isNaN(parseintResult)) {
      const v12 = parseintResult * 1000;
      console.log("[智能等待] 检测到retry-after响应头: " + v1 + "秒，等待" + v12 / 1000 + "秒");
      return v12;
    } else {
      try {
        const date = new Date(v1);
        const date2 = new Date();
        const maxResult = Math.max(0, date.getTime() - date2.getTime());
        if (maxResult > 0) {
          console.log("[智能等待] 检测到retry-after日期: " + v1 + "，等待" + Math.ceil(maxResult / 1000) + "秒");
          return maxResult;
        }
      } catch (err) {
        console.warn("[智能等待] 无法解析retry-after日期: " + v1, err);
      }
    }
  }
  const v2 = Math.floor(Math.random() * (RATE_LIMIT_MAX_WAIT - RATE_LIMIT_MIN_WAIT + 1)) + RATE_LIMIT_MIN_WAIT;
  console.log("[智能等待] 未检测到retry-after响应头，使用随机等待时间: " + Math.ceil(v2 / 1000) + "秒（1-5分钟范围）");
  return v2;
}
if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    calculateRateLimitWaitTime: calculateRateLimitWaitTime,
    RATE_LIMIT_MIN_WAIT: RATE_LIMIT_MIN_WAIT,
    RATE_LIMIT_MAX_WAIT: RATE_LIMIT_MAX_WAIT
  };
}
if (typeof window !== "undefined") {
  window.calculateRateLimitWaitTime = calculateRateLimitWaitTime;
  window.RATE_LIMIT_MIN_WAIT = RATE_LIMIT_MIN_WAIT;
  window.RATE_LIMIT_MAX_WAIT = RATE_LIMIT_MAX_WAIT;
}