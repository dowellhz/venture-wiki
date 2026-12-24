const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createAuditRecorder,
  createAuditedService,
  withAudit
} = require("../shared/service-decorators.js");

test("withAudit records configured event after function succeeds", async () => {
  const audits = [];
  const fn = async (value) => ({ ok: true, value: value + 1 });
  const audited = withAudit(fn, {
    auditService: { record: async (type, detail) => audits.push({ type, detail }) },
    eventType: "thing.done",
    detail: ({ args, result }) => ({ input: args[0], output: result.value })
  });

  const result = await audited(2);

  assert.deepEqual(result, { ok: true, value: 3 });
  assert.equal(audits[0].type, "thing.done");
  assert.equal(audits[0].detail.status, "success");
  assert.equal(typeof audits[0].detail.durationMs, "number");
  assert.equal(audits[0].detail.input, 2);
  assert.equal(audits[0].detail.output, 3);
});

test("createAuditedService wraps mapped methods and preserves unmapped methods", async () => {
  const calls = [];
  const service = {
    async publish(id) {
      return { id, status: "published" };
    },
    async read(id) {
      return { id };
    }
  };
  const audited = createAuditedService(service, {
    auditService: { record: async (type, detail) => calls.push({ type, detail }) },
    auditMap: {
      publish: {
        eventType: "entry.published",
        detail: ({ args, result }) => ({ entryId: args[0], entryStatus: result.status })
      }
    }
  });

  assert.deepEqual(await audited.publish("e1"), { id: "e1", status: "published" });
  assert.deepEqual(await audited.read("e2"), { id: "e2" });
  assert.equal(calls[0].type, "entry.published");
  assert.equal(calls[0].detail.status, "success");
  assert.equal(calls[0].detail.entryId, "e1");
  assert.equal(calls[0].detail.entryStatus, "published");
});

test("createAuditRecorder adapts appendAuditEvent to decorator audit service", async () => {
  const audits = [];
  const recorder = createAuditRecorder(async (type, detail) => audits.push({ type, detail }));

  await recorder.record("crawler.search", { count: 3 });
  const audited = recorder.withAudit(async () => "ok", { eventType: "service.done" });
  assert.equal(await audited(), "ok");

  assert.deepEqual(audits[0], { type: "crawler.search", detail: { count: 3 } });
  assert.equal(audits[1].type, "service.done");
  assert.equal(audits[1].detail.status, "success");
});

test("withAudit records errors before rethrowing", async () => {
  const audits = [];
  const audited = withAudit(async () => {
    throw new Error("boom");
  }, {
    auditService: { record: async (type, detail) => audits.push({ type, detail }) },
    eventType: "thing.failed"
  });

  await assert.rejects(audited, /boom/);

  assert.equal(audits[0].type, "thing.failed");
  assert.equal(audits[0].detail.status, "error");
  assert.equal(audits[0].detail.error, "boom");
});

test("audit decorators validate inputs and can skip success and error audits", async () => {
  assert.throws(() => withAudit(null, { eventType: "x" }), /requires a function/);
  assert.throws(() => withAudit(async () => {}, {}), /requires an eventType/);
  assert.throws(() => createAuditedService(null), /service object/);

  let audits = 0;
  const success = withAudit(async () => ({ ok: false }), {
    eventType: "failed-result",
    auditService: async () => { audits += 1; },
    shouldAudit: ({ status }) => status === "success"
  });
  assert.deepEqual(await success(), { ok: false });
  const failure = withAudit(async () => { throw "boom"; }, {
    eventType: "error",
    auditService: async () => { audits += 1; },
    shouldAudit: () => false
  });
  await assert.rejects(failure, (error) => error === "boom");
  assert.equal(audits, 0);
});

test("audit recorder and service support absent appenders values symbols and unmapped inclusion", async () => {
  const recorder = createAuditRecorder(null);
  assert.equal(await recorder.record("ignored"), null);

  const symbol = Symbol("method");
  const service = Object.assign(Object.create({ inherited: true }), {
    value: 3,
    async run() { return this.value; },
    async [symbol]() { return "symbol"; }
  });
  const audits = [];
  const audited = createAuditedService(service, {
    includeUnmapped: true,
    auditService: { appendAuditEvent: async (type, detail) => audits.push({ type, detail }) }
  });
  assert.equal(audited.value, 3);
  assert.equal(await audited.run(), 3);
  assert.equal(await audited[symbol](), "symbol");
  assert.equal(audits.length, 2);
  assert.equal(audits[0].type, "run");
  assert.equal(audits[1].type, symbol);
});

test("audit detail accepts objects null callbacks and unsupported services", async () => {
  const events = [];
  for (const detail of [{ fixed: true }, null, () => null]) {
    const audited = withAudit(async () => "ok", {
      eventType: "event",
      detail,
      auditService: { record: async (_type, value) => events.push(value) }
    });
    assert.equal(await audited(), "ok");
  }
  const noService = withAudit(async () => "ok", { eventType: "event" });
  const unsupported = withAudit(async () => "ok", { eventType: "event", auditService: {} });
  assert.equal(await noService(), "ok");
  assert.equal(await unsupported(), "ok");
  assert.equal(events[0].fixed, true);
  assert.equal(events[1].status, "success");
  assert.equal(events[2].status, "success");
});
