"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { createFinancingCandidateSourceStore } = require("../radar-company/financing-candidate-source-store.js");
const { compactManualEvidenceSourceIntent } = require("../radar-company/manual-evidence-source-intent.js");
function fixture(options = {}) {
  const files = new Map(); let counter = 0; let writes = 0; let failWrite = false; let failBodyLink = false;
  const fs = { mkdir: async () => {}, mkdtemp: async prefix => prefix + (++counter),
    writeFile: async (name, bytes) => { writes++; if (failWrite) throw new Error("disk failed"); files.set(name, Buffer.from(bytes)); },
    link: async (source, target) => { await options.beforeLink?.(source, target); if (failBodyLink && target.endsWith(".txt")) throw new Error("injected body publication failure"); if (files.has(target)) throw Object.assign(new Error("exists"), { code: "EEXIST" }); files.set(target, files.get(source)); },
    unlink: async name => { if (!files.delete(name)) throw Object.assign(new Error("missing"), { code: "ENOENT" }); },
    rm: async directory => { for (const name of files.keys()) if (name.startsWith(directory + "/")) files.delete(name); } };
  const store = createFinancingCandidateSourceStore({ sourceDir: "/sources", fileSystem: fs,
    readBytes: async (name, max) => { assert(max <= 16 * 1024 * 1024); const bytes = files.get(name); if (!bytes) throw Object.assign(new Error("missing source"), { code: "ENOENT" }); return bytes; }, ...options });
  return { store, files, writes: () => writes, failWrite: () => { failWrite = true; }, failBodyLink: () => { failBodyLink = true; } };
}
const candidate = { id: "c", companyName: "公司", sourceUrl: "https://source.test" };

test("source snapshots preserve exact bytes, reuse identical content and never overwrite old versions", async () => {
  const f = fixture(); const old = await f.store.storeRadarCandidateSourceSnapshot(candidate, "第一版\n\n正文");
  const next = await f.store.storeRadarCandidateSourceSnapshot(candidate, "第二版\n正文");
  assert.notEqual(next.ref, old.ref);
  assert.deepEqual(await f.store.storeRadarCandidateSourceSnapshot(candidate, "第一版\n\n正文"), old);
  assert.equal(await f.store.readRadarCandidateSourceSnapshot(old.snapshot), "第一版\n\n正文");
  assert.equal(await f.store.readRadarCandidateSourceSnapshot(next.snapshot), "第二版\n正文");
  assert.equal(f.files.size, 2);
});

test("source snapshots remain readable while retention quarantine is pending", async () => {
  const f = fixture();
  const saved = await f.store.storeRadarCandidateSourceSnapshot(candidate, "待清理但仍可读的正文");
  const live = path.join("/sources", path.basename(saved.ref));
  const quarantined = path.join("/sources", ".retention-quarantine", path.basename(saved.ref));
  f.files.set(quarantined, f.files.get(live));
  f.files.delete(live);

  assert.equal(await f.store.readRadarCandidateSourceSnapshot(saved.snapshot), "待清理但仍可读的正文");
});

test("source snapshot rejects corrupt existing content, tampered references and oversized input", async () => {
  const f = fixture({ maxSnapshotBytes: 10 });
  const saved = await f.store.storeRadarCandidateSourceSnapshot(candidate, "body");
  f.files.set(path.join("/sources", path.basename(saved.ref)), Buffer.from("evil"));
  await assert.rejects(f.store.readRadarCandidateSourceSnapshot(saved.snapshot), /校验失败/);
  await assert.rejects(f.store.storeRadarCandidateSourceSnapshot(candidate, "body"), /校验失败/);
  assert.equal(f.files.size, 1);
  await assert.rejects(f.store.readRadarCandidateSourceSnapshot({ ...saved.snapshot, ref: "../escape" }), /引用无效/);
  const writes = f.writes();
  await assert.rejects(f.store.storeRadarCandidateSourceSnapshot(candidate, "a".repeat(11)), { code: "RADAR_SOURCE_SNAPSHOT_TOO_LARGE" });
  assert.equal(f.writes(), writes);
});

