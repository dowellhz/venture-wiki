"use strict";
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const { createRerankerProcessClient } = require("../../rag/reranker-process-client.js");
const { createRerankerService } = require("../../rag/reranker-service.js");
const { writeStdout, writeStderr } = require("../../shared/cli-output.js");

function isFixtureInvocation(args) {
  return args.length === 3 && args[0] === "--model" && args[1] === "reranker-process-fixture" && args[2] === "--serve";
}
function runFixture() {
  process.on("SIGTERM", () => {});
  createInterface({ input: process.stdin }).on("line", line => {
    const input = JSON.parse(line);
    writeStdout(JSON.stringify({ started: input.query, pid: process.pid }));
    if (input.query === "hang") return;
    writeStdout(JSON.stringify({ id: input.id, scores: input.documents.map(() => 0.8) }));
  });
}
async function verifyRerankerProcessRecovery() {
  const children = [], exits = [], requests = [], kills = [];
  let started, deadline;
  const startedPromise = new Promise(resolve => { started = resolve; });
  const client = createRerankerProcessClient({ python: process.execPath, runner: __filename,
    model: "reranker-process-fixture", terminateGraceMs: 30,
    spawnProcess: (command, args, options) => {
      if (children.length) assert.equal(exits.length, children.length, "replacement must wait for observed exit");
      const child = spawn(command, args, options);
      const closed = new Promise(resolve => child.once("close", resolve));
      children.push({ child, closed });
      child.once("exit", (code, signal) => exits.push({ pid: child.pid, code, signal }));
      const kill = child.kill.bind(child);
      child.kill = signal => { kills.push({ pid: child.pid, signal }); return kill(signal); };
      createInterface({ input: child.stdout }).on("line", line => {
        const frame = JSON.parse(line);
        if (frame.started) { requests.push(frame); if (frame.started === "hang") started(); }
      });
      return child;
    }
  });
  try {
    await Promise.race([ (async () => {
      const controller = new AbortController(), reason = new Error("cancel running reranker");
      const first = client.score({ query: "hang", documents: ["first"], signal: controller.signal, timeoutMs: 5000 });
      const firstRejected = assert.rejects(first, error => error === reason);
      const next = client.score({ query: "next", documents: ["second"], timeoutMs: 5000 });
      await startedPromise;
      assert.equal(children.length, 1); assert.equal(requests.length, 1);
      controller.abort(reason); await firstRejected;
      assert.deepEqual(await next, [0.8]);
      assert.equal(children.length, 2); assert.equal(exits[0].signal, "SIGKILL");
      assert.deepEqual(kills.filter(value => value.pid === exits[0].pid).map(value => value.signal), ["SIGTERM", "SIGKILL"]);
      assert.deepEqual(requests.map(value => value.started), ["hang", "next"]);
      const timed = client.score({ query: "hang", documents: ["third"], timeoutMs: 200 });
      const timedRejected = assert.rejects(timed, /timed out/);
      const afterTimeout = client.score({ query: "after-timeout", documents: ["fourth"], timeoutMs: 5000 });
      await timedRejected;
      assert.deepEqual(await afterTimeout, [0.8]);
      assert.equal(children.length, 3); assert.equal(exits[1].signal, "SIGKILL");
      assert.deepEqual(requests.map(value => value.started), ["hang", "next", "hang", "after-timeout"]);
      let revision = "content-v1";
      const service = createRerankerService({ enabled: true, model: "reranker-process-fixture", runner: __filename,
        processClient: client, readLocalModelRevision: async () => revision });
      const request = { query: "revision", items: [{ text: "one" }, { text: "two" }] };
      assert.equal((await service.rerankWithTrace(request)).trace.status, "live");
      assert.equal((await service.rerankWithTrace(request)).trace.status, "cache");
      revision = "content-v2";
      assert.equal((await service.rerankWithTrace(request)).trace.status, "live");
      assert.equal(children.length, 4);
      assert.equal(exits[2].signal, "SIGKILL");
      assert.equal(requests.filter(value => value.started === "revision").length, 2);
    })(), new Promise((_, reject) => { deadline = setTimeout(() => reject(new Error("reranker process verification deadline")), 10000); }) ]);
    writeStdout("PASS real reranker subprocess cancellation and timeout escalate to SIGKILL; queued work resumes only after exit without duplicate execution");
    writeStdout("PASS reranker service content revision invalidates cached scores and waits for old process exit before replacement");
  } finally {
    clearTimeout(deadline);
    client.close();
    for (const { child } of children) if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await Promise.all(children.map(value => value.closed));
  }
}
if (require.main === module) {
  if (isFixtureInvocation(process.argv.slice(2))) runFixture();
  else if (process.argv.length === 2) verifyRerankerProcessRecovery().catch(error => { writeStderr(error.stack || error); process.exitCode = 1; });
  else { writeStderr("Invalid reranker verification invocation"); process.exitCode = 1; }
}
module.exports = { isFixtureInvocation, verifyRerankerProcessRecovery };
