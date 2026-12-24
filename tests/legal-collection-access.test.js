"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  normalizeLegalCollectionVisibility,
  canReadLegalCollection,
  canManageLegalCollection,
  canReadLegalSession
} = require("../legal-document/legal-collection-access.js");

test("legal collection access keeps private by default and separates read from manage", () => {
  const privateCollection = { owner: "alice" };
  const sharedCollection = { owner: "alice", visibility: "shared" };

  assert.equal(normalizeLegalCollectionVisibility("unexpected"), "private");
  assert.equal(canReadLegalCollection(privateCollection, "bob"), false);
  assert.equal(canReadLegalCollection(sharedCollection, "bob"), true);
  assert.equal(canManageLegalCollection(sharedCollection, "bob"), false);
  assert.equal(canManageLegalCollection(sharedCollection, "alice"), true);
  assert.equal(canManageLegalCollection(privateCollection, "admin"), true);
});

test("legal QA sessions remain account scoped inside shared collections", () => {
  assert.equal(canReadLegalSession({ owner: "alice" }, "bob"), false);
  assert.equal(canReadLegalSession({ owner: "alice" }, "alice"), true);
  assert.equal(canReadLegalSession({ owner: "alice" }, "admin"), true);
  assert.equal(canReadLegalSession({ owner: "" }, "bob"), true);
});