test("failed or cancelled source snapshots publish no partial file", async () => {
  const f = fixture(); f.failWrite();
  await assert.rejects(f.store.storeRadarCandidateSourceSnapshot(candidate, "body"), /disk failed/);
  assert.equal(f.files.size, 0);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(f.store.storeRadarCandidateSourceSnapshot(candidate, "body", { signal: controller.signal }), { name: "AbortError" });
  assert.equal(f.writes(), 1);
});

test("legacy source previews retain truncation semantics but publish immutable stored versions", async () => {
  const f = fixture();
  const short = await f.store.storeRadarCandidateSourceText(candidate, "brief", { candidateSourcePreviewChars: 100 });
  assert.equal(short.ref, "");
  const long = await f.store.storeRadarCandidateSourceText(candidate, "a".repeat(200), { candidateSourcePreviewChars: 100, candidateSourceTextChars: 150 });
  assert.equal(long.preview.length, 100); assert.equal(long.truncated, true);
  assert.equal((await f.store.readRadarCandidateSourceSnapshot(long.snapshot)).length, 150);
});
test("retention intent precedes published body and survives stage loss without granting current ownership", async () => {
  const f = fixture();
  const identity = { candidateKey: "key", leaseId: "expired", version: 4 };
  const result = await f.store.storeRadarCandidateSourceSnapshot(candidate, "body", { retentionIdentity: identity });
  const intentPath = [...f.files.keys()].find(name => name.endsWith(".intent.json"));
  assert.ok(intentPath);
  const id = path.basename(intentPath).replace(".intent.json", "");
  const intent = await f.store.readSourceRetentionIntent(id);
  assert.deepEqual(intent.identity, identity); assert.deepEqual(intent.sourceSnapshot, result.snapshot);
  assert.ok([...f.files.keys()].indexOf(intentPath) < [...f.files.keys()].indexOf(path.join("/sources", path.basename(result.ref))));
  await f.store.storeRadarCandidateSourceSnapshot(candidate, "body", { retentionIdentity: { ...identity, leaseId: "new", version: 9 } });
  assert.deepEqual((await f.store.readSourceRetentionIntent(id)).identity, identity);
  assert.equal(f.files.size, 2);
  await assert.rejects(f.store.readSourceRetentionIntent("../escape"), /ID 无效/);
});

test("interrupted body publication preserves a recoverable intent without claiming body availability", async () => {
  const f = fixture(); f.failBodyLink();
  await assert.rejects(f.store.storeRadarCandidateSourceSnapshot(candidate, "body", {
    retentionIdentity: { candidateKey: "key", leaseId: "old", version: 1 }
  }), /publication failure/);
  assert.equal(f.files.size, 1);
  const id = path.basename([...f.files.keys()][0]).replace(".intent.json", "");
  const intent = await f.store.readSourceRetentionIntent(id);
  await assert.rejects(f.store.readRadarCandidateSourceSnapshot(intent.sourceSnapshot), /missing source/);
});

