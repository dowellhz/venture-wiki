"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const { APPLICATION_DOMAIN_MANIFEST } = require("../core/application-domain-manifest.js");

test("all ten logical domains have one versioned Application Module entry point", () => {
  assert.equal(APPLICATION_DOMAIN_MANIFEST.length, 10);
  assert.equal(new Set(APPLICATION_DOMAIN_MANIFEST.map((item) => item.logicalDomain)).size, 10);
  assert.equal(new Set(APPLICATION_DOMAIN_MANIFEST.map((item) => item.moduleName)).size, 10);

  for (const item of APPLICATION_DOMAIN_MANIFEST) {
    const exports = require(path.resolve(__dirname, item.entrypoint));
    assert.equal(typeof exports[item.factory], "function", `${item.logicalDomain} factory`);
    const definition = exports[item.factory]();
    assert.equal(definition.name, item.moduleName, `${item.logicalDomain} module name`);
    assert.match(definition.version, /^\d+$/, `${item.logicalDomain} version`);
    assert.ok(definition.contracts.length > 0, `${item.logicalDomain} public contracts`);
  }
});
