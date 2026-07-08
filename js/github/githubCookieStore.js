'use strict';

const fs = require("fs");
const path = require("path");
function getCookiePath(arg1) {
  return path.join(arg1, "github_cookies.json");
}
function readJsonSafe(arg1, arg2) {
  try {
    const content = fs.readFileSync(arg1, "utf8");
    return JSON.parse(content);
  } catch {
    return arg2;
  }
}
function writeFileAtomic(arg1, content, arg2 = 384) {
  const dirnameResult = path.dirname(arg1);
  if (!fs.existsSync(dirnameResult)) {
    fs.mkdirSync(dirnameResult, {
      recursive: true
    });
  }
  const v3 = arg1 + ".tmp";
  fs.writeFileSync(v3, content, {
    mode: arg2
  });
  fs.renameSync(v3, arg1);
}
function sanitizeCookies(arg1) {
  if (!Array.isArray(arg1)) {
    return [];
  }
  const arr = [];
  for (const v1 of arg1) {
    if (v1 && typeof v1 === "object" && typeof v1.name === "string") {
      arr.push({
        name: String(v1.name),
        value: String(v1.value ?? "")
      });
    }
  }
  return arr;
}
function loadCookieStore(arg1) {
  const getcookiepathResult = getCookiePath(arg1);
  try {
    const readjsonsafeResult = readJsonSafe(getcookiepathResult, {});
    if (!readjsonsafeResult || typeof readjsonsafeResult !== "object") {
      return {};
    }
    const obj = {};
    for (const [v1, v2] of Object.entries(readjsonsafeResult)) {
      const cookies = sanitizeCookies(v2?.cookies);
      if (cookies.length > 0) {
        obj[v1] = {
          cookies: cookies,
          updatedAt: String(v2?.updatedAt ?? "")
        };
      }
    }
    return obj;
  } catch {
    return {};
  }
}
function writeCookieStore(arg1, arg2) {
  writeFileAtomic(getCookiePath(arg1), JSON.stringify(arg2, null, 2), 384);
}
function loadGithubCookies(arg1) {
  const loadcookiestoreResult = loadCookieStore(arg1);
  const obj = {};
  for (const [v1, v2] of Object.entries(loadcookiestoreResult)) {
    obj[v1] = v2.cookies;
  }
  return obj;
}
function loadGithubCookiesFor(arg1, arg2) {
  return loadCookieStore(arg1)[arg2.trim().toLowerCase()]?.cookies ?? [];
}
function saveGithubCookies(arg1, arg2) {
  const loadcookiestoreResult = loadCookieStore(arg1);
  let v3 = false;
  const toisostringResult = new Date().toISOString();
  for (const [v1, cookies] of Object.entries(arg2)) {
    const tolowercaseResult = v1.trim().toLowerCase();
    if (!tolowercaseResult || !Array.isArray(cookies) || cookies.length === 0) {
      continue;
    }
    loadcookiestoreResult[tolowercaseResult] = {
      cookies: sanitizeCookies(cookies),
      updatedAt: toisostringResult
    };
    v3 = true;
  }
  if (v3) {
    writeCookieStore(arg1, loadcookiestoreResult);
  }
}
function clearGithubCookiesFor(arg1, arg2) {
  const loadcookiestoreResult = loadCookieStore(arg1);
  const tolowercaseResult = arg2.trim().toLowerCase();
  if (loadcookiestoreResult[tolowercaseResult]) {
    delete loadcookiestoreResult[tolowercaseResult];
    writeCookieStore(arg1, loadcookiestoreResult);
  }
}
module.exports = {
  loadGithubCookies: loadGithubCookies,
  loadGithubCookiesFor: loadGithubCookiesFor,
  saveGithubCookies: saveGithubCookies,
  clearGithubCookiesFor: clearGithubCookiesFor
};