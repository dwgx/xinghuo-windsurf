'use strict';

function registrableDomain(host) {
  const replaceResult = (host || "").toLowerCase().replace(/\.$/, "");
  const filterResult = replaceResult.split(".").filter(Boolean);
  if (filterResult.length <= 2) {
    return replaceResult;
  }
  return filterResult.slice(-2).join(".");
}
class CookieJar {
  constructor() {
    this.store = new Map();
  }
  setFromResponse(arg1, setCookie) {
    if (!setCookie || setCookie.length === 0) {
      return;
    }
    const reqHost = new URL(arg1).hostname;
    for (const v1 of setCookie) {
      const splitResult = v1.split(";");
      const trimResult = (splitResult[0] || "").trim();
      const indexofResult = trimResult.indexOf("=");
      if (indexofResult <= 0) {
        continue;
      }
      const trimResult2 = trimResult.slice(0, indexofResult).trim();
      const trimResult3 = trimResult.slice(indexofResult + 1).trim();
      let v12 = reqHost;
      for (const v13 of splitResult.slice(1)) {
        const [splitResult2, splitResult3] = v13.split("=");
        if ((splitResult2 || "").trim().toLowerCase() === "domain" && splitResult3) {
          v12 = splitResult3.trim().replace(/^\./, "");
        }
      }
      const registrabledomainResult = registrableDomain(v12);
      let getResult = this.store.get(registrabledomainResult);
      if (!getResult) {
        getResult = new Map();
        this.store.set(registrabledomainResult, getResult);
      }
      if (trimResult3 === "") {
        getResult.delete(trimResult2);
      } else {
        getResult.set(trimResult2, trimResult3);
      }
    }
  }
  cookieHeader(arg1) {
    const registrabledomainResult = registrableDomain(new URL(arg1).hostname);
    const getResult = this.store.get(registrabledomainResult);
    if (!getResult || getResult.size === 0) {
      return "";
    }
    return [...getResult.entries()].map(([arg12, arg2]) => arg12 + "=" + arg2).join("; ");
  }
  list(arg1) {
    const registrabledomainResult = registrableDomain(new URL(arg1).hostname);
    const getResult = this.store.get(registrabledomainResult);
    if (!getResult) {
      return [];
    }
    return [...getResult.entries()].map(([arg12, arg2]) => ({
      name: arg12,
      value: arg2
    }));
  }
  setCookies(arg1, cookies) {
    const registrabledomainResult = registrableDomain(new URL(arg1).hostname);
    let getResult = this.store.get(registrabledomainResult);
    if (!getResult) {
      getResult = new Map();
      this.store.set(registrabledomainResult, getResult);
    }
    for (const v1 of cookies) {
      if (!v1 || !v1.name) {
        continue;
      }
      if (v1.value === "") {
        getResult.delete(v1.name);
      } else {
        getResult.set(v1.name, v1.value);
      }
    }
  }
}
module.exports = {
  registrableDomain: registrableDomain,
  CookieJar: CookieJar
};