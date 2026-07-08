'use strict';

const ATTR_RE = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
function parseAttrs(arg1) {
  const obj = {};
  let v2;
  ATTR_RE.lastIndex = 0;
  while ((v2 = ATTR_RE.exec(arg1)) !== null) {
    const tolowercaseResult = v2[1].toLowerCase();
    const v1 = v2[3] ?? v2[4] ?? v2[5] ?? "";
    obj[tolowercaseResult] = v1;
  }
  return obj;
}
function htmlUnescape(arg1) {
  return arg1.replace(/&#x([0-9a-fA-F]+);/g, (arg12, arg2) => String.fromCodePoint(parseInt(arg2, 16))).replace(/&#(\d+);/g, (arg12, arg2) => String.fromCodePoint(parseInt(arg2, 10))).replace(/&quot;/g, "\"").replace(/&#39;/g, "'").replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}
function parseForms(arg1) {
  const arr = [];
  const v2 = /<form\b([^>]*)>/gi;
  let v3;
  while ((v3 = v2.exec(arg1)) !== null) {
    const parseattrsResult = parseAttrs(v3[1]);
    const lastindex = v2.lastIndex;
    const closeIdx = arg1.toLowerCase().indexOf("</form>", lastindex);
    const v1 = closeIdx === -1 ? arg1.slice(lastindex) : arg1.slice(lastindex, closeIdx);
    const obj = {};
    const v22 = /<(input|button)\b([^>]*?)\/?>/gi;
    let v32;
    while ((v32 = v22.exec(v1)) !== null) {
      const parseattrsResult2 = parseAttrs(v32[2]);
      const name = parseattrsResult2.name;
      if (!name) {
        continue;
      }
      const v12 = parseattrsResult2.value !== undefined && parseattrsResult2.value !== "";
      if (!(name in obj) || v12) {
        obj[name] = htmlUnescape(parseattrsResult2.value ?? "");
      }
    }
    arr.push({
      action: htmlUnescape(parseattrsResult.action ?? ""),
      method: (parseattrsResult.method || "get").toLowerCase(),
      inputs: obj
    });
  }
  return arr;
}
function findForm(arg1, arg2 = {}) {
  for (const v1 of parseForms(arg1)) {
    if (arg2.actionContains !== undefined && !v1.action.includes(arg2.actionContains)) {
      continue;
    }
    if (arg2.hasField !== undefined && !(arg2.hasField in v1.inputs)) {
      continue;
    }
    return v1;
  }
  return null;
}
function otpFieldName(arg1) {
  const filterResult = Object.keys(arg1).filter(arg12 => arg12.toLowerCase().includes("otp"));
  if (filterResult.length === 0) {
    return null;
  }
  for (const v1 of ["app_otp", "otp"]) {
    if (filterResult.includes(v1)) {
      return v1;
    }
  }
  return filterResult[0];
}
module.exports = {
  htmlUnescape: htmlUnescape,
  parseForms: parseForms,
  findForm: findForm,
  otpFieldName: otpFieldName
};