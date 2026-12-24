"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { EntryCommand, EntryCommandExecutor, requirePayloadField } = require("../entry/commands/entry-command.js");
const {
  AutoFixDraftCommand,
  DeleteEntryCommand,
  IgnoreEntrySourceWarningCommand,
  RejectDraftCommand,
  RemoveEntrySourceRefCommand,
  RestoreCompanyIntroCommand,
  SupplementEntryFieldsCommand
} = require("../entry/commands/entry-action-commands.js");

const repoRoot = path.join(__dirname, "..");

test("EntryCommandExecutor owns validation, execution and command audit hooks", async () => {
  const audits = [];
  class TestCommand extends EntryCommand {
    async validate() {
      return this.payload.allowed ? { ok: true } : { ok: false, error: "blocked" };
    }

    async execute() {
      return { ok: true, value: this.payload.value };
    }

    getAuditEvent() {
      return { type: "entry.test_command", detail: { value: this.payload.value } };
    }
  }

  const executor = new EntryCommandExecutor({
    appendAuditEvent: async (type, detail) => audits.push({ type, detail })
  });

  assert.deepEqual(await executor.execute(new TestCommand({ allowed: false })), { ok: false, error: "blocked" });
  assert.deepEqual(await executor.execute(new TestCommand({ allowed: true, value: 7 })), { ok: true, value: 7 });
  assert.equal(audits.length, 1);
  assert.equal(audits[0].type, "entry.test_command");
  assert.equal(audits[0].detail.command, "TestCommand");
  assert.equal(audits[0].detail.value, 7);
});

test("entry operations are represented as command classes", () => {
  const commands = [
    DeleteEntryCommand,
    RejectDraftCommand,
    RemoveEntrySourceRefCommand,
    IgnoreEntrySourceWarningCommand,
    AutoFixDraftCommand,
    SupplementEntryFieldsCommand,
    RestoreCompanyIntroCommand
  ];

  for (const Command of commands) {
    assert.equal(Object.prototype.isPrototypeOf.call(EntryCommand.prototype, Command.prototype), true);
    assert.equal(typeof Command.prototype.execute, "function");
    assert.equal(typeof Command.prototype.validate, "function");
  }
});

test("legacy entry action services delegate public actions to EntryCommandExecutor", () => {
  const files = [
    "entry/entry-delete-action-service.js",
    "entry/entry-reject-draft-action-service.js",
    "entry/entry-source-ref-action-service.js",
    "entry/entry-auto-fix-draft-service.js",
    "entry/entry-field-supplement-service.js"
  ];

  for (const file of files) {
    const source = fs.readFileSync(path.join(repoRoot, file), "utf8");
    assert.match(source, /EntryCommandExecutor/);
    assert.match(source, /commandExecutor\.execute/);
  }
});

test("entry command defaults actor, timestamp, validation and abstract execution", async () => {
  const now = () => "2026-07-14T00:00:00.000Z";
  const command = new EntryCommand(null, { now });
  assert.deepEqual(command.payload, {});
  assert.equal(command.actor, "当前用户");
  assert.equal(command.timestamp, "2026-07-14T00:00:00.000Z");
  assert.deepEqual(await command.validate(), { ok: true });
  assert.equal(command.getAuditEvent(), null);
  await assert.rejects(() => command.execute(), /EntryCommand must implement/);
  assert.equal(new EntryCommand({ reviewer: "reviewer" }).actor, "reviewer");
  assert.equal(new EntryCommand({ actor: "actor", reviewer: "reviewer" }).actor, "actor");
});

test("entry command executor logs validation, success and thrown failures", async () => {
  const logs = [];
  const audit = [];
  const logger = {
    info: (...args) => logs.push(["info", ...args]),
    warn: (...args) => logs.push(["warn", ...args]),
    error: (...args) => logs.push(["error", ...args])
  };
  const executor = new EntryCommandExecutor({ logger, audit: { record: async (...args) => audit.push(args) } });
  class Invalid extends EntryCommand { async validate() { return null; } }
  assert.equal(await executor.execute(new Invalid()), null);

  class NoAudit extends EntryCommand {
    async execute() { return { ok: true }; }
    getAuditEvent() { return { detail: { ignored: true } }; }
  }
  assert.deepEqual(await executor.execute(new NoAudit()), { ok: true });
  assert.deepEqual(audit, []);

  class Throwing extends EntryCommand { async execute() { throw new Error("boom"); } }
  assert.deepEqual(await executor.execute(new Throwing()), { ok: false, error: "boom" });
  class ThrowingString extends EntryCommand { async execute() { throw "string failure"; } }
  assert.deepEqual(await executor.execute(new ThrowingString()), { ok: false, error: "string failure" });
  class ThrowingEmpty extends EntryCommand { async execute() { throw null; } }
  assert.deepEqual(await executor.execute(new ThrowingEmpty()), { ok: false, error: "Entry command failed" });
  assert.equal(logs.filter(([level]) => level === "info").length, 5);
  assert.equal(logs.some(([level]) => level === "warn"), true);
  assert.equal(logs.filter(([level]) => level === "error").length, 3);
});

test("entry command payload requirements normalize values and custom messages", () => {
  assert.deepEqual(requirePayloadField({ draftId: " d1 " }, "draftId"), { ok: true });
  assert.deepEqual(requirePayloadField({}, "draftId"), { ok: false, error: "draftId required" });
  assert.deepEqual(requirePayloadField({ draftId: 0 }, "draftId", "请选择草稿"), { ok: false, error: "请选择草稿" });
});
