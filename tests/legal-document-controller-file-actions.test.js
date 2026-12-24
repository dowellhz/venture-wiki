"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

global.window = global;
global.document = { addEventListener: () => {} };
require("../frontend/legal-document/legal-document-view-model.js");
require("../frontend/legal-document/legal-document-controller.js");

test("legal document controller uploads into selected collection and infers jurisdiction from collection", async () => {
  let submitHandler = null;
  const calls = [];
  const viewModel = global.WikiLegalDocumentViewModel.create();
  viewModel.patch({
    selectedCollectionId: "collection_us",
    collections: [{ id: "collection_us", name: "美国法律资料库" }]
  });
  global.FileReader = class {
    readAsDataURL() {
      this.onload({ target: { result: "data:text/plain;base64,SGVsbG8=" } });
    }
  };
  global.document = {
    addEventListener: (type, handler) => {
      if (type === "submit") submitHandler = handler;
    },
    querySelector: () => null
  };
  const controller = global.WikiLegalDocumentController.create({
    viewModel,
    getCurrentView: () => "legal",
    view: { render: () => calls.push(["render"]) },
    client: {
      addFile: async (collectionId, input) => calls.push(["addFile", collectionId, input]),
      getCollection: async (collectionId) => ({ collection: { id: collectionId, name: "美国法律资料库" }, files: [] })
    }
  });
  const fileInput = {
    files: [{ name: "31 CFR.txt", type: "text/plain", size: 5 }]
  };
  const form = {
    resetCalled: false,
    querySelector: (selector) => selector === 'input[name="files"]' ? fileInput : null,
    reset() {
      this.resetCalled = true;
    }
  };

  controller.bind(global.document);
  submitHandler({
    target: { closest: (selector) => selector === "[data-legal-add-file]" ? form : null },
    preventDefault: () => {}
  });
  await new Promise((resolve) => setTimeout(resolve, 0));

  const upload = calls.find((call) => call[0] === "addFile");
  assert.equal(upload[1], "collection_us");
  assert.equal(upload[2].jurisdiction, "us");
  assert.equal(upload[2].dataBase64, "SGVsbG8=");
  assert.equal(form.resetCalled, true);
});

test("legal document controller updates selected collection visibility", async () => {
  let changeHandler = null;
  const calls = [];
  const viewModel = global.WikiLegalDocumentViewModel.create();
  viewModel.patch({
    selectedCollectionId: "collection_1",
    collections: [{ id: "collection_1", visibility: "private", canManage: true }]
  });
  global.document = {
    addEventListener: (type, handler) => {
      if (type === "change") changeHandler = handler;
    }
  };
  const controller = global.WikiLegalDocumentController.create({
    viewModel,
    view: { render: () => calls.push(["render"]) },
    client: {
      updateCollectionVisibility: async (collectionId, visibility) => {
        calls.push(["update", collectionId, visibility]);
        return { collection: { id: collectionId, visibility, canManage: true } };
      }
    }
  });

  controller.bind(global.document);
  changeHandler({
    target: {
      checked: true,
      closest: (selector) => selector === "[data-legal-visibility]" ? { checked: true } : null
    }
  });
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.deepEqual(calls[0], ["update", "collection_1", "shared"]);
  assert.equal(viewModel.getState().collections[0].visibility, "shared");
});

test("legal document controller deletes a file without opening its preview", async () => {
  let clickHandler = null;
  const calls = [];
  const viewModel = global.WikiLegalDocumentViewModel.create();
  viewModel.patch({
    selectedCollectionId: "collection_1",
    readerFile: { id: "file_1", name: "合同.txt" }
  });
  global.confirm = () => true;
  global.document = {
    addEventListener: (type, handler) => {
      if (type === "click") clickHandler = handler;
    },
    querySelector: () => null
  };
  const controller = global.WikiLegalDocumentController.create({
    viewModel,
    getCurrentView: () => "legal",
    view: { render: () => calls.push(["render"]) },
    client: {
      deleteFile: async (fileId) => calls.push(["deleteFile", fileId]),
      getCollection: async (collectionId) => {
        calls.push(["getCollection", collectionId]);
        return { collection: { id: collectionId, name: "法律" }, files: [] };
      },
      getFileDisplay: async (fileId) => {
        calls.push(["openFile", fileId]);
        return { file: { id: fileId }, display: { text: "" } };
      }
    }
  });
  const deleteButton = {
    dataset: { legalDeleteFile: "file_1" },
    closest: (selector) => {
      if (selector === "[data-legal-delete-file]") return deleteButton;
      if (selector === "[data-legal-file]") return { dataset: { legalFile: "file_1" } };
      return null;
    }
  };

  controller.bind(global.document);
  clickHandler({ target: deleteButton });
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.ok(calls.some((call) => call[0] === "deleteFile" && call[1] === "file_1"));
  assert.ok(calls.some((call) => call[0] === "getCollection" && call[1] === "collection_1"));
  assert.equal(calls.some((call) => call[0] === "openFile"), false);
  assert.equal(viewModel.getState().readerFile, null);
});
