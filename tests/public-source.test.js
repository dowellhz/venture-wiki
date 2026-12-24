"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");

test("public source refuses local files, evaluation archives, unknown binaries and links", async () => {
  const { inspectFile } = await import("../scripts/public-source.mjs");
  for (const file of ["output/a.md", "data/doc.js", ".env.dev", "foo/.env", ".env.personal.example",
    "docs/images/private.png", "other doc/report.pdf", "vendor/agentic-rag/README.md", "db.dump", "foo.key"]) {
    assert.ok(inspectFile(file, "100644", Buffer.from("text")), file);
  }
  assert.ok(inspectFile("file", "120000", Buffer.from("link")));
  assert.ok(inspectFile("file", "100644", Buffer.from([0, 1])));
  assert.equal(inspectFile("assets/site-icon.png", "100644", Buffer.from([0, 1])), "unreviewed image");
});

test("public source blocks replacements at reviewed screenshot paths", async () => {
  const { inspectFile } = await import("../scripts/public-source.mjs");
  for (const section of ["company", "overseas", "industry"]) {
    const file = `docs/images/${section}-directory.png`;
    assert.equal(inspectFile(file, "100644", Buffer.from("replacement")), "unreviewed image");
    assert.equal(inspectFile(file, "120000", Buffer.from("target")), "not a regular file");
  }
});

test("public source flags secret formats without disclosing the matched data", async () => {
  const { inspectFile } = await import("../scripts/public-source.mjs");
  const token = "sk-" + "x".repeat(32);
  assert.equal(inspectFile("tests/demo.js", "100644", Buffer.from(token)), "token format");
  assert.equal(inspectFile(".env.example", "100644", Buffer.from("MY_KEY=sensitive")), "credential in template");
  assert.equal(inspectFile(".env.example", "100644", Buffer.from("MY_KEY=\nOTHER_API_KEY=\n# MY_TOKEN=")), "");
  assert.equal(inspectFile("README.md", "100644", Buffer.from("hello")), "");
});

test("public export replaces only the five private illustrations in an isolated index", async () => {
  const { publicTree } = await import("../scripts/public-source.mjs");
  const { artwork } = await import("../scripts/public-artwork.mjs");
  const env = { GIT_INDEX_FILE: "temporary" };
  const calls = [];
  const result = publicTree("private", {
    env, draw: role => Buffer.from(role),
    run(args, input, passed) {
      assert.equal(passed, env);
      calls.push([args, input]);
      if (args[0] === "hash-object") return "new-" + input.toString();
      return "public";
    }
  });
  assert.equal(result, "public");
  assert.deepEqual(calls[0][0], ["read-tree", "private"]);
  assert.equal(artwork.length, 5);
  const records = calls.find(([args]) => args[0] === "update-index")[1];
  assert.ok(!records.includes("assets/site-icon.png"));
  for (const [file, role] of artwork) assert.ok(records.includes("100644 new-" + role + "\t" + file + "\n"));
});
