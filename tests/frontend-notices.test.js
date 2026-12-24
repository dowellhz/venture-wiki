"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

test("notices represent code shipped in browser bundles including nested and scoped dependencies", async () => {
  const { bundledPackages } = await import("../scripts/frontend-notices.mjs");
  const live = { bytesInOutput: 1 };
  assert.deepEqual(bundledPackages({ bundle: { inputs: {
    "frontend/app.js": live,
    "node_modules/@test/core/a.js": live,
    "node_modules/@test/core/b.js": live,
    "node_modules/a/node_modules/b/main.js": live,
    "node_modules/unused/main.js": { bytesInOutput: 0 }
  } } }), ["node_modules/@test/core", "node_modules/a/node_modules/b"]);
});

test("retain copyright, alternate license and notice texts, refuse missing terms", async () => {
  const { packageNotice } = await import("../scripts/frontend-notices.mjs");
  const files = {
    "lib/package.json": JSON.stringify({ name: "lib", version: "1", license: "MIT" }),
    "lib/LICENSE-MIT.txt": "Copyright notice",
    "lib/NOTICE": "Authors"
  };
  const io = { readFileSync: name => files[name], readdirSync: () => ["NOTICE", "LICENSE-MIT.txt"] };
  assert.match(packageNotice("lib", io), /Copyright notice\n\nAuthors/);
  assert.throws(() => packageNotice("lib", { ...io, readdirSync: () => ["NOTICE"] }), /Missing license/);
});
