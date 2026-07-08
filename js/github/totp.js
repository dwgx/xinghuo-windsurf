'use strict';

const crypto = require("crypto");
const OTPAUTH_SECRET_RE = /secret=([A-Z2-7=]+)/i;
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function normalizeSecret(arg1) {
  let trimResult = (arg1 || "").trim();
  if (!trimResult) {
    return "";
  }
  if (trimResult.toLowerCase().startsWith("otpauth://")) {
    const execResult = OTPAUTH_SECRET_RE.exec(trimResult);
    if (!execResult) {
      throw new Error("otpauth URI 里没找到 'secret=' 参数");
    }
    trimResult = execResult[1];
  }
  return trimResult.replace(/ /g, "").replace(/-/g, "").toUpperCase();
}
function base32Decode(arg1) {
  const touppercaseResult = arg1.replace(/=+$/, "").toUpperCase();
  let num = 0;
  let num2 = 0;
  const arr = [];
  for (const v1 of touppercaseResult) {
    const indexofResult = BASE32_ALPHABET.indexOf(v1);
    if (indexofResult === -1) {
      throw new Error("非法 base32 字符：'" + v1 + "'");
    }
    num2 = num2 << 5 | indexofResult;
    num += 5;
    if (num >= 8) {
      arr.push(num2 >>> num - 8 & 255);
      num -= 8;
    }
  }
  return Buffer.from(arr);
}
function hotp(arg1, arg2, arg3 = 6) {
  const allocResult = Buffer.alloc(8);
  allocResult.writeBigUInt64BE(BigInt(arg2));
  const digestResult = crypto.createHmac("sha1", arg1).update(allocResult).digest();
  const offset = digestResult[digestResult.length - 1] & 15;
  const v4 = (digestResult[offset] & 127) << 24 | (digestResult[offset + 1] & 255) << 16 | (digestResult[offset + 2] & 255) << 8 | digestResult[offset + 3] & 255;
  return (v4 % 10 ** arg3).toString().padStart(arg3, "0");
}
function totpAt(arg1, arg2, arg3 = 30, arg4 = 6) {
  const normalizesecretResult = normalizeSecret(arg1);
  if (!normalizesecretResult) {
    throw new Error("TOTP 密钥为空");
  }
  let v5;
  try {
    v5 = base32Decode(normalizesecretResult);
  } catch (err) {
    throw new Error("TOTP 密钥不合法：" + String(err));
  }
  if (v5.length === 0) {
    throw new Error("TOTP 密钥不合法：解码后为空");
  }
  const floorResult = Math.floor(arg2 / arg3);
  return hotp(v5, floorResult, arg4);
}
function currentCode(arg1) {
  return totpAt(arg1, Date.now() / 1000);
}
function codesForTime(arg1, arg2, offsetsS = [0, -30, 30]) {
  const arr = [];
  for (const v1 of offsetsS) {
    const totpatResult = totpAt(arg1, Math.floor(arg2) + v1);
    if (!arr.includes(totpatResult)) {
      arr.push(totpatResult);
    }
  }
  return arr;
}
module.exports = {
  normalizeSecret: normalizeSecret,
  currentCode: currentCode,
  codesForTime: codesForTime
};