#!/usr/bin/env node
// Puts one version number everywhere a release needs it, so none is forgotten:
// package.json, VERSION in public/sw.js, and every ?v= in public/*.html and public/js/*.js
// (the ?v= makes browsers fetch the new file instead of a saved old one).
//
//   node tools/bump-version.js 1.47.0   change them all to 1.47.0
//   node tools/bump-version.js --check  list any that don't match package.json (nothing changed)
//
// The words for the release (CHANGELOG.md and VERSION_HISTORY in public/js/options.js) are still
// written by hand; --check says if they're missing. Vendored files in public/js/vendor are left alone.
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const VERSION_RE = /^\d+\.\d+\.\d+$/;

/** Every file that carries a version stamp, as paths relative to the repository. */
function stampedFiles(root = ROOT) {
  const list = (dir, ext) => fs.readdirSync(path.join(root, dir))
    .filter((f) => f.endsWith(ext)).sort().map((f) => `${dir}/${f}`);
  return ["public/sw.js", ...list("public", ".html"), ...list("public/js", ".js").filter((f) => f !== "public/sw.js")];
}

/** The version stamps in one file's text: [{ version, at }] (at = character position). */
function findStamps(text, file = "") {
  const out = [];
  for (const m of text.matchAll(/\?v=(\d+\.\d+\.\d+)/g)) out.push({ version: m[1], at: m.index });
  if (file.endsWith("sw.js")) for (const m of text.matchAll(/const VERSION = "([^"]*)"/g)) out.push({ version: m[1], at: m.index });
  return out;
}

/** The text with every stamp changed to the new version. */
function restamp(text, version, file = "") {
  if (!VERSION_RE.test(version)) throw new Error(`"${version}" isn't a version like 1.47.0`);
  let out = text.replace(/\?v=\d+\.\d+\.\d+/g, `?v=${version}`);
  if (file.endsWith("sw.js")) out = out.replace(/const VERSION = "[^"]*"/g, `const VERSION = "${version}"`);
  return out;
}

const lineOf = (text, at) => text.slice(0, at).split("\n").length;

/** Everything that doesn't match package.json's version, as plain sentences. Empty when all is well. */
function check(root = ROOT) {
  const { version } = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const problems = [];
  for (const rel of stampedFiles(root)) {
    const text = fs.readFileSync(path.join(root, rel), "utf8");
    for (const s of findStamps(text, rel)) {
      if (s.version !== version) problems.push(`${rel} line ${lineOf(text, s.at)} says ${s.version}, not ${version}`);
    }
  }
  const sw = fs.readFileSync(path.join(root, "public/sw.js"), "utf8");
  if (!/const VERSION = "/.test(sw)) problems.push("public/sw.js has no VERSION line");
  const options = fs.readFileSync(path.join(root, "public/js/options.js"), "utf8");
  const first = options.match(/const VERSION_HISTORY = \[\s*\["([^"]+)"/);
  if (!first || first[1] !== version) {
    problems.push(`VERSION_HISTORY in public/js/options.js starts with ${first ? first[1] : "nothing"}, not ${version}`);
  }
  const changelog = fs.readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
  if (!new RegExp(`^## ${version.replace(/\./g, "\\.")} `, "m").test(changelog)) {
    problems.push(`CHANGELOG.md has no "## ${version} (date)" heading`);
  }
  return problems;
}

/** Change every stamp (and package.json) to the new version. Returns the files changed. */
function bump(version, root = ROOT) {
  if (!VERSION_RE.test(version)) throw new Error(`"${version}" isn't a version like 1.47.0`);
  const changed = [];
  const pkgPath = path.join(root, "package.json");
  const pkg = fs.readFileSync(pkgPath, "utf8");
  const newPkg = pkg.replace(/("version":\s*")[^"]*(")/, `$1${version}$2`);
  if (newPkg !== pkg) { fs.writeFileSync(pkgPath, newPkg); changed.push("package.json"); }
  for (const rel of stampedFiles(root)) {
    const p = path.join(root, rel);
    const text = fs.readFileSync(p, "utf8");
    const out = restamp(text, version, rel);
    if (out !== text) { fs.writeFileSync(p, out); changed.push(rel); }
  }
  return changed;
}

if (require.main === module) {
  const arg = process.argv[2];
  if (arg === "--check") {
    const problems = check();
    if (problems.length) { console.log(problems.join("\n")); process.exit(1); }
    console.log("All version stamps match package.json.");
  } else if (arg && VERSION_RE.test(arg)) {
    const changed = bump(arg);
    console.log(changed.length ? `Changed to ${arg}:\n  ${changed.join("\n  ")}` : `Everything already says ${arg}.`);
    const left = check();
    if (left.length) console.log(`\nStill to do by hand:\n  ${left.join("\n  ")}`);
  } else {
    console.log("Usage: node tools/bump-version.js 1.47.0   (or --check)");
    process.exit(arg ? 1 : 0);
  }
}

module.exports = { stampedFiles, findStamps, restamp, check, bump };
