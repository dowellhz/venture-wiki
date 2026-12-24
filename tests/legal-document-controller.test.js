"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

global.window = global;
global.document = { addEventListener: () => {} };
require("../frontend/legal-document/legal-document-view-model.js");
require("../frontend/legal-document/legal-document-controller.js");

test("legal document controller loads sessions and continues selected session", async () => {
  const calls = [];
  const viewModel = global.WikiLegalDocumentViewModel.create();
  const controller = global.WikiLegalDocumentController.create({
    viewModel,
    getCurrentView: () => "legal",
    view: { render: () => {} },
    client: {
      listCollections: async () => ({ collections: [{ id: "collection_1", name: "合同审阅" }] }),
      getCollection: async (collectionId) => ({ collection: { id: collectionId, name: "合同审阅" }, files: [] }),
      listSessions: async (collectionId) => {
        calls.push(["listSessions", collectionId]);
        return { sessions: [{ id: "session_1", title: "转让限制", messageCount: 2 }] };
      },
      getSession: async (sessionId) => {
        calls.push(["getSession", sessionId]);
        return {
          session: {
            id: sessionId,
            messages: [
              { id: "msg_1", role: "user", content: "能否转让？" },
              { id: "msg_2", role: "assistant", answer: "不得转让。" }
            ]
          }
        };
      },
      askSession: async (sessionId, payload) => {
        calls.push(["askSession", sessionId, payload.question, payload.answerMode]);
        return {
          session: { id: sessionId },
          answer: "仍然不得转让。",
          citations: []
        };
      }
    }
  });

  await controller.loadCollection("collection_1");
  assert.equal(viewModel.getState().selectedSessionId, "session_1");
  assert.equal(viewModel.getState().messages.length, 2);

  await controller.ask("违约责任是什么？");
  assert.deepEqual(calls.at(-1), ["getSession", "session_1"]);
  assert.ok(calls.some((call) => call[0] === "askSession" && call[1] === "session_1" && call[2] === "违约责任是什么？" && call[3] === "file"));
});

test("legal document controller preserves QA scroll and scrolls only preview on citation open", async () => {
  const viewModel = global.WikiLegalDocumentViewModel.create();
  viewModel.patch({ messages: [{ role: "assistant", answer: "回答" }] });
  const messageList = { scrollTop: 160 };
  const previewScroller = { scrollTop: 0, clientHeight: 240 };
  global.document = {
    addEventListener: () => {},
    querySelector: (selector) => selector === ".legal-message-list" ? messageList : null,
    getElementById: (id) => id === "legal-line-12" ? {
      offsetTop: 600,
      clientHeight: 20,
      closest: (selector) => selector === "pre" ? previewScroller : null
    } : null
  };
  const controller = global.WikiLegalDocumentController.create({
    viewModel,
    getCurrentView: () => "legal",
    view: {
      render: () => {
        messageList.scrollTop = 0;
      }
    },
    client: {
      getFileDisplay: async () => ({
        file: { id: "file_1", name: "合同.txt" },
        display: { text: "a\nb\nc" }
      })
    }
  });

  await controller.openCitation({
    fileId: "file_1",
    lineStart: 12,
    locator: { lineStart: 12, lineEnd: 12 }
  }, { preserveQaScroll: true });
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(messageList.scrollTop, 160);
  assert.ok(previewScroller.scrollTop > 0);
});

test("legal document controller brings preview into view after opening a file item", async () => {
  const viewModel = global.WikiLegalDocumentViewModel.create();
  let scrolledReaderPanel = false;
  global.document = {
    addEventListener: () => {},
    querySelector: (selector) => {
      if (selector === ".legal-reader-panel") {
        return {
          scrollIntoView: (options) => {
            scrolledReaderPanel = options?.block === "start";
          }
        };
      }
      return null;
    }
  };
  const controller = global.WikiLegalDocumentController.create({
    viewModel,
    getCurrentView: () => "legal",
    view: { render: () => {} },
    client: {
      getFileDisplay: async () => ({
        file: { id: "file_1", name: "合同.txt" },
        display: { text: "合同正文" }
      })
    }
  });

  await controller.openFile("file_1", null, { focusReader: true });

  assert.equal(viewModel.getState().readerFile.id, "file_1");
  assert.equal(scrolledReaderPanel, true);
});

