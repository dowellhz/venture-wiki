const test = require("node:test");
const assert = require("node:assert/strict");
const { ServiceContainer, createServiceContainer } = require("../shared/service-container.js");

test("ServiceContainer resolves dependencies lazily and caches instances", () => {
  const calls = [];
  const container = createServiceContainer()
    .register("config", () => {
      calls.push("config");
      return { prefix: "svc" };
    })
    .register("service", ({ config }) => {
      calls.push("service");
      return { name: `${config.prefix}:ready` };
    }, ["config"]);

  assert.deepEqual(calls, []);
  assert.deepEqual(container.get("service"), { name: "svc:ready" });
  assert.equal(container.get("service"), container.get("service"));
  assert.deepEqual(calls, ["config", "service"]);
});

test("ServiceContainer detects missing and circular dependencies", () => {
  const missing = createServiceContainer().register("service", () => ({}), ["db"]);
  assert.throws(() => missing.get("service"), /Service "db" not registered/);

  const circular = createServiceContainer()
    .register("a", () => ({}), ["b"])
    .register("b", () => ({}), ["c"])
    .register("c", () => ({}), ["a"]);
  assert.throws(() => circular.get("a"), /Circular service dependency: a -> b -> c -> a/);
});

test("ServiceContainer can replace dependencies with registered mock values", () => {
  function createMessageService({ store }) {
    return {
      async save(message) {
        return store.write({ message });
      }
    };
  }

  const writes = [];
  const mockStore = {
    write: async (record) => {
      writes.push(record);
      return { ok: true, id: "mock_1" };
    }
  };

  const container = new ServiceContainer()
    .registerValue("store", mockStore)
    .register("messageService", createMessageService, ["store"]);

  return container.get("messageService").save("hello").then((result) => {
    assert.deepEqual(result, { ok: true, id: "mock_1" });
    assert.deepEqual(writes, [{ message: "hello" }]);
  });
});

test("ServiceContainer can wire a complex service with mock collaborators", async () => {
  function createWorkflowService({ repository, analyzer, auditLog }) {
    return {
      async approve(id) {
        const draft = await repository.readDraft(id);
        const analysis = await analyzer.analyze(draft);
        await repository.publish({ ...draft, analysis });
        auditLog.push({ type: "approved", id });
        return analysis;
      }
    };
  }

  const published = [];
  const auditLog = [];
  const container = createServiceContainer()
    .registerValue("repository", {
      readDraft: async (id) => ({ id, title: "Mock draft" }),
      publish: async (entry) => published.push(entry)
    })
    .registerValue("analyzer", {
      analyze: async (draft) => ({ score: draft.title.length })
    })
    .registerValue("auditLog", auditLog)
    .register("workflowService", createWorkflowService, ["repository", "analyzer", "auditLog"]);

  assert.deepEqual(await container.get("workflowService").approve("entry_1"), { score: 10 });
  assert.deepEqual(published, [{ id: "entry_1", title: "Mock draft", analysis: { score: 10 } }]);
  assert.deepEqual(auditLog, [{ type: "approved", id: "entry_1" }]);
});

test("ServiceContainer validates registrations", () => {
  const container = createServiceContainer();
  assert.throws(() => container.register("", () => ({})), /Service name is required/);
  assert.throws(() => container.register("x", {}), /factory must be a function/);
  assert.throws(() => container.register("x", () => ({}), "store"), /dependencies must be an array/);
});
