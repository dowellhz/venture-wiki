const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");

test("admin-only navigation is hidden in initial HTML to prevent permission flicker", () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");

  for (const view of ["admin", "radar", "status"]) {
    assert.match(
      html,
      new RegExp(`<button[^>]*data-view="${view}"[^>]*hidden[^>]*aria-hidden="true"`),
      `${view} should be hidden before authentication completes`
    );
  }
  assert.doesNotMatch(html, /data-view="us-radar"/);
});

test("overseas settings is rendered only through the administrator gate", () => {
  const source = fs.readFileSync(path.join(root, "frontend/us-company/view-directory-renderer.js"), "utf8");

  assert.match(source, /showSettings \? `<button[^>]*data-view="us-radar"/);
  assert.doesNotMatch(source, /data-view="us-radar"[^>]*hidden/);
});
