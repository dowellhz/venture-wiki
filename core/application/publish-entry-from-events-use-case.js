"use strict";

const { EntryEventAggregate } = require("../domain/entry-event-aggregate.js");
const { Result } = require("../../shared/result.js");

class PublishEntryFromEventsUseCase {
  constructor({
    eventStore,
    projectionRepository = null,
    eventBus = null,
    now = () => new Date().toISOString()
  } = {}) {
    if (!eventStore?.loadEvents || !eventStore?.appendEvents) throw new Error("eventStore port is required");
    this.eventStore = eventStore;
    this.projectionRepository = projectionRepository;
    this.eventBus = eventBus;
    this.now = now;
  }

  async execute({ entryId = "", actor = "system" } = {}) {
    const id = String(entryId || "").trim();
    if (!id) return Result.fail("entryId required");
    const events = await this.eventStore.loadEvents(id);
    if (!events.length) return Result.fail("Entry event stream not found");
    const aggregate = EntryEventAggregate.fromEvents(events);
    const expectedVersion = aggregate.version;
    try {
      aggregate.publish({ actor, now: this.now });
    } catch (error) {
      return Result.fail(error);
    }
    const pendingEvents = aggregate.pullPendingEvents();
    await this.eventStore.appendEvents(id, pendingEvents, expectedVersion);
    await this.projectionRepository?.save?.(aggregate.toEntryJson());
    for (const event of pendingEvents) {
      await this.eventBus?.emit?.(event.type, event.payload);
    }
    return Result.ok({
      entryId: id,
      version: aggregate.version,
      eventCount: pendingEvents.length
    });
  }
}

module.exports = { PublishEntryFromEventsUseCase };
