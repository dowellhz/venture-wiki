const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("qa view strips inline model citation codes from visible answers", () => {
  const code = fs.readFileSync(path.join(__dirname, "..", "frontend", "qa-view.js"), "utf8");
  const sandbox = { window: {} };
  vm.runInNewContext(code, sandbox, { filename: "qa-view.js" });

  assert.equal(
    sandbox.window.WikiQaView.stripInlineQaCitationCodes("Momenta的CEO是曹旭东[C1][C2][C6]。"),
    "Momenta的CEO是曹旭东。"
  );
  assert.equal(
    sandbox.window.WikiQaView.stripInlineQaCitationCodes("核心业务包括自动驾驶 [C1] 和Robotaxi[S2]。"),
    "核心业务包括自动驾驶和Robotaxi。"
  );
});

test("qa view exposes pure answer and engine renderers", () => {
  const code = fs.readFileSync(path.join(__dirname, "..", "frontend", "qa-view.js"), "utf8");
  const sandbox = { window: {} };
  vm.runInNewContext(code, sandbox, { filename: "qa-view.js" });
  const view = sandbox.window.WikiQaView;

  assert.equal(view.renderQaEngineText({ qaResult: { engine: "deepseek" }, qaMessages: [] }), "DeepSeek");
  assert.match(view.renderQaAnswerHtml({
    qaMessages: [{ role: "assistant", content: "答案[C1]。", citations: [] }],
    formatRichText: (value) => String(value || ""),
    escapeHtml: (value) => String(value || "")
  }), /答案。/);
});
