"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { composeApplicationModules } = require("../core/application-composition.js");
const { defineApplicationModule } = require("../core/application-module.js");

test("server and worker composition roots can share one module bootstrap", async () => {
  const catalog = await composeApplicationModules({
    capabilities: { "platform.clock": { now: () => 42 } },
    modules: [defineApplicationModule({
      name: "sample",
      version: "1",
      requires: ["platform.clock"],
      provides: ["sample.service"],
      create: (context) => ({
        capabilities: {
          "sample.service": { read: () => context["platform.clock"].now() }
        }
      })
    })]
  });

  assert.equal(catalog.getCapability("sample.service").read(), 42);
  assert.equal(catalog.describe()[0].status, "started");
});

test("application composition validates its module list", async () => {
  await assert.rejects(() => composeApplicationModules({ modules: {} }), /must be an array/);
});
