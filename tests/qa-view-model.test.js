const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/qa-view-model.js");

test("qa view model owns global qa render state", () => {
  const vm = create();
  assert.deepEqual(vm.getRenderState(), { qaResult: null, qaMessages: [] });

  vm.setQaResult({ question: "融资", answer: "暂无" });
  vm.setQaMessages([{ id: "m1", role: "user", content: "融资" }]);

  assert.deepEqual(vm.getQaResult(), { question: "融资", answer: "暂无" });
  assert.deepEqual(vm.getQaMessages(), [{ id: "m1", role: "user", content: "融资" }]);
  assert.deepEqual(vm.getRenderState(), {
    qaResult: { question: "融资", answer: "暂无" },
    qaMessages: [{ id: "m1", role: "user", content: "融资" }]
  });

  vm.setQaMessages(null);
  assert.deepEqual(vm.getQaMessages(), []);
});

test("qa view model owns entry scoped qa state and history", () => {
  const vm = create();

  assert.deepEqual(vm.getEntryQaState(), {
    entryId: "",
    open: false,
    pending: false,
    draftQuestion: "",
    lastQuestion: "",
    result: null
  });

  vm.setEntryQaState({ entryId: "entry_1", open: true, pending: true, draftQuestion: "收入？" });
  assert.deepEqual(vm.getEntryQaState(), {
    entryId: "entry_1",
    open: true,
    pending: true,
    draftQuestion: "收入？",
    lastQuestion: "",
    result: null
  });

  vm.ensureEntryQaState("entry_2");
  assert.deepEqual(vm.getEntryQaState(), {
    entryId: "entry_2",
    open: false,
    pending: false,
    draftQuestion: "",
    lastQuestion: "",
    result: null
  });

  const history = Array.from({ length: 14 }, (_, index) => ({ id: `h${index}`, answer: String(index) }));
  vm.setEntryQaHistory("entry_2", history);
  assert.equal(vm.getEntryQaHistory("entry_2").length, 12);
  assert.equal(vm.getEntryQaHistory("entry_2")[0].id, "h2");

  vm.setEntryQaHistory("entry_2", []);
  assert.deepEqual(vm.getEntryQaHistory("entry_2"), []);
});
