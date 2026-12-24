const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

test("static shell renders core wiki type filters before app hydration", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const match = html.match(/<div id="typeFilters" class="filter-list">([\s\S]*?)<\/nav>\s*<nav class="nav-stack nav-secondary"/);
  assert.ok(match);
  const types = Array.from(match[1].matchAll(/data-type="([^"]+)"/g)).map((item) => item[1]);
  assert.deepEqual(types, ["公司", "人物", "行业", "速递"]);
});

test("static shell places overseas as a full-size directory navigation item", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const companyIndex = html.indexOf('data-type="公司"');
  const usIndex = html.indexOf('class="nav-item directory-nav-item"');
  const personIndex = html.indexOf('data-type="人物"');
  const industryIndex = html.indexOf('data-type="行业"');
  assert.ok(companyIndex > 0);
  assert.ok(usIndex > companyIndex);
  assert.ok(personIndex > usIndex);
  assert.ok(industryIndex > personIndex);
  assert.match(html, /<button class="nav-item directory-nav-item"[^>]*data-view="us">[\s\S]*<span>海外<\/span>/);
  assert.match(html, /data-view="us">\s*<svg[^>]*><circle cx="12" cy="12" r="9"\/><path d="M3 12h18"\/>/);
  assert.doesNotMatch(html, /data-view="us">\s*<svg[^>]*><path d="M4 21V8l7-4 7 4v13"/);
  assert.doesNotMatch(html, /class="nav-us|data-view="us-radar"/);
  assert.match(html, /<div id="secondaryTypeFilters" class="filter-list">[\s\S]*data-type="人物"[\s\S]*data-type="行业"/);
});

test("static shell places fixed legal navigation below express wiki type before secondary actions", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const expressIndex = html.indexOf('data-type="速递"');
  const legalIndex = html.indexOf('data-view="legal"');
  const secondaryIndex = html.indexOf('class="nav-stack nav-secondary"');
  assert.ok(expressIndex > 0);
  assert.ok(legalIndex > expressIndex);
  assert.ok(secondaryIndex > legalIndex);
  assert.match(html, /<div class="nav-legal nav-legal-inline"[\s\S]*data-view="legal"/);
  assert.match(html, /data-view="legal">\s*<svg[^>]*><path d="m16 16 3-8 3 8/);
  assert.doesNotMatch(html, /data-view="legal">\s*<svg[^>]*><path d="M6 3h12v18H6Z"/);
  assert.match(html, /<section id="view-legal" class="view">[\s\S]*id="legalDocumentView"/);
});

test("static shell distinguishes system users from person entries", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const userNavigation = html.match(/data-view="user">([\s\S]*?)<span>用户<\/span>/)?.[1] || "";

  assert.match(userNavigation, /M22 21v-2a4 4 0 0 0-3-3\.87/);
  assert.doesNotMatch(userNavigation, /M19 8v6/);
});

test("static shell uses compact sliders for configuration", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const adminNavigation = html.match(/data-view="admin"[^>]*>([\s\S]*?)<span>配置<\/span>/)?.[1] || "";

  assert.match(adminNavigation, /M21 4h-7M10 4H3/);
  assert.doesNotMatch(adminNavigation, /M12 15\.5a3\.5 3\.5/);
});

test("static shell omits relationship review from admin configuration", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");

  assert.doesNotMatch(html, /relationCandidatePanel/);
  assert.doesNotMatch(html, /关系审核|关系质量/);
});

test("static shell loads the generated frontend bundle without blocking parsing", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const meta = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "vendor", "frontend-shell-bundle.meta.json"), "utf8"));
  const styles = Array.from(html.matchAll(/<link([^>]*)href="([^"]+)"[^>]*>/g))
    .map((match) => ({ attrs: match[1], href: match[2] }));
  const scripts = Array.from(html.matchAll(/<script([^>]*)src="([^"]+)"[^>]*><\/script>/g))
    .map((match) => ({ attrs: match[1], src: match[2] }));

  assert.ok(styles.some((style) => style.href === `./styles.css?v=${meta.assets.styles.version}`));
  assert.deepEqual(scripts.map((script) => script.src), [`./vendor/frontend-shell-bundle.js?v=${meta.assets.frontendShellBundle.version}`]);
  assert.equal(scripts.every((script) => /\bdefer\b/.test(script.attrs)), true);
});