test("legal document controller keeps page fixed and scrolls latest question to top after asking", async () => {
  const viewModel = global.WikiLegalDocumentViewModel.create();
  viewModel.patch({ selectedCollectionId: "collection_1" });
  const latestQuestion = { offsetTop: 420 };
  const messageList = {
    scrollTop: 0,
    scrollHeight: 860,
    offsetTop: 80,
    querySelectorAll: (selector) => selector === ".legal-message-user" ? [latestQuestion] : []
  };
  const workspace = { scrollTop: 240 };
  const scrollCalls = [];
  global.window = {
    scrollX: 0,
    scrollY: 320,
    scrollTo: (x, y) => scrollCalls.push([x, y])
  };
  global.document = {
    addEventListener: () => {},
    querySelector: (selector) => {
      if (selector === ".legal-message-list") return messageList;
      if (selector === ".workspace") return workspace;
      return null;
    }
  };
  const controller = global.WikiLegalDocumentController.create({
    viewModel,
    getCurrentView: () => "legal",
    view: {
      render: () => {
        workspace.scrollTop = 999;
        messageList.scrollTop = 0;
      }
    },
    client: {
      ask: async () => ({
        answer: "回答",
        citations: []
      })
    }
  });

  await controller.ask("需要通知吗？");

  assert.equal(workspace.scrollTop, 240);
  assert.equal(messageList.scrollTop, 340);
  assert.deepEqual(scrollCalls.at(-1), [0, 320]);
});

test("legal document controller sends selected common knowledge mode", async () => {
  const viewModel = global.WikiLegalDocumentViewModel.create();
  viewModel.patch({ selectedCollectionId: "collection_1" });
  let sentPayload = null;
  global.document = {
    addEventListener: () => {},
    querySelector: (selector) => selector === ".legal-message-list" ? { scrollTop: 0, scrollHeight: 100 } : null
  };
  const controller = global.WikiLegalDocumentController.create({
    viewModel,
    getCurrentView: () => "legal",
    view: { render: () => {} },
    client: {
      ask: async (collectionId, payload) => {
        sentPayload = { collectionId, payload };
        return { answer: "回答", citations: [] };
      }
    }
  });

  await controller.ask("DeepSeek 是否大于 10 的 25 次方？", { answerMode: "common" });

  assert.equal(sentPayload.collectionId, "collection_1");
  assert.equal(sentPayload.payload.answerMode, "common");
  assert.equal(viewModel.getState().answerMode, "common");
});

test("legal document controller exports an assistant message pdf", () => {
  const viewModel = global.WikiLegalDocumentViewModel.create();
  const assigned = [];
  const previousLocation = global.location;
  global.location = { assign: (href) => assigned.push(href) };
  try {
    const controller = global.WikiLegalDocumentController.create({
      viewModel,
      getCurrentView: () => "legal",
      view: { render: () => {} },
      client: {
        exportMessagePdfUrl: (messageId) => `/api/legal/qa/messages/${messageId}/pdf`
      }
    });

    controller.exportMessagePdf("legal_msg_answer_1");

    assert.deepEqual(assigned, ["/api/legal/qa/messages/legal_msg_answer_1/pdf"]);
  } finally {
    global.location = previousLocation;
  }
});

test("legal document controller clears current session messages", async () => {
  const viewModel = global.WikiLegalDocumentViewModel.create();
  viewModel.patch({
    selectedCollectionId: "collection_1",
    selectedSessionId: "session_1",
    sessions: [{ id: "session_1", title: "旧问答", messageCount: 2 }],
    messages: [{ role: "user", content: "旧问题" }, { role: "assistant", answer: "旧回答" }]
  });
  const calls = [];
  const messageList = { scrollTop: 120 };
  global.document = {
    addEventListener: () => {},
    querySelector: (selector) => selector === ".legal-message-list" ? messageList : null
  };
  const controller = global.WikiLegalDocumentController.create({
    viewModel,
    getCurrentView: () => "legal",
    view: { render: () => {} },
    client: {
      clearSessionMessages: async (sessionId) => {
        calls.push(["clear", sessionId]);
        return { session: { id: sessionId, messages: [] } };
      },
      listSessions: async (collectionId) => {
        calls.push(["listSessions", collectionId]);
        return { sessions: [{ id: "session_1", title: "旧问答", messageCount: 0 }] };
      },
      getSession: async (sessionId) => {
        calls.push(["getSession", sessionId]);
        return { session: { id: sessionId, messages: [] } };
      }
    }
  });

  await controller.clearSessionMessages();

  assert.deepEqual(calls[0], ["clear", "session_1"]);
  assert.equal(viewModel.getState().messages.length, 0);
  assert.equal(viewModel.getState().sessions[0].messageCount, 0);
  assert.equal(messageList.scrollTop, 0);
});