test("local acknowledgement preserves concurrent readers while removing the pending name", async () => {
  const f = fixture();
  await f.store.storeRadarCandidateSourceSnapshot(candidate, "body", { retentionIdentity: { candidateKey: "key", leaseId: "old", version: 1 } });
  const pending = [...f.files.keys()].find(name => name.endsWith(".intent.json"));
  const id = path.basename(pending).slice(0, 64);
  await f.store.acknowledgeSourceRetentionIntent(id);
  assert.equal(f.files.has(pending), false);
  assert.equal((await f.store.readSourceRetentionIntent(id)).identity.candidateKey, "key");
  await f.store.acknowledgeSourceRetentionIntent(id);
  assert.equal(f.files.size, 2);
});
test("intent directory scan is bounded across polls and closes at end or shutdown", async () => {
  let index = 0, closes = 0;
  const names = ["body.txt", `${"a".repeat(64)}.intent.json`, `${"b".repeat(64)}.intent.json`];
  const f = fixture({ fileSystem: { opendir: async () => ({ read: async () => {
    const name = names[index++]; return name ? { name, isFile: () => true } : null;
  }, close: async () => { closes++; } }) } });
  assert.deepEqual(await f.store.listSourceRetentionIntents({ limit: 1, scanLimit: 1 }), []);
  assert.deepEqual(await f.store.listSourceRetentionIntents({ limit: 1, scanLimit: 1 }), ["a".repeat(64)]);
  assert.deepEqual(await f.store.listSourceRetentionIntents({ limit: 1, scanLimit: 1 }), ["b".repeat(64)]);
  assert.deepEqual(await f.store.listSourceRetentionIntents({ limit: 1, scanLimit: 1 }), []);
  assert.equal(closes, 1); await f.store.closeSourceRetentionScan(); assert.equal(closes, 1);
});

test("intent directory scan resumes from the last committed position after process restart", async () => {
  const names = ["body.txt", `${"a".repeat(64)}.intent.json`, `${"b".repeat(64)}.intent.json`, `${"c".repeat(64)}.intent.json`];
  let cursor = { version: 1, offset: 0, cycles: 0 };
  const scanCursorStore = { read: async () => ({ ...cursor }), commit: async next => { cursor = { version: 1, ...next }; } };
  const openDirectory = async () => {
    let index = 0;
    return { read: async () => {
      const name = names[index++]; return name ? { name, isFile: () => true } : null;
    }, close: async () => {} };
  };
  const first = fixture({ fileSystem: { opendir: openDirectory }, scanCursorStore });
  assert.deepEqual(await first.store.listSourceRetentionIntents({ limit: 1, scanLimit: 2 }), ["a".repeat(64)]);
  await first.store.commitSourceRetentionScan();
  assert.equal(cursor.offset, 2);

  const restarted = fixture({ fileSystem: { opendir: openDirectory }, scanCursorStore });
  assert.deepEqual(await restarted.store.listSourceRetentionIntents({ limit: 1, scanLimit: 1 }), ["b".repeat(64)]);
  await restarted.store.commitSourceRetentionScan();
  assert.equal(cursor.offset, 3);
});

test("intent directory scan repeats an uncommitted batch after process restart", async () => {
  const name = `${"a".repeat(64)}.intent.json`;
  let cursor = { version: 1, offset: 0, cycles: 0 };
  const scanCursorStore = { read: async () => ({ ...cursor }), commit: async next => { cursor = { version: 1, ...next }; } };
  const openDirectory = async () => {
    let returned = false;
    return { read: async () => {
      if (returned) return null;
      returned = true;
      return { name, isFile: () => true };
    }, close: async () => {} };
  };
  const crashed = fixture({ fileSystem: { opendir: openDirectory }, scanCursorStore });
  assert.deepEqual(await crashed.store.listSourceRetentionIntents({ limit: 1, scanLimit: 1 }), ["a".repeat(64)]);
  assert.equal(cursor.offset, 0);

  const restarted = fixture({ fileSystem: { opendir: openDirectory }, scanCursorStore });
  assert.deepEqual(await restarted.store.listSourceRetentionIntents({ limit: 1, scanLimit: 1 }), ["a".repeat(64)]);
});

