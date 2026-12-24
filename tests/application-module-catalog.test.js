"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { defineApplicationModule } = require("../core/application-module.js");
const {
  createApplicationModuleCatalog
} = require("../core/application-module-catalog.js");

test("application module catalog resolves capabilities independently of registration order", async () => {
  const catalog = createApplicationModuleCatalog({
    capabilities: { "platform.clock": () => "2026-07-31T00:00:00.000Z" }
  });
  catalog.register(defineApplicationModule({
    name: "consumer",
    version: "1",
    requires: ["example.query", "platform.clock"],
    provides: ["example.command"],
    create: ({ "example.query": query, "platform.clock": clock }) => ({
      capabilities: {
        "example.command": () => ({ value: query(), at: clock() })
      },
      contributions: { health: { status: "ok" } }
    })
  }));
  catalog.register(defineApplicationModule({
    name: "provider",
    version: "1",
    provides: ["example.query"],
    create: () => ({ capabilities: { "example.query": () => "ready" } })
  }));

  await catalog.start();

  assert.deepEqual(catalog.getCapability("example.command")(), {
    value: "ready",
    at: "2026-07-31T00:00:00.000Z"
  });
  assert.deepEqual(catalog.listContributions("health"), [{
    module: "consumer",
    value: { status: "ok" }
  }]);
  assert.deepEqual(catalog.describe().map((item) => [item.name, item.status]), [
    ["consumer", "started"],
    ["provider", "started"]
  ]);
});

test("application module catalog reports missing capabilities with the consumer name", async () => {
  const catalog = createApplicationModuleCatalog();
  catalog.register(defineApplicationModule({
    name: "needs-search",
    version: "1",
    requires: ["platform.search"],
    create: () => ({})
  }));

  await assert.rejects(
    catalog.start(),
    /Application module "needs-search" requires missing capability "platform.search"/
  );
});

test("application module catalog rejects duplicate modules and capability providers", () => {
  const first = defineApplicationModule({
    name: "first",
    version: "1",
    provides: ["example.query"],
    create: () => ({ capabilities: { "example.query": () => null } })
  });
  const catalog = createApplicationModuleCatalog();
  catalog.register(first);
  assert.throws(() => catalog.register(first), /already registered/);
  assert.throws(() => catalog.register(defineApplicationModule({
    name: "second",
    version: "1",
    provides: ["example.query"],
    create: () => ({ capabilities: { "example.query": () => null } })
  })), /already provided by module "first"/);

  const rootCatalog = createApplicationModuleCatalog({
    capabilities: { "platform.clock": () => new Date() }
  });
  assert.throws(() => rootCatalog.register(defineApplicationModule({
    name: "clock-replacement",
    version: "1",
    provides: ["platform.clock"],
    create: () => ({ capabilities: { "platform.clock": () => null } })
  })), /already provided by the composition root/);
});

test("application module catalog detects module dependency cycles", async () => {
  const catalog = createApplicationModuleCatalog();
  catalog.register(defineApplicationModule({
    name: "alpha",
    version: "1",
    requires: ["beta.value"],
    provides: ["alpha.value"],
    create: () => ({ capabilities: { "alpha.value": true } })
  }));
  catalog.register(defineApplicationModule({
    name: "beta",
    version: "1",
    requires: ["alpha.value"],
    provides: ["beta.value"],
    create: () => ({ capabilities: { "beta.value": true } })
  }));

  await assert.rejects(catalog.start(), /alpha -> beta -> alpha/);
});

test("application module catalog omits unavailable optional capabilities", async () => {
  const catalog = createApplicationModuleCatalog();
  catalog.register(defineApplicationModule({
    name: "optional-audit",
    version: "1",
    optional: ["platform.audit"],
    provides: ["example.audit-state"],
    create: (context) => ({
      capabilities: { "example.audit-state": "platform.audit" in context }
    })
  }));

  await catalog.start();
  assert.equal(catalog.getCapability("example.audit-state"), false);
});

test("application modules cannot access or return undeclared capabilities", async () => {
  const undeclaredAccess = createApplicationModuleCatalog({
    capabilities: { "platform.clock": () => new Date() }
  });
  undeclaredAccess.register(defineApplicationModule({
    name: "bad-reader",
    version: "1",
    provides: [],
    create: (context) => {
      context["platform.clock"];
      return {};
    }
  }));
  await assert.rejects(undeclaredAccess.start(), /accessed undeclared capability/);

  const undeclaredOutput = createApplicationModuleCatalog();
  undeclaredOutput.register(defineApplicationModule({
    name: "bad-provider",
    version: "1",
    provides: [],
    create: () => ({ capabilities: { "hidden.value": true } })
  }));
  await assert.rejects(undeclaredOutput.start(), /returned undeclared capabilities/);
});

test("application module disposal runs in reverse startup order", async () => {
  const disposed = [];
  const catalog = createApplicationModuleCatalog();
  catalog.register(defineApplicationModule({
    name: "consumer",
    version: "1",
    requires: ["provider.value"],
    create: () => ({ dispose: () => disposed.push("consumer") })
  }));
  catalog.register(defineApplicationModule({
    name: "provider",
    version: "1",
    provides: ["provider.value"],
    create: () => ({
      capabilities: { "provider.value": true },
      dispose: () => disposed.push("provider")
    })
  }));

  await catalog.start();
  await catalog.dispose();
  assert.deepEqual(disposed, ["consumer", "provider"]);
  assert.throws(() => catalog.getCapability("provider.value"), /is not available/);
});

test("application module definitions validate stable disjoint capability declarations", () => {
  assert.throws(() => defineApplicationModule({ name: "Bad Name", version: "1", create() {} }), /stable lowercase/);
  assert.throws(() => defineApplicationModule({ name: "valid", create() {} }), /requires a version/);
  assert.throws(() => defineApplicationModule({
    name: "valid",
    version: "1",
    requires: ["same.value"],
    optional: ["same.value"],
    create() {}
  }), /required and optional/);
});
