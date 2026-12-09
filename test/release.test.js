// Release tidiness: every version stamp matches package.json, so a release can't half-happen
// (1.46.1 went out with sw.js, help.html and About this build still on 1.46.0).
"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const bv = require("../tools/bump-version.js");

test("every version stamp, About this build and the changelog match package.json", () => {
  assert.deepEqual(bv.check(), []);
});

test("restamp changes ?v= everywhere and VERSION only in sw.js", () => {
  const html = '<link href="/style.css?v=1.7.0"><script src="/js/a.js?v=1.46.0"></script>';
  assert.equal(bv.restamp(html, "1.47.0", "public/index.html"),
    '<link href="/style.css?v=1.47.0"><script src="/js/a.js?v=1.47.0"></script>');
  const sw = 'const VERSION = "1.46.0";\nconst CACHE = `bandwatch-${VERSION}`;';
  assert.equal(bv.restamp(sw, "1.47.0", "public/sw.js"), 'const VERSION = "1.47.0";\nconst CACHE = `bandwatch-${VERSION}`;');
  const js = 'const VERSION = "x"; new Worker("/js/w.js?v=1.0.0")';
  assert.equal(bv.restamp(js, "1.47.0", "public/js/other.js"), 'const VERSION = "x"; new Worker("/js/w.js?v=1.47.0")');
  assert.throws(() => bv.restamp(html, "1.47", "x.html"), /isn't a version/);
  assert.throws(() => bv.restamp(html, "1.47.0; rm", "x.html"), /isn't a version/);
});

test("findStamps finds each stamp once", () => {
  const s = bv.findStamps('a?v=1.2.3 b?v=4.5.6\nconst VERSION = "7.8.9";', "public/sw.js");
  assert.deepEqual(s.map((x) => x.version), ["1.2.3", "4.5.6", "7.8.9"]);
  assert.deepEqual(bv.findStamps("no stamps ?v=abc here", "x.html"), []);
});

test("bump on a pretend copy: changes the stamps, leaves vendor alone, and check says what's left by hand", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "bw-bump-"));
  const w = (rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
  w("package.json", '{\n  "name": "band-watch",\n  "version": "1.46.1"\n}\n');
  w("public/sw.js", 'const VERSION = "1.46.0";\n');
  w("public/index.html", '<script src="/js/a.js?v=1.46.1"></script>\n');
  w("public/help.html", '<link href="/style.css?v=1.46.0">\n');
  w("public/js/a.js", 'new Worker("/js/b.js?v=1.8.0");\n');
  w("public/js/options.js", 'const VERSION_HISTORY = [\n  ["1.46.1", "x"],\n];\n');
  w("public/js/vendor/lib.js", 'import "/x.js?v=0.0.1";\n');
  w("CHANGELOG.md", "# What's new\n\n## 1.46.1 (3 Dec 2026)\n");

  // Before: three stale stamps, words in place.
  const before = bv.check(root);
  assert.equal(before.length, 3, before.join("\n"));
  assert.match(before.join("\n"), /public\/sw\.js line 1 says 1\.46\.0, not 1\.46\.1/);
  assert.match(before.join("\n"), /public\/js\/a\.js line 1 says 1\.8\.0/);

  // Bump to the same version mends the stamps.
  assert.deepEqual(bv.bump("1.46.1", root).sort(), ["public/help.html", "public/js/a.js", "public/sw.js"]);
  assert.deepEqual(bv.check(root), []);

  // A new version: stamps and package.json move, the words are left for a person to write.
  bv.bump("1.47.0", root);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version, "1.47.0");
  assert.equal(fs.readFileSync(path.join(root, "public/sw.js"), "utf8"), 'const VERSION = "1.47.0";\n');
  assert.equal(fs.readFileSync(path.join(root, "public/js/vendor/lib.js"), "utf8"), 'import "/x.js?v=0.0.1";\n');
  const left = bv.check(root);
  assert.equal(left.length, 2, left.join("\n"));
  assert.match(left[0], /VERSION_HISTORY .* starts with 1\.46\.1, not 1\.47\.0/);
  assert.match(left[1], /CHANGELOG\.md has no "## 1\.47\.0 \(date\)" heading/);
  fs.rmSync(root, { recursive: true, force: true });
});
