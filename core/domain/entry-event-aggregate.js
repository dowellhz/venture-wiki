"use strict";

const { ENTRY_STATUS } = require("./entry.js");

const ENTRY_EVENT_TYPES = Object.freeze({
  CREATED: "EntryCreated",
  PUBLISHED: "EntryPublished"
});

class EntryEventAggregate {
  constructor({
    id = "",
    title = "",
    type = "公司",
    status = ENTRY_STATUS.DRAFT,
    sections = {},
    publishedAt = "",
    updatedAt = "",
    version = 0
  } = {}) {
    this.id = String(id || "").trim();
    this.title = String(title || "").trim();
    this.type = String(type || "公司").trim();
    this.status = status || ENTRY_STATUS.DRAFT;
    this.sections = sections && typeof sections === "object" ? { ...sections } : {};
    this.publishedAt = publishedAt || "";
    this.updatedAt = updatedAt || "";
    this.version = Number(version || 0);
    this.pendingEvents = [];
  }

  static fromEvents(events = []) {
    const aggregate = new EntryEventAggregate();
    for (const event of events) aggregate.apply(event);
    return aggregate;
  }

  publish({ actor = "system", now = () => new Date().toISOString() } = {}) {
    if (!this.id) throw new Error("Entry event stream is empty");
    if (this.status === ENTRY_STATUS.PUBLISHED) throw new Error("Entry already published");
    if (!this.title || !Object.keys(this.sections).length) throw new Error("Entry cannot be published");
    const publishedAt = now();
    return this.record({
      type: ENTRY_EVENT_TYPES.PUBLISHED,
      payload: {
        entryId: this.id,
        actor,
        publishedAt
      }
    });
  }

  record(event = {}) {
    const nextEvent = {
      type: event.type,
      payload: { ...(event.payload || {}) },
      version: this.version + 1
    };
    this.apply(nextEvent);
    this.pendingEvents.push(nextEvent);
    return [nextEvent];
  }

  apply(event = {}) {
    const type = String(event.type || event.eventType || "").trim();
    const payload = event.payload || {};
    if (type === ENTRY_EVENT_TYPES.CREATED) {
      this.id = String(payload.entryId || payload.id || this.id || "").trim();
      this.title = String(payload.title || this.title || "").trim();
      this.type = String(payload.entryType || payload.type || this.type || "公司").trim();
      this.status = payload.status || ENTRY_STATUS.DRAFT;
      this.sections = payload.sections && typeof payload.sections === "object" ? { ...payload.sections } : this.sections;
      this.updatedAt = payload.createdAt || payload.updatedAt || this.updatedAt;
    } else if (type === ENTRY_EVENT_TYPES.PUBLISHED) {
      this.id = String(payload.entryId || this.id || "").trim();
      this.status = ENTRY_STATUS.PUBLISHED;
      this.publishedAt = payload.publishedAt || this.publishedAt;
      this.updatedAt = payload.publishedAt || this.updatedAt;
    }
    this.version = Number(event.version || this.version || 0);
    return this;
  }

  pullPendingEvents() {
    const events = [...this.pendingEvents];
    this.pendingEvents = [];
    return events;
  }

  toEntryJson() {
    return {
      id: this.id,
      title: this.title,
      type: this.type,
      status: this.status,
      sections: { ...this.sections },
      publishedAt: this.publishedAt,
      updatedAt: this.updatedAt
    };
  }
}

function createEntryCreatedEvent({
  entryId = "",
  title = "",
  type = "公司",
  sections = {},
  createdAt = new Date().toISOString()
} = {}) {
  return {
    type: ENTRY_EVENT_TYPES.CREATED,
    payload: {
      entryId: String(entryId || "").trim(),
      title: String(title || "").trim(),
      type: String(type || "公司").trim(),
      status: ENTRY_STATUS.DRAFT,
      sections: sections && typeof sections === "object" ? { ...sections } : {},
      createdAt
    },
    version: 1
  };
}

module.exports = {
  EntryEventAggregate,
  ENTRY_EVENT_TYPES,
  createEntryCreatedEvent
};
