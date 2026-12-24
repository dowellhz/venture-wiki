"use strict";

const { EntryCommand, requirePayloadField } = require("./entry-command.js");

class DeleteEntryCommand extends EntryCommand {
  async validate() {
    const entryId = requirePayloadField(this.payload, "entryId", "entryId required");
    if (!entryId.ok) return entryId;
    if (this.payload.expectedRevision === undefined || this.payload.expectedRevision === null || this.payload.expectedRevision === "") {
      return entryId;
    }
    const revision = Number(this.payload.expectedRevision);
    return Number.isSafeInteger(revision) && revision >= 0
      ? entryId
      : { ok: false, error: "expectedRevision must be a non-negative integer" };
  }

  async execute() {
    return this.deps.deleteEntry(this.payload);
  }
}

class RejectDraftCommand extends EntryCommand {
  async validate() {
    const draftId = requirePayloadField(this.payload, "draftId", "draftId required");
    if (!draftId.ok) return draftId;
    if (this.payload.expectedDraftRevision === undefined || this.payload.expectedDraftRevision === null || this.payload.expectedDraftRevision === "") {
      return draftId;
    }
    return draftId;
  }

  async execute() {
    return this.deps.rejectDraft(this.payload);
  }
}

class RemoveEntrySourceRefCommand extends EntryCommand {
  async validate() {
    const entryId = requirePayloadField(this.payload, "entryId", "entryId required");
    if (!entryId.ok) return entryId;
    return requirePayloadField(this.payload, "sourceId", "sourceId required");
  }

  async execute() {
    return this.deps.removeEntrySourceRef(this.payload);
  }
}

class IgnoreEntrySourceWarningCommand extends EntryCommand {
  async validate() {
    const entryId = requirePayloadField(this.payload, "entryId", "entryId required");
    if (!entryId.ok) return entryId;
    return requirePayloadField(this.payload, "sourceId", "sourceId required");
  }

  async execute() {
    return this.deps.ignoreEntrySourceWarning(this.payload);
  }
}

class AutoFixDraftCommand extends EntryCommand {
  async validate() {
    return requirePayloadField(this.payload, "draftId", "draftId required");
  }

  async execute() {
    return this.deps.autoFixDraft(this.payload);
  }
}

class SupplementEntryFieldsCommand extends EntryCommand {
  async validate() {
    if (this.payload.entry?.id) return { ok: true };
    return { ok: false, error: "entry required" };
  }

  async execute() {
    return this.deps.supplementFields(this.payload);
  }
}

class RestoreCompanyIntroCommand extends EntryCommand {
  async validate() {
    if (this.payload.entry?.id || this.payload.entry?.title) return { ok: true };
    return { ok: false, error: "entry required" };
  }

  async execute() {
    return this.deps.restoreCompanyIntro(this.payload);
  }
}

module.exports = {
  DeleteEntryCommand,
  RejectDraftCommand,
  RemoveEntrySourceRefCommand,
  IgnoreEntrySourceWarningCommand,
  AutoFixDraftCommand,
  SupplementEntryFieldsCommand,
  RestoreCompanyIntroCommand
};
