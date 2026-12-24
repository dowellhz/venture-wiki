const assert = require("node:assert/strict");
const test = require("node:test");

const { createEntryWorkflowActions } = require("../entry/entry-workflow-action-wiring.js");

test("entry workflow action wiring returns action handlers from service factories", () => {
  const calls = [];
  const actions = createEntryWorkflowActions({
    autoFixDraftService: (deps) => {
      calls.push(["autoFix", deps]);
      return {
        autoFixDraft: () => "auto",
        applyAutoFixDraftRecords: () => "apply",
        appendAutoFixAudit: () => "audit"
      };
    },
    sourceRefActionService: (deps) => {
      calls.push(["sourceRef", deps]);
      return {
        removeEntrySourceRef: () => "remove",
        ignoreEntrySourceWarning: () => "ignore"
      };
    },
    deleteActionService: (deps) => {
      calls.push(["delete", deps]);
      return { deleteEntry: () => "delete" };
    },
    rejectDraftActionService: (deps) => {
      calls.push(["reject", deps]);
      return { rejectDraft: () => "reject" };
    },
    autoFixDeps: { a: 1 },
    sourceRefDeps: { b: 2 },
    deleteDeps: { c: 3 },
    rejectDeps: { d: 4 }
  });

  assert.deepEqual(calls.map((item) => item[0]), ["autoFix", "sourceRef", "delete", "reject"]);
  assert.deepEqual(calls.map((item) => item[1]), [{ a: 1 }, { b: 2 }, { c: 3 }, { d: 4 }]);
  assert.equal(actions.autoFixDraft(), "auto");
  assert.equal(actions.applyAutoFixDraftRecords(), "apply");
  assert.equal(actions.appendAutoFixAudit(), "audit");
  assert.equal(actions.removeEntrySourceRef(), "remove");
  assert.equal(actions.ignoreEntrySourceWarning(), "ignore");
  assert.equal(actions.deleteEntry(), "delete");
  assert.equal(actions.rejectDraft(), "reject");
});
