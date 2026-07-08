/**
 * 全局常量配置
 */
const CONSTANTS = {
  // Cloudflare Worker 主节点（最新部署，速度最快最稳定）
  WORKER_URL: 'https://windsurf.api888.eu.cc',
  // 备用 Worker 中转地址 1
  WORKER_URL_BACKUP: 'https://windsurf.aiapi.indevs.in',
  // 备用 Worker 中转地址 2（兜底）
  WORKER_URL_BACKUP_2: 'https://api.willxin666.xyz',

  // Cloudflare Worker 访问密钥（用于验证请求来源，防止滥用）
  // 必须与 Cloudflare Workers 中的 WORKER_AUTH_KEY 环境变量一致
  WORKER_AUTH_KEY: 'v0uBhLtu8-XQP38bdb0t0ortsNmOHEe_ozY3ob8SxRU',

  // Firebase API Key
  FIREBASE_API_KEY: 'AIzaSyDsOl-1XpT5err0Tcnx8FFod1H8gVGIycY',

  // Windsurf 注册 API
  WINDSURF_REGISTER_API: 'https://register.windsurf.com/exa.seat_management_pb.SeatManagementService/RegisterUser',

  // ZHC 反代兜底通道（api.zenghongchao.xyz）
  // 纯 HTTP 反向代理，透传 Firebase/Windsurf 官方协议，当自建 Worker 全挂时降级使用
  ZHC_PROXY_AUTH_URL: 'https://api.zenghongchao.xyz/proxy/firebase/auth',
  ZHC_PROXY_TOKEN_URL: 'https://api.zenghongchao.xyz/proxy/firebase/token',
  ZHC_PROXY_REGISTER_URL: 'https://api.zenghongchao.xyz/proxy/windsurf/register',

  // 请求超时时间 (ms)
  REQUEST_TIMEOUT: 30000
};

module.exports = CONSTANTS;
