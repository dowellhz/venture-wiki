const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { createIngestWorkerService } = require("../ingest/ingest-worker-service.js");

test("ingest worker marks active jobs resumable before closing resources", async () => {
  const events = [];
  const worker = createIngestWorkerService({
    lifecycle: {
      ...minimalLifecycle(),
      markForResume: async (reason) => events.push(`resume:${reason}`)
    },
    persistentJobStore: { readJobs: async () => [] },
    closeResources: async () => events.push("close"),
    exit: (code) => events.push(`exit:${code}`)
  });

  await worker.shutdown("SIGTERM");

  assert.deepEqual(events, ["resume:SIGTERM", "close", "exit:0"]);
});

test("ingest worker keeps shutdown signal handlers installed for repeated supervisor signals", () => {
  const script = fs.readFileSync(path.join(__dirname, "..", "scripts", "ingest-worker.mjs"), "utf8");

  assert.match(script, /process\.on\("SIGINT"/);
  assert.match(script, /process\.on\("SIGTERM"/);
  assert.doesNotMatch(script, /process\.once\("SIG(?:INT|TERM)"/);
});

function minimalLifecycle() {
  return {
    activeCount: () => 0,
    cleanup: async () => ({ ok: true }),
    isAbortError: () => false,
    markForResume: async () => ({ ok: true }),
    resume: async () => ({ ok: true, resumed: [], staleJobs: [] }),
    signalWithTimeout: (signal) => ({ signal, clear: () => {} })
  };
}