test("repeated publication after acknowledgement preserves content without recreating pending work", async () => {
  const f = fixture(), identity = { candidateKey: "key", leaseId: "old", version: 1 };
  const saved = await f.store.storeRadarCandidateSourceSnapshot(candidate, "body", { retentionIdentity: identity });
  const pending = [...f.files.keys()].find(name => name.endsWith(".intent.json")), id = path.basename(pending).slice(0, 64);
  await f.store.acknowledgeSourceRetentionIntent(id);
  const confirmed = Buffer.from(f.files.get(pending.replace(".intent.json", ".retained.json")));
  await f.store.storeRadarCandidateSourceSnapshot(candidate, "body", { retentionIdentity: identity });
  assert.equal(f.files.has(pending), false); assert.equal(f.files.size, 2);
  assert.deepEqual(f.files.get(pending.replace(".intent.json", ".retained.json")), confirmed);
  assert.equal(await f.store.readRadarCandidateSourceSnapshot(saved.snapshot), "body");
});
test("compacted acknowledgement still suppresses recreation of pending work", async () => {
  const progress = { version: 1, inputRevision: "a".repeat(64), requestKey: "b".repeat(64), urls: ["https://one.test/"],
    completed: [{ url: "https://one.test/", sourceUrl: "https://redirect.test/" }], failures: [], fetchBudget: { version: 1, attempts: ["https://one.test/"] } };
  const f = fixture(), identity = { candidateKey: "key", leaseId: "old", version: 1 };
  await f.store.storeRadarCandidateSourceSnapshot(candidate, "body", { retentionIdentity: identity, retentionProgress: progress });
  const pending = [...f.files.keys()].find(name => name.endsWith(".intent.json"));
  const id = path.basename(pending).slice(0, 64);
  await f.store.acknowledgeSourceRetentionIntent(id);
  const retained = pending.replace(".intent.json", ".retained.json");
  const compacted = compactManualEvidenceSourceIntent(JSON.parse(f.files.get(retained).toString("utf8"))).intent;
  f.files.set(retained, Buffer.from(JSON.stringify(compacted)));

  await f.store.storeRadarCandidateSourceSnapshot(candidate, "body", { retentionIdentity: identity, retentionProgress: progress });
  assert.equal(f.files.has(pending), false);
  assert.equal((await f.store.readSourceRetentionIntent(id)).version, 3);
});
test("acknowledgement winning before a competing pending link leaves no duplicate pending file", async () => {
  let hold = false, entered, release;
  const reached = new Promise(resolve => { entered = resolve; });
  const blocked = new Promise(resolve => { release = resolve; });
  const f = fixture({ beforeLink: async (_source, target) => {
    if (hold && target.endsWith(".intent.json")) { entered(); await blocked; }
  } });
  const identity = { candidateKey: "key", leaseId: "old", version: 1 };
  await f.store.storeRadarCandidateSourceSnapshot(candidate, "body", { retentionIdentity: identity });
  const pending = [...f.files.keys()].find(name => name.endsWith(".intent.json")), id = path.basename(pending).slice(0, 64);
  hold = true;
  const writer = f.store.storeRadarCandidateSourceSnapshot(candidate, "body", { retentionIdentity: identity });
  await reached; await f.store.acknowledgeSourceRetentionIntent(id); release(); await writer;
  assert.equal(f.files.has(pending), false); assert.equal(f.files.size, 2);
  assert.equal((await f.store.readSourceRetentionIntent(id)).identity.leaseId, "old");
});
test("corrupt acknowledgement never authorizes deletion of a pending intent", async () => {
  const f = fixture(), identity = { candidateKey: "key", leaseId: "old", version: 1 };
  const saved = await f.store.storeRadarCandidateSourceSnapshot(candidate, "body", { retentionIdentity: identity });
  const pending = [...f.files.keys()].find(name => name.endsWith(".intent.json"));
  f.files.set(pending.replace(".intent.json", ".retained.json"), Buffer.from("{}"));
  await assert.rejects(f.store.storeRadarCandidateSourceSnapshot(candidate, "body", { retentionIdentity: identity }), /校验失败/);
  assert.equal(f.files.has(pending), true); assert.equal(await f.store.readRadarCandidateSourceSnapshot(saved.snapshot), "body");
});
