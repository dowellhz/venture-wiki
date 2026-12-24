const assert = require("node:assert/strict");
const test = require("node:test");
const { rollback, withTransaction } = require("../shared/unit-of-work.js");

test("withTransaction commits successful work", async () => {
  const calls = [];
  const client = {
    query: async (sql, params) => {
      calls.push([sql, params]);
      return { rows: [{ id: "ok" }] };
    }
  };

  const result = await withTransaction(client, async (tx) => {
    const queryResult = await tx.query("SELECT 1", []);
    return queryResult.rows[0];
  });

  assert.deepEqual(result, { id: "ok" });
  assert.deepEqual(calls.map(([sql]) => sql), ["BEGIN", "SELECT 1", "COMMIT"]);
});

test("withTransaction rolls back thrown errors", async () => {
  const calls = [];
  const client = {
    query: async (sql) => {
      calls.push(sql);
      return { rows: [] };
    }
  };

  await assert.rejects(() => withTransaction(client, async () => {
    throw new Error("boom");
  }), /boom/);

  assert.deepEqual(calls, ["BEGIN", "ROLLBACK"]);
});

test("withTransaction supports explicit rollback result", async () => {
  const calls = [];
  const client = {
    query: async (sql) => {
      calls.push(sql);
      return { rows: [] };
    }
  };

  const result = await withTransaction(client, async () => rollback({ ok: false, error: "not found" }));

  assert.deepEqual(result, { ok: false, error: "not found" });
  assert.deepEqual(calls, ["BEGIN", "ROLLBACK"]);
});

test("withTransaction preserves original error when rollback cleanup fails", async () => {
  const calls = [];
  const client = {
    query: async (sql) => {
      calls.push(sql);
      if (sql === "ROLLBACK") throw new Error("rollback failed");
      return { rows: [] };
    }
  };

  await assert.rejects(() => withTransaction(client, async () => {
    throw new Error("write failed");
  }), /write failed/);

  assert.deepEqual(calls, ["BEGIN", "ROLLBACK"]);
});


test("pooled transaction pins every statement and releases after commit", async () => {
  const { withPooledTransaction } = require("../shared/unit-of-work.js");
  const calls = [];
  const client = { query: async sql => { calls.push(sql); return { rows: [] }; }, release: () => calls.push("release") };
  const pool = { query: () => assert.fail("pool query may choose another connection"), connect: async () => client };
  await withPooledTransaction(pool, async tx => {
    assert.equal(tx, client);
    await tx.query("write");
  });
  assert.deepEqual(calls, ["BEGIN", "write", "COMMIT", "release"]);
});
test("pooled transaction releases after rollback and begin failure", async () => {
  const { withPooledTransaction } = require("../shared/unit-of-work.js");
  for (const beginFailure of [false, true]) {
    const calls = [];
    const pool = { connect: async () => ({ query: async sql => {
      calls.push(sql);
      if (beginFailure && sql === "BEGIN") throw new Error("begin failed");
    }, release: () => calls.push("release") }) };
    await assert.rejects(withPooledTransaction(pool, async () => { throw new Error("write failed"); }), /failed/);
    assert.deepEqual(calls, beginFailure ? ["BEGIN", "release"] : ["BEGIN", "ROLLBACK", "release"]);
  }
});