test("legal document controller scrolls loaded session history to latest message", async () => {
  const viewModel = global.WikiLegalDocumentViewModel.create();
  const messageList = { scrollTop: 0, scrollHeight: 720 };
  global.document = {
    addEventListener: () => {},
    querySelector: (selector) => selector === ".legal-message-list" ? messageList : null
  };
  const controller = global.WikiLegalDocumentController.create({
    viewModel,
    getCurrentView: () => "legal",
    view: {
      render: () => {
        messageList.scrollTop = 0;
      }
    },
    client: {
      getSession: async (sessionId) => ({
        session: {
          id: sessionId,
          messages: [
            { role: "user", content: "旧问题" },
            { role: "assistant", answer: "旧回答" },
            { role: "user", content: "最新问题" },
            { role: "assistant", answer: "最新回答" }
          ]
        }
      })
    }
  });

  await controller.loadSession("session_1");

  assert.equal(messageList.scrollTop, 720);
});

test("legal document controller shows asking state while answer is loading", async () => {
  const viewModel = global.WikiLegalDocumentViewModel.create();
  viewModel.patch({ selectedCollectionId: "collection_1" });
  const askingStates = [];
  let resolveAsk = null;
  global.window = { scrollX: 0, scrollY: 0, scrollTo: () => {} };
  global.document = {
    addEventListener: () => {},
    querySelector: (selector) => selector === ".legal-message-list" ? { scrollTop: 0, scrollHeight: 100 } : null
  };
  const controller = global.WikiLegalDocumentController.create({
    viewModel,
    getCurrentView: () => "legal",
    view: {
      render: () => {
        askingStates.push(viewModel.getState().asking);
      }
    },
    client: {
      ask: async () => new Promise((resolve) => {
        resolveAsk = () => resolve({ answer: "**回答**", citations: [] });
      })
    }
  });

  const pending = controller.ask("需要通知吗？");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(viewModel.getState().asking, true);
  assert.equal(askingStates.includes(true), true);

  resolveAsk();
  await pending;

  assert.equal(viewModel.getState().asking, false);
  assert.equal(viewModel.getState().messages.at(-1).answer, "**回答**");
});

test("legal document controller submits question on enter and keeps shift enter for newline", async () => {
  let keydownHandler = null;
  let askedQuestion = "";
  const viewModel = global.WikiLegalDocumentViewModel.create();
  viewModel.patch({ selectedCollectionId: "collection_1" });
  const questionForm = {
    resetCalled: false,
    reset() {
      this.resetCalled = true;
    }
  };
  const textarea = {
    value: "美元基金投资 AI 公司有无限制？",
    closest: (selector) => {
      if (selector === 'textarea[name="question"]') return textarea;
      if (selector === "[data-legal-ask]") return questionForm;
      return null;
    }
  };
  global.document = {
    addEventListener: (type, handler) => {
      if (type === "keydown") keydownHandler = handler;
    },
    querySelector: () => null
  };
  const controller = global.WikiLegalDocumentController.create({
    viewModel,
    getCurrentView: () => "legal",
    view: { render: () => {} },
    client: {
      ask: async (collectionId, payload) => {
        askedQuestion = `${collectionId}:${payload.question}`;
        return { answer: "回答", citations: [] };
      }
    }
  });

  controller.bind(global.document);
  keydownHandler({
    key: "Enter",
    shiftKey: true,
    target: textarea,
    preventDefault: () => {
      throw new Error("Shift+Enter should keep textarea newline");
    }
  });
  keydownHandler({
    key: "Enter",
    shiftKey: false,
    target: textarea,
    preventDefault: () => {}
  });
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(askedQuestion, "collection_1:美元基金投资 AI 公司有无限制？");
  assert.equal(questionForm.resetCalled, true);
});
