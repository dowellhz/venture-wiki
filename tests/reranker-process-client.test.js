"use strict";

const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const test = require("node:test");
const {
  createRerankerProcessClient
} = require("../rag/reranker-process-client.js");

test("reranker process client reuses one process across requests", async () => {
  const fixture = createProcessFixture((payload) => ({
    id: payload.id,
    scores: payload.documents.map((_document, index) => index + 0.25)
  }));
  const client = createRerankerProcessClient({
    python: "python",
    runner: "runner.py",
    model: "test-model",
    spawnProcess: fixture.spawnProcess
  });

  const first = await client.score({
    query: "first",
    documents: ["one", "two"],
    timeoutMs: 100
  });
  const second = await client.score({
    query: "second",
    documents: ["three"],
    timeoutMs: 100
  });

  assert.deepEqual(first, [0.25, 1.25]);
  assert.deepEqual(second, [0.25]);
  assert.equal(fixture.spawnCount(), 1);
  assert.deepEqual(fixture.spawnArgs(), [
    "runner.py",
    "--model",
    "test-model",
    "--serve"
  ]);
  client.close();
});

test("reranker request timeout terminates stale computation before recovery", async () => {
  let respond = false;
  const fixture = createProcessFixture((payload) => respond
    ? { id: payload.id, scores: [0.9] }
    : null);
  const client = createRerankerProcessClient({
    python: "python",
    runner: "runner.py",
    model: "test-model",
    spawnProcess: fixture.spawnProcess
  });

  await assert.rejects(
    client.score({ query: "cold", documents: ["one"], timeoutMs: 5 }),
    /timed out/
  );
  respond = true;
  assert.deepEqual(
    await client.score({ query: "warm", documents: ["two"], timeoutMs: 100 }),
    [0.9]
  );
  assert.equal(fixture.spawnCount(), 2);
  assert.equal(fixture.killCount(), 1);
  client.close();
});

function createProcessFixture(buildResponse) {
  let child;
  let spawns = 0;
  let kills = 0;
  let args = [];
  function spawnProcess(_python, nextArgs) {
    spawns += 1;
    args = nextArgs;
    child = new EventEmitter();
    child.exitCode = null;
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => {
      kills += 1;
      child.exitCode = 0;
      child.emit("exit", 0, null);
    };
    let input = "";
    child.stdin.setEncoding("utf8");
    child.stdin.on("data", (chunk) => {
      input += chunk;
      let newline = input.indexOf("\n");
      while (newline >= 0) {
        const payload = JSON.parse(input.slice(0, newline));
        input = input.slice(newline + 1);
        const response = buildResponse(payload);
        if (response) child.stdout.write(`${JSON.stringify(response)}\n`);
        newline = input.indexOf("\n");
      }
    });
    return child;
  }
  return {
    killCount: () => kills,
    spawnArgs: () => args,
    spawnCount: () => spawns,
    spawnProcess
  };
}

function controlledProcesses() {
  const children = [];
  const spawnProcess = () => {
    const child = new EventEmitter();
    Object.assign(child, { exitCode: null, pid: children.length + 1, stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), writes: [], kills: [] });
    child.stdin.on("data", bytes => child.writes.push(JSON.parse(String(bytes))));
    child.kill = signal => { child.kills.push(signal); child.emit("kill-requested", signal); return true; };
    child.respond = (scores = [0.8]) => child.stdout.write(`${JSON.stringify({ id: child.writes.at(-1).id, scores })}\n`);
    child.exit = () => { child.exitCode = 0; child.emit("exit", 0, null); };
    children.push(child); return child;
  };
  return { children, spawnProcess };
}

test("active cancellation waits for observed exit then runs untouched queued work", async () => {
  const fixture = controlledProcesses(), controller = new AbortController(), reason = new Error("cancel active");
  const client = createRerankerProcessClient({ spawnProcess: fixture.spawnProcess });
  const first = client.score({ query: "first", documents: ["one"], signal: controller.signal });
  const rejected = assert.rejects(first, error => error === reason);
  const second = client.score({ query: "second", documents: ["two"] });
  assert.equal(fixture.children[0].writes.length, 1);
  controller.abort(reason); await rejected;
  assert.deepEqual(fixture.children[0].kills, ["SIGTERM"]);
  fixture.children[0].respond();
  assert.equal(fixture.children.length, 1);
  fixture.children[0].exit();
  assert.equal(fixture.children.length, 2);
  assert.equal(fixture.children[1].writes[0].query, "second");
  fixture.children[1].respond([0.9]); assert.deepEqual(await second, [0.9]);
  client.close(); fixture.children[1].exit();
});

