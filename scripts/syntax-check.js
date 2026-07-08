#!/usr/bin/env node
// Syntax-checks every .js in the project (excludes node_modules and third-party min files).
const { execSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "out", "scripts"]);
const SKIP_FILES = new Set(["qrcode.min.js"]); // third-party minified

function walk(dir, acc) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) {
      if (!SKIP_DIRS.has(name)) walk(p, acc);
    } else if (name.endsWith(".js") && !SKIP_FILES.has(name)) {
      acc.push(p);
    }
  }
  return acc;
}

const files = walk(root, []);
let fail = 0;
for (const f of files) {
  try {
    execSync(`node --check "${f}"`, { stdio: "pipe" });
  } catch (e) {
    fail++;
    console.error("SYNTAX FAIL:", path.relative(root, f));
    console.error(String(e.stderr || e.message).split("\n").slice(0, 3).join("\n"));
  }
}
console.log(`\nchecked ${files.length} files, ${fail} failed`);
process.exit(fail ? 1 : 0);
