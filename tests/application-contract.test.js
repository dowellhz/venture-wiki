"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { defineApplicationModule } = require("../core/application-module.js");
const {
  createApplicationModuleCatalog
} = require("../core/application-module-catalog.js");
const {
  defineApplicationContract
} = require("../core/contracts/application-contract.js");

test("application contracts normalize versioned command, query, event, worker, and health declarations", () => {
  const definitions = [
    { kind: "command", name: "entry.publish", version: 1, role: "handles" },
    { kind: "query", name: "entry.detail", version: 1, role: "handles" },
    { kind: "event", name: "entry.published", version: 1, role: "publishes" },
    { kind: "worker", name: "entry.publisher", version: 1, role: "runs" },
    { kind: "health", name: "entry.runtime", version: 1, role: "reports" }
  ];

  assert.deepEqual(definitions.map(defineApplicationContract), definitions.map((item) => ({
    ...item,
    schemaId: `${item.name}.v1`
  })));
});

test("application contract declarations reject unstable identifiers, versions, and roles", () => {
  assert.throws(() => defineApplicationContract({
    kind: "command", name: "Entry Publish", version: 1, role: "handles"
  }), /stable lowercase/);
  assert.throws(() => defineApplicationContract({
    kind: "query", name: "entry.detail", version: 0, role: "handles"
  }), /positive integer/);
  assert.throws(() => defineApplicationContract({
    kind: "event", name: "entry.published", version: 1, role: "handles"
  }), /invalid event role/);
});

test("catalog describes module contracts and permits multiple event subscribers", () => {
  const catalog = createApplicationModuleCatalog();
  catalog.register(moduleDefinition("entry", [
    contract("command", "entry.publish", "handles"),
    contract("event", "entry.published", "publishes")
  ]));
  catalog.register(moduleDefinition("search", [
    contract("event", "entry.published", "subscribes")
  ]));
  catalog.register(moduleDefinition("delivery", [
    contract("event", "entry.published", "subscribes")
  ]));

  assert.deepEqual(catalog.describeContracts().map((item) => [item.module, item.name, item.role]), [
    ["entry", "entry.publish", "handles"],
    ["entry", "entry.published", "publishes"],
    ["delivery", "entry.published", "subscribes"],
    ["search", "entry.published", "subscribes"]
  ]);
  assert.equal(catalog.describe()[0].contracts.length, 2);
});

test("catalog rejects duplicate exclusive contract owners", () => {
  const catalog = createApplicationModuleCatalog();
  catalog.register(moduleDefinition("entry", [contract("command", "entry.publish", "handles")]));
  assert.throws(
    () => catalog.register(moduleDefinition("admin", [contract("command", "entry.publish", "handles")])),
    /already owned by module "entry"/
  );
});

test("catalog rejects incompatible schemas for the same contract version", () => {
  const catalog = createApplicationModuleCatalog();
  catalog.register(moduleDefinition("entry", [{
    ...contract("event", "entry.published", "publishes"),
    schemaId: "entry.published.schema-v1"
  }]));
  assert.throws(() => catalog.register(moduleDefinition("search", [{
    ...contract("event", "entry.published", "subscribes"),
    schemaId: "entry.published.other-v1"
  }])), /incompatible schema/);
});

test("two independently assembled modules communicate through a versioned contract handler", async () => {
  const catalog = createApplicationModuleCatalog();
  catalog.register(defineApplicationModule({
    name: "entry",
    version: "1",
    contracts: [contract("query", "entry.detail", "handles")],
    create: () => ({
      contractHandlers: [{
        kind: "query",
        name: "entry.detail",
        version: 1,
        handler: ({ entryId }) => ({ entryId, title: "示例企业", revision: 2 })
      }]
    })
  }));
  catalog.register(moduleDefinition("qa", [contract("query", "entry.detail", "calls")]));
  await catalog.start();

  assert.deepEqual(await catalog.executeContract({
    kind: "query",
    name: "entry.detail",
    version: 1,
    message: { entryId: "entry_1" }
  }), { entryId: "entry_1", title: "示例企业", revision: 2 });
  assert.deepEqual(catalog.describeContractHandlers(), [{
    contract: "query:entry.detail:v1",
    module: "entry"
  }]);
});

test("contract execution keeps transient execution context outside the message", async () => {
  const catalog = createApplicationModuleCatalog();
  catalog.register(defineApplicationModule({
    name: "entry",
    version: "1",
    contracts: [contract("command", "entry.regenerate", "handles")],
    create: () => ({
      contractHandlers: [{
        kind: "command",
        name: "entry.regenerate",
        version: 1,
        handler: (message, context) => ({ entryId: message.entryId, traceId: context.traceId })
      }]
    })
  }));
  await catalog.start();

  assert.deepEqual(await catalog.executeContract({
    kind: "command",
    name: "entry.regenerate",
    version: 1,
    message: { entryId: "entry_1" },
    context: { traceId: "trace_1" }
  }), { entryId: "entry_1", traceId: "trace_1" });
});

test("module instances cannot bind handlers they did not declare", async () => {
  const catalog = createApplicationModuleCatalog();
  catalog.register(defineApplicationModule({
    name: "entry",
    version: "1",
    create: () => ({
      contractHandlers: [{
        kind: "query", name: "entry.detail", version: 1, handler: () => null
      }]
    })
  }));
  await assert.rejects(catalog.start(), /bound undeclared handler/);
});

function moduleDefinition(name, contracts) {
  return defineApplicationModule({ name, version: "1", contracts, create: () => ({}) });
}

function contract(kind, name, role) {
  return { kind, name, version: 1, role };
}