test("queued cancellation and capacity refusal do not disturb active computation", async () => {
  const fixture = controlledProcesses(), controller = new AbortController();
  const client = createRerankerProcessClient({ spawnProcess: fixture.spawnProcess, maxPending: 2 });
  const first = client.score({ query: "first", documents: ["one"] });
  const second = client.score({ query: "second", documents: ["two"], signal: controller.signal });
  const rejected = assert.rejects(second, { name: "AbortError" });
  await assert.rejects(client.score({ query: "overflow", documents: ["three"] }), { code: "RERANKER_QUEUE_FULL" });
  controller.abort(); await rejected;
  assert.equal(fixture.children[0].writes.length, 1); assert.equal(fixture.children[0].kills.length, 0);
  fixture.children[0].respond(); assert.deepEqual(await first, [0.8]);
  client.close(); fixture.children[0].exit();
});

test("active deadline escalates termination and never starts replacement before exit", async () => {
  const fixture = controlledProcesses();
  const client = createRerankerProcessClient({ spawnProcess: fixture.spawnProcess, terminateGraceMs: 5 });
  const first = client.score({ query: "stuck", documents: ["one"], timeoutMs: 5 });
  const second = client.score({ query: "next", documents: ["two"], timeoutMs: 1000 });
  const killed = new Promise(resolve => fixture.children[0].on("kill-requested", signal => { if (signal === "SIGKILL") resolve(); }));
  await assert.rejects(first, /timed out/); await killed;
  assert.deepEqual(fixture.children[0].kills, ["SIGTERM", "SIGKILL"]);
  assert.equal(fixture.children.length, 1);
  fixture.children[0].exit(); fixture.children[1].respond(); await second;
  client.close(); fixture.children[1].exit();
});

test("spawn error without a process exit does not strand future work", async () => {
  const fixture = controlledProcesses();
  const client = createRerankerProcessClient({ spawnProcess: fixture.spawnProcess });
  const first = client.score({ query: "first", documents: ["one"] });
  const rejected = assert.rejects(first, /spawn unavailable/);
  fixture.children[0].pid = undefined;
  fixture.children[0].emit("error", new Error("spawn unavailable")); await rejected;
  const second = client.score({ query: "second", documents: ["two"] });
  assert.equal(fixture.children.length, 2);
  fixture.children[1].respond(); await second;
  client.close(); fixture.children[1].exit();
});

test("queued request deadline expires without terminating another active request", async () => {
  const fixture = controlledProcesses();
  const client = createRerankerProcessClient({ spawnProcess: fixture.spawnProcess });
  const first = client.score({ query: "active", documents: ["one"], timeoutMs: 1000 });
  await assert.rejects(client.score({ query: "queued", documents: ["two"], timeoutMs: 5 }), /timed out/);
  assert.equal(fixture.children[0].kills.length, 0);
  assert.equal(fixture.children[0].writes.length, 1);
  fixture.children[0].respond(); await first;
  client.close(); fixture.children[0].exit();
});

test("broken input pipe fails only the sent request and preserves queued work until exit", async () => {
  const fixture = controlledProcesses(), error = Object.assign(new Error("broken pipe"), { code: "EPIPE" });
  const client = createRerankerProcessClient({ spawnProcess: fixture.spawnProcess });
  const first = client.score({ query: "first", documents: ["one"] });
  const failed = assert.rejects(first, value => value === error);
  const next = client.score({ query: "next", documents: ["two"] });
  fixture.children[0].stdin.emit("error", error); await failed;
  fixture.children[0].stdin.emit("error", error);
  assert.equal(fixture.children.length, 1);
  fixture.children[0].exit(); fixture.children[1].respond();
  assert.deepEqual(await next, [0.8]);
  client.close(); fixture.children[1].exit();
});
