"use strict";
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
const { createFinancingCandidateSourceStore } = require("../../radar-company/financing-candidate-source-store.js");
const { writeStdout, writeStderr } = require("../../shared/cli-output.js");
async function verify() {
  const sourceDir = await fs.mkdtemp(path.join(os.tmpdir(), "radar-source-snapshot-"));
  try {
    const store = createFinancingCandidateSourceStore({ sourceDir });
    const candidate = { companyName: "snapshot", sourceUrl: "https://fixture.invalid" };
    const text = "第一版来源\n保持段落\n".repeat(2000);
    const originals = await Promise.all(Array.from({ length: 8 }, () => store.storeRadarCandidateSourceSnapshot(candidate, text)));
    assert(originals.every(item => item.ref === originals[0].ref));
    const updated = await store.storeRadarCandidateSourceSnapshot(candidate, text + "新增事实");
    assert.notEqual(updated.ref, originals[0].ref);
    assert.equal(await store.readRadarCandidateSourceSnapshot(originals[0].snapshot), text);
    assert.equal(await store.readRadarCandidateSourceSnapshot(updated.snapshot), text + "新增事实");
    assert.equal((await fs.readdir(sourceDir)).length, 2);
    const failing = createFinancingCandidateSourceStore({ sourceDir, fileSystem: { ...fs, writeFile: async (file, bytes) => {
      await fs.writeFile(file, bytes.subarray(0, 5)); throw new Error("injected partial write");
    } } });
    await assert.rejects(failing.storeRadarCandidateSourceSnapshot(candidate, "未完成新版本"), /partial write/);
    assert.equal((await fs.readdir(sourceDir)).length, 2);
    const damagedPath = path.join(sourceDir, path.basename(updated.ref));
    await fs.writeFile(damagedPath, "corrupted");
    await assert.rejects(store.readRadarCandidateSourceSnapshot(updated.snapshot), /校验失败/);
    await assert.rejects(store.storeRadarCandidateSourceSnapshot(candidate, text + "新增事实"), /校验失败/);
    assert.equal(await fs.readFile(damagedPath, "utf8"), "corrupted", "conflicting final content must not be silently replaced");
    assert.equal(await store.readRadarCandidateSourceSnapshot(originals[0].snapshot), text);
    writeStdout("PASS concurrent immutable source publication, exact body replay, partial-write cleanup and corrupt-content rejection");
  } finally { await fs.rm(sourceDir, { recursive: true, force: true }); }
}
if (require.main === module) verify().catch(error => { writeStderr(error.stack); process.exitCode = 1; });
module.exports = { verify };
