"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");

function runGuardTest(scenario) {
  const result = spawnSync("python3", ["-B", "-c", `
import hashlib, pickle
from vendor.open_deep_research.wiki_checkpoint_sync import install_snapshot_guard

class Store(dict):
    filename = ".langgraph_api/.langgraph_checkpoint.3.pckl"
    mode = None
    flag = "c"
    format = "pickle"
    written = 0
    reads = 0
    saved = None
    fail = False

    def dump(self, stream):
        pickle.dump(dict(self), stream, protocol=2)

    def sync(self):
        if self.fail:
            raise OSError("disk full")
        self.saved = pickle.dumps(dict(self), protocol=2)
        self.written += 1

s = Store(thread={"steps":[1]})
def revision(_):
    if s.saved is None:
        raise FileNotFoundError()
    return s.written
def read(_):
    s.reads += 1
    return hashlib.sha256(s.saved).digest()
install_snapshot_guard(Store, revision, read)
install_snapshot_guard(Store, revision, read)
${scenario}
`], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || String(result.error));
}

test("research snapshots skip idle flushes but persist nested same-size edits and deletions", () => {
  runGuardTest(`
s.sync()
s.sync()
s.sync()
assert s.written == 1 and s.reads == 1
s["thread"]["steps"][0] = 2
s.sync()
assert s.written == 2 and pickle.loads(s.saved)["thread"]["steps"] == [2]
del s["thread"]
s.sync()
assert s.written == 3 and pickle.loads(s.saved) == {}
s.saved = None
s.sync()
assert s.written == 4 and s.saved
`);
});

test("research snapshots retry failed writes and revalidate an externally replaced file", () => {
  runGuardTest(`
s.sync()
s.sync()
s["thread"]["steps"].append(2)
s.fail = True
try:
    s.sync()
    raise AssertionError("failure was hidden")
except OSError:
    pass
assert pickle.loads(s.saved)["thread"]["steps"] == [1]
s.fail = False
s.sync()
s.sync()
assert s.written == 2
s.saved = b"replacement"
s.written += 1
s.sync()
assert s.written == 4 and pickle.loads(s.saved) == s
s.filename = "outside.pckl"
s.sync()
s.sync()
assert s.written == 6
`);
});

test("research sync never caches a preview as the result of a concurrent edit", () => {
  runGuardTest(`
s.sync()
s["thread"]["steps"] = [3]
def preview(stream):
    Store.dump(s, stream)
    s["thread"]["steps"] = [4]
s.dump = preview
s.sync()
assert pickle.loads(s.saved)["thread"]["steps"] == [4]
s["thread"]["steps"] = [3]
del s.dump
s.sync()
assert pickle.loads(s.saved)["thread"]["steps"] == [3]
`);
});
